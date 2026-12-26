import { db } from "@/lib/supabase";
import { getCustomer } from "@/lib/session";
import {
  readCheckoutAccessGrant,
  verifyAttemptCheckoutAccess,
  verifyOrderCheckoutAccess,
} from "@/lib/checkout-access";
import { expireStaleBkashAttempts } from "@/lib/bkash-flow";
import { getPublicPaymentMethodsState } from "@/lib/bkash";
import BkashResultClient, { type BkashResultStatus } from "@/components/BkashResultClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Payment Status", robots: { index: false, follow: false } };

const REASON_MESSAGES: Record<string, string> = {
  missing_payment_id: "Payment identifier was missing from the gateway redirect.",
  invalid_payment: "We could not find a matching bKash payment session.",
  invalid_callback_status: "Unexpected callback status received from payment gateway.",
  verification_failed: "Payment verification did not confirm this transaction. No funds were captured.",
  gateway_disabled: "bKash payment is currently unavailable.",
  session_expired: "Your bKash payment session expired. No payment was captured.",
  "2023": "Insufficient balance in the bKash wallet. Please top up or try another payment method.",
  "2029": "A duplicate transaction attempt was rejected by bKash.",
  "2056": "Transaction authorization failed on bKash.",
  "2062": "Payment authorization could not be completed.",
};

type ResultTxRow = {
  id: string;
  order_id: string | null;
  customer_id: string | null;
  attempt_token: string | null;
  payment_id: string | null;
  transaction_id: string | null;
  amount: number;
  payment_status: string;
  last_error_message: string | null;
  expires_at: string | null;
};

type ResultOrderRow = {
  id: string;
  order_number: string;
  customer_id: string | null;
  net_order_total: number;
  payment_status: string | null;
  order_status: string | null;
};

function isPastExpiry(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  return Date.parse(expiresAt) < new Date().getTime();
}

