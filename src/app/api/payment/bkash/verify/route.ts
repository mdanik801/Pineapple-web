import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { createSession, getCustomer } from "@/lib/session";
import {
  grantCheckoutAccess,
  readCheckoutAccessGrant,
  verifyAttemptCheckoutAccess,
  verifyOrderCheckoutAccess,
} from "@/lib/checkout-access";
import { verifyAndFinalizeBkashPayment } from "@/lib/bkash-flow";
import { isHttpsOrigin, resolveRequestOrigin } from "@/lib/request-origin";

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json().catch(() => null)) as {
      orderNumber?: string;
      attemptToken?: string;
      paymentID?: string;
    } | null;

    const orderNumber = String(body?.orderNumber || "").trim().toUpperCase();
    const attemptToken = String(body?.attemptToken || "").trim();
    const paymentID = String(body?.paymentID || "").trim();

    if (!paymentID || (!orderNumber && !attemptToken)) {
      return NextResponse.json(
        { success: false, error: "Payment session reference and payment ID are required." },
        { status: 400 }
      );
    }

    const [me, grant, orderGrant] = await Promise.all([
      getCustomer(),
      readCheckoutAccessGrant(),
      orderNumber ? verifyOrderCheckoutAccess(orderNumber) : Promise.resolve(null),
    ]);

    const { data: tx } = await db
      .from("payment_transactions")
      .select("id,order_id,attempt_token,customer_id,payment_id")
      .eq("payment_provider", "bkash")
      .eq("payment_id", paymentID)
      .maybeSingle();

    if (!tx) {
      return NextResponse.json({ success: false, error: "Payment session was not found." }, { status: 404 });
    }

    let linkedOrder: { id: string; order_number: string; customer_id: string | null } | null = null;
    if (tx.order_id) {
      const { data: ord } = await db
        .from("orders")
        .select("id,order_number,customer_id")
        .eq("id", tx.order_id)
        .maybeSingle();
      linkedOrder = ord ?? null;
    }

    // Verify caller's identifier aligns with the payment row (prevent cross-session probing)
    if (orderNumber && (!linkedOrder || linkedOrder.order_number !== orderNumber)) {
      return NextResponse.json({ success: false, error: "Payment transaction does not match order." }, { status: 404 });
    }
    if (attemptToken && tx.attempt_token !== attemptToken) {
      return NextResponse.json({ success: false, error: "Payment transaction does not match attempt." }, { status: 404 });
    }

    const ownsViaCustomer = Boolean(
      me?.id && (tx.customer_id === me.id || (linkedOrder && linkedOrder.customer_id === me.id))
    );
    const ownsViaAttemptGrant = await verifyAttemptCheckoutAccess({
      attemptToken: tx.attempt_token,
      paymentID: tx.payment_id,
    });
    const ownsViaOrderGrant = Boolean(
      (orderGrant && linkedOrder && orderGrant.orderId === linkedOrder.id) ||
        (grant?.orderId && tx.order_id && grant.orderId === tx.order_id)
    );

    if (!ownsViaCustomer && !ownsViaAttemptGrant && !ownsViaOrderGrant) {
      return NextResponse.json({ success: false, error: "Unauthorized payment verification request." }, { status: 403 });
    }

    const outcome = await verifyAndFinalizeBkashPayment(paymentID, { allowQueryOnly: true });

    if (outcome.outcome === "completed") {
      const origin = resolveRequestOrigin(request);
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
        { isHttps: isHttpsOrigin(request, origin) }
      );
    }

    return NextResponse.json({
      success: outcome.outcome === "completed",
      outcome: outcome.outcome,
      orderNumber: outcome.orderNumber,
      attemptToken: outcome.attemptToken,
      trxID: outcome.outcome === "completed" ? outcome.trxID : null,
      message:
        outcome.outcome === "completed"
          ? "Payment verified and order confirmed."
          : outcome.reason || "Verification pending.",
    });
  } catch (err) {
    console.error("[bkash/verify] Error:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Unable to verify payment status right now." }, { status: 500 });
  }
}
