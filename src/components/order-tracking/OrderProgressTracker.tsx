import { Check, ClipboardList, Home, Package, Truck } from "lucide-react";
import type { ProgressStep } from "@/lib/order-tracking";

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

export default function OrderProgressTracker({
  steps,
  isCancelled,
}: {
  steps: ProgressStep[];
  isCancelled: boolean;
}) {
  return (
    <section
      aria-label="Order delivery progress"
      data-testid="order-progress-tracker"
      className="px-3.5 pt-6 pb-5 sm:px-8 sm:pt-7 sm:pb-6"
    >
      <ol className="grid w-full grid-cols-4">
        {steps.map((step, idx) => {
          const prevStepCompletedOrActive = step.state === "completed" || step.state === "current";
          const nextStep = steps[idx + 1];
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
              <div className="relative flex h-10 w-full items-center justify-center sm:h-11">
                {idx > 0 && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-1/2 -left-[0.5px] right-[calc(50%+21px)] h-[2px] -translate-y-1/2 rounded-r-full transition-colors duration-300 sm:right-[calc(50%+26px)] ${
                      prevStepCompletedOrActive && !isCancelled
                        ? "bg-[#2D8A56]"
                        : isCompleted
                          ? "bg-[#2D8A56]"
                          : "bg-[#E2E6EC]"
                    }`}
                  />
                )}

                {idx < steps.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={`absolute top-1/2 left-[calc(50%+21px)] -right-[0.5px] h-[2px] -translate-y-1/2 rounded-l-full transition-colors duration-300 sm:left-[calc(50%+26px)] ${
                      nextStepCompletedOrActive && !isCancelled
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
  );
}
