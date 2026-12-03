-- Migration: Customer Auth Sync, Email/Phone Indexing, Customer Stats Sync & Strict RLS Audit
-- Backward-compatible, zero destructive operations on existing customers or orders.

-- 1. Enforce case-insensitive email uniqueness for non-empty customer emails & speed phone lookups
CREATE UNIQUE INDEX IF NOT EXISTS uq_customers_email_lower
  ON public.customers (lower(email))
  WHERE email IS NOT NULL AND btrim(email) <> '';

CREATE INDEX IF NOT EXISTS idx_customers_phone_last11
  ON public.customers (right(regexp_replace(phone, '\D', '', 'g'), 11));

CREATE INDEX IF NOT EXISTS idx_customers_created_at_desc
  ON public.customers (created_at DESC);

-- 2. Safely backfill registered non-admin Supabase Auth users who lack a public.customers profile
--    (Preserves auth.users UUID, never overwrites existing records, skips duplicates by id/email/phone)
DO $$
DECLARE
  rec RECORD;
  next_seq INT;
  norm_phone TEXT;
  clean_email TEXT;
  fname TEXT;
  lname TEXT;
  candidate_code TEXT;
BEGIN
  SELECT COALESCE(MAX(NULLIF(regexp_replace(customer_code, '\D', '', 'g'), '')::INT), 0)
    INTO next_seq
  FROM public.customers
  WHERE customer_code ~ '^CUST-[0-9]+$';

  FOR rec IN
    SELECT
      u.id,
      NULLIF(btrim(lower(u.email)), '') AS email,
      u.phone AS auth_phone,
      u.raw_user_meta_data,
      u.created_at
    FROM auth.users u
    WHERE COALESCE(u.raw_user_meta_data->>'role', '') NOT IN (
      'Super Admin', 'Admin', 'Order Manager', 'Inventory Manager', 'Accountant'
    )
    AND COALESCE((u.raw_user_meta_data->>'is_super_admin')::boolean, false) = false
    AND NOT EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE au.id = u.id OR (u.email IS NOT NULL AND lower(au.email) = lower(u.email))
    )
    ORDER BY u.created_at ASC
  LOOP
    clean_email := rec.email;
    norm_phone := NULLIF(regexp_replace(
      COALESCE(rec.raw_user_meta_data->>'phone', rec.auth_phone, ''),
      '[\s-]', '', 'g'
    ), '');

    -- Only backfill if phone exists (public.customers.phone is NOT NULL UNIQUE) and no matching customer exists
    IF norm_phone IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.customers c
      WHERE c.id = rec.id
         OR (clean_email IS NOT NULL AND lower(c.email) = clean_email)
         OR (
           length(regexp_replace(norm_phone, '\D', '', 'g')) >= 11
           AND right(regexp_replace(c.phone, '\D', '', 'g'), 11) = right(regexp_replace(norm_phone, '\D', '', 'g'), 11)
         )
         OR c.phone = norm_phone
    ) THEN
      next_seq := next_seq + 1;
      candidate_code := 'CUST-' || lpad(next_seq::TEXT, 3, '0');
      WHILE EXISTS (SELECT 1 FROM public.customers c WHERE c.customer_code = candidate_code) LOOP
        next_seq := next_seq + 1;
        candidate_code := 'CUST-' || lpad(next_seq::TEXT, 3, '0');
      END LOOP;

      fname := COALESCE(
        NULLIF(btrim(rec.raw_user_meta_data->>'first_name'), ''),
        NULLIF(split_part(btrim(COALESCE(rec.raw_user_meta_data->>'full_name', '')), ' ', 1), ''),
        NULLIF(split_part(COALESCE(clean_email, ''), '@', 1), ''),
        'Customer'
      );
      lname := NULLIF(btrim(COALESCE(rec.raw_user_meta_data->>'last_name', '')), '');

      INSERT INTO public.customers (
        id, customer_code, first_name, last_name, email, phone, status, total_orders, total_spent, created_at, updated_at
      )
      VALUES (
        rec.id,
        candidate_code,
        fname,
        lname,
        clean_email,
        norm_phone,
        'active',
        0,
        0.00,
        COALESCE(rec.created_at, NOW()),
        NOW()
      )
      ON CONFLICT DO NOTHING;
    END IF;
  END LOOP;
