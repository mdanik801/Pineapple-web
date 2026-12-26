import "server-only";
import { randomBytes, randomInt } from "node:crypto";
import { db } from "./supabase";
import { createCustomer, linkGuestOrders, recalculateCustomerStats } from "./customers";
import {
  createBkashPayment,
  executeBkashPayment,
  getPublicPaymentMethodsState,
  queryBkashPayment,
  searchBkashTransaction,
} from "./bkash";
import {
  revalidateStoredBkashItems,
  type ValidatedCheckoutData,
  type ValidatedCheckoutLine,
} from "./order-create";

const SESSION_TTL_MS = 30 * 60 * 1000;

export type BkashFlowOutcome =
  | {
      outcome: "completed";
      orderId: string;
      orderNumber: string;
      trxID: string;
      attemptToken: string | null;
      createdCustomerId?: string | null;
      isDuplicate?: boolean;
    }
  | {
      outcome: "pending";
      orderNumber: string | null;
      attemptToken: string | null;
      paymentID: string;
      reason?: string;
    }
  | {
      outcome: "cancelled";
      orderNumber: string | null;
      attemptToken: string | null;
      paymentID: string;
      reason: string;
    }
  | {
      outcome: "expired";
      orderNumber: string | null;
      attemptToken: string | null;
      paymentID: string;
      reason: string;
    }
  | {
      outcome: "failed";
      orderNumber: string | null;
      attemptToken: string | null;
      paymentID: string | null;
      code?: string | null;
      reason: string;
    };

type StoredCheckoutPayload = {
  name: string;
  phone: string;
  email: string | null;
  address: string;
  city: string;
  zone: string;
  notes: string | null;
  subtotal: number;
  cogs: number;
  shipping: number;
  total: number;
  items: ValidatedCheckoutLine[];
  saveAddress?: boolean;
  createAccount?: boolean;
  passwordHash?: string | null;
};

function generateAttemptToken(): string {
  return `BKA-${randomBytes(8).toString("hex").toUpperCase()}`;
}

function generateMerchantInvoice(prefix = "PINV"): string {
  const randNum = randomInt(100000, 999999);
  const randHex = randomBytes(2).toString("hex").toUpperCase();
  return `${prefix}-${randNum}-${randHex}`;
}

/**
 * Transitions abandoned 'initiated' attempts past their expires_at window to 'expired'.
 * Never expires a payment that is completed or has an associated order settlement.
 */
export async function expireStaleBkashAttempts() {
  const nowIso = new Date().toISOString();
  await db
    .from("payment_transactions")
    .update({
      payment_status: "expired",
      last_error_code: "SESSION_EXPIRED",
      last_error_message: "bKash checkout session expired without completion.",
      updated_at: nowIso,
    })
    .eq("payment_provider", "bkash")
    .eq("payment_status", "initiated")
    .is("order_id", null)
    .lt("expires_at", nowIso);
}

/**
 * Pre-payment bKash session initiation:
 * Validates checkout data, creates bKash gateway session, and persists ONLY
 * a payment_transactions attempt row with checkout_payload.
 * Does NOT create an order row or deduct inventory before verified payment success.
 */
export async function initiateBkashSessionFromCheckout(params: {
  checkout: ValidatedCheckoutData;
  origin: string;
}): Promise<
  | {
      success: true;
      bkashURL: string;
      paymentID: string;
      attemptToken: string;
      merchantInvoiceNumber: string;
      amount: number;
    }
  | { success: false; status?: number; error: string }
