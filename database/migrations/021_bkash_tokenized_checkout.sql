-- ============================================================================
-- PINEAPPLE E-COMMERCE - BKASH TOKENIZED CHECKOUT (v1.2.0-beta) MIGRATION
-- Forward-only, backward-compatible migration for shared Supabase database
-- Preserves all existing orders, customers, payments, COD, and inventory data
-- ============================================================================

-- 1. PAYMENT TRANSACTIONS TABLE
-- Tracks external gateway checkout sessions (bKash Tokenized Checkout lifecycle)
CREATE TABLE IF NOT EXISTS public.payment_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
    payment_provider VARCHAR(30) NOT NULL DEFAULT 'bkash',
    payment_id VARCHAR(120),
    transaction_id VARCHAR(120),
    merchant_invoice_number VARCHAR(120) NOT NULL,
    amount DECIMAL(12,2) NOT NULL CHECK (amount >= 0),
    currency VARCHAR(10) NOT NULL DEFAULT 'BDT',
    payment_status VARCHAR(40) NOT NULL DEFAULT 'initiated',
    environment VARCHAR(20) NOT NULL DEFAULT 'sandbox' CHECK (environment IN ('sandbox', 'live')),
    refund_status VARCHAR(40) NOT NULL DEFAULT 'none',
    refunded_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00 CHECK (refunded_amount >= 0),
    customer_msisdn VARCHAR(40),
    payer_reference VARCHAR(120),
    bkash_url TEXT,
    status_code VARCHAR(30),
    status_message TEXT,
    gateway_execute_time VARCHAR(80),
    raw_create_response JSONB,
    raw_execute_response JSONB,
    raw_query_response JSONB,
    last_error_code VARCHAR(50),
    last_error_message TEXT,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_tx_provider_payment_id
    ON public.payment_transactions (payment_provider, payment_id)
    WHERE payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_tx_provider_trx_id
    ON public.payment_transactions (payment_provider, transaction_id)
    WHERE transaction_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_tx_merchant_invoice
    ON public.payment_transactions (merchant_invoice_number);

CREATE INDEX IF NOT EXISTS idx_payment_tx_order_id
    ON public.payment_transactions (order_id);

CREATE INDEX IF NOT EXISTS idx_payment_tx_status_created
    ON public.payment_transactions (payment_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_tx_env
    ON public.payment_transactions (environment);

-- 2. LINK EXISTING PAYMENTS & REFUNDS TABLES CLEANLY (NON-DESTRUCTIVE)
ALTER TABLE public.payments
    ADD COLUMN IF NOT EXISTS payment_provider VARCHAR(30),
    ADD COLUMN IF NOT EXISTS payment_id VARCHAR(120),
    ADD COLUMN IF NOT EXISTS merchant_invoice_number VARCHAR(120),
    ADD COLUMN IF NOT EXISTS environment VARCHAR(20) DEFAULT 'sandbox',
    ADD COLUMN IF NOT EXISTS refund_status VARCHAR(40) DEFAULT 'none';

CREATE INDEX IF NOT EXISTS idx_payments_payment_id
    ON public.payments (payment_id)
    WHERE payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_bkash_trx_id
    ON public.payments (payment_method, transaction_id)
    WHERE payment_method = 'bkash' AND transaction_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payments_merchant_invoice
    ON public.payments (merchant_invoice_number)
    WHERE merchant_invoice_number IS NOT NULL;

-- Backfill payment_provider safely without touching existing statuses or amounts
UPDATE public.payments
SET payment_provider = payment_method
WHERE payment_provider IS NULL AND payment_method IS NOT NULL;

-- 3. SERVER-ONLY ENCRYPTED GATEWAY SECRETS TABLE
-- NEVER exposed via anon or authenticated policies; exclusively service_role.
CREATE TABLE IF NOT EXISTS public.payment_gateway_secrets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    gateway_id VARCHAR(50) NOT NULL,
    environment VARCHAR(20) NOT NULL CHECK (environment IN ('sandbox', 'live')),
    encrypted_username TEXT,
    encrypted_password TEXT,
    encrypted_app_key TEXT,
    encrypted_app_secret TEXT,
    base_url VARCHAR(255),
    updated_by UUID REFERENCES public.admin_users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (gateway_id, environment)
);

