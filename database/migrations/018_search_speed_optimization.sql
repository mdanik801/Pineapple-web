-- ============================================================================
-- Migration: 018_search_speed_optimization.sql
-- Description:
--   1. Add partial B-tree text_pattern_ops indexes for fast case-insensitive
--      exact and 1-2 character prefix matching on published products & active
--      variant SKUs (complementing existing partial GIN pg_trgm indexes).
--   2. Optimize search_active_products() to use indexed candidate pre-filtering
--      before multi-token scoring and variant aggregation (eliminates full-table
--      and full-variants sequential scans).
--   3. Add search_product_suggestions_fast() RPC returning lightweight ranked
--      autocomplete payloads (id, name, slug, sku, brand, category, image,
--      regular_price, sale_price, price) in ONE database round-trip.
-- SAFETY: Additive & idempotent. Preserves RLS via SECURITY INVOKER.
-- ============================================================================

BEGIN;

-- 1. Partial B-tree pattern indexes for fast prefix & case-insensitive exact SKU/name lookups
CREATE INDEX IF NOT EXISTS idx_products_published_name_pattern
  ON public.products (lower(name) text_pattern_ops)
  WHERE status = 'published' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_published_sku_pattern
  ON public.products (lower(sku) text_pattern_ops)
  WHERE status = 'published' AND deleted_at IS NULL AND sku IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_product_variants_active_sku_pattern
  ON public.product_variants (lower(sku) text_pattern_ops)
  WHERE status = 'active' AND sku IS NOT NULL;

