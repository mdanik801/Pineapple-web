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
      ? "account-tracking-grid grid w-full min-w-0 grid-cols-1 items-start gap-4 md:gap-5"
      : "account-tracking-grid mx-auto grid w-full max-w-[760px] min-w-0 grid-cols-1 items-start gap-4 md:gap-5 lg:max-w-[1200px]";

  return (
    <div className={gridClass}>
      {/* Left Column: Order Tracking Card */}
      <article
        aria-label={`Tracking status for order ${order.order_number}`}
        className="min-w-0 w-full overflow-hidden rounded-[20px] border border-[#E6EAF0] bg-white shadow-[0_12px_32px_-14px_rgba(15,23,42,0.08),0_2px_8px_-4px_rgba(15,23,42,0.04)] md:rounded-[24px]"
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