END $$;

-- 3. Link any unlinked historical orders that unambiguously match an existing customer by last 11 phone digits
UPDATE public.orders o
SET customer_id = c.id
FROM public.customers c
WHERE o.customer_id IS NULL
  AND length(regexp_replace(COALESCE(o.customer_phone, ''), '\D', '', 'g')) >= 11
  AND length(regexp_replace(COALESCE(c.phone, ''), '\D', '', 'g')) >= 11
  AND right(regexp_replace(o.customer_phone, '\D', '', 'g'), 11) = right(regexp_replace(c.phone, '\D', '', 'g'), 11);

-- 4. Recalculate accurate total_orders & total_spent from real orders
UPDATE public.customers c
SET
  total_orders = COALESCE(stats.cnt, 0),
  total_spent = COALESCE(stats.spent, 0.00)
FROM (
  SELECT
    o.customer_id,
    COUNT(*)::INT AS cnt,
    COALESCE(SUM(CASE WHEN COALESCE(o.order_status, '') <> 'cancelled' THEN COALESCE(o.net_order_total, 0) ELSE 0 END), 0)::NUMERIC(12,2) AS spent
  FROM public.orders o
  WHERE o.customer_id IS NOT NULL
  GROUP BY o.customer_id
) stats
WHERE c.id = stats.customer_id;

-- 5. Least-Privilege RLS Policies for public.customers & public.customer_addresses
--    Removes insecure USING(true)/WITH CHECK(true) policies; anon gets zero direct access.
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_addresses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated admin full access on customers" ON public.customers;
DROP POLICY IF EXISTS "admin_full_customers" ON public.customers;
DROP POLICY IF EXISTS "customers_select_own" ON public.customers;
DROP POLICY IF EXISTS "customers_update_own" ON public.customers;
DROP POLICY IF EXISTS "customers_admin_all" ON public.customers;

CREATE POLICY "customers_select_own" ON public.customers
  FOR SELECT TO authenticated
  USING (id = auth.uid());

CREATE POLICY "customers_update_own" ON public.customers
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

CREATE POLICY "customers_admin_all" ON public.customers
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE au.is_active = true
        AND (au.id = auth.uid() OR lower(au.email) = lower(COALESCE(auth.jwt()->>'email', '')))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE au.is_active = true
        AND (au.id = auth.uid() OR lower(au.email) = lower(COALESCE(auth.jwt()->>'email', '')))
    )
  );

DROP POLICY IF EXISTS "Authenticated admin full access on customer_addresses" ON public.customer_addresses;
DROP POLICY IF EXISTS "admin_full_customer_addresses" ON public.customer_addresses;
DROP POLICY IF EXISTS "customer_addresses_own_all" ON public.customer_addresses;
DROP POLICY IF EXISTS "customer_addresses_admin_all" ON public.customer_addresses;

CREATE POLICY "customer_addresses_own_all" ON public.customer_addresses
  FOR ALL TO authenticated
  USING (customer_id = auth.uid())
  WITH CHECK (customer_id = auth.uid());

CREATE POLICY "customer_addresses_admin_all" ON public.customer_addresses
  FOR ALL TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE au.is_active = true
        AND (au.id = auth.uid() OR lower(au.email) = lower(COALESCE(auth.jwt()->>'email', '')))
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.admin_users au
      WHERE au.is_active = true
        AND (au.id = auth.uid() OR lower(au.email) = lower(COALESCE(auth.jwt()->>'email', '')))
    )
  );
