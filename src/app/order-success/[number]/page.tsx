import Link from "next/link";
import { CheckCircle2, ShieldCheck } from "lucide-react";
import { db } from "@/lib/supabase";
import { getCustomer } from "@/lib/session";
import { verifyOrderCheckoutAccess } from "@/lib/checkout-access";
import ClearCartOnOrderSuccess from "@/components/ClearCartOnOrderSuccess";

export const dynamic = "force-dynamic";
export const metadata = { title: "Order placed", robots: { index: false, follow: false } };

export default async function Success({
  params,
  searchParams,
}: {
  params: Promise<{ number: string }>;
  searchParams: Promise<{ payment?: string }>;
}) {
  const [{ number }, sp, me] = await Promise.all([params, searchParams, getCustomer()]);
  const cleanNumber = number.replace(/[^A-Za-z0-9-]/g, "").toUpperCase();
  const guestGrant = await verifyOrderCheckoutAccess(cleanNumber);

  let paymentMethod: string | null = null;
  let paymentStatus: string | null = null;
  let trxId: string | null = null;

  if (cleanNumber) {
    const { data: ord } = await db
      .from("orders")
      .select("id,customer_id,payment_method,payment_status")
      .eq("order_number", cleanNumber)
      .maybeSingle();

    if (ord) {
      const owns = Boolean(me?.id && ord.customer_id === me.id) || Boolean(guestGrant && guestGrant.orderId === ord.id);
      if (owns) {
        paymentMethod = ord.payment_method;
        paymentStatus = ord.payment_status;
        if (ord.payment_method === "bkash") {
          const { data: tx } = await db
            .from("payment_transactions")
            .select("transaction_id")
            .eq("order_id", ord.id)
            .eq("payment_status", "completed")
            .order("verified_at", { ascending: false })
            .limit(1)
            .maybeSingle();
          trxId = tx?.transaction_id ?? null;
        }
      }
    }
  }

  const isBkashPaid = (paymentMethod === "bkash" && paymentStatus === "paid") || (sp.payment === "bkash" && Boolean(trxId));

  return (
    <div className="content-full py-20 text-center px-4">
      <ClearCartOnOrderSuccess shouldClear={Boolean(isBkashPaid)} />
      <CheckCircle2 className="mx-auto text-brand" size={72} />
      <h1 className="section-title mt-6">
        {isBkashPaid ? "Order confirmed & payment verified!" : "Thank you for your order!"}
      </h1>
      <p className="mt-3 text-muted">Your order number is</p>
      <p className="mt-1 text-2xl font-bold tracking-wider text-gold-dark">{cleanNumber}</p>

      {isBkashPaid && (
        <div className="mx-auto mt-5 inline-flex items-center gap-2 rounded-full border border-[#16834A]/25 bg-[#E7F5EC] px-4 py-1.5 text-xs font-semibold text-[#16834A]">
          <ShieldCheck size={15} />
          <span>Paid via bKash{trxId ? ` · TrxID: ${trxId}` : ""}</span>
        </div>
      )}

      <p className="mx-auto mt-4 max-w-md text-sm text-muted">
        {isBkashPaid
          ? "Your bKash payment has been verified and your order is confirmed. We are preparing it for dispatch."
          : `We'll call or message you to confirm shortly. Please keep the amount ready for cash on delivery.${
              !me ? " Save your order number — you can track it anytime with your phone number, no account needed." : ""
            }`}
      </p>

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {me ? (
          <Link href={`/account/orders/${encodeURIComponent(cleanNumber)}`} className="btn btn-primary">
            View my order
          </Link>
        ) : (
          <Link href={`/track-order?n=${encodeURIComponent(cleanNumber)}`} className="btn btn-primary">
            Track this order
          </Link>
        )}
        <Link href="/shop" className="btn btn-outline">Continue shopping</Link>
      </div>
    </div>
  );
}
