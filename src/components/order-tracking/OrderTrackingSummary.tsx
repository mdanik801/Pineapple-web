import { AlertCircle, Calendar, Package } from "lucide-react";
import SmartImage from "@/components/SmartImage";
import { money } from "@/lib/format";
import type { TrackedOrderViewModel } from "@/lib/order-tracking";

const BADGE_CLASSES: Record<TrackedOrderViewModel["status_badge"]["tone"], string> = {
  green: "bg-[#E3F5EA] text-[#1F7A4D] border-[#CBEAD7]",
  blue: "bg-[#E8F1FD] text-[#1D63B8] border-[#CFE2FA]",
  amber: "bg-[#FEF3C7] text-[#9A5B00] border-[#FDE68A]",
  red: "bg-[#FEECEC] text-[#B42318] border-[#FACDCD]",
};

export default function OrderTrackingSummary({ order }: { order: TrackedOrderViewModel }) {
  const firstProductName = order.items[0]?.product_name || `Order ${order.order_number}`;
  const itemCountLabel = order.total_items === 1 ? "1 item" : `${order.total_items} items`;

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-4 py-4 md:flex-nowrap md:gap-4 md:px-6 md:py-5">
        <div className="flex min-w-[175px] flex-1 items-center gap-3 md:min-w-0 md:gap-3.5 xl:gap-4">
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#EAEEF4] bg-[#F4F6F9] md:h-14 md:w-14 md:rounded-2xl xl:h-16 xl:w-16">
            {order.primary_thumbnail ? (
              <SmartImage
                src={order.primary_thumbnail}
                alt={firstProductName}
                fill
                sizes="(max-width: 768px) 48px, (max-width: 1280px) 56px, 64px"
                className="object-cover"
                priority
              />
            ) : (
              <Package className="h-6 w-6 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="break-words text-[16px] font-semibold leading-snug tracking-[-0.015em] text-[#111827] min-[390px]:text-[17.5px] md:text-[18.5px] xl:text-[21px]">
              Order <span className="whitespace-nowrap">#{order.order_number}</span>
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[12.5px] font-normal text-[#64748B] tabular-nums md:text-[13.5px] xl:text-[14.5px]">
              <span>{itemCountLabel}</span>
              <span aria-hidden="true" className="text-[#94A3B8]">
                •
              </span>
              <span>{money(order.net_order_total)} total</span>
            </p>
          </div>
        </div>

        <span
          data-testid="order-status-badge"
          className={`inline-flex shrink-0 items-center justify-center rounded-full border px-3 py-1 text-[12px] font-medium leading-none tracking-[0.01em] whitespace-nowrap md:px-3.5 md:py-1.5 md:text-[13px] ${BADGE_CLASSES[order.status_badge.tone]}`}
        >
          {order.status_badge.label}
        </span>
      </header>

      {order.estimated_delivery_text && (
        <div
          data-testid="estimated-delivery-strip"
          className="flex items-center gap-2.5 border-y border-[#EDF0F5] bg-[#F4F6F9] px-4 py-3 text-[12.5px] font-normal text-[#334155] md:px-6 md:py-3.5 md:text-[13.5px]"
        >
          <Calendar className="h-4 w-4 shrink-0 text-[#5A6577]" strokeWidth={1.85} aria-hidden="true" />
          <span className="min-w-0 break-words leading-snug">{order.estimated_delivery_text}</span>
        </div>
      )}

      {order.progress.is_cancelled && (
        <div className="mx-4 mt-5 flex items-start gap-2.5 rounded-xl border border-[#FACDCD] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#B42318] md:mx-6 md:mt-6 md:text-[14px]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            This order was marked as <strong>{order.status_badge.label}</strong>. No further shipment dispatch will
            occur.
          </span>
        </div>
      )}
    </>
  );
}
