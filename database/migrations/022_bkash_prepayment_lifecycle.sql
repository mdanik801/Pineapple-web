-- ============================================================================
-- PINEAPPLE E-COMMERCE - BKASH PRE-PAYMENT SESSION LIFECYCLE MIGRATION (022)
-- Forward-only, backward-compatible migration for shared Supabase PostgreSQL
-- Prevents creating unpaid orders before verified bKash payment settlement,
-- adds atomic order creation + single inventory deduction on confirmed payment,
-- and supports pre-order payment attempt tracking & expiry.
-- ============================================================================

-- 1. EXTEND payment_transactions FOR PRE-ORDER PAYMENT ATTEMPTS
ALTER TABLE public.payment_transactions
    ALTER COLUMN order_id DROP NOT NULL;

ALTER TABLE public.payment_transactions
    ADD COLUMN IF NOT EXISTS attempt_token VARCHAR(80),
    ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS checkout_payload JSONB,
    ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ DEFAULT (NOW() + INTERVAL '30 minutes');

UPDATE public.payment_transactions
SET expires_at = created_at + INTERVAL '30 minutes'
WHERE expires_at IS NULL
  AND payment_status IN ('initiated', 'executing', 'pending_verification');

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_tx_attempt_token
    ON public.payment_transactions (attempt_token)
    WHERE attempt_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_tx_status_expires
    ON public.payment_transactions (payment_provider, payment_status, expires_at);

CREATE INDEX IF NOT EXISTS idx_payment_tx_customer_id
    ON public.payment_transactions (customer_id)
    WHERE customer_id IS NOT NULL;

-- 2. UPDATE EXECUTION LOCK RPC (SUPPORTS NULL order_id & RECOVERY FROM EXPIRED IF GATEWAY PAID)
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
SET search_path = public, extensions
AS $$
BEGIN
    RETURN QUERY
    UPDATE public.payment_transactions pt
    SET payment_status = 'executing',
        updated_at = NOW()
    WHERE pt.payment_provider = 'bkash'
      AND pt.payment_id = p_payment_id
      AND pt.payment_status IN ('initiated', 'pending_verification', 'expired')
    RETURNING pt.id, pt.order_id, pt.payment_id, pt.merchant_invoice_number, pt.amount, pt.currency, pt.payment_status, pt.environment;
END;
$$;

-- 3. ATOMIC COMPLETION RPC:
-- Validates immutable amount/currency/invoice, atomically creates order + order_items
-- (or confirms legacy order), deducts inventory ONCE with ledger entry, inserts ONE
-- verified payment record, and links payment_transactions -> orders.id idempotently.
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
SET search_path = public, extensions
AS $$
DECLARE
    v_tx RECORD;
    v_order RECORD;
    v_existing_pay RECORD;
    v_now TIMESTAMPTZ := NOW();
    v_became_confirmed BOOLEAN := FALSE;
    v_order_created BOOLEAN := FALSE;
    v_payment_number VARCHAR(50);
    v_payment_row_id UUID;
    v_order_id UUID;
    v_order_number VARCHAR(60);
    v_payload JSONB;
    v_item JSONB;
    v_oi RECORD;
    v_prod_id UUID;
    v_var_id UUID;
    v_qty INT;
    v_inv RECORD;
    v_inv_found BOOLEAN := FALSE;
    v_prev_stock INT;
    v_new_stock INT;
    v_deduct_exists BOOLEAN;
    v_attempt INT;
    v_candidate_num VARCHAR(60);
