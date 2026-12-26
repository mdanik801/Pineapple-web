import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/supabase";
import { getCustomer } from "@/lib/session";
import { getPublicPaymentMethodsState } from "@/lib/bkash";
import {
  grantCheckoutAccess,
  verifyAttemptCheckoutAccess,
  verifyOrderCheckoutAccess,
} from "@/lib/checkout-access";
import { retryBkashAttemptSession } from "@/lib/bkash-flow";
import { isHttpsOrigin, resolveRequestOrigin } from "@/lib/request-origin";

export async function POST(request: NextRequest) {
  try {
    const payState = await getPublicPaymentMethodsState();
    if (!payState.bkashEnabled) {
      return NextResponse.json(
        { success: false, code: "BKASH_DISABLED", error: "bKash payment is currently unavailable." },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => null)) as {
      attemptToken?: string;
      paymentID?: string;
      orderNumber?: string;
    } | null;

    const attemptToken = String(body?.attemptToken || "").trim();
    const paymentID = String(body?.paymentID || "").trim();
    const orderNumber = String(body?.orderNumber || "").trim().toUpperCase();

    if (!attemptToken && !paymentID && !orderNumber) {
      return NextResponse.json({ success: false, error: "Payment attempt reference is required." }, { status: 400 });
    }

    const [me, orderGrant] = await Promise.all([
      getCustomer(),
      orderNumber ? verifyOrderCheckoutAccess(orderNumber) : Promise.resolve(null),
    ]);

    let tx: Record<string, unknown> | null = null;
    let linkedOrder: { id: string; order_number: string; customer_id: string | null } | null = null;

    if (attemptToken) {
      const { data } = await db
        .from("payment_transactions")
        .select("*")
        .eq("payment_provider", "bkash")
        .eq("attempt_token", attemptToken)
        .maybeSingle();
      tx = data ?? null;
    } else if (paymentID) {
      const { data } = await db
        .from("payment_transactions")
        .select("*")
        .eq("payment_provider", "bkash")
        .eq("payment_id", paymentID)
        .maybeSingle();
      tx = data ?? null;
    } else if (orderNumber) {
      const { data: ord } = await db
        .from("orders")
        .select("id,order_number,customer_id")
        .eq("order_number", orderNumber)
        .maybeSingle();
      linkedOrder = ord ?? null;
      if (ord) {
        const { data: txs } = await db
          .from("payment_transactions")
          .select("*")
          .eq("payment_provider", "bkash")
          .eq("order_id", ord.id)
          .order("created_at", { ascending: false })
          .limit(1);
        tx = txs?.[0] ?? null;
      }
    }

    if (!tx) {
      return NextResponse.json({ success: false, error: "Payment session not found." }, { status: 404 });
    }

    if (!linkedOrder && tx.order_id) {
      const { data: ord } = await db
        .from("orders")
        .select("id,order_number,customer_id")
        .eq("id", String(tx.order_id))
        .maybeSingle();
      linkedOrder = ord ?? null;
    }

    const ownsViaCustomer = Boolean(
      me?.id && (tx.customer_id === me.id || (linkedOrder && linkedOrder.customer_id === me.id))
    );
    const ownsViaAttemptGrant = await verifyAttemptCheckoutAccess({
      attemptToken: typeof tx.attempt_token === "string" ? tx.attempt_token : null,
      paymentID: typeof tx.payment_id === "string" ? tx.payment_id : null,
    });
    const ownsViaOrderGrant = Boolean(orderGrant && linkedOrder && orderGrant.orderId === linkedOrder.id);

    if (!ownsViaCustomer && !ownsViaAttemptGrant && !ownsViaOrderGrant) {
      return NextResponse.json(
        { success: false, error: "Unauthorized to retry this payment attempt." },
        { status: 403 }
      );
    }

    const origin = resolveRequestOrigin(request);
    const retryRes = await retryBkashAttemptSession({ tx, origin });

    if (!retryRes.success) {
      return NextResponse.json({ success: false, error: retryRes.error }, { status: retryRes.status });
    }

    await grantCheckoutAccess(
      {
        attemptToken: retryRes.attemptToken,
        paymentID: retryRes.paymentID,
        orderId: linkedOrder?.id ?? null,
        orderNumber: retryRes.orderNumber,
      },
      { isHttps: isHttpsOrigin(request, origin) }
    );

    return NextResponse.json({
      success: true,
      attemptToken: retryRes.attemptToken,
      paymentID: retryRes.paymentID,
      orderNumber: retryRes.orderNumber,
      bkashURL: retryRes.bkashURL,
    });
  } catch (err) {
    console.error("[bkash/retry] Error:", (err as Error)?.message);
    return NextResponse.json({ success: false, error: "Could not restart bKash payment." }, { status: 500 });
  }
}