-- 4. SERVER-ONLY SHARED TOKEN CACHE TABLE
-- Shared across Customer Website and Admin Panel; stores encrypted tokens keyed by env + credential fingerprint
CREATE TABLE IF NOT EXISTS public.bkash_token_cache (
    environment VARCHAR(20) PRIMARY KEY CHECK (environment IN ('sandbox', 'live')),
    credential_fingerprint VARCHAR(64) NOT NULL,
    encrypted_id_token TEXT NOT NULL,
    encrypted_refresh_token TEXT,
    token_type VARCHAR(30) DEFAULT 'Bearer',
    expires_at TIMESTAMPTZ NOT NULL,
    refresh_expires_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. SANITIZED API MONITORING LOGS TABLE
-- Stores non-secret API health, errors, latency, and bKash status codes for Admin console
CREATE TABLE IF NOT EXISTS public.bkash_api_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    environment VARCHAR(20) NOT NULL CHECK (environment IN ('sandbox', 'live')),
    operation VARCHAR(50) NOT NULL,
    order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
    payment_id VARCHAR(120),
    transaction_id VARCHAR(120),
    http_status INT,
    bkash_status_code VARCHAR(40),
    bkash_status_message TEXT,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    error_message TEXT,
    duration_ms INT,
    sanitized_request JSONB,
    sanitized_response JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bkash_api_logs_created
    ON public.bkash_api_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bkash_api_logs_success_created
    ON public.bkash_api_logs (success, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_bkash_api_logs_op_created
    ON public.bkash_api_logs (operation, created_at DESC);

-- 6. SEED BKASH PUBLIC GATEWAY METADATA & SCRUB ANY PLAINTEXT PASSWD IN GATEWAYS CONFIG
INSERT INTO public.payment_gateways_config (gateway_id, name, is_enabled, is_sandbox, config)
VALUES (
    'bkash',
    'bKash Tokenized Checkout',
    TRUE,
    TRUE,
    jsonb_build_object(
        'environment', 'sandbox',
        'api_version', 'v1.2.0-beta',
        'display_name', 'bKash',
        'last_auth_status', NULL,
        'last_auth_tested_at', NULL,
        'last_auth_error', NULL
    )
)
ON CONFLICT (gateway_id) DO NOTHING;

-- Disable legacy unused SSLCommerz placeholder and scrub plaintext store_passwd if present
UPDATE public.payment_gateways_config
SET is_enabled = FALSE,
    config = COALESCE(config, '{}'::jsonb) - 'store_passwd'
WHERE gateway_id = 'sslcommerz';

-- 7. HARDEN ROW LEVEL SECURITY (RLS) POLICIES ACROSS PAYMENT TABLES
ALTER TABLE public.payment_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_gateway_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bkash_token_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bkash_api_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refunds ENABLE ROW LEVEL SECURITY;

-- Secrets, token cache, and API logs: strictly service_role only (no client/public/authenticated access)
DROP POLICY IF EXISTS "Service role only payment_gateway_secrets" ON public.payment_gateway_secrets;
CREATE POLICY "Service role only payment_gateway_secrets"
    ON public.payment_gateway_secrets FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role only bkash_token_cache" ON public.bkash_token_cache;
CREATE POLICY "Service role only bkash_token_cache"
    ON public.bkash_token_cache FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Service role only bkash_api_logs" ON public.bkash_api_logs;
CREATE POLICY "Service role only bkash_api_logs"
    ON public.bkash_api_logs FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- payment_transactions: customers may only view their own order transactions; mutations strictly server/service_role
DROP POLICY IF EXISTS "Customers read own payment transactions" ON public.payment_transactions;
CREATE POLICY "Customers read own payment transactions"
    ON public.payment_transactions FOR SELECT
    USING (
        auth.role() = 'service_role'
        OR (
            auth.uid() IS NOT NULL
            AND EXISTS (
                SELECT 1
                FROM public.orders o
                WHERE o.id = payment_transactions.order_id
                  AND o.customer_id = auth.uid()
            )
        )
    );

DROP POLICY IF EXISTS "Service role manage payment_transactions" ON public.payment_transactions;
CREATE POLICY "Service role manage payment_transactions"
    ON public.payment_transactions FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- Tighten payments & refunds policies (remove permissive USING (true))
DROP POLICY IF EXISTS "Authenticated admin full access on payments" ON public.payments;
DROP POLICY IF EXISTS "Customers read own payments" ON public.payments;
DROP POLICY IF EXISTS "Service role manage payments" ON public.payments;

CREATE POLICY "Customers read own payments"
    ON public.payments FOR SELECT
    USING (
        auth.role() = 'service_role'
        OR (
            auth.uid() IS NOT NULL
            AND EXISTS (
                SELECT 1
                FROM public.orders o
                WHERE o.id = payments.order_id
                  AND o.customer_id = auth.uid()
            )
        )
    );

CREATE POLICY "Service role manage payments"
    ON public.payments FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "Authenticated admin full access on refunds" ON public.refunds;
DROP POLICY IF EXISTS "Customers read own refunds" ON public.refunds;
DROP POLICY IF EXISTS "Service role manage refunds" ON public.refunds;

CREATE POLICY "Customers read own refunds"
    ON public.refunds FOR SELECT
    USING (
        auth.role() = 'service_role'
        OR (
            auth.uid() IS NOT NULL
            AND EXISTS (
                SELECT 1
                FROM public.orders o
                WHERE o.id = refunds.order_id
                  AND o.customer_id = auth.uid()
            )
        )
    );

CREATE POLICY "Service role manage refunds"
    ON public.refunds FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- payment_gateways_config: readable by authenticated/service_role for non-secret checkout flags; mutations service_role only
DROP POLICY IF EXISTS "Admins full access payment_gateways_config" ON public.payment_gateways_config;
DROP POLICY IF EXISTS "Read gateway public metadata" ON public.payment_gateways_config;
DROP POLICY IF EXISTS "Service role manage payment_gateways_config" ON public.payment_gateways_config;

CREATE POLICY "Service role manage payment_gateways_config"
    ON public.payment_gateways_config FOR ALL
    USING (auth.role() = 'service_role')
    WITH CHECK (auth.role() = 'service_role');

-- 8. ATOMIC DATABASE RPC FUNCTIONS FOR IDEMPOTENT PAYMENT LIFECYCLE
CREATE OR REPLACE FUNCTION public.acquire_bkash_execution_lock(p_payment_id TEXT)
RETURNS TABLE (
    id UUID,
    order_id UUID,
    payment_id VARCHAR,
    merchant_invoice_number VARCHAR,
    amount DECIMAL,
    currency VARCHAR,
    payment_status VARCHAR,
    environment VARCHAR
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    RETURN QUERY
    UPDATE public.payment_transactions pt
    SET payment_status = 'executing',
        updated_at = NOW()
    WHERE pt.payment_provider = 'bkash'
      AND pt.payment_id = p_payment_id
      AND pt.payment_status IN ('initiated', 'pending_verification')
    RETURNING pt.id, pt.order_id, pt.payment_id, pt.merchant_invoice_number, pt.amount, pt.currency, pt.payment_status, pt.environment;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_bkash_payment(
    p_payment_id TEXT,
    p_trx_id TEXT,
    p_amount DECIMAL,
    p_currency TEXT,
    p_merchant_invoice_number TEXT,
    p_customer_msisdn TEXT,
    p_status_code TEXT,
    p_status_message TEXT,
    p_execute_time TEXT,
    p_raw_execute JSONB,
    p_raw_query JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tx RECORD;
    v_order RECORD;
    v_existing_pay RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_became_confirmed BOOLEAN := FALSE;
    v_payment_number VARCHAR(50);
    v_payment_row_id UUID;
BEGIN
    SELECT * INTO v_tx
    FROM public.payment_transactions
    WHERE payment_provider = 'bkash' AND payment_id = p_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Payment session not found');
    END IF;

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_tx.order_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Linked order not found');
    END IF;

    -- Idempotency: if already completed, return without duplicate writes
    IF v_tx.payment_status = 'completed' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'is_duplicate', TRUE,
            'order_id', v_order.id,
            'order_number', v_order.order_number,
            'customer_id', v_order.customer_id,
            'transaction_id', v_tx.transaction_id,
            'became_confirmed', FALSE
        );
    END IF;

    -- Validate immutable amount, currency, and invoice match
    IF v_tx.merchant_invoice_number <> p_merchant_invoice_number THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Merchant invoice mismatch');
    END IF;

    IF UPPER(COALESCE(p_currency, '')) <> UPPER(COALESCE(v_tx.currency, 'BDT')) THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Currency mismatch');
    END IF;

    IF ABS(COALESCE(p_amount, 0) - v_tx.amount) >= 0.01 OR ABS(v_tx.amount - v_order.net_order_total) >= 0.01 THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Amount mismatch against original order');
    END IF;

    -- 1. Update payment_transactions
    UPDATE public.payment_transactions
    SET payment_status = 'completed',
        transaction_id = p_trx_id,
        customer_msisdn = COALESCE(NULLIF(p_customer_msisdn, ''), customer_msisdn),
        status_code = p_status_code,
        status_message = p_status_message,
        gateway_execute_time = p_execute_time,
        raw_execute_response = COALESCE(p_raw_execute, raw_execute_response),
        raw_query_response = COALESCE(p_raw_query, raw_query_response),
        last_error_code = NULL,
        last_error_message = NULL,
        verified_at = v_now,
        updated_at = v_now
    WHERE id = v_tx.id;

    -- 2. Upsert/update matching payment row in public.payments
    SELECT * INTO v_existing_pay
    FROM public.payments
    WHERE order_id = v_order.id
      AND payment_method = 'bkash'
      AND (merchant_invoice_number = p_merchant_invoice_number OR payment_id = p_payment_id OR status = 'pending')
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.payments
        SET payment_provider = 'bkash',
            payment_id = p_payment_id,
            merchant_invoice_number = p_merchant_invoice_number,
            transaction_id = p_trx_id,
            gross_amount = v_order.net_order_total,
            currency = 'BDT',
            environment = v_tx.environment,
            status = 'paid',
            is_validated = TRUE,
            validated_at = v_now,
            verified_at = v_now,
            settlement_date = (v_now AT TIME ZONE 'Asia/Dhaka')::DATE,
            gateway_response = COALESCE(p_raw_query, p_raw_execute),
            error_reason = NULL,
            updated_at = v_now
        WHERE id = v_existing_pay.id
        RETURNING id INTO v_payment_row_id;
    ELSE
        v_payment_number := 'PAY-BKS-' || UPPER(SUBSTRING(REPLACE(uuid_generate_v4()::TEXT, '-', ''), 1, 8));
        INSERT INTO public.payments (
            payment_number, order_id, payment_method, payment_provider, payment_id,
            merchant_invoice_number, gross_amount, gateway_fee, transaction_id,
            currency, environment, gateway_response, status, is_validated,
            validated_at, verified_at, settlement_date, created_at, updated_at
        )
        VALUES (
            v_payment_number, v_order.id, 'bkash', 'bkash', p_payment_id,
            p_merchant_invoice_number, v_order.net_order_total, 0.00, p_trx_id,
            'BDT', v_tx.environment, COALESCE(p_raw_query, p_raw_execute), 'paid', TRUE,
            v_now, v_now, (v_now AT TIME ZONE 'Asia/Dhaka')::DATE, v_now, v_now
        )
        RETURNING id INTO v_payment_row_id;
    END IF;

    -- 3. Atomically update order status WITHOUT mutating net_order_total
    v_became_confirmed := (v_order.order_status = 'pending');

    UPDATE public.orders
    SET payment_method = 'bkash',
        payment_status = 'paid',
        order_status = CASE WHEN order_status = 'pending' THEN 'confirmed' ELSE order_status END,
        cod_amount_due = 0.00,
        updated_at = v_now
    WHERE id = v_order.id;

    -- 4. Insert status history only if transitioned to confirmed
    IF v_became_confirmed THEN
        INSERT INTO public.order_status_history (order_id, previous_status, new_status, comment, created_at)
        VALUES (
            v_order.id,
            v_order.order_status,
            'confirmed',
            'bKash payment verified (TrxID: ' || p_trx_id || ')',
            v_now
        );
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'is_duplicate', FALSE,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'customer_id', v_order.customer_id,
        'payment_row_id', v_payment_row_id,
        'transaction_id', p_trx_id,
        'became_confirmed', v_became_confirmed
    );
END;
$$;

CREATE OR REPLACE FUNCTION public.mark_bkash_payment_non_success(
    p_payment_id TEXT,
    p_tx_status TEXT,
    p_error_code TEXT,
    p_error_message TEXT,
    p_raw_response JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_tx RECORD;
    v_order RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_order_payment_status VARCHAR(30);
BEGIN
    SELECT * INTO v_tx
    FROM public.payment_transactions
    WHERE payment_provider = 'bkash' AND payment_id = p_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Payment session not found');
    END IF;

    SELECT * INTO v_order
    FROM public.orders
    WHERE id = v_tx.order_id
    FOR UPDATE;

    -- Never downgrade a completed payment
    IF v_tx.payment_status = 'completed' OR COALESCE(v_order.payment_status, '') = 'paid' THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'preserved_paid', TRUE,
            'order_id', v_order.id,
            'order_number', v_order.order_number,
            'transaction_id', v_tx.transaction_id
        );
    END IF;

    UPDATE public.payment_transactions
    SET payment_status = p_tx_status,
        last_error_code = p_error_code,
        last_error_message = p_error_message,
        raw_execute_response = CASE WHEN p_raw_response IS NOT NULL THEN COALESCE(raw_execute_response, p_raw_response) ELSE raw_execute_response END,
        updated_at = v_now
    WHERE id = v_tx.id;

    v_order_payment_status := CASE
        WHEN p_tx_status = 'pending_verification' THEN 'pending'
        WHEN p_tx_status = 'cancelled' THEN 'cancelled'
        ELSE 'failed'
    END;

    UPDATE public.payments
    SET status = CASE WHEN p_tx_status = 'pending_verification' THEN 'pending' ELSE 'failed' END,
        error_reason = p_error_message,
        gateway_response = COALESCE(p_raw_response, gateway_response),
        updated_at = v_now
    WHERE order_id = v_tx.order_id
      AND payment_method = 'bkash'
      AND status <> 'paid'
      AND (merchant_invoice_number = v_tx.merchant_invoice_number OR payment_id = p_payment_id);

    UPDATE public.orders
    SET payment_status = v_order_payment_status,
        updated_at = v_now
    WHERE id = v_tx.order_id
      AND payment_status <> 'paid';

    RETURN jsonb_build_object(
        'success', TRUE,
        'preserved_paid', FALSE,
        'order_id', v_order.id,
        'order_number', v_order.order_number,
        'payment_status', p_tx_status
    );
END;
$$;

-- Restrict SECURITY DEFINER payment lifecycle RPCs strictly to service_role
REVOKE ALL ON FUNCTION public.acquire_bkash_execution_lock(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_bkash_execution_lock(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.complete_bkash_payment(TEXT, TEXT, DECIMAL, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_bkash_payment(TEXT, TEXT, DECIMAL, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.mark_bkash_payment_non_success(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_bkash_payment_non_success(TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;

