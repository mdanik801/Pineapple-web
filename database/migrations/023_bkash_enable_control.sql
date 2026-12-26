-- ============================================================================
-- PINEAPPLE E-COMMERCE - BKASH PAYMENT ENABLE/DISABLE CONTROL MIGRATION
-- Forward-only migration for shared Supabase PostgreSQL database
-- ============================================================================

-- 1. Ensure default for any newly inserted gateway config row is Disabled (FALSE)
ALTER TABLE public.payment_gateways_config
    ALTER COLUMN is_enabled SET DEFAULT FALSE;

-- 2. Re-assert strict server-only RLS on payment configuration & secret tables
ALTER TABLE public.payment_gateways_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_gateway_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bkash_token_cache ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Service role manage payment_gateways_config" ON public.payment_gateways_config;
CREATE POLICY "Service role manage payment_gateways_config"
    ON public.payment_gateways_config FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- 3. Safe read-only function exposing ONLY public enabled/disabled flags (zero secrets/tokens/keys)
-- Returns Disabled (FALSE) by default if no 'bkash' configuration row exists.
CREATE OR REPLACE FUNCTION public.get_public_bkash_status()
RETURNS TABLE (
    bkash_enabled BOOLEAN,
    cod_enabled BOOLEAN
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        COALESCE(
            (SELECT pgc.is_enabled FROM public.payment_gateways_config pgc WHERE pgc.gateway_id = 'bkash' LIMIT 1),
            FALSE
        ) AS bkash_enabled,
        COALESCE(
            (SELECT pgc.is_enabled FROM public.payment_gateways_config pgc WHERE pgc.gateway_id = 'cod' LIMIT 1),
            TRUE
        ) AS cod_enabled;
$$;

REVOKE ALL ON FUNCTION public.get_public_bkash_status() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_bkash_status() TO anon, authenticated, service_role;