> {
  const { checkout, origin } = params;
  const payConfig = await getPublicPaymentMethodsState();
  if (!payConfig.bkashEnabled) {
    return { success: false, status: 403, error: "bKash payment is currently unavailable." };
  }

  const attemptToken = generateAttemptToken();
  const merchantInvoiceNumber = generateMerchantInvoice("PINV");
  const callbackURL = `${origin.replace(/\/+$/, "")}/api/payment/bkash/callback`;

  const created = await createBkashPayment({
    amount: checkout.total,
    merchantInvoiceNumber,
    callbackURL,
    payerReference: attemptToken,
    orderId: null,
  });

  if (!created.success) {
    return {
      success: false,
      status: created.statusCode === "GATEWAY_DISABLED" ? 403 : 502,
      error: created.error,
    };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  const payload: StoredCheckoutPayload = {
    name: checkout.name,
    phone: checkout.phone,
    email: checkout.email,
    address: checkout.address,
    city: checkout.city,
    zone: checkout.zoneName,
    notes: checkout.notes,
    subtotal: checkout.subtotal,
    cogs: checkout.cogs,
    shipping: checkout.shipping,
    total: checkout.total,
    items: checkout.lines,
    saveAddress: checkout.saveAddress,
    createAccount: checkout.createAccount,
    passwordHash: checkout.passwordHash,
  };

  const { error: txErr } = await db.from("payment_transactions").insert({
    order_id: null,
    attempt_token: attemptToken,
    customer_id: checkout.customerId,
    checkout_payload: payload,
    payment_provider: "bkash",
    payment_id: created.paymentID,
    merchant_invoice_number: merchantInvoiceNumber,
    amount: Number(checkout.total.toFixed(2)),
    currency: "BDT",
    payment_status: "initiated",
    environment: created.environment,
    payer_reference: attemptToken,
    bkash_url: created.bkashURL,
    status_code: created.statusCode,
    status_message: created.statusMessage,
    raw_create_response: created.rawResponse,
    expires_at: expiresAtIso,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (txErr) {
    return { success: false, error: "Could not save bKash payment session. Please try again." };
  }

  return {
    success: true,
    bkashURL: created.bkashURL,
    paymentID: created.paymentID,
    attemptToken,
    merchantInvoiceNumber,
    amount: checkout.total,
  };
}

/**
 * Legacy helper for pre-existing unpaid orders (e.g. legacy pending orders created before this refactor).
 */
export async function initiateBkashSessionForLegacyOrder(params: {
  orderId: string;
  orderNumber: string;
  amount: number;
  origin: string;
}): Promise<{ success: true; bkashURL: string; paymentID: string; merchantInvoiceNumber: string; attemptToken: string } | { success: false; status?: number; error: string }> {
  const payConfig = await getPublicPaymentMethodsState();
  if (!payConfig.bkashEnabled) {
    return { success: false, status: 403, error: "bKash payment is currently unavailable." };
  }

  const attemptToken = generateAttemptToken();
  const merchantInvoiceNumber = generateMerchantInvoice(params.orderNumber);
  const callbackURL = `${params.origin.replace(/\/+$/, "")}/api/payment/bkash/callback`;

  const created = await createBkashPayment({
    amount: params.amount,
    merchantInvoiceNumber,
    callbackURL,
    payerReference: params.orderNumber,
    orderId: params.orderId,
  });

  if (!created.success) {
    return {
      success: false,
      status: created.statusCode === "GATEWAY_DISABLED" ? 403 : 502,
      error: created.error,
    };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  const { error: txErr } = await db.from("payment_transactions").insert({
    order_id: params.orderId,
    attempt_token: attemptToken,
    payment_provider: "bkash",
    payment_id: created.paymentID,
    merchant_invoice_number: merchantInvoiceNumber,
    amount: Number(params.amount.toFixed(2)),
    currency: "BDT",
    payment_status: "initiated",
    environment: created.environment,
    payer_reference: params.orderNumber,
    bkash_url: created.bkashURL,
    status_code: created.statusCode,
    status_message: created.statusMessage,
    raw_create_response: created.rawResponse,
    expires_at: expiresAtIso,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (txErr) {
    return { success: false, error: "Could not save bKash payment session. Please try again." };
  }

  return {
    success: true,
    bkashURL: created.bkashURL,
    paymentID: created.paymentID,
    merchantInvoiceNumber,
    attemptToken,
  };
}

/**
 * Retry a non-completed payment attempt securely without creating duplicate orders.
 */
export async function retryBkashAttemptSession(params: {
  tx: Record<string, unknown>;
  origin: string;
}): Promise<
  | {
      success: true;
      bkashURL: string;
      paymentID: string;
      attemptToken: string;
      orderNumber: string | null;
    }
  | { success: false; status: number; error: string }
> {
  const { tx, origin } = params;
  const payConfig = await getPublicPaymentMethodsState();
  if (!payConfig.bkashEnabled) {
    return { success: false, status: 403, error: "bKash payment is currently unavailable." };
  }

  const curStatus = String(tx.payment_status || "").toLowerCase();
  if (["completed", "partially_refunded", "refunded"].includes(curStatus)) {
    return { success: false, status: 409, error: "Payment for this checkout is already completed." };
  }

  // Handle legacy pre-refactor orders if order_id already exists
  if (tx.order_id) {
    const { data: order } = await db
      .from("orders")
      .select("id,order_number,net_order_total,payment_status,order_status")
      .eq("id", String(tx.order_id))
      .maybeSingle();

    if (!order) {
      return { success: false, status: 404, error: "Order not found." };
    }
    if (["paid", "partially_refunded", "refunded"].includes(String(order.payment_status || "").toLowerCase())) {
      return { success: false, status: 409, error: "This order has already been paid." };
    }
    if (["cancelled", "returned", "refunded", "delivered"].includes(String(order.order_status || "").toLowerCase())) {
      return { success: false, status: 400, error: "This order is closed and cannot accept payment." };
    }

    const legacyInit = await initiateBkashSessionForLegacyOrder({
      orderId: order.id,
      orderNumber: order.order_number,
      amount: Number(order.net_order_total),
      origin,
    });
    if (!legacyInit.success) {
      return { success: false, status: legacyInit.status || 502, error: legacyInit.error };
    }
    return {
      success: true,
      bkashURL: legacyInit.bkashURL,
      paymentID: legacyInit.paymentID,
      attemptToken: legacyInit.attemptToken,
      orderNumber: order.order_number,
    };
  }

  // Pre-order session retry: re-validate stored items & live stock before opening new bKash URL
  const payload = tx.checkout_payload as StoredCheckoutPayload | null;
  if (!payload || !Array.isArray(payload.items) || !(Number(payload.total) > 0)) {
    return {
      success: false,
      status: 400,
      error: "This payment attempt has no stored checkout details. Please return to checkout.",
    };
  }

  const stockCheck = await revalidateStoredBkashItems(payload.items);
  if (!stockCheck.ok) {
    return { success: false, status: 400, error: stockCheck.error };
  }

  const newAttemptToken = generateAttemptToken();
  const merchantInvoiceNumber = generateMerchantInvoice("PINV");
  const callbackURL = `${origin.replace(/\/+$/, "")}/api/payment/bkash/callback`;
  const amount = Number(Number(payload.total).toFixed(2));

  const created = await createBkashPayment({
    amount,
    merchantInvoiceNumber,
    callbackURL,
    payerReference: newAttemptToken,
    orderId: null,
  });

  if (!created.success) {
    return { success: false, status: 502, error: created.error };
  }

  const now = new Date();
  const nowIso = now.toISOString();
  const expiresAtIso = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  // Supersede prior initiated / pending_verification session cleanly so abandoned sessions do not hang open
  if (["initiated", "pending_verification"].includes(curStatus) && tx.id) {
    await db
      .from("payment_transactions")
      .update({
        payment_status: "expired",
        last_error_code: "SUPERSEDED_BY_RETRY",
        last_error_message: "Superseded when customer started a retry payment attempt.",
        updated_at: nowIso,
      })
      .eq("id", String(tx.id));
  }

  const { error: insErr } = await db.from("payment_transactions").insert({
    order_id: null,
    attempt_token: newAttemptToken,
    customer_id: tx.customer_id ? String(tx.customer_id) : null,
    checkout_payload: payload,
    payment_provider: "bkash",
    payment_id: created.paymentID,
    merchant_invoice_number: merchantInvoiceNumber,
    amount,
    currency: "BDT",
    payment_status: "initiated",
    environment: created.environment,
    payer_reference: newAttemptToken,
    bkash_url: created.bkashURL,
    status_code: created.statusCode,
    status_message: created.statusMessage,
    raw_create_response: created.rawResponse,
    expires_at: expiresAtIso,
    created_at: nowIso,
    updated_at: nowIso,
  });

  if (insErr) {
    return { success: false, status: 500, error: "Could not initialize retry session." };
  }

  return {
    success: true,
    bkashURL: created.bkashURL,
    paymentID: created.paymentID,
    attemptToken: newAttemptToken,
    orderNumber: null,
  };
}

function resolveFriendlyFailureMessage(statusCode?: string | null, statusMessage?: string | null): string {
  const code = String(statusCode || "");
  if (code === "2023") return "Insufficient balance in your bKash wallet.";
  if (code === "2029") return "Duplicate transaction detected.";
  if (code === "2056" || code === "2062") return "bKash payment authorization could not be completed.";
  if (code === "2033") return "Transaction could not be verified with bKash.";
  return statusMessage || "Payment could not be completed. No funds were captured.";
}

async function applyPostOrderCustomerEffects(params: {
  orderId: string;
  orderNumber: string;
  existingCustomerId: string | null;
  payload: StoredCheckoutPayload | null;
  orderCreated: boolean;
}): Promise<string | null> {
  const { orderId, existingCustomerId, payload, orderCreated } = params;
  if (!payload) return existingCustomerId;

  let effectiveCustomerId = existingCustomerId;

  try {
    if (!effectiveCustomerId && payload.createAccount && payload.passwordHash) {
      const [first, ...rest] = (payload.name || "Customer").split(/\s+/);
      const custRes = await createCustomer({
        first_name: first,
        last_name: rest.join(" "),
        email: payload.email ?? "",
        phone: payload.phone,
        passwordHash: payload.passwordHash,
      });
      if ("id" in custRes) {
        effectiveCustomerId = custRes.id;
        await Promise.all([
          db.from("orders").update({ customer_id: effectiveCustomerId }).eq("id", orderId),
          db.from("payment_transactions").update({ customer_id: effectiveCustomerId }).eq("order_id", orderId),
        ]);
      }
    }

    if (effectiveCustomerId) {
      if (payload.phone) {
        await linkGuestOrders(effectiveCustomerId, payload.phone);
      } else {
        await recalculateCustomerStats(effectiveCustomerId);
      }

      if (orderCreated && payload.saveAddress) {
        const { count } = await db
          .from("customer_addresses")
          .select("id", { count: "exact", head: true })
          .eq("customer_id", effectiveCustomerId);
        await db.from("customer_addresses").insert({
          customer_id: effectiveCustomerId,
          address_type: "home",
          recipient_name: payload.name,
          phone: payload.phone,
          address_line: payload.address,
          city: payload.city,
          zone: payload.zone,
          is_default: (count ?? 0) === 0,
        });
      }
    }
  } catch (err) {
    console.warn("[bkash-flow] Non-blocking post-order customer sync warning:", (err as Error)?.message);
  }

  return effectiveCustomerId;
}

export async function verifyAndFinalizeBkashPayment(
  paymentID: string,
  opts: { allowQueryOnly?: boolean } = {}
): Promise<BkashFlowOutcome> {
  const cleanId = paymentID.trim();
  if (!cleanId) {
    return { outcome: "failed", orderNumber: null, attemptToken: null, paymentID: null, reason: "Missing payment identifier." };
  }

  const { data: tx } = await db
    .from("payment_transactions")
    .select("*")
    .eq("payment_provider", "bkash")
    .eq("payment_id", cleanId)
    .maybeSingle();

  if (!tx) {
    return { outcome: "failed", orderNumber: null, attemptToken: null, paymentID: cleanId, reason: "Unknown payment session." };
  }

  const attemptToken = typeof tx.attempt_token === "string" ? tx.attempt_token : null;
  let order: { id: string; order_number: string; customer_id: string | null; net_order_total: number; payment_status: string | null } | null = null;
  if (tx.order_id) {
    const { data: ord } = await db
      .from("orders")
      .select("id,order_number,customer_id,net_order_total,payment_status")
      .eq("id", tx.order_id)
      .maybeSingle();
    order = ord ?? null;
  }

  // 1. Idempotency: Already settled or refunded -> return confirmed order without touching stock or payments again
  if (
    (["completed", "partially_refunded", "refunded"].includes(String(tx.payment_status || "").toLowerCase()) ||
      ["paid", "partially_refunded", "refunded"].includes(String(order?.payment_status || "").toLowerCase())) &&
    order
  ) {
    return {
      outcome: "completed",
      orderId: order.id,
      orderNumber: order.order_number,
      trxID: String(tx.transaction_id || ""),
      attemptToken,
      isDuplicate: true,
    };
  }

  // 2. If query-only check sees already explicitly cancelled, avoid re-executing
  if (opts.allowQueryOnly && String(tx.payment_status || "").toLowerCase() === "cancelled") {
    return {
      outcome: "cancelled",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      reason: tx.last_error_message || "Your bKash payment was cancelled. No successful payment was recorded.",
    };
  }

  const isPastExpiry = Boolean(tx.expires_at && new Date(tx.expires_at).getTime() < Date.now());

  // 3. Acquire atomic execution lock (allows initiated, pending_verification, or expired recovery)
  const { data: lockRows, error: lockErr } = await db.rpc("acquire_bkash_execution_lock", {
    p_payment_id: cleanId,
  });

  if (lockErr || !Array.isArray(lockRows) || lockRows.length === 0) {
    await new Promise((r) => setTimeout(r, 350));
    const { data: refreshed } = await db
      .from("payment_transactions")
      .select("order_id,payment_status,transaction_id,last_error_code,last_error_message,attempt_token")
      .eq("id", tx.id)
      .maybeSingle();

    const refStatus = String(refreshed?.payment_status || "").toLowerCase();
    if (["completed", "partially_refunded", "refunded"].includes(refStatus) && refreshed?.order_id) {
      const { data: refOrd } = await db
        .from("orders")
        .select("id,order_number")
        .eq("id", refreshed.order_id)
        .maybeSingle();
      if (refOrd) {
        return {
          outcome: "completed",
          orderId: refOrd.id,
          orderNumber: refOrd.order_number,
          trxID: String(refreshed.transaction_id || ""),
          attemptToken: refreshed.attempt_token ?? attemptToken,
          isDuplicate: true,
        };
      }
    }
    if (refStatus === "executing" || refStatus === "pending_verification") {
      return {
        outcome: "pending",
        orderNumber: order?.order_number ?? null,
        attemptToken,
        paymentID: cleanId,
        reason: "Payment is currently being verified. Please check again shortly.",
      };
    }
    if (refStatus === "cancelled") {
      return {
        outcome: "cancelled",
        orderNumber: order?.order_number ?? null,
        attemptToken,
        paymentID: cleanId,
        reason: refreshed?.last_error_message || "Your bKash payment was cancelled. No successful payment was recorded.",
      };
    }
    if (refStatus === "expired") {
      return {
        outcome: "expired",
        orderNumber: order?.order_number ?? null,
        attemptToken,
        paymentID: cleanId,
        reason: "Your bKash payment session has expired. You can start a new attempt.",
      };
    }
    return {
      outcome: "failed",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      code: refreshed?.last_error_code,
      reason: refreshed?.last_error_message || "Payment session is no longer valid.",
    };
  }

  // 4. Execute (unless query-only reconciliation) + authoritative Query Payment
  const contextOrderId = order?.id ?? null;
  let execRes = opts.allowQueryOnly ? null : await executeBkashPayment(cleanId, contextOrderId);
  let queryRes = await queryBkashPayment(cleanId, contextOrderId);

  // Recover abandoned/timeout session if bKash Query proves user DID finish OTP + PIN
  const queryVerifStatus =
    typeof queryRes.rawResponse?.verificationStatus === "string"
      ? queryRes.rawResponse.verificationStatus
      : "";
  if (
    opts.allowQueryOnly &&
    !execRes &&
    queryRes.success &&
    queryRes.transactionStatus === "Initiated" &&
    queryVerifStatus === "Complete"
  ) {
    execRes = await executeBkashPayment(cleanId, contextOrderId);
    if (execRes.isTimeout || !queryRes.success) {
      queryRes = await queryBkashPayment(cleanId, contextOrderId);
    }
  }

  if (execRes?.isTimeout && queryRes.isTimeout) {
    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: "pending_verification",
      p_error_code: "TIMEOUT",
      p_error_message: "Gateway verification timed out; awaiting confirmation.",
      p_raw_response: execRes.rawResponse ?? queryRes.rawResponse ?? null,
    });
    return {
      outcome: "pending",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      reason: "We did not receive a timely confirmation from bKash. Your payment status is pending verification.",
    };
  }

  // Fallback to Search Transaction when Query suffers immediate post-Execute 2033 indexing delay
  if ((!queryRes.success || queryRes.isTimeout) && execRes?.success && execRes.transactionStatus === "Completed" && execRes.trxID) {
    const searchRes = await searchBkashTransaction(execRes.trxID, contextOrderId);
    if (searchRes.success && searchRes.transactionStatus === "Completed") {
      queryRes = {
        ...queryRes,
        success: true,
        isTimeout: false,
        statusCode: searchRes.statusCode,
        statusMessage: searchRes.statusMessage,
        trxID: searchRes.trxID,
        transactionStatus: searchRes.transactionStatus,
        amount: searchRes.amount ?? execRes.amount,
        currency: searchRes.currency ?? execRes.currency,
        merchantInvoiceNumber: execRes.merchantInvoiceNumber,
        paymentID: execRes.paymentID,
        customerMsisdn: searchRes.customerMsisdn ?? execRes.customerMsisdn,
        rawResponse: searchRes.rawResponse,
      };
    }
  }

  // Query-only saw Initiated without user completing OTP/PIN on bKash
  if (opts.allowQueryOnly && queryRes.transactionStatus === "Initiated") {
    const nextStatus = isPastExpiry ? "expired" : "pending_verification";
    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: nextStatus,
      p_error_code: isPastExpiry ? "SESSION_EXPIRED" : (queryRes.statusCode || "INITIATED"),
      p_error_message: isPastExpiry
        ? "bKash payment session expired before authorization completed."
        : "Customer has not completed authorization on bKash yet.",
      p_raw_response: queryRes.rawResponse ?? null,
    });
    if (isPastExpiry) {
      return {
        outcome: "expired",
        orderNumber: order?.order_number ?? null,
        attemptToken,
        paymentID: cleanId,
        reason: "Your bKash payment session has expired. No payment was captured.",
      };
    }
    return {
      outcome: "pending",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      reason: "Payment is still awaiting bKash completion.",
    };
  }

  const queryAuthoritativelyCompleted = Boolean(
    queryRes.success &&
      queryRes.statusCode === "0000" &&
      queryRes.transactionStatus === "Completed" &&
      queryRes.trxID
  );
  const execAuthoritativelyCompleted = Boolean(
    !opts.allowQueryOnly &&
      execRes?.success &&
      execRes.statusCode === "0000" &&
      execRes.transactionStatus === "Completed" &&
      execRes.trxID
  );
  const isStatusCompleted =
    queryAuthoritativelyCompleted ||
    (execAuthoritativelyCompleted && (!queryRes.success || queryRes.isTimeout));

  const authoritative = queryAuthoritativelyCompleted
    ? queryRes
    : execAuthoritativelyCompleted && execRes
    ? execRes
    : queryRes;

  const finalStatus =
    (isStatusCompleted ? "Completed" : null) ||
    queryRes.transactionStatus ||
    execRes?.transactionStatus ||
    "";
  const isExecExplicitFailure = Boolean(execRes && !execRes.success && !execRes.isTimeout && finalStatus !== "Completed");
  const finalCode = isStatusCompleted
    ? authoritative.statusCode || "0000"
    : isExecExplicitFailure
    ? execRes?.statusCode || queryRes.statusCode
    : queryRes.success
    ? queryRes.statusCode
    : execRes?.statusCode || queryRes.statusCode;
  const finalMsg = isStatusCompleted
    ? authoritative.statusMessage || "Successful"
    : isExecExplicitFailure
    ? execRes?.statusMessage || queryRes.statusMessage
    : !queryRes.success && execRes && !execRes.success
    ? execRes.statusMessage
    : queryRes.statusMessage;

  if (!isStatusCompleted && finalStatus === "Cancelled") {
    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: "cancelled",
      p_error_code: finalCode || "CANCELLED",
      p_error_message: "Your bKash payment was cancelled. No successful payment was recorded.",
      p_raw_response: queryRes.rawResponse ?? execRes?.rawResponse ?? null,
    });
    return {
      outcome: "cancelled",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      reason: "Your bKash payment was cancelled. No successful payment was recorded.",
    };
  }

  if (!isStatusCompleted && execRes?.isTimeout && finalStatus === "Initiated") {
    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: "pending_verification",
      p_error_code: "EXECUTE_TIMEOUT",
      p_error_message: "Execute timed out while payment remained initiated.",
      p_raw_response: queryRes.rawResponse ?? null,
    });
    return {
      outcome: "pending",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      reason: "Payment verification is pending. Please check status again in a moment.",
    };
  }

  if (!isStatusCompleted) {
    if (execRes?.statusCode === "GATEWAY_DISABLED") {
      await db.rpc("mark_bkash_payment_non_success", {
        p_payment_id: cleanId,
        p_tx_status: "failed",
        p_error_code: "GATEWAY_DISABLED",
        p_error_message: "bKash payment is currently unavailable.",
        p_raw_response: queryRes.rawResponse ?? null,
      });
      return {
        outcome: "failed",
        orderNumber: order?.order_number ?? null,
        attemptToken,
        paymentID: cleanId,
        code: "GATEWAY_DISABLED",
        reason: "bKash payment is currently unavailable.",
      };
    }

    if (isPastExpiry && (finalStatus === "Initiated" || !finalStatus)) {
      await db.rpc("mark_bkash_payment_non_success", {
        p_payment_id: cleanId,
        p_tx_status: "expired",
        p_error_code: "SESSION_EXPIRED",
        p_error_message: "Payment session expired before confirmation.",
        p_raw_response: queryRes.rawResponse ?? execRes?.rawResponse ?? null,
      });
      return {
        outcome: "expired",
        orderNumber: order?.order_number ?? null,
        attemptToken,
        paymentID: cleanId,
        reason: "Your bKash payment session has expired. No payment was captured.",
      };
    }

    const friendly = resolveFriendlyFailureMessage(finalCode, finalMsg);
    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: "failed",
      p_error_code: finalCode || "EXECUTION_FAILED",
      p_error_message: friendly,
      p_raw_response: queryRes.rawResponse ?? execRes?.rawResponse ?? null,
    });
    return {
      outcome: "failed",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      code: finalCode,
      reason: friendly,
    };
  }

  // Strict server-side financial integrity validation before creating order & deducting inventory
  const verifiedTrxId = authoritative.trxID || "";
  const verifiedAmount = authoritative.amount;
  const verifiedCurrency = authoritative.currency || "";
  const verifiedInvoice = authoritative.merchantInvoiceNumber || "";
  const verifiedPaymentId = authoritative.paymentID || "";

  const storedPayload = tx.checkout_payload as StoredCheckoutPayload | null;
  const expectedOrderTotal = order ? Number(order.net_order_total) : Number(storedPayload?.total ?? tx.amount);

  const amountMatches =
    typeof verifiedAmount === "number" &&
    Number.isFinite(verifiedAmount) &&
    Math.abs(verifiedAmount - Number(tx.amount)) < 0.01 &&
    Math.abs(verifiedAmount - expectedOrderTotal) < 0.01;
  const currencyMatches = String(verifiedCurrency).toUpperCase() === "BDT";
  const invoiceMatches = verifiedInvoice === tx.merchant_invoice_number;
  const paymentIdMatches = verifiedPaymentId === tx.payment_id;
  const hasTrxId = Boolean(verifiedTrxId.trim());

  if (!amountMatches || !currencyMatches || !invoiceMatches || !paymentIdMatches || !hasTrxId) {
    const mismatchReason = !amountMatches
      ? "Paid amount does not match the checkout total."
      : !currencyMatches
      ? "Currency mismatch detected."
      : !invoiceMatches
      ? "Invoice mismatch detected."
      : !paymentIdMatches
      ? "Payment ID mismatch detected."
      : "Missing bKash transaction ID.";

    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: "failed",
      p_error_code: "VERIFICATION_MISMATCH",
      p_error_message: mismatchReason,
      p_raw_response: queryRes.rawResponse ?? execRes?.rawResponse ?? null,
    });
    return {
      outcome: "failed",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      code: "VERIFICATION_MISMATCH",
      reason: mismatchReason,
    };
  }

  // Atomic commit: creates confirmed order + items + status history + deducts inventory ONCE + creates verified payment record
  const { data: commitRes, error: commitErr } = await db.rpc("complete_bkash_payment", {
    p_payment_id: cleanId,
    p_trx_id: verifiedTrxId,
    p_amount: Number(verifiedAmount),
    p_currency: String(verifiedCurrency).toUpperCase(),
    p_merchant_invoice_number: verifiedInvoice,
    p_customer_msisdn: authoritative.customerMsisdn || execRes?.customerMsisdn || "",
    p_status_code: String(authoritative.statusCode || "0000"),
    p_status_message: String(authoritative.statusMessage || "Successful"),
    p_execute_time: String(authoritative.paymentExecuteTime || execRes?.paymentExecuteTime || ""),
    p_raw_execute: execRes?.rawResponse ?? null,
    p_raw_query: queryRes.rawResponse ?? null,
  });

  if (commitErr || !commitRes?.success || !commitRes?.order_number) {
    console.error("[bkash-flow] complete_bkash_payment error:", commitRes?.error || commitErr?.message);
    await db.rpc("mark_bkash_payment_non_success", {
      p_payment_id: cleanId,
      p_tx_status: "pending_verification",
      p_error_code: "DB_COMMIT_ERROR",
      p_error_message: "Payment verification encountered a temporary delay. Please click Verify Payment Status.",
      p_raw_response: queryRes.rawResponse ?? null,
    });
    return {
      outcome: "pending",
      orderNumber: order?.order_number ?? null,
      attemptToken,
      paymentID: cleanId,
      reason: "Payment was verified but order finalization encountered a temporary delay. Please click Verify Payment Status.",
    };
  }

  const effectiveCustomerId = await applyPostOrderCustomerEffects({
    orderId: String(commitRes.order_id),
    orderNumber: String(commitRes.order_number),
    existingCustomerId: commitRes.customer_id ? String(commitRes.customer_id) : null,
    payload: storedPayload,
    orderCreated: Boolean(commitRes.order_created),
  });

  const createdCustomerId =
    !tx.customer_id && effectiveCustomerId && storedPayload?.createAccount ? effectiveCustomerId : null;

  return {
    outcome: "completed",
    orderId: String(commitRes.order_id),
    orderNumber: String(commitRes.order_number),
    trxID: verifiedTrxId,
    attemptToken,
    createdCustomerId,
    isDuplicate: Boolean(commitRes.is_duplicate),
  };
}

