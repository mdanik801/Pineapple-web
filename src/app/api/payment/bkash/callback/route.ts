import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { createSession } from "@/lib/session";
import { grantCheckoutAccess } from "@/lib/checkout-access";
import {
  handleBkashCancelOrFailureCallback,
  verifyAndFinalizeBkashPayment,
} from "@/lib/bkash-flow";
import { isHttpsOrigin, resolveRequestOrigin } from "@/lib/request-origin";

async function handleCallbackRequest(request: NextRequest, paymentID: string, rawStatus: string) {
  const origin = resolveRequestOrigin(request);
  const isHttps = isHttpsOrigin(request, origin);
  const status = rawStatus.trim().toLowerCase();

  if (!paymentID) {
    return NextResponse.redirect(
      new URL("/payment/bkash/result?status=failed&reason=missing_payment_id", origin),
      302
    );
  }

  const { data: txRow } = await db
    .from("payment_transactions")
    .select("order_id,attempt_token")
    .eq("payment_provider", "bkash")
    .eq("payment_id", paymentID)
    .maybeSingle();

  let existingOrderNumber: string | null = null;
  if (txRow?.order_id) {
    const { data: ordRow } = await db
      .from("orders")
      .select("id,order_number")
      .eq("id", txRow.order_id)
      .maybeSingle();
    existingOrderNumber = ordRow?.order_number ?? null;
  }

  if (txRow) {
    await grantCheckoutAccess(
      {
        attemptToken: txRow.attempt_token ?? null,
        paymentID,
        orderId: txRow.order_id ?? null,
        orderNumber: existingOrderNumber,
      },
      { isHttps }
    );
  }

  if (status === "cancel" || status === "cancelled") {
    const res = await handleBkashCancelOrFailureCallback(paymentID, "cancel");
    if (res.outcome === "completed") {
      return NextResponse.redirect(
        new URL(`/order-success/${encodeURIComponent(res.orderNumber)}?payment=bkash`, origin),
        302
      );
    }
    const qs = new URLSearchParams({ status: "cancelled", paymentID });
    if (res.attemptToken) qs.set("attempt", res.attemptToken);
    if (res.orderNumber) qs.set("order", res.orderNumber);
    return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
  }

  if (status === "failure" || status === "failed") {
    const res = await handleBkashCancelOrFailureCallback(paymentID, "failure");
    if (res.outcome === "completed") {
      return NextResponse.redirect(
        new URL(`/order-success/${encodeURIComponent(res.orderNumber)}?payment=bkash`, origin),
        302
      );
    }
    const qs = new URLSearchParams({ status: "failed", paymentID });
    if (res.attemptToken) qs.set("attempt", res.attemptToken);
    if (res.orderNumber) qs.set("order", res.orderNumber);
    return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
  }

  if (status !== "success") {
    const qs = new URLSearchParams({ status: "failed", paymentID, reason: "invalid_callback_status" });
    if (txRow?.attempt_token) qs.set("attempt", txRow.attempt_token);
    if (existingOrderNumber) qs.set("order", existingOrderNumber);
    return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
  }

  // Never trust callback query status alone: perform atomic lock + Execute + Query + strict verification
  const outcome = await verifyAndFinalizeBkashPayment(paymentID);

  if (outcome.outcome === "completed") {
    if (outcome.createdCustomerId) {
      await createSession(outcome.createdCustomerId);
    }
    await grantCheckoutAccess(
      {
        attemptToken: outcome.attemptToken,
        paymentID,
        orderId: outcome.orderId,
        orderNumber: outcome.orderNumber,
      },
      { isHttps }
    );
    return NextResponse.redirect(
      new URL(`/order-success/${encodeURIComponent(outcome.orderNumber)}?payment=bkash`, origin),
      302
    );
  }

  if (outcome.outcome === "pending") {
    const qs = new URLSearchParams({ status: "pending", paymentID: outcome.paymentID });
    if (outcome.attemptToken) qs.set("attempt", outcome.attemptToken);
    if (outcome.orderNumber) qs.set("order", outcome.orderNumber);
    return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
  }

  if (outcome.outcome === "cancelled") {
    const qs = new URLSearchParams({ status: "cancelled", paymentID: outcome.paymentID });
    if (outcome.attemptToken) qs.set("attempt", outcome.attemptToken);
    if (outcome.orderNumber) qs.set("order", outcome.orderNumber);
    return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
  }

  if (outcome.outcome === "expired") {
    const qs = new URLSearchParams({ status: "expired", paymentID: outcome.paymentID });
    if (outcome.attemptToken) qs.set("attempt", outcome.attemptToken);
    if (outcome.orderNumber) qs.set("order", outcome.orderNumber);
    return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
  }

  const qs = new URLSearchParams({
    status: "failed",
    reason: outcome.code || "verification_failed",
  });
  if (outcome.attemptToken) qs.set("attempt", outcome.attemptToken);
  if (outcome.orderNumber) qs.set("order", outcome.orderNumber);
  if (outcome.paymentID) qs.set("paymentID", outcome.paymentID);
  return NextResponse.redirect(new URL(`/payment/bkash/result?${qs.toString()}`, origin), 302);
}

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const paymentID = (sp.get("paymentID") || sp.get("paymentId") || "").trim();
  const status = (sp.get("status") || "").trim();
  return handleCallbackRequest(request, paymentID, status);
}

export async function POST(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  let paymentID = (sp.get("paymentID") || sp.get("paymentId") || "").trim();
  let status = (sp.get("status") || "").trim();

  if (!paymentID || !status) {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body) {
      paymentID = paymentID || String(body.paymentID || body.paymentId || "").trim();
      status = status || String(body.status || "").trim();
    }
  }

  return handleCallbackRequest(request, paymentID, status);
}
