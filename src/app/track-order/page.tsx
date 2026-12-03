import Link from "next/link";
import { AlertCircle, ArrowRight, PackageSearch, ShieldCheck } from "lucide-react";
import { phoneKey } from "@/lib/customers";
import { getTrackedOrder, type TrackedOrderViewModel } from "@/lib/order-tracking";
import OrderTrackingView from "@/components/order-tracking/OrderTrackingView";

export const metadata = {
  title: "Track Order",
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function TrackOrder({
  searchParams,
}: {
  searchParams: Promise<{ n?: string; p?: string }>;
}) {
  const { n = "", p = "" } = await searchParams;
  const number = n.trim().toUpperCase();
  const rawPhone = p.trim();
  const normalizedPhone = phoneKey(rawPhone);

  let trackedOrder: TrackedOrderViewModel | null = null;
  let errorMsg = "";
  let infoMsg = "";

  if (number && rawPhone) {
    if (normalizedPhone.length !== 11) {
      errorMsg = "Please enter a valid 11-digit mobile number used when placing this order.";
    } else {
      const result = await getTrackedOrder(number, {
        verifyPhone: (dbPhone) => phoneKey(dbPhone) === normalizedPhone,
      });
      if (result.status === "ok") {
        trackedOrder = result.order;
      } else if (result.status === "error") {
        errorMsg = result.message;
      } else {
        errorMsg = "No order found with that order number and mobile number. Please check and try again.";
      }
    }
  } else if (number && !rawPhone) {
    infoMsg = `Enter the mobile number used for Order #${number} to view live shipment tracking.`;
  } else if (!number && rawPhone) {
    errorMsg = "Please enter your order number along with your mobile number.";
  }

  return (
    <div className="-mb-12 min-h-[calc(100vh-140px)] bg-[#F1F3F6] pb-12 sm:-mb-16 sm:pb-16">
      <div className="mx-auto w-full max-w-[1160px] px-3 py-6 min-[375px]:px-4 sm:px-6 sm:py-10 lg:px-8">
        {/* Centered Header & Lookup Controls */}
        <div className="mx-auto w-full max-w-[760px]">
          <header className="text-center">
            <h1 className="font-serif text-[24px] font-semibold tracking-tight text-[#111827] sm:text-[32px]">
              Track your order
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[#64748B] sm:text-[14.5px]">
              No account needed. Enter your order number and the mobile number used at checkout.
            </p>
          </header>

          {/* Order Lookup Form Card */}
          <form
            method="get"
            action="/track-order"
            className="mt-5 grid gap-3 rounded-[20px] border border-[#E6EAF0] bg-white p-4 shadow-[0_6px_22px_-12px_rgba(15,23,42,0.08)] sm:mt-6 sm:grid-cols-[1fr_1fr_auto] sm:items-end sm:gap-3.5 sm:rounded-[24px] sm:p-5"
          >
            <div className="min-w-0">
              <label
                htmlFor="track-order-number"
                className="block text-[11px] font-semibold tracking-[0.06em] text-[#475569] uppercase"
              >
                Order Number
              </label>
              <input
                id="track-order-number"
                name="n"
                type="text"
                required
                autoComplete="off"
                defaultValue={number}
                placeholder="e.g. PA-273196"
                className="mt-1.5 h-11 w-full rounded-xl border border-[#DCE2EA] bg-[#F8FAFC] px-3.5 text-[14px] font-medium text-[#111827] uppercase transition-colors placeholder:normal-case placeholder:text-[#94A3B8] focus:border-[#0A3C2A] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="min-w-0">
              <label
                htmlFor="track-order-phone"
                className="block text-[11px] font-semibold tracking-[0.06em] text-[#475569] uppercase"
              >
                Mobile Number
              </label>
              <input
                id="track-order-phone"
                name="p"
                type="tel"
                inputMode="tel"
                required
                autoComplete="tel"
                defaultValue={rawPhone}
                placeholder="e.g. 017XXXXXXXX"
                className="mt-1.5 h-11 w-full rounded-xl border border-[#DCE2EA] bg-[#F8FAFC] px-3.5 text-[14px] font-medium text-[#111827] transition-colors placeholder:text-[#94A3B8] focus:border-[#0A3C2A] focus:bg-white focus:outline-none"
              />
            </div>

            <button
              type="submit"
              className="inline-flex h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#0A3C2A] px-5 text-[13.5px] font-semibold tracking-wide text-white shadow-xs transition-colors hover:bg-[#072b1e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0A3C2A] sm:w-auto sm:px-6"
            >
              <span>Track Order</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </button>
          </form>

          {/* Prompt / Info Alert */}
          {infoMsg && (
            <div
              role="status"
              className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#CFE2FA] bg-[#EDF3FC] px-4 py-3 text-[13px] text-[#154A8A] sm:mt-5 sm:text-[14px]"
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#1D63B8]" aria-hidden="true" />
              <span>{infoMsg}</span>
            </div>
          )}

          {/* Validation / Not-Found / Error Alert */}
          {errorMsg && (
            <div
              role="alert"
              data-testid="track-order-error"
              className="mt-4 flex items-start gap-2.5 rounded-2xl border border-[#FACDCD] bg-[#FEF2F2] px-4 py-3.5 text-[13px] text-[#B42318] sm:mt-5 sm:text-[14px]"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Matched Order Tracking & Order Details Two-Column Workspace */}
        {trackedOrder ? (
          <div className="mt-6 sm:mt-8">
            <OrderTrackingView order={trackedOrder} />
          </div>
        ) : (
          /* Centered Empty State Card */
          <div
            data-testid="track-order-empty"
            className="mx-auto mt-5 w-full max-w-[760px] rounded-[24px] border border-[#E6EAF0] bg-white p-6 text-center shadow-[0_10px_28px_-14px_rgba(15,23,42,0.06)] sm:mt-7 sm:rounded-[28px] sm:p-10"
          >
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#EDF3FC] text-[#1D63B8]">
              <PackageSearch className="h-6 w-6" strokeWidth={1.85} aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-[16px] font-semibold text-[#111827] sm:text-[18px]">
              Real-time shipment status
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-[13px] leading-relaxed text-[#64748B] sm:text-[14px]">
              You&apos;ll find your order number on your order confirmation screen or invoice. Already have a Pineapple
              account?
            </p>
            <Link
              href="/account/orders"
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-[#DCE2EA] bg-[#F8FAFC] px-4 py-2 text-[13px] font-semibold text-[#0A3C2A] transition-colors hover:border-[#0A3C2A]/30 hover:bg-[#eef4f0] sm:text-[13.5px]"
            >
              <span>Sign in to view all orders</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