export async function handleBkashCancelOrFailureCallback(
  paymentID: string,
  callbackStatus: "cancel" | "failure"
): Promise<BkashFlowOutcome> {
  const cleanId = paymentID.trim();
  if (!cleanId) {
    return { outcome: "failed", orderNumber: null, attemptToken: null, paymentID: null, reason: "Missing payment ID." };
  }

  const { data: tx } = await db
    .from("payment_transactions")
    .select("id,order_id,attempt_token,payment_status,transaction_id")
    .eq("payment_provider", "bkash")
    .eq("payment_id", cleanId)
    .maybeSingle();

  if (!tx) {
    return { outcome: "failed", orderNumber: null, attemptToken: null, paymentID: cleanId, reason: "Unknown payment session." };
  }

  const attemptToken = typeof tx.attempt_token === "string" ? tx.attempt_token : null;
  let order: { id: string; order_number: string; payment_status: string | null } | null = null;
  if (tx.order_id) {
    const { data: ord } = await db
      .from("orders")
      .select("id,order_number,payment_status")
      .eq("id", tx.order_id)
      .maybeSingle();
    order = ord ?? null;
  }

  // Never downgrade a paid or refunded payment if callback replay sends cancel/failure
  if (
    (["completed", "partially_refunded", "refunded"].includes(String(tx.payment_status || "").toLowerCase()) ||
      ["paid", "partially_refunded", "refunded"].includes(String(order?.payment_status || "").toLowerCase())) &&
    order
  ) {
    return {
      outcome: "completed",
      orderId: order.id,
      orderNumber: order.order_number,
      trxID: String(tx.transaction_id || ""),
      attemptToken,
      isDuplicate: true,
    };
  }

  const nextStatus = callbackStatus === "cancel" ? "cancelled" : "failed";
  const reason =
    callbackStatus === "cancel"
      ? "Your bKash payment was cancelled. No successful payment was recorded."
      : "bKash payment authorization failed. No funds were captured.";

  await db.rpc("mark_bkash_payment_non_success", {
    p_payment_id: cleanId,
    p_tx_status: nextStatus,
    p_error_code: callbackStatus === "cancel" ? "USER_CANCELLED" : "GATEWAY_FAILURE",
    p_error_message: reason,
    p_raw_response: null,
  });

  return callbackStatus === "cancel"
    ? { outcome: "cancelled", orderNumber: order?.order_number ?? null, attemptToken, paymentID: cleanId, reason }
    : { outcome: "failed", orderNumber: order?.order_number ?? null, attemptToken, paymentID: cleanId, reason };
}
