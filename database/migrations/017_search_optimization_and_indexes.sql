-- ============================================================================
-- Migration: 017_search_optimization_and_indexes.sql
-- Description: Enable pg_trgm, add GIN trigram indexes for fast case-insensitive
--              partial search across active/published products, variants,
--              categories, brands, and collections, and create unified
--              search_active_products() RPC.
-- SAFETY: Additive & idempotent. Does not modify existing tables or rows.
-- ============================================================================

BEGIN;

-- 1. Enable trigram extension for fast ILIKE '%term%' partial matching
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 2. Partial GIN trigram indexes on active/published catalog records
CREATE INDEX IF NOT EXISTS idx_products_name_trgm
  ON public.products USING gin (lower(name) gin_trgm_ops)
  WHERE status = 'published' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_sku_trgm
  ON public.products USING gin (lower(sku) gin_trgm_ops)
  WHERE status = 'published' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_slug_trgm
  ON public.products USING gin (lower(slug) gin_trgm_ops)
  WHERE status = 'published' AND deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_barcode_trgm
  ON public.products USING gin (lower(barcode) gin_trgm_ops)
  WHERE status = 'published' AND deleted_at IS NULL AND barcode IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_product_variants_sku_trgm
  ON public.product_variants USING gin (lower(sku) gin_trgm_ops)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_categories_name_trgm
  ON public.categories USING gin (lower(name) gin_trgm_ops)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_brands_name_trgm
  ON public.brands USING gin (lower(name) gin_trgm_ops)
  WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_collections_name_trgm
  ON public.collections USING gin (lower(name) gin_trgm_ops)
  WHERE status = 'active';

-- 3. Unified customer-facing search RPC:
--    - Strictly filters published, non-deleted products + active taxonomies/variants
--    - Supports 1+ char partial matching, case-insensitive, multi-word AND tokens,
--      SKUs (product & variant), category & parent category names, brand names,
--      and apostrophe/hyphen flexibility.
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
  v_phrase_esc TEXT;
  v_phrase_noapos TEXT;
  v_phrase_compact TEXT;
  v_effective_limit INT;
