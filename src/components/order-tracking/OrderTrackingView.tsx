import type { TrackedOrderViewModel } from "@/lib/order-tracking";
import CourierInfoCard from "./CourierInfoCard";
import OrderDetailsCard from "./OrderDetailsCard";
import OrderProgressTracker from "./OrderProgressTracker";
import OrderTrackingSummary from "./OrderTrackingSummary";
import ShipmentTimeline from "./ShipmentTimeline";

export default function OrderTrackingView({
  order,
  layoutVariant = "public",
  maskCustomerPhone,
}: {
  order: TrackedOrderViewModel;
  layoutVariant?: "public" | "account";
  maskCustomerPhone?: boolean;
}) {
  const shouldMaskPhone = maskCustomerPhone ?? layoutVariant === "public";
  const gridClass =
    layoutVariant === "account"
      ? "grid w-full max-w-[1180px] grid-cols-1 gap-5 sm:gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:items-start xl:gap-6"
      : "mx-auto grid w-full max-w-[760px] grid-cols-1 gap-5 sm:gap-6 lg:max-w-none lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start lg:gap-7";

  return (
    <div className={gridClass}>
      {/* Left Column (~60% desktop): Primary Tracking Card */}
      <article
        aria-label={`Tracking status for order ${order.order_number}`}
        className="min-w-0 w-full overflow-hidden rounded-[24px] border border-[#E6EAF0] bg-white shadow-[0_14px_38px_-12px_rgba(15,23,42,0.09),0_2px_10px_-4px_rgba(15,23,42,0.04)] sm:rounded-[28px]"
      >
        <OrderTrackingSummary order={order} />
        <OrderProgressTracker
          steps={order.progress.steps}
          isCancelled={order.progress.is_cancelled}
        />
        <CourierInfoCard courier={order.courier} />
        <ShipmentTimeline timeline={order.timeline} />
      </article>

      {/* Right Column (~40% desktop): Order Details & Summary */}
      <OrderDetailsCard
        order={order}
        layoutVariant={layoutVariant}
        maskCustomerPhone={shouldMaskPhone}
      />
    </div>
  );
}
