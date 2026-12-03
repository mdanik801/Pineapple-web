export type OrderStatusHistoryRow = {
  new_status: string;
  previous_status?: string | null;
  comment: string | null;
  created_at: string;
};

export type CourierShipmentRow = {
  id: string;
  provider: string | null;
  consignment_id: string | null;
  tracking_code: string | null;
  tracking_url: string | null;
  status: string | null;
  courier_status: string | null;
  recipient_city: string | null;
  recipient_zone: string | null;
  created_at: string;
  updated_at: string;
};

export type CourierTrackingEventRow = {
  id: string;
  provider: string | null;
  status: string | null;
  courier_status: string | null;
  event_time: string | null;
  location: string | null;
  description: string | null;
  notes: string | null;
  created_at: string;
};

export type DispatchRecordRow = {
  id: string;
  dispatch_method: string | null;
  courier_name: string | null;
  notes: string | null;
  status: string | null;
  dispatched_at: string | null;
  created_at: string;
};

export type TimelineEventStatus = "completed" | "active" | "pending" | "cancelled";

export type TimelineEvent = {
  id: string;
  kind:
    | "confirmed"
    | "packed"
    | "shipped"
    | "transit"
    | "out_for_delivery"
    | "delivered"
    | "cancelled"
    | "placed";
  status: TimelineEventStatus;
  isFinalCompleted?: boolean;
  title: string;
  timestamp: string;
  location: string | null;
  description: string | null;
};

const COURIER_LABELS: Record<string, string> = {
  steadfast: "Steadfast Courier",
  pathao: "Pathao Courier",
  redx: "RedX Courier",
  paperfly: "Paperfly",
  ecourier: "eCourier",
};

export function formatProviderName(raw: string | null | undefined): string {
  const clean = String(raw || "").trim();
  if (!clean) return "Courier Partner";
  const mapped = COURIER_LABELS[clean.toLowerCase()];
  if (mapped) return mapped;
  return clean
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatTimelineDateTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-US", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Dhaka",
  });
}

