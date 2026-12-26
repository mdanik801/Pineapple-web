import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { getCustomer } from "@/lib/session";
import { getTrackedOrder } from "@/lib/order-tracking";
import OrderTrackingView from "@/components/order-tracking/OrderTrackingView";

export const dynamic = "force-dynamic";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const { number } = await params;
  const clean = decodeURIComponent(String(number || "")).trim().toUpperCase();
  return {
    title: clean ? `Order #${clean}` : "Order Details",
    robots: { index: false, follow: false },
  };
}

export default async function OrderDetail({
  params,
}: {
  params: Promise<{ number: string }>;
}) {
  const [{ number }, me] = await Promise.all([params, getCustomer()]);
  const cleanNumber = decodeURIComponent(String(number || "")).trim().toUpperCase();

  if (!me) {
    redirect(`/login?next=${encodeURIComponent(`/account/orders/${cleanNumber}`)}`);
  }

  const result = await getTrackedOrder(cleanNumber, {
    customerId: me.id,
    includeTransactionDetails: true,
  });

  if (result.status === "not_found") {
    notFound();
  }

  if (result.status === "error") {
    return (
      <div className="min-w-0 space-y-4">
        <Link
          href="/account/orders"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[#475569] transition-colors hover:text-[#0A3C2A]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to My Orders</span>
        </Link>
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-2xl border border-[#FACDCD] bg-[#FEF2F2] p-4 text-sm text-[#B42318]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{result.message}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 space-y-3 md:space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href="/account/orders"
          className="inline-flex items-center gap-1.5 rounded-lg py-1 text-sm font-medium text-[#475569] transition-colors hover:text-[#0A3C2A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A3C2A]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          <span>Back to My Orders</span>
        </Link>
      </div>

      <OrderTrackingView
        order={result.order}
        layoutVariant="account"
        maskCustomerPhone={false}
      />
    </div>
  );
}