BEGIN
    SELECT * INTO v_tx
    FROM public.payment_transactions
    WHERE payment_provider = 'bkash' AND payment_id = p_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Payment session not found');
    END IF;

    -- Idempotency: if already completed and linked to an order, return existing order without duplicates
    IF v_tx.payment_status IN ('completed', 'partially_refunded', 'refunded') AND v_tx.order_id IS NOT NULL THEN
        SELECT * INTO v_order FROM public.orders WHERE id = v_tx.order_id;
        RETURN jsonb_build_object(
            'success', TRUE,
            'is_duplicate', TRUE,
            'order_id', v_order.id,
            'order_number', v_order.order_number,
            'customer_id', v_order.customer_id,
            'transaction_id', v_tx.transaction_id,
            'became_confirmed', FALSE,
            'order_created', FALSE
        );
    END IF;

    -- Validate immutable amount, currency, and invoice match
    IF v_tx.merchant_invoice_number <> p_merchant_invoice_number THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Merchant invoice mismatch');
    END IF;

    IF UPPER(COALESCE(p_currency, '')) <> UPPER(COALESCE(v_tx.currency, 'BDT')) THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Currency mismatch');
    END IF;

    IF ABS(COALESCE(p_amount, 0) - v_tx.amount) >= 0.01 THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Paid amount does not match payment session amount');
    END IF;

    -- Resolve existing order OR atomically create new confirmed order from checkout_payload
    IF v_tx.order_id IS NOT NULL THEN
        SELECT * INTO v_order
        FROM public.orders
        WHERE id = v_tx.order_id
        FOR UPDATE;

        IF NOT FOUND THEN
            RETURN jsonb_build_object('success', FALSE, 'error', 'Linked order not found');
        END IF;

        IF ABS(v_tx.amount - v_order.net_order_total) >= 0.01 THEN
            RETURN jsonb_build_object('success', FALSE, 'error', 'Amount mismatch against original order');
        END IF;

        v_order_id := v_order.id;
        v_order_number := v_order.order_number;
        v_became_confirmed := (v_order.order_status = 'pending');

        UPDATE public.orders
        SET payment_method = 'bkash',
            payment_status = 'paid',
            order_status = CASE WHEN order_status = 'pending' THEN 'confirmed' ELSE order_status END,
            cod_amount_due = 0.00,
            updated_at = v_now
        WHERE id = v_order_id
        RETURNING * INTO v_order;

        IF v_became_confirmed THEN
            INSERT INTO public.order_status_history (order_id, previous_status, new_status, comment, created_at)
            VALUES (
                v_order_id,
                'pending',
                'confirmed',
                'bKash payment verified (TrxID: ' || p_trx_id || ')',
                v_now
            );
        END IF;
    ELSE
        v_payload := v_tx.checkout_payload;
        IF v_payload IS NULL OR jsonb_typeof(v_payload->'items') <> 'array' THEN
            RETURN jsonb_build_object('success', FALSE, 'error', 'Checkout payload missing for pre-payment session');
        END IF;

        IF ABS(COALESCE((v_payload->>'total')::DECIMAL, -1) - v_tx.amount) >= 0.01 THEN
            RETURN jsonb_build_object('success', FALSE, 'error', 'Checkout payload total mismatch');
        END IF;

        -- Generate unique PA-XXXXXX order number safely under concurrency
        FOR v_attempt IN 1..15 LOOP
            v_candidate_num := 'PA-' || LPAD((FLOOR(RANDOM() * 900000)::INT + 100000)::TEXT, 6, '0');
            BEGIN
                INSERT INTO public.orders (
                    order_number,
                    customer_id,
                    customer_name,
                    customer_phone,
                    customer_email,
                    shipping_address,
                    shipping_city,
                    shipping_zone,
                    gross_sales,
                    product_discount,
                    coupon_discount,
                    order_discount,
                    shipping_charge,
                    tax_amount,
                    net_order_total,
                    cogs_amount,
                    payment_method,
                    payment_status,
                    order_status,
                    cod_charge,
                    cod_amount_due,
                    cod_collection_status,
                    cod_collected_amount,
                    cod_remitted_amount,
                    order_notes,
                    created_at,
                    updated_at
                )
                VALUES (
                    v_candidate_num,
                    v_tx.customer_id,
                    COALESCE(NULLIF(v_payload->>'name', ''), 'Customer'),
                    COALESCE(NULLIF(v_payload->>'phone', ''), ''),
                    NULLIF(v_payload->>'email', ''),
                    COALESCE(NULLIF(v_payload->>'address', ''), ''),
                    NULLIF(v_payload->>'city', ''),
                    NULLIF(v_payload->>'zone', ''),
                    COALESCE((v_payload->>'subtotal')::DECIMAL, v_tx.amount),
                    0.00,
                    0.00,
                    0.00,
                    COALESCE((v_payload->>'shipping')::DECIMAL, 0.00),
                    0.00,
                    v_tx.amount,
                    COALESCE((v_payload->>'cogs')::DECIMAL, 0.00),
                    'bkash',
                    'paid',
                    'confirmed',
                    0.00,
                    0.00,
                    NULL,
                    0.00,
                    0.00,
                    NULLIF(v_payload->>'notes', ''),
                    v_now,
                    v_now
                )
                RETURNING * INTO v_order;

                v_order_id := v_order.id;
                v_order_number := v_order.order_number;
                v_order_created := TRUE;
                v_became_confirmed := TRUE;
                EXIT;
            EXCEPTION WHEN unique_violation THEN
                IF v_attempt = 15 THEN
                    RAISE;
                END IF;
            END;
        END LOOP;

        -- Insert validated order line items
        FOR v_item IN SELECT * FROM jsonb_array_elements(v_payload->'items') LOOP
            INSERT INTO public.order_items (
                order_id,
                product_id,
                variant_id,
                product_name,
                variant_title,
                sku,
                quantity,
                unit_price,
                unit_cost,
                allocated_discount,
                line_subtotal,
                line_net_revenue,
                line_cogs,
                created_at
            )
            VALUES (
                v_order_id,
                (v_item->>'product_id')::UUID,
                NULLIF(v_item->>'variant_id', '')::UUID,
                COALESCE(v_item->>'product_name', 'Product'),
                NULLIF(v_item->>'variant_title', ''),
                COALESCE(v_item->>'sku', 'SKU'),
                GREATEST(1, COALESCE((v_item->>'quantity')::INT, 1)),
                COALESCE((v_item->>'unit_price')::DECIMAL, 0),
                COALESCE((v_item->>'unit_cost')::DECIMAL, 0),
                0.00,
                COALESCE((v_item->>'line_subtotal')::DECIMAL, 0),
                COALESCE((v_item->>'line_subtotal')::DECIMAL, 0),
                COALESCE((v_item->>'line_cogs')::DECIMAL, 0),
                v_now
            );
        END LOOP;

        INSERT INTO public.order_status_history (order_id, previous_status, new_status, comment, created_at)
        VALUES (
            v_order_id,
            NULL,
            'confirmed',
            'Order confirmed after verified bKash payment (TrxID: ' || p_trx_id || ')',
            v_now
        );
    END IF;

    -- Deduct physical inventory ONCE per confirmed paid order (guarded by inventory_transactions)
    SELECT EXISTS (
        SELECT 1
        FROM public.inventory_transactions it
        WHERE it.reference_type = 'order'
          AND it.reference_id = v_order_number
          AND it.transaction_type = 'sale_deducted'
    ) INTO v_deduct_exists;

    IF NOT v_deduct_exists THEN
        FOR v_oi IN
            SELECT product_id, variant_id, quantity, unit_cost, product_name, sku
            FROM public.order_items
            WHERE order_id = v_order_id
        LOOP
            v_prod_id := v_oi.product_id;
            v_var_id := v_oi.variant_id;
            v_qty := GREATEST(0, COALESCE(v_oi.quantity, 0));

            IF v_qty > 0 THEN
                v_inv_found := FALSE;
                IF v_var_id IS NOT NULL THEN
                    SELECT * INTO v_inv
                    FROM public.inventory
                    WHERE product_id = v_prod_id AND variant_id = v_var_id
                    FOR UPDATE;
                    v_inv_found := FOUND;
                END IF;

                IF NOT v_inv_found THEN
                    SELECT * INTO v_inv
                    FROM public.inventory
                    WHERE product_id = v_prod_id AND variant_id IS NULL
                    FOR UPDATE;
                    v_inv_found := FOUND;
                END IF;

                IF NOT v_inv_found THEN
                    SELECT * INTO v_inv
                    FROM public.inventory
                    WHERE product_id = v_prod_id
                    ORDER BY updated_at DESC
                    LIMIT 1
                    FOR UPDATE;
                    v_inv_found := FOUND;
                END IF;

                IF v_inv_found THEN
                    v_prev_stock := COALESCE(v_inv.current_stock, 0);
                    v_new_stock := GREATEST(0, v_prev_stock - v_qty);

                    UPDATE public.inventory
                    SET current_stock = v_new_stock,
                        updated_at = v_now
                    WHERE id = v_inv.id;

                    INSERT INTO public.inventory_transactions (
                        product_id,
                        variant_id,
                        transaction_type,
                        quantity_change,
                        previous_stock,
                        new_stock,
                        unit_cost,
                        reference_type,
                        reference_id,
                        reason,
                        product_name_snapshot,
                        variant_sku_snapshot,
                        created_at
                    )
                    VALUES (
                        v_prod_id,
                        v_var_id,
                        'sale_deducted',
                        -v_qty,
                        v_prev_stock,
                        v_new_stock,
                        COALESCE(v_oi.unit_cost, 0),
                        'order',
                        v_order_number,
                        'bKash verified payment inventory deduction (TrxID: ' || p_trx_id || ')',
                        v_oi.product_name,
                        v_oi.sku,
                        v_now
                    );
                END IF;
            END IF;
        END LOOP;
    END IF;

    -- Link & complete payment_transactions row
    UPDATE public.payment_transactions
    SET order_id = v_order_id,
        payment_status = 'completed',
        transaction_id = p_trx_id,
        customer_msisdn = COALESCE(NULLIF(p_customer_msisdn, ''), customer_msisdn),
        status_code = p_status_code,
        status_message = p_status_message,
        gateway_execute_time = p_execute_time,
        raw_execute_response = COALESCE(p_raw_execute, raw_execute_response),
        raw_query_response = COALESCE(p_raw_query, raw_query_response),
        last_error_code = NULL,
        last_error_message = NULL,
        expires_at = NULL,
        verified_at = v_now,
        updated_at = v_now
    WHERE id = v_tx.id;

    -- Upsert exactly ONE verified payment record in public.payments
    SELECT * INTO v_existing_pay
    FROM public.payments
    WHERE payment_method = 'bkash'
      AND (transaction_id = p_trx_id OR payment_id = p_payment_id OR (order_id = v_order_id AND merchant_invoice_number = p_merchant_invoice_number))
    ORDER BY created_at DESC
    LIMIT 1;

    IF FOUND THEN
        UPDATE public.payments
        SET order_id = v_order_id,
            payment_provider = 'bkash',
            payment_id = p_payment_id,
            merchant_invoice_number = p_merchant_invoice_number,
            transaction_id = p_trx_id,
            gross_amount = v_tx.amount,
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
        v_payment_number := 'PAY-BKS-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::TEXT, '-', ''), 1, 8));
        INSERT INTO public.payments (
            payment_number, order_id, payment_method, payment_provider, payment_id,
            merchant_invoice_number, gross_amount, gateway_fee, transaction_id,
            currency, environment, gateway_response, status, is_validated,
            validated_at, verified_at, settlement_date, created_at, updated_at
        )
        VALUES (
            v_payment_number, v_order_id, 'bkash', 'bkash', p_payment_id,
            p_merchant_invoice_number, v_tx.amount, 0.00, p_trx_id,
            'BDT', v_tx.environment, COALESCE(p_raw_query, p_raw_execute), 'paid', TRUE,
            v_now, v_now, (v_now AT TIME ZONE 'Asia/Dhaka')::DATE, v_now, v_now
        )
        RETURNING id INTO v_payment_row_id;
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'is_duplicate', FALSE,
        'order_id', v_order_id,
        'order_number', v_order_number,
        'customer_id', v_order.customer_id,
        'payment_row_id', v_payment_row_id,
        'transaction_id', p_trx_id,
        'became_confirmed', v_became_confirmed,
        'order_created', v_order_created
    );