function mapStatusTitle(statusRaw: string): {
  title: string;
  kind: TimelineEvent["kind"];
  stageRank: number;
} {
  const s = statusRaw.trim().toLowerCase();
  if (s === "pending") return { title: "Order Placed", kind: "placed", stageRank: 1 };
  if (s === "confirmed") return { title: "Order Confirmed", kind: "confirmed", stageRank: 2 };
  if (s === "processing" || s === "packed") return { title: "Packing & QC", kind: "packed", stageRank: 3 };
  if (s === "shipped" || s === "dispatched" || s === "submitted") {
    return { title: "Shipped", kind: "shipped", stageRank: 4 };
  }
  if (s === "in_transit") return { title: "In Transit", kind: "transit", stageRank: 5 };
  if (s === "out_for_delivery") {
    return { title: "Out for Delivery", kind: "out_for_delivery", stageRank: 6 };
  }
  if (s === "delivered") return { title: "Delivered", kind: "delivered", stageRank: 7 };
  if (s === "cancelled" || s === "returned" || s === "refunded") {
    return { title: s.charAt(0).toUpperCase() + s.slice(1), kind: "cancelled", stageRank: 99 };
  }
  return {
    title: statusRaw.replace(/[_-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    kind: "transit",
    stageRank: 5,
  };
}

function getCanonicalMaxStageRank(
  orderStatus: string,
  shipmentStatus: string | null | undefined
): { rank: number; isDelivered: boolean; isCancelled: boolean } {
  const o = orderStatus.trim().toLowerCase();
  const c = String(shipmentStatus || "").trim().toLowerCase();

  if (o === "cancelled" || o === "returned" || o === "refunded") {
    return { rank: 99, isDelivered: false, isCancelled: true };
  }
  if (o === "delivered" || c === "delivered") {
    return { rank: 7, isDelivered: true, isCancelled: false };
  }
  if (o === "out_for_delivery" || c === "out_for_delivery") {
    return { rank: 6, isDelivered: false, isCancelled: false };
  }
  if (o === "in_transit" || c === "in_transit") {
    return { rank: 5, isDelivered: false, isCancelled: false };
  }
  if (o === "shipped" || o === "dispatched" || c === "submitted") {
    return { rank: 4, isDelivered: false, isCancelled: false };
  }
  if (o === "processing" || o === "packed") {
    return { rank: 3, isDelivered: false, isCancelled: false };
  }
  if (o === "confirmed") {
    return { rank: 2, isDelivered: false, isCancelled: false };
  }
  return { rank: 1, isDelivered: false, isCancelled: false };
}

type RawTimelineCandidate = {
  ts: number;
  stageRank: number;
  sourcePriority: number;
  source: "cte" | "osh" | "dr";
  forcePending: boolean;
  isCancelled: boolean;
  item: Omit<TimelineEvent, "status" | "isFinalCompleted">;
};

/**
 * Builds a unified, newest-first shipment activity timeline from genuine database rows,
 * safely deduplicating redundant status clicks and dynamically classifying each step as
 * "active", "completed", "pending", or "cancelled" strictly from server state.
 */
export function buildUnifiedTimeline(
  order: {
    order_status?: unknown;
    created_at?: unknown;
    shipping_city?: unknown;
  },
  statusHistory: OrderStatusHistoryRow[],
  trackingEvents: CourierTrackingEventRow[],
  dispatchRecords: DispatchRecordRow[],
  latestShipment: Pick<CourierShipmentRow, "status"> | null
): TimelineEvent[] {
  const candidates: RawTimelineCandidate[] = [];

  for (let idx = 0; idx < trackingEvents.length; idx++) {
    const ev = trackingEvents[idx];
    const stamp = ev.event_time || ev.created_at;
    const ms = +new Date(stamp);
    if (Number.isNaN(ms)) continue;

    const rawStatus = String(ev.status || "").trim().toLowerCase();
    const rawCourierStatus = ev.courier_status?.trim() || "";
    const mapped = mapStatusTitle(rawStatus || rawCourierStatus || "in_transit");
    const isCancelled = mapped.kind === "cancelled";
    const forcePending = rawStatus === "pending" || rawStatus === "queued";

    const title =
      rawCourierStatus && !/^manually submitted by admin$/i.test(rawCourierStatus)
        ? rawCourierStatus
        : rawStatus === "submitted"
          ? `Handed Over to ${formatProviderName(ev.provider)}`
          : mapped.title;

    const kind: TimelineEvent["kind"] =
      rawStatus === "submitted"
        ? "shipped"
        : /out for delivery/i.test(title)
          ? "out_for_delivery"
          : mapped.kind;

    const rank =
      rawStatus === "submitted"
        ? 4
        : kind === "out_for_delivery"
          ? 6
          : mapped.stageRank;

    candidates.push({
      ts: ms,
      stageRank: rank,
      sourcePriority: 3,
      source: "cte",
      forcePending,
      isCancelled,
      item: {
        id: `cte-${ev.id || idx}`,
        kind,
        title,
        timestamp: formatTimelineDateTime(stamp),
        location: ev.location?.trim() || null,
        description: ev.description?.trim() || ev.notes?.trim() || null,
      },
    });
  }

  const seenGenericStatuses = new Set<string>();
  const sortedHistory = [...statusHistory].sort(
    (a, b) => +new Date(b.created_at) - +new Date(a.created_at)
  );
  const keptScanTimestamps: number[] = [];

  for (let idx = 0; idx < sortedHistory.length; idx++) {
    const h = sortedHistory[idx];
    const ms = +new Date(h.created_at);
    if (Number.isNaN(ms)) continue;

    const statusKey = String(h.new_status || "pending").trim().toLowerCase();
    const mapped = mapStatusTitle(statusKey);
    const comment = h.comment?.trim() || null;
    const genericComment = !comment || /^status updated to\s+/i.test(comment);

    if (genericComment && seenGenericStatuses.has(statusKey)) {
      continue;
    }
    if (genericComment) {
      seenGenericStatuses.add(statusKey);
    }

    if (comment && /^order dispatched via scan/i.test(comment)) {
      keptScanTimestamps.push(ms);
    }

    const isPlaced = statusKey === "pending";

    candidates.push({
      ts: ms,
      stageRank: mapped.stageRank,
      sourcePriority: 2,
      source: "osh",
      forcePending: false,
      isCancelled: mapped.kind === "cancelled",
      item: {
        id: `osh-${idx}-${h.created_at}`,
        kind: mapped.kind,
        title: mapped.title,
        timestamp: formatTimelineDateTime(h.created_at),
        location:
          isPlaced && order.shipping_city
            ? `Destination: ${String(order.shipping_city)}`
            : null,
        description: comment && /^status updated to\s+/i.test(comment) ? null : comment,
      },
    });
  }

  for (let idx = 0; idx < dispatchRecords.length; idx++) {
    const dr = dispatchRecords[idx];
    const stamp = dr.dispatched_at || dr.created_at;
    const ms = +new Date(stamp);
    if (Number.isNaN(ms)) continue;

    const drStatus = String(dr.status || "").trim().toLowerCase();
    const isPendingDispatch =
      drStatus === "pending" || drStatus === "queued" || drStatus === "scheduled";
    const isCancelledDispatch = drStatus === "cancelled";

    if (
      !isPendingDispatch &&
      !isCancelledDispatch &&
      keptScanTimestamps.some((t) => Math.abs(t - ms) <= 2000)
    ) {
      continue;
    }

    candidates.push({
      ts: ms,
      stageRank: isPendingDispatch ? 4 : isCancelledDispatch ? 99 : 3,
      sourcePriority: 1,
      source: "dr",
      forcePending: isPendingDispatch,
      isCancelled: isCancelledDispatch,
      item: {
        id: `dr-${dr.id || idx}`,
        kind: isCancelledDispatch ? "cancelled" : "packed",
        title: isCancelledDispatch
          ? "Dispatch Cancelled"
          : isPendingDispatch
            ? "Scheduled for Dispatch"
            : "Dispatched from Fulfillment",
        timestamp: formatTimelineDateTime(stamp),
        location: dr.courier_name ? formatProviderName(dr.courier_name) : null,
        description: dr.notes?.trim() || null,
      },
    });
  }

  // Fallback if an older seeded order has zero history rows at all
  if (candidates.length === 0 && order.created_at) {
    const ms = +new Date(String(order.created_at));
    if (!Number.isNaN(ms)) {
      const currentStatus = String(order.order_status || "pending");
      const mapped = mapStatusTitle(currentStatus);
      candidates.push({
        ts: ms,
        stageRank: mapped.stageRank,
        sourcePriority: 1,
        source: "osh",
        forcePending: false,
        isCancelled: mapped.kind === "cancelled",
        item: {
          id: "fallback-created",
          kind: mapped.kind,
          title: mapped.title,
          timestamp: formatTimelineDateTime(String(order.created_at)),
          location: order.shipping_city ? String(order.shipping_city) : null,
          description: "Order placed on website",
        },
      });
    }
  }

  // Deterministic newest-first ordering; break identical timestamps by progression rank & source
  candidates.sort((a, b) => {
    if (b.ts !== a.ts) return b.ts - a.ts;
    if (b.stageRank !== a.stageRank) return b.stageRank - a.stageRank;
    return b.sourcePriority - a.sourcePriority;
  });

  const orderStatus = String(order.order_status || "pending");
  const canonical = getCanonicalMaxStageRank(orderStatus, latestShipment?.status);
  const latestValidCourierRank = candidates
    .filter((c) => c.source === "cte" && !c.forcePending && !c.isCancelled)
    .reduce((max, c) => Math.max(max, c.stageRank), 0);
  const effectiveMaxRank = canonical.isDelivered
    ? 7
    : Math.max(canonical.rank, latestValidCourierRank);

  const deliveredFromEvent =
    !canonical.isCancelled &&
    candidates.some((c) => c.source === "cte" && c.item.kind === "delivered" && !c.forcePending);
  const isOrderDelivered = canonical.isDelivered || deliveredFromEvent;

  if (canonical.isCancelled) {
    const firstCancelIdx = candidates.findIndex((c) => c.isCancelled);
    return candidates.map((c, idx) => {
      if (c.isCancelled) {
        return { ...c.item, status: "cancelled" };
      }
      if (c.forcePending || c.item.kind === "delivered" || (firstCancelIdx !== -1 && idx < firstCancelIdx)) {
        return { ...c.item, status: "pending" };
      }
      return { ...c.item, status: "completed" };
    });
  }

  if (isOrderDelivered) {
    const finalDeliveredIdx = candidates.findIndex(
      (c) => c.item.kind === "delivered" && !c.forcePending
    );
    const highlightIdx = finalDeliveredIdx !== -1 ? finalDeliveredIdx : 0;
    return candidates.map((c, idx) => {
      if (c.isCancelled) return { ...c.item, status: "cancelled" };
      if (c.forcePending) return { ...c.item, status: "pending" };
      return {
        ...c.item,
        status: "completed",
        isFinalCompleted: idx === highlightIdx,
      };
    });
  }

  let activeIdx = candidates.findIndex(
    (c) =>
      !c.forcePending &&
      !c.isCancelled &&
      c.item.kind !== "delivered" &&
      (c.source === "cte" || c.stageRank <= effectiveMaxRank)
  );
  if (activeIdx === -1) {
    activeIdx = candidates.findIndex((c) => !c.forcePending && !c.isCancelled);
  }

  return candidates.map((c, idx) => {
    if (c.isCancelled) return { ...c.item, status: "cancelled" };
    if (
      c.forcePending ||
      (activeIdx !== -1 && idx < activeIdx) ||
      (c.source === "osh" && c.stageRank > effectiveMaxRank)
    ) {
      return { ...c.item, status: "pending" };
    }
    if (idx === activeIdx) {
      return { ...c.item, status: "active" };
    }
    return { ...c.item, status: "completed" };
  });
}