export default async function BkashResultPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; order?: string; paymentID?: string; attempt?: string; reason?: string }>;
}) {
  await expireStaleBkashAttempts().catch(() => {});

  const sp = await searchParams;
  const rawStatus = String(sp.status || "failed").toLowerCase();
  const normalizedUrlStatus: Exclude<BkashResultStatus, "success"> =
    rawStatus === "pending"
      ? "pending"
      : rawStatus === "cancelled" || rawStatus === "cancel"
      ? "cancelled"
      : rawStatus === "expired"
      ? "expired"
      : rawStatus === "success"
      ? "pending"
      : "failed";

  const orderNumber = sp.order ? String(sp.order).trim().toUpperCase() : null;
  const paymentID = sp.paymentID ? String(sp.paymentID).trim() : null;
  const attemptParam = sp.attempt ? String(sp.attempt).trim() : null;
  const reasonCode = sp.reason ? String(sp.reason).trim().toLowerCase() : null;

  const [me, grant, orderGrant, attemptGrant, payMethods] = await Promise.all([
    getCustomer(),
    readCheckoutAccessGrant(),
    orderNumber ? verifyOrderCheckoutAccess(orderNumber) : Promise.resolve(null),
    verifyAttemptCheckoutAccess({ attemptToken: attemptParam, paymentID }),
    getPublicPaymentMethodsState(),
  ]);

  let txRow: ResultTxRow | null = null;
  let authorizedOrder: ResultOrderRow | null = null;

  if (paymentID || attemptParam) {
    let q = db
      .from("payment_transactions")
      .select("id,order_id,customer_id,attempt_token,payment_id,transaction_id,amount,payment_status,last_error_message,expires_at")
      .eq("payment_provider", "bkash");
    if (paymentID) q = q.eq("payment_id", paymentID);
    else if (attemptParam) q = q.eq("attempt_token", attemptParam);

    const { data: candidate } = await q.maybeSingle();
    if (candidate) {
      let ord: ResultOrderRow | null = null;
      if (candidate.order_id) {
        const { data: o } = await db
          .from("orders")
          .select("id,order_number,customer_id,net_order_total,payment_status,order_status")
          .eq("id", candidate.order_id)
          .maybeSingle();
        ord = (o as ResultOrderRow | null) ?? null;
      }

      const ownsAttempt =
        Boolean(me?.id && (candidate.customer_id === me.id || (ord && ord.customer_id === me.id))) ||
        Boolean(attemptGrant) ||
        Boolean(grant?.paymentID && candidate.payment_id && grant.paymentID === candidate.payment_id) ||
        Boolean(grant?.attemptToken && candidate.attempt_token && grant.attemptToken === candidate.attempt_token) ||
        Boolean(orderGrant && ord && orderGrant.orderId === ord.id);

      if (ownsAttempt) {
        txRow = candidate as ResultTxRow;
        authorizedOrder = ord;
      }
    }
  } else if (orderNumber) {
    const { data: ord } = await db
      .from("orders")
      .select("id,order_number,customer_id,net_order_total,payment_status,order_status")
      .eq("order_number", orderNumber)
      .maybeSingle();

    if (ord) {
      const typedOrd = ord as ResultOrderRow;
      const owns =
        Boolean(me?.id && typedOrd.customer_id === me.id) ||
        Boolean(orderGrant && orderGrant.orderId === typedOrd.id);
      if (owns) {
        authorizedOrder = typedOrd;
        const { data: txs } = await db
          .from("payment_transactions")
          .select("id,order_id,customer_id,attempt_token,payment_id,transaction_id,amount,payment_status,last_error_message,expires_at")
          .eq("order_id", typedOrd.id)
          .order("created_at", { ascending: false })
          .limit(1);
        txRow = (txs?.[0] as ResultTxRow | undefined) ?? null;
      }
    }
  }

  const dbTxStatus = String(txRow?.payment_status || "").toLowerCase();
  const isSettledInDb =
    ["completed", "partially_refunded", "refunded"].includes(dbTxStatus) ||
    ["paid", "partially_refunded", "refunded"].includes(String(authorizedOrder?.payment_status || "").toLowerCase());

  const isExpiredInDb =
    dbTxStatus === "expired" ||
    Boolean(
      txRow &&
        ["initiated", "pending_verification"].includes(dbTxStatus) &&
        isPastExpiry(txRow.expires_at)
    );

  const effectiveStatus: BkashResultStatus = isSettledInDb
    ? "success"
    : dbTxStatus === "cancelled"
    ? "cancelled"
    : isExpiredInDb
    ? "expired"
    : dbTxStatus === "failed"
    ? "failed"
    : dbTxStatus === "pending_verification" || dbTxStatus === "executing"
    ? "pending"
    : normalizedUrlStatus;

  const isClosed = ["cancelled", "returned", "refunded", "delivered"].includes(
    String(authorizedOrder?.order_status || "").toLowerCase()
  );

  const bkashEnabled = Boolean(payMethods.bkashEnabled);
  const canRetry = Boolean(!isSettledInDb && !isClosed && (txRow || authorizedOrder) && bkashEnabled);
  const effectivePaymentId = txRow?.payment_id ?? (txRow || authorizedOrder ? paymentID : null);
  const effectiveAttemptToken = txRow?.attempt_token ?? (txRow ? attemptParam : null);
  const canVerify = Boolean(
    !isSettledInDb &&
      effectivePaymentId &&
      (effectiveAttemptToken || authorizedOrder) &&
      (effectiveStatus === "pending" || effectiveStatus === "expired")
  );

  const friendlyReason =
    effectiveStatus === "cancelled"
      ? "Your bKash payment was cancelled. No successful payment was recorded."
      : txRow?.last_error_message || (reasonCode ? REASON_MESSAGES[reasonCode] || null : null);

  const resolvedAmount = authorizedOrder
    ? Number(authorizedOrder.net_order_total)
    : txRow?.amount != null
    ? Number(txRow.amount)
    : null;

  return (
    <BkashResultClient
      status={effectiveStatus}
      orderNumber={authorizedOrder?.order_number ?? null}
      attemptToken={effectiveAttemptToken}
      paymentID={effectivePaymentId}
      trxID={isSettledInDb ? (txRow?.transaction_id ?? null) : null}
      amount={resolvedAmount}
      reason={friendlyReason}
      canRetry={canRetry}
      canVerify={canVerify}
      bkashEnabled={bkashEnabled}
      isLoggedIn={Boolean(me)}
    />
  );
}
