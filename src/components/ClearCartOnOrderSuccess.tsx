"use client";

import { useEffect } from "react";
import { useStore } from "@/lib/store";

const PENDING_ATTEMPT_KEY = "pa_pending_bkash_attempt";

export default function ClearCartOnOrderSuccess({
  shouldClear,
  buyNowProductId,
}: {
  shouldClear: boolean;
  buyNowProductId?: string | null;
}) {
  const { clear, buyNow, setBuyNow } = useStore();

  useEffect(() => {
    if (!shouldClear) return;
    try {
      sessionStorage.removeItem(PENDING_ATTEMPT_KEY);
    } catch {}
    if (buyNow && (!buyNowProductId || buyNow.productId === buyNowProductId)) {
      setBuyNow(null);
    } else {
      clear();
    }
  }, [shouldClear, buyNow, buyNowProductId, clear, setBuyNow]);

  return null;
}