-- 2. Optimized unified search RPC using indexed candidate pre-filtering
CREATE OR REPLACE FUNCTION public.search_active_products(
  p_query TEXT,
  p_category_ids UUID[] DEFAULT NULL,
  p_collection_id UUID DEFAULT NULL,
  p_limit INT DEFAULT NULL
)
RETURNS TABLE (
  id UUID,
  relevance_score INT
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
AS $$
DECLARE
  v_norm TEXT;
  v_tokens TEXT[];
  v_anchor TEXT;
  v_anchor_esc TEXT;
  v_anchor_noapos TEXT;
  v_anchor_compact TEXT;
  v_phrase_esc TEXT;
  v_phrase_noapos TEXT;
  v_phrase_compact TEXT;
  v_effective_limit INT;
  v_cat_ids UUID[];
  v_brand_ids UUID[];
  v_cand_ids UUID[];
  v_short_mode BOOLEAN;
BEGIN
  v_norm := lower(trim(regexp_replace(COALESCE(p_query, ''), '[\x00-\x1F\x7F\s]+', ' ', 'g')));
  IF v_norm = '' THEN
    RETURN;
  END IF;

  -- Limit to 8 distinct tokens for predictable latency
  SELECT ARRAY(
    SELECT DISTINCT tok
    FROM unnest(regexp_split_to_array(v_norm, '[\s,;|/\\]+')) AS tok
    WHERE tok <> '' AND length(tok) <= 80
    LIMIT 8
  ) INTO v_tokens;

  IF v_tokens IS NULL OR array_length(v_tokens, 1) IS NULL THEN
    RETURN;
  END IF;

  -- Choose the longest >= 3 char token as the index anchor to maximize selectivity
  SELECT t INTO v_anchor
  FROM unnest(v_tokens) AS t
  ORDER BY (length(t) >= 3) DESC, length(t) DESC, t ASC
  LIMIT 1;

  v_anchor_esc := replace(replace(replace(v_anchor, '\', '\\'), '%', '\%'), '_', '\_');
  v_anchor_noapos := replace(replace(v_anchor_esc, '''', ''), '’', '');
  v_anchor_compact := replace(replace(replace(regexp_replace(v_anchor, '[''’\s_-]+', '', 'g'), '\', '\\'), '%', '\%'), '_', '\_');

  v_phrase_esc := replace(replace(replace(v_norm, '\', '\\'), '%', '\%'), '_', '\_');
  v_phrase_noapos := replace(replace(v_phrase_esc, '''', ''), '’', '');
  v_phrase_compact := replace(replace(replace(regexp_replace(v_norm, '[''’\s_-]+', '', 'g'), '\', '\\'), '%', '\%'), '_', '\_');

  IF p_limit IS NOT NULL AND p_limit > 0 THEN
    v_effective_limit := LEAST(p_limit, 500);
  ELSE
    v_effective_limit := NULL;
  END IF;

  v_short_mode := (length(v_anchor) < 3);

  -- Active category ancestor names (small taxonomy table)
  SELECT ARRAY(
    WITH RECURSIVE cat_ancestors AS (
      SELECT c.id AS leaf_id, c.id AS anc_id, c.parent_id, c.name::TEXT AS anc_name
      FROM public.categories c WHERE c.status = 'active'
      UNION ALL
      SELECT ca.leaf_id, p.id, p.parent_id, p.name::TEXT
      FROM cat_ancestors ca
      JOIN public.categories p ON p.id = ca.parent_id
      WHERE p.status = 'active'
    )
    SELECT DISTINCT leaf_id
    FROM cat_ancestors
    WHERE lower(anc_name) LIKE '%' || v_anchor_esc || '%' ESCAPE '\'
       OR (v_anchor_noapos <> '' AND replace(replace(lower(anc_name), '''', ''), '’', '') LIKE '%' || v_anchor_noapos || '%' ESCAPE '\')
  ) INTO v_cat_ids;

  -- Matching active brands
  SELECT ARRAY(
    SELECT b.id FROM public.brands b
    WHERE b.status = 'active'
      AND (
        lower(b.name) LIKE '%' || v_anchor_esc || '%' ESCAPE '\'
        OR (v_anchor_noapos <> '' AND replace(replace(lower(b.name), '''', ''), '’', '') LIKE '%' || v_anchor_noapos || '%' ESCAPE '\')
      )
  ) INTO v_brand_ids;

  IF NOT v_short_mode THEN
    -- Indexed lookup using partial GIN trigram + category/brand B-tree indexes
    SELECT ARRAY(
      SELECT DISTINCT u.id FROM (
        SELECT p.id FROM public.products p
        WHERE p.status = 'published' AND p.deleted_at IS NULL
          AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
          AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
          AND (
            lower(p.name) LIKE '%' || v_anchor_esc || '%'
            OR lower(p.sku) LIKE '%' || v_anchor_esc || '%'
            OR lower(p.slug) LIKE '%' || v_anchor_esc || '%'
            OR (p.barcode IS NOT NULL AND lower(p.barcode) LIKE '%' || v_anchor_esc || '%')
          )
        UNION ALL
        SELECT p.id FROM public.products p
        WHERE p.status = 'published' AND p.deleted_at IS NULL
          AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
          AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
          AND COALESCE(array_length(v_cat_ids, 1), 0) > 0
          AND p.category_id = ANY(v_cat_ids)
        UNION ALL
        SELECT p.id FROM public.products p
        WHERE p.status = 'published' AND p.deleted_at IS NULL
          AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
          AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
          AND COALESCE(array_length(v_brand_ids, 1), 0) > 0
          AND p.brand_id = ANY(v_brand_ids)
        UNION ALL
        SELECT p.id FROM public.product_variants pv
        JOIN public.products p ON p.id = pv.product_id
        WHERE pv.status = 'active' AND pv.sku IS NOT NULL
          AND p.status = 'published' AND p.deleted_at IS NULL
          AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
          AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
          AND lower(pv.sku) LIKE '%' || v_anchor_esc || '%'
      ) u
    ) INTO v_cand_ids;

    -- Fallback only on 0 indexed hits when apostrophe or hyphenless SKU matching could apply
    IF COALESCE(array_length(v_cand_ids, 1), 0) = 0 THEN
      SELECT ARRAY(
        SELECT DISTINCT u.id FROM (
          SELECT p.id FROM public.products p
          WHERE p.status = 'published' AND p.deleted_at IS NULL
            AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
            AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
            AND (
              ((position('''' IN p.name) > 0 OR position('’' IN p.name) > 0) AND replace(replace(lower(p.name), '''', ''), '’', '') LIKE '%' || v_anchor_noapos || '%' ESCAPE '\')
              OR (p.sku IS NOT NULL AND p.sku ~ '[-_\s''’]' AND v_anchor_compact <> '' AND regexp_replace(lower(p.sku), '[''’\s_-]+', '', 'g') LIKE '%' || v_anchor_compact || '%' ESCAPE '\')
            )
          UNION ALL
          SELECT p.id FROM public.product_variants pv
          JOIN public.products p ON p.id = pv.product_id
          WHERE pv.status = 'active' AND pv.sku IS NOT NULL
            AND pv.sku ~ '[-_\s''’]'
            AND p.status = 'published' AND p.deleted_at IS NULL
            AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
            AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
            AND v_anchor_compact <> ''
            AND regexp_replace(lower(pv.sku), '[''’\s_-]+', '', 'g') LIKE '%' || v_anchor_compact || '%' ESCAPE '\'
        ) u
      ) INTO v_cand_ids;
    END IF;
  ELSE
    -- 1-2 char queries: collect candidates across products & variants without aggregating unrelated rows
    SELECT ARRAY(
      SELECT DISTINCT u.id FROM (
        SELECT p.id FROM public.products p
        WHERE p.status = 'published' AND p.deleted_at IS NULL
          AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
          AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
          AND (
            lower(p.name) LIKE '%' || v_anchor_esc || '%' ESCAPE '\'
            OR (p.sku IS NOT NULL AND lower(p.sku) LIKE '%' || v_anchor_esc || '%' ESCAPE '\')
            OR lower(p.slug) LIKE '%' || v_anchor_esc || '%' ESCAPE '\'
            OR (p.barcode IS NOT NULL AND lower(p.barcode) LIKE '%' || v_anchor_esc || '%' ESCAPE '\')
            OR (COALESCE(array_length(v_cat_ids, 1), 0) > 0 AND p.category_id = ANY(v_cat_ids))
            OR (COALESCE(array_length(v_brand_ids, 1), 0) > 0 AND p.brand_id = ANY(v_brand_ids))
          )
        UNION ALL
        SELECT p.id FROM public.product_variants pv
        JOIN public.products p ON p.id = pv.product_id
        WHERE pv.status = 'active' AND pv.sku IS NOT NULL
          AND p.status = 'published' AND p.deleted_at IS NULL
          AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
          AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
          AND lower(pv.sku) LIKE '%' || v_anchor_esc || '%' ESCAPE '\'
      ) u
    ) INTO v_cand_ids;

    -- Keep bounded autocomplete latency predictable even on huge 1-char candidate fans (>300 hits)
    IF v_effective_limit IS NOT NULL AND v_effective_limit <= 20 AND COALESCE(array_length(v_cand_ids, 1), 0) > 300 THEN
      SELECT ARRAY(
        SELECT p.id
        FROM public.products p
        WHERE p.id = ANY(v_cand_ids)
        ORDER BY
          COALESCE(p.show_first, FALSE) DESC,
          (lower(p.name) LIKE v_anchor_esc || '%' ESCAPE '\' OR lower(COALESCE(p.sku, '')) LIKE v_anchor_esc || '%' ESCAPE '\') DESC,
          COALESCE(p.show_first_order, 0) DESC,
          p.created_at DESC
        LIMIT 300
      ) INTO v_cand_ids;
    END IF;
  END IF;

  IF COALESCE(array_length(v_cand_ids, 1), 0) = 0 THEN
    RETURN;
  END IF;

  -- Multi-token filter & relevance ranking strictly on matched candidates
  RETURN QUERY
  WITH RECURSIVE cat_ancestors AS (
    SELECT c.id AS leaf_id, c.id AS anc_id, c.parent_id, c.name::TEXT AS anc_name
    FROM public.categories c WHERE c.status = 'active'
    UNION ALL
    SELECT ca.leaf_id, p.id, p.parent_id, p.name::TEXT
    FROM cat_ancestors ca
    JOIN public.categories p ON p.id = ca.parent_id
    WHERE p.status = 'active'
  ),
  cat_search AS (
    SELECT leaf_id AS category_id, string_agg(DISTINCT anc_name, ' ') AS all_cat_names
    FROM cat_ancestors
    GROUP BY leaf_id
  ),
  variant_sku_agg AS (
    SELECT pv.product_id, array_agg(lower(pv.sku::TEXT)) AS skus_lower
    FROM public.product_variants pv
    WHERE pv.product_id = ANY(v_cand_ids)
      AND pv.status = 'active' AND pv.sku IS NOT NULL AND pv.sku <> ''
    GROUP BY pv.product_id
  ),
  catalog AS (
    SELECT
      p.id,
      p.name::TEXT AS name_txt,
      lower(COALESCE(p.name, '')) AS name_l,
      replace(replace(lower(COALESCE(p.name, '')), '''', ''), '’', '') AS name_noapos,
      lower(COALESCE(p.sku, '')) AS sku_l,
      regexp_replace(lower(COALESCE(p.sku, '')), '[''’\s_-]+', '', 'g') AS sku_compact,
      lower(COALESCE(p.slug, '')) AS slug_l,
      lower(COALESCE(p.barcode, '')) AS barcode_l,
      lower(COALESCE(b.name, '')) AS brand_l,
      replace(replace(lower(COALESCE(b.name, '')), '''', ''), '’', '') AS brand_noapos,
      lower(COALESCE(cs.all_cat_names, '')) AS cat_l,
      replace(replace(lower(COALESCE(cs.all_cat_names, '')), '''', ''), '’', '') AS cat_noapos,
      COALESCE(vsa.skus_lower, ARRAY[]::TEXT[]) AS var_skus,
      COALESCE(array_to_string(vsa.skus_lower, ' '), '') AS var_skus_str,
      regexp_replace(COALESCE(array_to_string(vsa.skus_lower, ' '), ''), '[''’\s_-]+', '', 'g') AS var_skus_compact,
      p.show_first,
      p.show_first_order,
      p.created_at
    FROM public.products p
    LEFT JOIN public.brands b ON b.id = p.brand_id AND b.status = 'active'
    LEFT JOIN cat_search cs ON cs.category_id = p.category_id
    LEFT JOIN variant_sku_agg vsa ON vsa.product_id = p.id
    WHERE p.id = ANY(v_cand_ids)
      AND p.status = 'published' AND p.deleted_at IS NULL
  ),
  matched AS (
    SELECT
      c.id, c.show_first, c.show_first_order, c.created_at, c.name_txt,
      (
        (CASE
          WHEN c.sku_l = v_norm THEN 350
          WHEN c.sku_compact <> '' AND v_phrase_compact <> '' AND c.sku_compact = v_phrase_compact THEN 320
          WHEN v_norm = ANY(c.var_skus) THEN 300
          WHEN c.sku_l LIKE v_phrase_esc || '%' ESCAPE '\' THEN 210
          WHEN c.sku_l LIKE '%' || v_phrase_esc || '%' ESCAPE '\' THEN 140
          WHEN v_phrase_compact <> '' AND c.sku_compact LIKE '%' || v_phrase_compact || '%' ESCAPE '\' THEN 115
          ELSE 0
        END) +
        (CASE
          WHEN c.name_l = v_norm OR (v_phrase_noapos <> '' AND c.name_noapos = v_phrase_noapos) THEN 280
          WHEN c.name_l LIKE v_phrase_esc || '%' ESCAPE '\' OR (v_phrase_noapos <> '' AND c.name_noapos LIKE v_phrase_noapos || '%' ESCAPE '\') THEN 170
          WHEN c.name_l LIKE '%' || v_phrase_esc || '%' ESCAPE '\' OR (v_phrase_noapos <> '' AND c.name_noapos LIKE '%' || v_phrase_noapos || '%' ESCAPE '\') THEN 100
          ELSE 0
        END) +
        (CASE
          WHEN c.cat_l LIKE '%' || v_phrase_esc || '%' ESCAPE '\' OR (v_phrase_noapos <> '' AND c.cat_noapos LIKE '%' || v_phrase_noapos || '%' ESCAPE '\') THEN 70
          ELSE 0
        END) +
        (CASE
          WHEN c.var_skus_str LIKE '%' || v_phrase_esc || '%' ESCAPE '\'
            OR (v_phrase_compact <> '' AND c.var_skus_compact LIKE '%' || v_phrase_compact || '%' ESCAPE '\') THEN 120
          ELSE 0
        END) +
        COALESCE((
          SELECT SUM(
            (CASE
              WHEN c.sku_l = tok THEN 160
              WHEN c.sku_l LIKE tok_esc || '%' ESCAPE '\' THEN 110
              WHEN c.sku_l LIKE '%' || tok_esc || '%' ESCAPE '\' THEN 75
              WHEN tok_compact <> '' AND c.sku_compact LIKE '%' || tok_compact || '%' ESCAPE '\' THEN 60
              ELSE 0
            END) +
            (CASE
              WHEN c.name_l = tok OR (tok_noapos <> '' AND c.name_noapos = tok_noapos) THEN 130
              WHEN c.name_l LIKE tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.name_noapos LIKE tok_noapos || '%' ESCAPE '\') THEN 85
              WHEN c.name_l LIKE '%' || tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.name_noapos LIKE '%' || tok_noapos || '%' ESCAPE '\') THEN 50
              ELSE 0
            END) +
            (CASE
              WHEN c.cat_l LIKE '%' || tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.cat_noapos LIKE '%' || tok_noapos || '%' ESCAPE '\') THEN 40
              ELSE 0
            END) +
            (CASE
              WHEN c.brand_l LIKE '%' || tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.brand_noapos LIKE '%' || tok_noapos || '%' ESCAPE '\') THEN 30
              ELSE 0
            END) +
            (CASE
              WHEN c.var_skus_str LIKE '%' || tok_esc || '%' ESCAPE '\'
                OR (tok_compact <> '' AND c.var_skus_compact LIKE '%' || tok_compact || '%' ESCAPE '\') THEN 55
              ELSE 0
            END)
          )::INT
          FROM unnest(v_tokens) AS tok
          CROSS JOIN LATERAL (
            SELECT
              replace(replace(replace(tok, '\', '\\'), '%', '\%'), '_', '\_') AS tok_esc,
              replace(replace(replace(replace(replace(tok, '''', ''), '’', ''), '\', '\\'), '%', '\%'), '_', '\_') AS tok_noapos,
              replace(replace(replace(regexp_replace(tok, '[''’\s_-]+', '', 'g'), '\', '\\'), '%', '\%'), '_', '\_') AS tok_compact
          ) esc
        ), 0)
      )::INT AS relevance_score
    FROM catalog c
    WHERE NOT EXISTS (
      SELECT 1 FROM unnest(v_tokens) AS tok
      CROSS JOIN LATERAL (
        SELECT
          replace(replace(replace(tok, '\', '\\'), '%', '\%'), '_', '\_') AS tok_esc,
          replace(replace(replace(replace(replace(tok, '''', ''), '’', ''), '\', '\\'), '%', '\%'), '_', '\_') AS tok_noapos,
          replace(replace(replace(regexp_replace(tok, '[''’\s_-]+', '', 'g'), '\', '\\'), '%', '\%'), '_', '\_') AS tok_compact
      ) esc
      WHERE NOT (
        c.name_l LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR (esc.tok_noapos <> '' AND c.name_noapos LIKE '%' || esc.tok_noapos || '%' ESCAPE '\')
        OR c.sku_l LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR (esc.tok_compact <> '' AND c.sku_compact LIKE '%' || esc.tok_compact || '%' ESCAPE '\')
        OR c.slug_l LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR c.barcode_l LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR c.cat_l LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR (esc.tok_noapos <> '' AND c.cat_noapos LIKE '%' || esc.tok_noapos || '%' ESCAPE '\')
        OR c.brand_l LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR (esc.tok_noapos <> '' AND c.brand_noapos LIKE '%' || esc.tok_noapos || '%' ESCAPE '\')
        OR c.var_skus_str LIKE '%' || esc.tok_esc || '%' ESCAPE '\'
        OR (esc.tok_compact <> '' AND c.var_skus_compact LIKE '%' || esc.tok_compact || '%' ESCAPE '\')
      )
    )
  )
  SELECT m.id, m.relevance_score
  FROM matched m
  ORDER BY
    m.relevance_score DESC,
    COALESCE(m.show_first, FALSE) DESC,
    COALESCE(m.show_first_order, 0) DESC,
    m.created_at DESC,
    m.name_txt ASC
  LIMIT COALESCE(v_effective_limit, 2147483647);
END;
$$;

-- 3. Single-round-trip lightweight autocomplete RPC
CREATE OR REPLACE FUNCTION public.search_product_suggestions_fast(
  p_query TEXT,
  p_category_ids UUID[] DEFAULT NULL,
  p_limit INT DEFAULT 8
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  slug TEXT,
  sku TEXT,
  brand TEXT,
  category TEXT,
  image TEXT,
  regular_price NUMERIC,
  sale_price NUMERIC,
  price NUMERIC
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  WITH ranked AS (
    SELECT r.id, row_number() OVER () AS ord
    FROM public.search_active_products(
      p_query,
      p_category_ids,
      NULL,
      LEAST(GREATEST(COALESCE(p_limit, 8), 1), 12)
    ) r
  )
  SELECT
    p.id,
    p.name::TEXT,
    p.slug::TEXT,
    p.sku::TEXT,
    b.name::TEXT AS brand,
    c.name::TEXT AS category,
    COALESCE(
      NULLIF(trim(img.url), ''),
      CASE
        WHEN p.featured_image IS NOT NULL AND trim(p.featured_image) ~ '^(/[^/]|https?://)'
        THEN trim(p.featured_image)
        ELSE NULL
      END
    )::TEXT AS image,
    pricing.reg_price::NUMERIC AS regular_price,
    pricing.s_price::NUMERIC AS sale_price,
    (CASE
      WHEN pricing.s_price IS NOT NULL AND pricing.s_price > 0 AND pricing.s_price < pricing.reg_price
      THEN pricing.s_price
      ELSE pricing.reg_price
    END)::NUMERIC AS price
  FROM ranked rk
  JOIN public.products p ON p.id = rk.id
  LEFT JOIN public.brands b ON b.id = p.brand_id AND b.status = 'active'
  LEFT JOIN public.categories c ON c.id = p.category_id AND c.status = 'active'
  LEFT JOIN LATERAL (
    SELECT pi.url
    FROM public.product_images pi
    WHERE pi.product_id = p.id
      AND pi.url IS NOT NULL
      AND trim(pi.url) ~ '^(/[^/]|https?://)'
    ORDER BY COALESCE(pi.is_primary, FALSE) DESC, COALESCE(pi.display_order, 0) ASC
    LIMIT 1
  ) img ON TRUE
  CROSS JOIN LATERAL (
    SELECT
      CASE
        WHEN p.regular_price IS NOT NULL AND p.regular_price > 0 THEN p.regular_price
        WHEN vp.min_reg IS NOT NULL AND vp.min_reg > 0 THEN vp.min_reg
        ELSE COALESCE(p.regular_price, 0)
      END AS reg_price,
      CASE
        WHEN p.regular_price IS NOT NULL AND p.regular_price > 0 THEN
          CASE WHEN p.sale_price IS NOT NULL AND p.sale_price >= 0 THEN p.sale_price ELSE NULL END
        WHEN vp.min_reg IS NOT NULL AND vp.min_reg > 0 THEN vp.min_sale
        ELSE p.sale_price
      END AS s_price
    FROM (
      SELECT
        MIN(pv.regular_price) AS min_reg,
        (
          SELECT MIN(pv2.sale_price)
          FROM public.product_variants pv2
          WHERE pv2.product_id = p.id
            AND pv2.status = 'active'
            AND pv2.regular_price = MIN(pv.regular_price)
            AND pv2.sale_price IS NOT NULL
            AND pv2.sale_price >= 0
            AND pv2.sale_price < pv2.regular_price
        ) AS min_sale
      FROM public.product_variants pv
      WHERE pv.product_id = p.id
        AND pv.status = 'active'
        AND pv.regular_price IS NOT NULL
        AND pv.regular_price > 0
        AND (p.regular_price IS NULL OR p.regular_price <= 0)
    ) vp
  ) pricing
  WHERE p.status = 'published'
    AND p.deleted_at IS NULL
  ORDER BY rk.ord ASC;
$$;

GRANT EXECUTE ON FUNCTION public.search_active_products(TEXT, UUID[], UUID, INT) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.search_product_suggestions_fast(TEXT, UUID[], INT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
