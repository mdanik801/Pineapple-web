"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  ArrowRight,
  TimerOff,
} from "lucide-react";
import { money } from "@/lib/format";

export type BkashResultStatus = "success" | "cancelled" | "failed" | "pending" | "expired";

const PENDING_BKASH_ATTEMPT_KEY = "pa_pending_bkash_attempt";

export default function BkashResultClient({
  status,
  orderNumber,
  attemptToken,
  paymentID,
  trxID,
  amount,
  reason,
  canRetry,
  canVerify,
  bkashEnabled = true,
  isLoggedIn,
}: {
  status: BkashResultStatus;
  orderNumber: string | null;
  attemptToken: string | null;
  paymentID: string | null;
  trxID: string | null;
  amount: number | null;
  reason: string | null;
  canRetry: boolean;
  canVerify: boolean;
  bkashEnabled?: boolean;
  isLoggedIn: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);

  useEffect(() => {
    // Clear browser-back pending marker once gateway redirected to an explicit result state
    if (status === "success" || status === "cancelled" || status === "failed" || status === "expired") {
      try {
        sessionStorage.removeItem(PENDING_BKASH_ATTEMPT_KEY);
      } catch {}
    }
  }, [status]);

  async function handleRetry() {
    if ((!attemptToken && !paymentID && !orderNumber) || busy) return;
    setBusy(true);
    setErrMsg(null);
    try {
      const res = await fetch("/api/payment/bkash/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptToken: attemptToken || undefined,
          paymentID: paymentID || undefined,
          orderNumber: orderNumber || undefined,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        bkashURL?: string;
        attemptToken?: string;
        paymentID?: string;
        error?: string;
      } | null;
      if (!res.ok || !json?.success || !json.bkashURL) {
        setErrMsg(json?.error || "Could not restart bKash payment. Please return to checkout.");
        setBusy(false);
        return;
      }
      if (json.paymentID && (json.attemptToken || attemptToken)) {
        try {
          sessionStorage.setItem(
            PENDING_BKASH_ATTEMPT_KEY,
            JSON.stringify({
              attemptToken: json.attemptToken || attemptToken,
              paymentID: json.paymentID,
              createdAt: Date.now(),
            })
          );
        } catch {}
      }
      window.location.assign(json.bkashURL);
    } catch {
      setErrMsg("Network error restarting bKash payment. Please try again.");
      setBusy(false);
    }
  }

  async function handleVerify() {
    if (!paymentID || (!attemptToken && !orderNumber) || busy) return;
    setBusy(true);
    setErrMsg(null);
    setVerifyMsg(null);
    try {
      const res = await fetch("/api/payment/bkash/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attemptToken: attemptToken || undefined,
          orderNumber: orderNumber || undefined,
          paymentID,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        outcome?: string;
        orderNumber?: string | null;
        message?: string;
      } | null;
      if (json?.outcome === "completed" && json.orderNumber) {
        router.push(`/order-success/${encodeURIComponent(json.orderNumber)}?payment=bkash`);
        return;
      }
      if (json?.outcome === "cancelled" || json?.outcome === "failed" || json?.outcome === "expired") {
        const qs = new URLSearchParams({ status: json.outcome, paymentID });
        if (attemptToken) qs.set("attempt", attemptToken);
        if (orderNumber) qs.set("order", orderNumber);
        router.replace(`/payment/bkash/result?${qs.toString()}`);
        return;
      }
      setVerifyMsg(json?.message || "Payment is still awaiting confirmation from bKash.");
    } catch {
      setErrMsg("Could not contact server for payment verification.");
    } finally {
      setBusy(false);
    }
  }

  const icon =
    status === "success" ? (
      <CheckCircle2 className="mx-auto text-brand" size={64} />
    ) : status === "pending" ? (
      <Clock className="mx-auto text-amber-600" size={64} />
    ) : status === "cancelled" ? (
      <AlertCircle className="mx-auto text-amber-600" size={64} />
    ) : status === "expired" ? (
      <TimerOff className="mx-auto text-amber-600" size={64} />
    ) : (
      <ShieldAlert className="mx-auto text-red-600" size={64} />
    );

  const heading =
    status === "success"
      ? "Payment Successful"
      : status === "pending"
      ? "Payment Verification in Progress"
      : status === "cancelled"
      ? "Payment Cancelled"
      : status === "expired"
      ? "Payment Session Expired"
      : "Payment Failed";

  const defaultBody =
    status === "success"
      ? "Your bKash payment has been verified and your order is confirmed."
      : status === "pending"
      ? "Your bKash payment verification is in progress. Click below to check the latest confirmation without risking any double charge."
      : status === "cancelled"
      ? "Your bKash payment was cancelled. No successful payment was recorded."
      : status === "expired"
      ? "Your bKash checkout session timed out before completion. No payment was recorded."
      : "The payment could not be completed. No successful payment was recorded.";

  return (
    <div className="content-full py-12 sm:py-16 px-4">
      <div className="mx-auto max-w-lg rounded-2xl border border-line bg-white p-6 sm:p-8 text-center shadow-xs">
        {icon}
        <h1 className="section-title mt-5">{heading}</h1>

        {(orderNumber || amount !== null) && (
          <p className="mt-2 text-sm text-muted">
            {orderNumber ? (
              <>
                Order <span className="font-semibold text-brand">{orderNumber}</span>
              </>
            ) : (
              <span>bKash Checkout</span>
            )}
            {amount !== null ? ` · ${money(amount)}` : ""}
          </p>
        )}

        <p className="mx-auto mt-3 max-w-md text-sm text-muted leading-relaxed">
          {reason || defaultBody}
        </p>

        {(trxID || paymentID) && (
          <div className="mt-5 rounded-xl border border-line bg-[#f8faf9] p-3.5 text-left text-xs space-y-1.5">
            {trxID && (
              <div className="flex justify-between gap-2">
                <span className="text-muted">Transaction ID</span>
                <span className="font-mono font-semibold text-ink">{trxID}</span>
              </div>
            )}
            {paymentID && (
              <div className="flex justify-between gap-2">
                <span className="text-muted">Payment Reference</span>
                <span className="font-mono text-ink break-all text-right">{paymentID}</span>
              </div>
            )}
          </div>
        )}

        {errMsg && (
          <div role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700">
            {errMsg}
          </div>
        )}

        {verifyMsg && (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            {verifyMsg}
          </div>
        )}

          {!bkashEnabled && status !== "success" && (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              bKash payment is currently unavailable. Please return to checkout to use Cash on Delivery.
            </div>
          )}

          <div className="mt-7 flex flex-wrap justify-center gap-3">
          {canVerify && (status === "pending" || status === "expired") && paymentID && (
            <button
              type="button"
              onClick={handleVerify}
              disabled={busy}
              className="btn btn-primary inline-flex items-center gap-2 disabled:opacity-60"
            >
              <RefreshCw size={15} className={busy ? "animate-spin" : ""} />
              {busy ? "Checking…" : "Verify Payment Status"}
            </button>
          )}

          {canRetry && bkashEnabled && (status === "failed" || status === "cancelled" || status === "expired") && (
            <button
              type="button"
              onClick={handleRetry}
              disabled={busy}
              className="btn btn-primary inline-flex items-center gap-2 disabled:opacity-60"
            >
              {busy ? "Redirecting…" : "Retry Payment"}
              <ArrowRight size={15} />
            </button>
          )}

          {orderNumber && status === "success" && (
            <Link
              href={
                isLoggedIn
                  ? `/account/orders/${encodeURIComponent(orderNumber)}`
                  : `/track-order?n=${encodeURIComponent(orderNumber)}`
              }
              className="btn btn-primary"
            >
              {isLoggedIn ? "View my order" : "Track this order"}
            </Link>
          )}

          {!orderNumber && status !== "success" && (
            <Link href="/checkout" className="btn btn-outline">
              Return to Checkout
            </Link>
          )}

          <Link href="/shop" className="btn btn-outline">
            Return to Shopping
          </Link>
        </div>
      </div>
    </div>
  );
}