BEGIN
  v_norm := lower(trim(regexp_replace(COALESCE(p_query, ''), '[\x00-\x1F\x7F\s]+', ' ', 'g')));
  IF v_norm = '' THEN
    RETURN;
  END IF;

  -- Limit to 8 distinct tokens for predictable query latency
  SELECT ARRAY(
    SELECT DISTINCT tok
    FROM unnest(regexp_split_to_array(v_norm, '[\s,;|/\\]+')) AS tok
    WHERE tok <> '' AND length(tok) <= 80
    LIMIT 8
  ) INTO v_tokens;

  IF v_tokens IS NULL OR array_length(v_tokens, 1) IS NULL THEN
    RETURN;
  END IF;

  v_phrase_esc := replace(replace(replace(v_norm, '\', '\\'), '%', '\%'), '_', '\_');
  v_phrase_noapos := replace(replace(replace(replace(v_norm, '''', ''), '’', ''), '\', '\\'), '%', '\%');
  v_phrase_noapos := replace(v_phrase_noapos, '_', '\_');
  v_phrase_compact := replace(replace(replace(regexp_replace(v_norm, '[''’\s_-]+', '', 'g'), '\', '\\'), '%', '\%'), '_', '\_');

  IF p_limit IS NOT NULL AND p_limit > 0 THEN
    v_effective_limit := LEAST(p_limit, 500);
  ELSE
    v_effective_limit := NULL;
  END IF;

  RETURN QUERY
  WITH RECURSIVE cat_ancestors AS (
    -- Every active category maps to itself and all its active ancestor names
    SELECT
      c.id AS leaf_id,
      c.id AS anc_id,
      c.parent_id,
      c.name::TEXT AS anc_name
    FROM public.categories c
    WHERE c.status = 'active'
    UNION ALL
    SELECT
      ca.leaf_id,
      p.id AS anc_id,
      p.parent_id,
      p.name::TEXT AS anc_name
    FROM cat_ancestors ca
    JOIN public.categories p ON p.id = ca.parent_id
    WHERE p.status = 'active'
  ),
  cat_search AS (
    SELECT
      leaf_id AS category_id,
      string_agg(DISTINCT anc_name, ' ') AS all_cat_names
    FROM cat_ancestors
    GROUP BY leaf_id
  ),
  variant_sku_agg AS (
    SELECT
      pv.product_id,
      array_agg(lower(pv.sku::TEXT)) AS skus_lower
    FROM public.product_variants pv
    WHERE pv.status = 'active' AND pv.sku IS NOT NULL AND pv.sku <> ''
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
    WHERE p.status = 'published'
      AND p.deleted_at IS NULL
      AND (p_category_ids IS NULL OR p.category_id = ANY(p_category_ids))
      AND (p_collection_id IS NULL OR p.collection_id = p_collection_id)
  ),
  matched AS (
    SELECT
      c.id,
      c.show_first,
      c.show_first_order,
      c.created_at,
      c.name_txt,
      (
        -- Full phrase & exact-field boosts
        (CASE
          WHEN c.sku_l = v_norm THEN 350
          WHEN c.sku_compact <> '' AND v_phrase_compact <> '' AND c.sku_compact = v_phrase_compact THEN 320
          WHEN v_norm = ANY(c.var_skus) THEN 300
          WHEN c.sku_l LIKE v_phrase_esc || '%' ESCAPE '\' THEN 210
          WHEN c.sku_l LIKE '%' || v_phrase_esc || '%' ESCAPE '\' THEN 140
          WHEN v_phrase_compact <> '' AND c.sku_compact LIKE '%' || v_phrase_compact || '%' ESCAPE '\' THEN 115
          ELSE 0
        END)
        +
        (CASE
          WHEN c.name_l = v_norm OR (v_phrase_noapos <> '' AND c.name_noapos = v_phrase_noapos) THEN 280
          WHEN c.name_l LIKE v_phrase_esc || '%' ESCAPE '\' OR (v_phrase_noapos <> '' AND c.name_noapos LIKE v_phrase_noapos || '%' ESCAPE '\') THEN 170
          WHEN c.name_l LIKE '%' || v_phrase_esc || '%' ESCAPE '\' OR (v_phrase_noapos <> '' AND c.name_noapos LIKE '%' || v_phrase_noapos || '%' ESCAPE '\') THEN 100
          ELSE 0
        END)
        +
        (CASE
          WHEN c.cat_l LIKE '%' || v_phrase_esc || '%' ESCAPE '\' OR (v_phrase_noapos <> '' AND c.cat_noapos LIKE '%' || v_phrase_noapos || '%' ESCAPE '\') THEN 70
          ELSE 0
        END)
        +
        (CASE
          WHEN c.var_skus_str LIKE '%' || v_phrase_esc || '%' ESCAPE '\'
            OR (v_phrase_compact <> '' AND c.var_skus_compact LIKE '%' || v_phrase_compact || '%' ESCAPE '\') THEN 120
          ELSE 0
        END)
        +
        -- Per-token relevance accumulation
        COALESCE((
          SELECT SUM(
            (CASE
              WHEN c.sku_l = tok THEN 160
              WHEN c.sku_l LIKE tok_esc || '%' ESCAPE '\' THEN 110
              WHEN c.sku_l LIKE '%' || tok_esc || '%' ESCAPE '\' THEN 75
              WHEN tok_compact <> '' AND c.sku_compact LIKE '%' || tok_compact || '%' ESCAPE '\' THEN 60
              ELSE 0
            END)
            +
            (CASE
              WHEN c.name_l = tok OR (tok_noapos <> '' AND c.name_noapos = tok_noapos) THEN 130
              WHEN c.name_l LIKE tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.name_noapos LIKE tok_noapos || '%' ESCAPE '\') THEN 85
              WHEN c.name_l LIKE '%' || tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.name_noapos LIKE '%' || tok_noapos || '%' ESCAPE '\') THEN 50
              ELSE 0
            END)
            +
            (CASE
              WHEN c.cat_l LIKE '%' || tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.cat_noapos LIKE '%' || tok_noapos || '%' ESCAPE '\') THEN 40
              ELSE 0
            END)
            +
            (CASE
              WHEN c.brand_l LIKE '%' || tok_esc || '%' ESCAPE '\' OR (tok_noapos <> '' AND c.brand_noapos LIKE '%' || tok_noapos || '%' ESCAPE '\') THEN 30
              ELSE 0
            END)
            +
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
              replace(replace(replace(replace(tok, '''', ''), '’', ''), '\', '\\'), '%', '\%') AS tok_noapos_raw,
              replace(replace(replace(regexp_replace(tok, '[''’\s_-]+', '', 'g'), '\', '\\'), '%', '\%'), '_', '\_') AS tok_compact
          ) esc
          CROSS JOIN LATERAL (
            SELECT replace(esc.tok_noapos_raw, '_', '\_') AS tok_noapos
          ) esc2
        ), 0)
      )::INT AS relevance_score
    FROM catalog c
    WHERE NOT EXISTS (
      -- Every token must match at least one searchable field (OR across fields/types)
      SELECT 1
      FROM unnest(v_tokens) AS tok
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

GRANT EXECUTE ON FUNCTION public.search_active_products(TEXT, UUID[], UUID, INT) TO anon, authenticated, service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
