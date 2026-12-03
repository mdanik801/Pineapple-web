import {
  AlertCircle,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  ExternalLink,
  Home,
  MapPin,
  Package,
  Truck,
} from "lucide-react";
import SmartImage from "@/components/SmartImage";
import { money } from "@/lib/format";
import type { ProgressStep, TimelineEvent, TrackedOrderViewModel } from "@/lib/order-tracking";
import CopyTrackingButton from "./CopyTrackingButton";

const BADGE_CLASSES: Record<TrackedOrderViewModel["status_badge"]["tone"], string> = {
  green: "bg-[#E3F5EA] text-[#1F7A4D] border-[#CBEAD7]",
  blue: "bg-[#E8F1FD] text-[#1D63B8] border-[#CFE2FA]",
  amber: "bg-[#FEF3C7] text-[#9A5B00] border-[#FDE68A]",
  red: "bg-[#FEECEC] text-[#B42318] border-[#FACDCD]",
};

function StepActiveIcon({ stepKey }: { stepKey: ProgressStep["key"] }) {
  switch (stepKey) {
    case "placed":
      return <ClipboardList className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} aria-hidden="true" />;
    case "packed":
      return <Package className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} aria-hidden="true" />;
    case "shipped":
      return <Truck className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} aria-hidden="true" />;
    case "delivered":
      return <Home className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2} aria-hidden="true" />;
  }
}

function TimelineIcon({ kind }: { kind: TimelineEvent["kind"] }) {
  switch (kind) {
    case "shipped":
    case "transit":
    case "out_for_delivery":
      return <Truck className="h-[18px] w-[18px] sm:h-5 sm:w-5" strokeWidth={1.85} aria-hidden="true" />;
    case "packed":
      return <Package className="h-[18px] w-[18px] sm:h-5 sm:w-5" strokeWidth={1.85} aria-hidden="true" />;
    case "delivered":
      return <CheckCircle2 className="h-[18px] w-[18px] sm:h-5 sm:w-5" strokeWidth={1.85} aria-hidden="true" />;
    case "cancelled":
      return <AlertCircle className="h-[18px] w-[18px] sm:h-5 sm:w-5" strokeWidth={1.85} aria-hidden="true" />;
    case "confirmed":
    case "placed":
    default:
      return <CheckCircle2 className="h-[18px] w-[18px] sm:h-5 sm:w-5" strokeWidth={1.85} aria-hidden="true" />;
  }
}

function formatPaymentLabel(method: string): string {
  const m = method.trim().toLowerCase();
  if (m === "cod") return "Cash on Delivery";
  if (m === "bkash") return "bKash";
  if (m === "nagad") return "Nagad";
  if (m === "sslcommerz" || m === "card") return "Online Payment";
  return method ? method.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "Standard";
}

function maskPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length < 7) return raw;
  const tail = digits.slice(-4);
  const head = digits.length >= 11 ? digits.slice(-11, -8) : digits.slice(0, 3);
  return `${head}••••${tail}`;
}