END;
$$;

-- 4. UPDATE NON-SUCCESS RPC FOR NULLABLE order_id (NEVER CREATES ORDER OR TOUCHES INVENTORY)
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
SET search_path = public, extensions
AS $$
DECLARE
    v_tx RECORD;
    v_has_order BOOLEAN := FALSE;
    v_now TIMESTAMPTZ := NOW();
    v_existing_order_pay_status VARCHAR(30) := '';
    v_order_payment_status VARCHAR(30);
    v_order_number VARCHAR(60) := NULL;
BEGIN
    SELECT * INTO v_tx
    FROM public.payment_transactions
    WHERE payment_provider = 'bkash' AND payment_id = p_payment_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN jsonb_build_object('success', FALSE, 'error', 'Payment session not found');
    END IF;

    IF v_tx.order_id IS NOT NULL THEN
        SELECT order_number, COALESCE(payment_status, '')
        INTO v_order_number, v_existing_order_pay_status
        FROM public.orders
        WHERE id = v_tx.order_id
        FOR UPDATE;

        IF FOUND THEN
            v_has_order := TRUE;
        END IF;
    END IF;

    -- Never downgrade a paid or refunded payment
    IF v_tx.payment_status IN ('completed', 'partially_refunded', 'refunded')
       OR (v_has_order AND v_existing_order_pay_status IN ('paid', 'partially_refunded', 'refunded')) THEN
        RETURN jsonb_build_object(
            'success', TRUE,
            'preserved_paid', TRUE,
            'order_id', v_tx.order_id,
            'order_number', v_order_number,
            'attempt_token', v_tx.attempt_token,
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

    -- Only sync legacy orders/payments if an order row already existed before this session
    IF v_tx.order_id IS NOT NULL AND v_has_order THEN
        v_order_payment_status := CASE
            WHEN p_tx_status = 'pending_verification' THEN 'pending'
            WHEN p_tx_status = 'cancelled' THEN 'cancelled'
            WHEN p_tx_status = 'expired' THEN 'expired'
            ELSE 'failed'
        END;

        UPDATE public.payments
        SET status = CASE WHEN p_tx_status = 'pending_verification' THEN 'pending' ELSE 'failed' END,
            error_reason = p_error_message,
            gateway_response = COALESCE(p_raw_response, gateway_response),
            updated_at = v_now
        WHERE order_id = v_tx.order_id
          AND payment_method = 'bkash'
          AND status NOT IN ('paid', 'partially_refunded', 'refunded')
          AND (merchant_invoice_number = v_tx.merchant_invoice_number OR payment_id = p_payment_id);

        UPDATE public.orders
        SET payment_status = v_order_payment_status,
            updated_at = v_now
        WHERE id = v_tx.order_id
          AND payment_status NOT IN ('paid', 'partially_refunded', 'refunded');
    END IF;

    RETURN jsonb_build_object(
        'success', TRUE,
        'preserved_paid', FALSE,
        'order_id', v_tx.order_id,
        'order_number', v_order_number,
        'attempt_token', v_tx.attempt_token,
        'payment_status', p_tx_status
    );
END;
$$;

-- Re-assert strict service_role permissions
REVOKE ALL ON FUNCTION public.acquire_bkash_execution_lock(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.acquire_bkash_execution_lock(TEXT) TO service_role;

REVOKE ALL ON FUNCTION public.complete_bkash_payment(TEXT, TEXT, DECIMAL, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_bkash_payment(TEXT, TEXT, DECIMAL, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, JSONB) TO service_role;

REVOKE ALL ON FUNCTION public.mark_bkash_payment_non_success(TEXT, TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_bkash_payment_non_success(TEXT, TEXT, TEXT, TEXT, JSONB) TO service_role;
