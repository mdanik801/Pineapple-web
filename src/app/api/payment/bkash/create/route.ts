import { NextRequest, NextResponse } from "next/server";
import { getPublicPaymentMethodsState } from "@/lib/bkash";
import { prepareValidatedCheckout, type CheckoutOrderInput } from "@/lib/order-create";
import { initiateBkashSessionFromCheckout } from "@/lib/bkash-flow";
import { grantCheckoutAccess } from "@/lib/checkout-access";
import { isHttpsOrigin, resolveRequestOrigin } from "@/lib/request-origin";

export async function POST(request: NextRequest) {
  try {
    // Authoritative server check: never trust client flags; block immediately if Disabled in DB
    const payState = await getPublicPaymentMethodsState();
    if (!payState.bkashEnabled) {
      return NextResponse.json(
        {
          success: false,
          code: "BKASH_DISABLED",
          error: "bKash payment is currently unavailable.",
        },
        { status: 403 }
      );
    }

    const body = (await request.json().catch(() => null)) as CheckoutOrderInput | null;
    if (!body || typeof body !== "object") {
      return NextResponse.json({ success: false, error: "Invalid checkout request." }, { status: 400 });
    }

    const prep = await prepareValidatedCheckout({
      ...body,
      payment: "bkash",
    });

    if ("error" in prep) {
      return NextResponse.json({ success: false, error: prep.error }, { status: 400 });
    }

    const origin = resolveRequestOrigin(request);
    const bkashRes = await initiateBkashSessionFromCheckout({
      checkout: prep,
      origin,
    });

    if (!bkashRes.success) {
      return NextResponse.json(
        { success: false, error: bkashRes.error || "Unable to initiate bKash checkout session." },
        { status: bkashRes.status || 502 }
      );
    }

    await grantCheckoutAccess(
      {
        attemptToken: bkashRes.attemptToken,
        paymentID: bkashRes.paymentID,
      },
      { isHttps: isHttpsOrigin(request, origin) }
    );

    return NextResponse.json({
      success: true,
      attemptToken: bkashRes.attemptToken,
      paymentID: bkashRes.paymentID,
      bkashURL: bkashRes.bkashURL,
      amount: bkashRes.amount,
    });
  } catch (err) {
    console.error("[bkash/create] Error:", (err as Error)?.message);
    return NextResponse.json(
      { success: false, error: "Could not start bKash checkout. Please try again." },
      { status: 500 }
    );
  }
}
