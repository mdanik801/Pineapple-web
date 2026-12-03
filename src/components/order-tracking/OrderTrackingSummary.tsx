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
      <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2.5 px-3.5 py-4 min-[375px]:px-4 sm:flex-nowrap sm:gap-4 sm:px-8 sm:py-6">
        <div className="flex min-w-[195px] flex-1 items-center gap-2.5 min-[375px]:gap-3 sm:min-w-0 sm:gap-4">
          <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#EAEEF4] bg-[#F4F6F9] min-[375px]:h-[52px] min-[375px]:w-[52px] sm:h-[68px] sm:w-[68px] sm:rounded-2xl">
            {order.primary_thumbnail ? (
              <SmartImage
                src={order.primary_thumbnail}
                alt={firstProductName}
                fill
                sizes="(max-width: 640px) 52px, 68px"
                className="object-cover"
                priority
              />
            ) : (
              <Package className="h-6 w-6 text-[#64748B]" strokeWidth={1.75} aria-hidden="true" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="break-words text-[15.5px] font-semibold leading-snug tracking-[-0.015em] text-[#111827] min-[390px]:text-[17.5px] sm:text-[22px]">
              Order <span className="whitespace-nowrap">#{order.order_number}</span>
            </h2>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[12px] font-normal text-[#64748B] tabular-nums min-[375px]:text-[13px] sm:mt-1 sm:text-[15px]">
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
          className={`inline-flex shrink-0 items-center justify-center rounded-full border px-2.5 py-1 text-[11.5px] font-medium leading-none tracking-[0.01em] whitespace-nowrap min-[375px]:px-3 min-[375px]:text-[12px] sm:px-3.5 sm:py-1.5 sm:text-[13.5px] ${BADGE_CLASSES[order.status_badge.tone]}`}
        >
          {order.status_badge.label}
        </span>
      </header>

      {order.estimated_delivery_text && (
        <div
          data-testid="estimated-delivery-strip"
          className="flex items-center gap-2.5 border-y border-[#EDF0F5] bg-[#F4F6F9] px-4 py-3 text-[12.5px] font-normal text-[#334155] sm:px-8 sm:py-3.5 sm:text-[14px]"
        >
          <Calendar className="h-4 w-4 shrink-0 text-[#5A6577]" strokeWidth={1.85} aria-hidden="true" />
          <span className="min-w-0 break-words leading-snug">{order.estimated_delivery_text}</span>
        </div>
      )}

      {order.progress.is_cancelled && (
        <div className="mx-4 mt-5 flex items-start gap-2.5 rounded-xl border border-[#FACDCD] bg-[#FEF2F2] px-3.5 py-3 text-[13px] text-[#B42318] sm:mx-8 sm:mt-6 sm:px-4 sm:text-[14px]">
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
