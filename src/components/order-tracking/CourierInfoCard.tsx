import { ExternalLink } from "lucide-react";
import type { CourierDisplayInfo } from "@/lib/order-tracking";
import CopyTrackingButton from "./CopyTrackingButton";

export default function CourierInfoCard({ courier }: { courier: CourierDisplayInfo | null }) {
  if (!courier) return null;

  return (
    <section aria-label="Courier tracking details" className="px-4 pb-5 sm:px-8 sm:pb-6">
      <div
        data-testid="courier-info-box"
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#EFE7D6] bg-[#F7F3EA] px-4 py-3.5 sm:px-6 sm:py-5"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-medium text-[#475569] sm:text-[15px]">{courier.name}</p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 sm:gap-2.5">
            <span
              data-testid="courier-tracking-code"
              className="font-mono text-[15px] font-bold tracking-[0.01em] text-[#0F172A] break-all min-[375px]:text-[17px] sm:text-[20px]"
            >
              {courier.code}
            </span>
            <CopyTrackingButton value={courier.code} label={`Copy tracking code ${courier.code}`} />
          </div>
        </div>

        {courier.trackUrl && (
          <a
            href={courier.trackUrl}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="courier-track-link"
            aria-label={`Track shipment on ${courier.name} (opens in a new tab)`}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-2 text-[14px] font-semibold text-[#1D63B8] transition-colors hover:bg-[#1D63B8]/10 hover:text-[#154A8A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D63B8] sm:text-[16px]"
          >
            <span>Track</span>
            <ExternalLink className="h-3.5 w-3.5 opacity-80" aria-hidden="true" />
          </a>
        )}
      </div>
    </section>
  );
}
