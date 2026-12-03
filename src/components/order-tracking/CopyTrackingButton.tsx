"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

type CopyTrackingButtonProps = {
  value: string;
  label?: string;
};

/**
 * Tactile clipboard copy button for courier tracking / consignment codes.
 */
export default function CopyTrackingButton({ value, label }: CopyTrackingButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy() {
    if (!value) return;
    let ok = false;

    try {
      if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch {
      ok = false;
    }

    if (!ok && typeof document !== "undefined") {
      try {
        const area = document.createElement("textarea");
        area.value = value;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.top = "0";
        area.style.left = "0";
        area.style.width = "1px";
        area.style.height = "1px";
        area.style.padding = "0";
        area.style.border = "0";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.focus({ preventScroll: true });
        area.select();
        area.setSelectionRange(0, value.length);
        ok = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        ok = false;
      }
    }

    if (ok) {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 2000);
    }
  }

  const ariaLabel = label || `Copy tracking code ${value}`;

  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={handleCopy}
        aria-label={ariaLabel}
        title={copied ? "Copied" : "Copy tracking code"}
        data-copied={copied ? "true" : "false"}
        className={`inline-flex h-8 min-w-8 items-center justify-center rounded-lg px-2 transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1D63B8] active:scale-95 ${
          copied
            ? "bg-[#E3F5EA] text-[#1F7A4D]"
            : "bg-[#E6EFFC] text-[#1D63B8] hover:bg-[#D8E7FA] hover:text-[#154A8A]"
        }`}
      >
        {copied ? (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold leading-none">
            <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={2.5} aria-hidden="true" />
            <span>Copied</span>
          </span>
        ) : (
          <Copy className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" role="status" aria-live="polite">
        {copied ? `Copied ${value} to clipboard` : ""}
      </span>
    </span>
  );
}