export default function OrderTrackingView({ order }: { order: TrackedOrderViewModel }) {
  const firstProductName = order.items[0]?.product_name || `Order ${order.order_number}`;
  const itemCountLabel = order.total_items === 1 ? "1 item" : `${order.total_items} items`;
  const placedDate = new Date(order.created_at).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  });

  return (
    <div className="mx-auto grid w-full max-w-[760px] grid-cols-1 gap-5 sm:gap-6 lg:max-w-none lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] lg:items-start lg:gap-7">
      {/* Left Column (~60% desktop): Primary Tracking Card */}
      <article
        aria-label={`Tracking status for order ${order.order_number}`}
        className="min-w-0 w-full overflow-hidden rounded-[24px] border border-[#E6EAF0] bg-white shadow-[0_14px_38px_-12px_rgba(15,23,42,0.09),0_2px_10px_-4px_rgba(15,23,42,0.04)] sm:rounded-[28px]"
      >
        {/* Top Header: Product Thumbnail + Order Summary + Status Pill */}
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

        {/* Estimated Delivery / Delivery Completion Strip */}
        {order.estimated_delivery_text && (
          <div
            data-testid="estimated-delivery-strip"
            className="flex items-center gap-2.5 border-y border-[#EDF0F5] bg-[#F4F6F9] px-4 py-3 text-[12.5px] font-normal text-[#334155] sm:px-8 sm:py-3.5 sm:text-[14px]"
          >
            <Calendar className="h-4 w-4 shrink-0 text-[#5A6577]" strokeWidth={1.85} aria-hidden="true" />
            <span className="min-w-0 break-words leading-snug">{order.estimated_delivery_text}</span>
          </div>
        )}

        {/* Cancelled / Returned Banner when applicable */}
        {order.progress.is_cancelled && (
          <div className="mx-4 mt-5 flex items-start gap-2.5 rounded-xl border border-[#FACDCD] bg-[#FEF2F2] px-3.5 py-3 text-[13px] text-[#B42318] sm:mx-8 sm:mt-6 sm:px-4 sm:text-[14px]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              This order was marked as <strong>{order.status_badge.label}</strong>. No further shipment dispatch will
              occur.
            </span>
          </div>
        )}

        {/* 4-Step Order Progress Tracker */}
        <section
          aria-label="Order delivery progress"
          data-testid="order-progress-tracker"
          className="px-3.5 pt-6 pb-5 sm:px-8 sm:pt-7 sm:pb-6"
        >
          <ol className="grid w-full grid-cols-4">
            {order.progress.steps.map((step, idx) => {
              const prevStepCompletedOrActive =
                step.state === "completed" || step.state === "current";
              const nextStep = order.progress.steps[idx + 1];
              const nextStepCompletedOrActive =
                nextStep && (nextStep.state === "completed" || nextStep.state === "current");

              const isCompleted = step.state === "completed";
              const isCurrent = step.state === "current";

              return (
                <li
                  key={step.key}
                  data-step-key={step.key}
                  data-step-state={step.state}
                  aria-current={isCurrent ? "step" : undefined}
                  className="relative flex min-w-0 flex-col items-center text-center"
                >
                  {/* Step Circle + Horizontal Connector Row */}
                  <div className="relative flex h-10 w-full items-center justify-center sm:h-11">
                    {idx > 0 && (
                      <span
                        aria-hidden="true"
                        className={`absolute top-1/2 -left-[0.5px] right-[calc(50%+21px)] h-[2px] -translate-y-1/2 rounded-r-full transition-colors duration-300 sm:right-[calc(50%+26px)] ${
                          prevStepCompletedOrActive && !order.progress.is_cancelled
                            ? "bg-[#2D8A56]"
                            : isCompleted
                              ? "bg-[#2D8A56]"
                              : "bg-[#E2E6EC]"
                        }`}
                      />
                    )}

                    {idx < order.progress.steps.length - 1 && (
                      <span
                        aria-hidden="true"
                        className={`absolute top-1/2 left-[calc(50%+21px)] -right-[0.5px] h-[2px] -translate-y-1/2 rounded-l-full transition-colors duration-300 sm:left-[calc(50%+26px)] ${
                          nextStepCompletedOrActive && !order.progress.is_cancelled
                            ? "bg-[#2D8A56]"
                            : nextStep?.state === "completed"
                              ? "bg-[#2D8A56]"
                              : "bg-[#E2E6EC]"
                        }`}
                      />
                    )}

                    {isCompleted ? (
                      <span className="relative z-10 flex h-[32px] w-[32px] items-center justify-center rounded-full bg-[#2D8A56] text-white shadow-[0_2px_6px_rgba(45,138,86,0.22)] sm:h-[40px] sm:w-[40px]">
                        <Check className="h-4 w-4 sm:h-[18px] sm:w-[18px]" strokeWidth={2.75} aria-hidden="true" />
                      </span>
                    ) : isCurrent ? (
                      <span className="relative z-10 flex h-[36px] w-[36px] items-center justify-center rounded-full border-[2.5px] border-[#1D63B8] bg-white text-[#1D63B8] shadow-[0_3px_10px_rgba(29,99,184,0.14)] sm:h-[44px] sm:w-[44px]">
                        <StepActiveIcon stepKey={step.key} />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="relative z-10 flex h-[30px] w-[30px] items-center justify-center rounded-full border-[1.75px] border-[#CBD5E1] bg-white sm:h-[38px] sm:w-[38px]"
                      />
                    )}
                  </div>

                  {/* Step Label */}
                  <span
                    data-step-label={step.key}
                    className={`mt-2 px-0.5 text-[11.5px] leading-tight whitespace-nowrap min-[375px]:text-[12.5px] sm:mt-2.5 sm:text-[14px] ${
                      isCurrent
                        ? "font-semibold text-[#111827]"
                        : isCompleted
                          ? "font-medium text-[#1E293B]"
                          : "font-normal text-[#64748B]"
                    }`}
                  >
                    {step.label}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Courier Information Card (#F7F3EA warm sand box) — Rendered strictly when real courier data exists */}
        {order.courier && (
          <section aria-label="Courier tracking details" className="px-4 pb-5 sm:px-8 sm:pb-6">
            <div
              data-testid="courier-info-box"
              className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#EFE7D6] bg-[#F7F3EA] px-4 py-3.5 sm:px-6 sm:py-5"
            >
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium text-[#475569] sm:text-[15px]">{order.courier.name}</p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2 sm:gap-2.5">
                  <span
                    data-testid="courier-tracking-code"
                    className="font-mono text-[15px] font-bold tracking-[0.01em] text-[#0F172A] break-all min-[375px]:text-[17px] sm:text-[20px]"
                  >
                    {order.courier.code}
                  </span>
                  <CopyTrackingButton
                    value={order.courier.code}
                    label={`Copy tracking code ${order.courier.code}`}
                  />
                </div>
              </div>

              {order.courier.trackUrl && (
                <a
                  href={order.courier.trackUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  data-testid="courier-track-link"
                  aria-label={`Track shipment on ${order.courier.name} (opens in a new tab)`}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-[14px] font-semibold text-[#1D63B8] transition-colors hover:bg-[#1D63B8]/10 hover:text-[#154A8A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D63B8] sm:text-[16px]"
                >
                  <span>Track</span>
                  <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
                </a>
              )}
            </div>
          </section>
        )}

        {/* Vertical Shipment Activity Timeline (Newest first) */}
        <section aria-label="Shipment activity timeline" data-testid="shipment-timeline" className="px-4 pt-1 pb-6 sm:px-8 sm:pb-8">
          {order.timeline.length > 0 ? (
            <ol className="space-y-0">
              {order.timeline.map((ev, idx) => {
                const isLast = idx === order.timeline.length - 1;
                const isActive = ev.status === "active";
                const isCompleted = ev.status === "completed";
                const isPending = ev.status === "pending";
                const isCancelledEv = ev.status === "cancelled";
                const isHighlightedGreen = isActive || (isCompleted && Boolean(ev.isFinalCompleted));

                return (
                  <li
                    key={ev.id}
                    data-timeline-state={ev.status}
                    data-timeline-final={ev.isFinalCompleted ? "true" : undefined}
                    aria-current={isActive ? "step" : undefined}
                    className="relative flex items-stretch gap-3.5 sm:gap-4"
                  >
                    {/* Left Icon + Check Indicator + Vertical Connector Column */}
                    <div className="flex w-9 shrink-0 flex-col items-center sm:w-10">
                      <span
                        className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] border motion-safe:transition-colors motion-safe:duration-300 sm:h-10 sm:w-10 ${
                          isCancelledEv
                            ? "border-[#FACDCD] bg-[#FEECEC] text-[#B42318]"
                            : isActive
                              ? "border-[#9CD9B3] bg-[#E7F5EC] text-[#16834A] ring-2 ring-[#16834A]/20 shadow-[0_2px_10px_rgba(22,131,74,0.16)]"
                              : isCompleted
                                ? "border-[#CBEAD7] bg-[#E7F5EC] text-[#16834A]"
                                : "border-[#E2E8F0] bg-[#F1F5F9] text-[#94A3B8]"
                        }`}
                      >
                        <TimelineIcon kind={ev.kind} />
                        {isCompleted && (
                          <span
                            aria-label="Completed"
                            className="absolute -right-1 -bottom-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#16834A] text-white ring-2 ring-white"
                          >
                            <Check className="h-2.5 w-2.5" strokeWidth={3} aria-hidden="true" />
                          </span>
                        )}
                      </span>
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className={`my-1.5 min-h-[22px] w-[1.5px] flex-1 rounded-full motion-safe:transition-colors motion-safe:duration-300 ${
                            isPending || isCancelledEv ? "bg-[#E2E6EC]" : "bg-[#16834A]/40"
                          }`}
                        />
                      )}
                    </div>

                    {/* Right Content Column */}
                    <div className={`min-w-0 flex-1 ${isLast ? "pb-1" : "pb-5 sm:pb-6"}`}>
                      <div
                        className={
                          isHighlightedGreen
                            ? "rounded-2xl border border-[#BCE3CA] border-l-[3.5px] border-l-[#16834A] bg-[#E7F5EC] px-3.5 py-2.5 motion-safe:transition-colors motion-safe:duration-300 sm:px-4 sm:py-3"
                            : isCancelledEv
                              ? "rounded-2xl border border-[#FACDCD] border-l-[3.5px] border-l-[#B42318] bg-[#FEF2F2] px-3.5 py-2.5 motion-safe:transition-colors motion-safe:duration-300 sm:px-4 sm:py-3"
                              : "pt-0.5"
                        }
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p
                            className={`text-[14.5px] leading-snug sm:text-[16px] ${
                              isCancelledEv
                                ? "font-semibold text-[#B42318]"
                                : isHighlightedGreen
                                  ? "font-semibold text-[#16834A]"
                                  : isPending
                                    ? "font-medium text-[#64748B]"
                                    : "font-semibold text-[#111827]"
                            }`}
                          >
                            {ev.title}
                          </p>
                          {isActive && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#16834A] px-2 py-0.5 text-[10.5px] font-semibold tracking-[0.03em] text-white uppercase">
                              <span className="h-1.5 w-1.5 rounded-full bg-white" aria-hidden="true" />
                              Active
                            </span>
                          )}
                          {isCompleted && ev.isFinalCompleted && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-[#16834A] px-2 py-0.5 text-[10.5px] font-semibold tracking-[0.03em] text-white uppercase">
                              <Check className="h-3 w-3" strokeWidth={2.75} aria-hidden="true" />
                              Completed
                            </span>
                          )}
                          {isPending && (
                            <span className="inline-flex items-center rounded-full border border-[#E2E8F0] bg-[#F1F5F9] px-2 py-0.5 text-[10.5px] font-medium text-[#64748B]">
                              Pending
                            </span>
                          )}
                        </div>
                        <p
                          className={`mt-0.5 text-[12.5px] leading-relaxed sm:text-[14px] ${
                            isPending ? "text-[#94A3B8]" : isHighlightedGreen ? "text-[#1E293B]" : "text-[#475569]"
                          }`}
                        >
                          {ev.timestamp}
                        </p>
                        {ev.location && (
                          <p
                            className={`mt-0.5 text-[12.5px] leading-relaxed sm:text-[14px] ${
                              isPending ? "text-[#94A3B8]" : isHighlightedGreen ? "text-[#334155]" : "text-[#475569]"
                            }`}
                          >
                            {ev.location}
                          </p>
                        )}
                        {ev.description && ev.description !== ev.location && ev.description !== ev.title && (
                          <p
                            className={`mt-0.5 break-words text-[12.5px] leading-relaxed sm:text-[13.5px] ${
                              isPending ? "text-[#94A3B8]" : isHighlightedGreen ? "text-[#475569]" : "text-[#64748B]"
                            }`}
                          >
                            {ev.description}
                          </p>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          ) : (
            <p className="rounded-xl border border-[#EAEEF4] bg-[#F8FAFC] px-4 py-3 text-[13px] text-[#64748B] sm:text-[14px]">
              Shipment updates will appear here as your order is processed.
            </p>
          )}
        </section>
      </article>

      {/* Right Column (~40% desktop): Order Details & Summary */}
      <section
        aria-label="Order items and delivery summary"
        className="min-w-0 w-full rounded-[24px] border border-[#E6EAF0] bg-white p-5 shadow-[0_10px_28px_-14px_rgba(15,23,42,0.07)] sm:rounded-[28px] sm:p-7 lg:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EDF0F5] pb-4">
          <h3 className="text-[15px] font-semibold text-[#111827] sm:text-[17px]">Order Details</h3>
          <span className="text-[12.5px] text-[#64748B] sm:text-[13.5px]">Placed on {placedDate}</span>
        </div>

        {/* Itemized Products */}
        <ul className="divide-y divide-[#F1F3F6] py-1">
          {order.items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-3.5 sm:gap-4">
              <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#EAEEF4] bg-[#F4F6F9] sm:h-14 sm:w-14">
                {item.thumbnail ? (
                  <SmartImage
                    src={item.thumbnail}
                    alt={item.product_name}
                    fill
                    sizes="56px"
                    className="object-cover"
                  />
                ) : (
                  <Package className="h-5 w-5 text-[#94A3B8]" aria-hidden="true" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="break-words text-[13.5px] font-medium text-[#111827] sm:text-[14.5px]">
                  {item.product_name}
                </p>
                <p className="mt-0.5 text-[12px] text-[#64748B] sm:text-[13px]">
                  {item.variant_title ? `${item.variant_title} • ` : ""}
                  Qty {item.quantity} × {money(item.unit_price)}
                </p>
              </div>
              <p className="shrink-0 text-right text-[13.5px] font-semibold text-[#111827] tabular-nums sm:text-[14.5px]">
                {money(item.line_subtotal)}
              </p>
            </li>
          ))}
        </ul>

        {/* Delivery Address + Totals Stack (2-col on tablet, stacked neatly inside 40% right desktop col) */}
        <div className="mt-3 grid grid-cols-1 gap-4 border-t border-[#EDF0F5] pt-5 sm:grid-cols-2 sm:gap-5 lg:grid-cols-1 lg:gap-4">
          <div className="min-w-0 space-y-2 rounded-2xl bg-[#F8FAFC] p-4 text-[13px] sm:text-[13.5px]">
            <div className="flex items-center gap-2 font-semibold text-[#111827]">
              <MapPin className="h-4 w-4 shrink-0 text-[#1D63B8]" aria-hidden="true" />
              <span>Delivery Information</span>
            </div>
            <p className="font-medium text-[#1E293B]">{order.customer_name}</p>
            <p className="break-words text-[#475569]">{order.shipping_address}</p>
            {(order.shipping_city || order.shipping_zone) && (
              <p className="text-[#475569]">
                {[order.shipping_city, order.shipping_zone].filter(Boolean).join(", ")}
              </p>
            )}
            <p className="text-[#64748B] tabular-nums">Phone: {maskPhone(order.customer_phone)}</p>
          </div>

          <div className="min-w-0 space-y-2 rounded-2xl bg-[#F8FAFC] p-4 text-[13px] sm:text-[13.5px]">
            <div className="flex items-center gap-2 font-semibold text-[#111827]">
              <CreditCard className="h-4 w-4 shrink-0 text-[#1D63B8]" aria-hidden="true" />
              <span>Payment &amp; Summary</span>
            </div>
            <div className="flex justify-between gap-2 text-[#475569]">
              <span>Method</span>
              <span className="font-medium text-[#1E293B]">
                {formatPaymentLabel(order.payment_method)}
                {order.payment_status ? ` (${order.payment_status})` : ""}
              </span>
            </div>
            {order.invoice_number && (
              <div className="flex justify-between gap-2 text-[#475569]">
                <span>Invoice</span>
                <span className="font-mono font-medium text-[#1E293B]">{order.invoice_number}</span>
              </div>
            )}
            <div className="flex justify-between gap-2 text-[#475569] tabular-nums">
              <span>Subtotal</span>
              <span>{money(order.gross_sales)}</span>
            </div>
            {order.total_discount > 0 && (
              <div className="flex justify-between gap-2 text-[#1F7A4D] tabular-nums">
                <span>Discount</span>
                <span>-{money(order.total_discount)}</span>
              </div>
            )}
            <div className="flex justify-between gap-2 text-[#475569] tabular-nums">
              <span>Shipping</span>
              <span>{order.shipping_charge === 0 ? "Free" : money(order.shipping_charge)}</span>
            </div>
            <div className="flex justify-between gap-2 border-t border-[#E2E6EC] pt-2 text-[14.5px] font-semibold text-[#111827] tabular-nums sm:text-[15.5px]">
              <span>Total</span>
              <span>{money(order.net_order_total)}</span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
