import { AlertCircle, Check, CheckCircle2, Package, Truck } from "lucide-react";
import type { TimelineEvent } from "@/lib/order-tracking";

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

export default function ShipmentTimeline({ timeline }: { timeline: TimelineEvent[] }) {
  return (
    <section
      aria-label="Shipment activity timeline"
      data-testid="shipment-timeline"
      className="px-4 pt-1 pb-6 sm:px-8 sm:pb-8"
    >
      {timeline.length > 0 ? (
        <ol className="space-y-0">
          {timeline.map((ev, idx) => {
            const isLast = idx === timeline.length - 1;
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
  );
}
