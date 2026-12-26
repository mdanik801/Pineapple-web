import "server-only";
import { db } from "./supabase";
import { getShippingZones } from "./data";
import {
  buildUnifiedTimeline,
  formatProviderName,
  type CourierShipmentRow,
  type CourierTrackingEventRow,
  type DispatchRecordRow,
  type OrderStatusHistoryRow,
  type TimelineEvent,
  type TimelineEventStatus,
} from "./order-tracking-timeline";

export type {
  CourierShipmentRow,
  CourierTrackingEventRow,
  DispatchRecordRow,
  OrderStatusHistoryRow,
  TimelineEvent,
  TimelineEventStatus,
};

export type TrackingItemImage = {
  url: string;
  is_primary: boolean | null;
  display_order: number | null;
};

export type TrackedOrderItem = {
  id: string;
  product_id: string | null;
  variant_id: string | null;
  product_name: string;
  variant_title: string | null;
  quantity: number;
  unit_price: number;
  line_subtotal: number;
  thumbnail: string | null;
};

export type TrackingStepState = "completed" | "current" | "upcoming";

export type ProgressStep = {
  key: "placed" | "packed" | "shipped" | "delivered";
  label: string;
  state: TrackingStepState;
};

export type CourierDisplayInfo = {
  name: string;
  code: string;
  trackUrl: string | null;
};

export type TrackedOrderViewModel = {
  id: string;
  order_number: string;
  created_at: string;
  updated_at: string | null;
  order_status: string;
  payment_method: string;
  payment_status: string | null;
  customer_name: string;
  customer_phone: string;
  shipping_address: string;
  shipping_city: string | null;
  shipping_zone: string | null;
  gross_sales: number;
  total_discount: number;
  shipping_charge: number;
  net_order_total: number;
  invoice_number: string | null;
  verification_token: string | null;
  payment_transaction?: {
    transaction_id: string | null;
    payment_id: string;
    merchant_invoice_number: string;
    payment_status: string;
    refund_status: string | null;
    refunded_amount: number | null;
  } | null;
  total_items: number;
  primary_thumbnail: string | null;
  items: TrackedOrderItem[];
  status_badge: { label: string; tone: "green" | "blue" | "amber" | "red" };
  estimated_delivery_text: string | null;
  progress: {
    steps: ProgressStep[];
    is_cancelled: boolean;
  };
  courier: CourierDisplayInfo | null;
  timeline: TimelineEvent[];
};

function cleanImageUrl(url: unknown): string | null {
  if (typeof url !== "string" || !url.trim()) return null;
  const trimmed = url.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? trimmed : null;
  } catch {
    return null;
  }
}

function resolveItemThumbnail(raw: Record<string, unknown>): string | null {
  const variant = raw.product_variants as { image_url?: string | null } | { image_url?: string | null }[] | null;
  const variantImg = Array.isArray(variant) ? variant[0]?.image_url : variant?.image_url;
  const prod = raw.products as {
    featured_image?: string | null;
    product_images?: TrackingItemImage[] | null;
  } | { featured_image?: string | null; product_images?: TrackingItemImage[] | null }[] | null;
  const prodObj = Array.isArray(prod) ? prod[0] : prod;
  const sortedGallery = [...(prodObj?.product_images ?? [])].sort(
    (a, b) => Number(b.is_primary ? 1 : 0) - Number(a.is_primary ? 1 : 0) || Number(a.display_order ?? 99) - Number(b.display_order ?? 99)
  );
  return (
    cleanImageUrl(variantImg) ||
    cleanImageUrl(prodObj?.featured_image) ||
    cleanImageUrl(sortedGallery[0]?.url) ||
    null
  );
}

function isValidExternalTrackingUrl(url: string | null | undefined): string | null {
  if (typeof url !== "string" || !url.trim()) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (parsed.pathname.toLowerCase().includes("/track-order")) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildStepProgress(
  orderStatus: string,
  shipment: CourierShipmentRow | null,
  dispatchRecords: DispatchRecordRow[],
  history: OrderStatusHistoryRow[]
): { steps: ProgressStep[]; is_cancelled: boolean } {
  const s = orderStatus.toLowerCase();
  const shipStatus = String(shipment?.status || "").toLowerCase();
  const isDispatched =
    dispatchRecords.some((d) => String(d.status || "").toLowerCase() === "dispatched") ||
    s === "shipped" ||
    s === "dispatched" ||
    s === "in_transit" ||
    s === "out_for_delivery" ||
    shipStatus === "in_transit" ||
    shipStatus === "out_for_delivery" ||
    shipStatus === "delivered";

  if (s === "cancelled" || s === "returned" || s === "refunded") {
    const highestBeforeCancel = history.reduce((max, h) => {
      const prev = String(h.previous_status || h.new_status || "").toLowerCase();
      if (prev === "shipped" || prev === "dispatched") return Math.max(max, 2);
      if (prev === "processing" || prev === "confirmed") return Math.max(max, 1);
      if (prev === "pending") return Math.max(max, 0);
      return max;
    }, 0);

    const labels: { key: ProgressStep["key"]; label: string }[] = [
      { key: "placed", label: "Placed" },
      { key: "packed", label: "Packed" },
      { key: "shipped", label: "Shipped" },
      { key: "delivered", label: "Delivered" },
    ];
    return {
      is_cancelled: true,
      steps: labels.map((st, idx) => ({
        ...st,
        state: idx <= highestBeforeCancel ? "completed" : "upcoming",
      })),
    };
  }

  // Delivered
  if (s === "delivered" || shipStatus === "delivered") {
    return {
      is_cancelled: false,
      steps: [
        { key: "placed", label: "Placed", state: "completed" },
        { key: "packed", label: "Packed", state: "completed" },
        { key: "shipped", label: "Shipped", state: "completed" },
        { key: "delivered", label: "Delivered", state: "completed" },
      ],
    };
  }

  // Shipped / In Transit / Out for Delivery
  if (
    s === "shipped" ||
    s === "dispatched" ||
    s === "in_transit" ||
    s === "out_for_delivery" ||
    isDispatched
  ) {
    return {
      is_cancelled: false,
      steps: [
        { key: "placed", label: "Placed", state: "completed" },
        { key: "packed", label: "Packed", state: "completed" },
        { key: "shipped", label: "Shipped", state: "current" },
        { key: "delivered", label: "Delivered", state: "upcoming" },
      ],
    };
  }

  // Confirmed / Processing (Packed stage active)
  if (s === "processing" || s === "confirmed" || s === "packed" || shipStatus === "submitted") {
    return {
      is_cancelled: false,
      steps: [
        { key: "placed", label: "Placed", state: "completed" },
        { key: "packed", label: "Packed", state: "current" },
        { key: "shipped", label: "Shipped", state: "upcoming" },
        { key: "delivered", label: "Delivered", state: "upcoming" },
      ],
    };
  }

  // Default: pending -> Placed active
  return {
    is_cancelled: false,
    steps: [
      { key: "placed", label: "Placed", state: "current" },
      { key: "packed", label: "Packed", state: "upcoming" },
      { key: "shipped", label: "Shipped", state: "upcoming" },
      { key: "delivered", label: "Delivered", state: "upcoming" },
    ],
  };
}

function resolveStatusBadge(
  orderStatus: string,
  shipment: CourierShipmentRow | null
): { label: string; tone: "green" | "blue" | "amber" | "red" } {
  const s = orderStatus.toLowerCase();
  const shipStatus = String(shipment?.status || "").toLowerCase();

  if (s === "cancelled") return { label: "Cancelled", tone: "red" };
  if (s === "returned" || s === "refunded") return { label: "Returned", tone: "red" };
  if (s === "delivered" || shipStatus === "delivered") return { label: "Delivered", tone: "green" };
  if (s === "out_for_delivery" || shipStatus === "out_for_delivery") {
    return { label: "Out for Delivery", tone: "green" };
  }
  if (s === "shipped" || s === "dispatched" || s === "in_transit" || shipStatus === "in_transit") {
    return { label: "In Transit", tone: "green" };
  }
  if (s === "processing" || s === "packed") return { label: "Packing & QC", tone: "blue" };
  if (s === "confirmed") return { label: "Confirmed", tone: "blue" };
  return { label: "Order Placed", tone: "amber" };
}

function addDays(baseIso: string, days: number): Date | null {
  const d = new Date(baseIso);
  if (Number.isNaN(d.getTime())) return null;
  d.setDate(d.getDate() + days);
  return d;
}

function formatEstDate(d: Date): string {
  return d.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  });
}

function resolveEstimatedDeliveryText(
  order: Record<string, unknown>,
  orderStatus: string,
  zones: { name: string; estimated_days: string | null }[],
  history: OrderStatusHistoryRow[]
): string | null {
  const s = orderStatus.toLowerCase();
  if (s === "delivered") {
    const deliveredEvent = [...history]
      .sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
      .find((h) => String(h.new_status || "").toLowerCase() === "delivered");
    const stamp = deliveredEvent?.created_at || (order.updated_at as string | null) || (order.created_at as string);
    const d = new Date(stamp);
    if (!Number.isNaN(d.getTime())) {
      return `Delivered on ${formatEstDate(d)}`;
    }
    return "Order Delivered";
  }

  if (s === "cancelled" || s === "returned" || s === "refunded") {
    return null;
  }

  const zoneName = String(order.shipping_zone || "").trim().toLowerCase();
  const matchedZone = zones.find(
    (z) => z.estimated_days && z.name.trim().toLowerCase() === zoneName
  );
  const windowLabel = matchedZone?.estimated_days?.trim() || null;
  if (!windowLabel) return null;

  const anchorIso = String(order.dispatched_at || order.created_at || "");
  const numbers = (windowLabel.match(/\d+/g) || []).map(Number).filter((n) => Number.isFinite(n));
  const isHours = /hour/i.test(windowLabel);

  if (numbers.length > 0 && anchorIso) {
    const maxVal = numbers[numbers.length - 1];
    const minVal = numbers[0];
    const minDays = isHours ? Math.max(1, Math.ceil(minVal / 24)) : minVal;
    const maxDays = isHours ? Math.max(1, Math.ceil(maxVal / 24)) : maxVal;
    const minDate = addDays(anchorIso, minDays);
    const maxDate = addDays(anchorIso, maxDays);
    if (minDate && maxDate) {
      const minStr = formatEstDate(minDate);
      const maxStr = formatEstDate(maxDate);
      if (minStr === maxStr) {
        return `Estimated Delivery: ${maxStr} (${windowLabel})`;
      }
      return `Estimated Delivery: ${minStr} – ${maxStr} (${windowLabel})`;
    }
  }

  return `Estimated Delivery: ${windowLabel} (${matchedZone?.name || "Standard Shipping"})`;
}

function buildCourierInfo(
  order: Record<string, unknown>,
  shipment: CourierShipmentRow | null
): CourierDisplayInfo | null {
  const rawProvider =
    shipment?.provider ||
    (order.courier_name as string | null) ||
    (order.courier_provider as string | null) ||
    null;

  const code = String(
    shipment?.tracking_code ||
      shipment?.consignment_id ||
      (order.tracking_code as string | null) ||
      (order.courier_tracking_id as string | null) ||
      (order.consignment_id as string | null) ||
      ""
  ).trim();

  if (!rawProvider && !code) return null;

  const trackUrl =
    isValidExternalTrackingUrl(shipment?.tracking_url) ||
    isValidExternalTrackingUrl(order.tracking_url as string | null);

  return {
    name: formatProviderName(rawProvider),
    code: code || "Assigned",
    trackUrl,
  };
}

const TRACKED_ORDER_SELECT =
  "id,order_number,created_at,updated_at,order_status,payment_method,payment_status,customer_name,customer_phone,shipping_address,shipping_city,shipping_zone,gross_sales,total_discount,shipping_charge,net_order_total,courier_name,courier_provider,courier_status,courier_tracking_id,tracking_code,tracking_url,consignment_id,dispatch_status,dispatched_at,invoice_number,verification_token,order_items(id,product_id,variant_id,product_name,variant_title,quantity,unit_price,line_subtotal,product_variants(image_url),products(featured_image,product_images(url,is_primary,display_order))),order_status_history(new_status,previous_status,comment,created_at)";

export async function getTrackedOrder(
  orderNumber: string,
  opts: { customerId?: string | null; verifyPhone?: (rawPhone: string) => boolean; includeTransactionDetails?: boolean } = {}
): Promise<{ status: "ok"; order: TrackedOrderViewModel } | { status: "not_found" } | { status: "error"; message: string }> {
  const cleanNumber = orderNumber.trim().toUpperCase();
  if (!cleanNumber) return { status: "not_found" };

  try {
    let query = db
      .from("orders")
      .select(TRACKED_ORDER_SELECT)
      .eq("order_number", cleanNumber);

    if (opts.customerId) {
      query = query.eq("customer_id", opts.customerId);
    }

    const { data, error } = await query.maybeSingle();
    if (error) {
      return { status: "error", message: "Unable to load tracking details right now. Please try again." };
    }
    if (!data) return { status: "not_found" };

    const raw = data as unknown as Record<string, unknown>;
    if (opts.verifyPhone && !opts.verifyPhone(String(raw.customer_phone || ""))) {
      return { status: "not_found" };
    }

    const orderId = String(raw.id);

    const [shipRes, eventsRes, dispatchRes, zones, txRes] = await Promise.all([
      db
        .from("courier_shipments")
        .select("id,provider,consignment_id,tracking_code,tracking_url,status,courier_status,recipient_city,recipient_zone,created_at,updated_at")
        .eq("order_id", orderId)
        .order("created_at", { ascending: false })
        .limit(1),
      db
        .from("courier_tracking_events")
        .select("id,provider,status,courier_status,event_time,location,description,notes,created_at")
        .eq("order_id", orderId)
        .order("event_time", { ascending: false }),
      db
        .from("dispatch_records")
        .select("id,dispatch_method,courier_name,notes,status,dispatched_at,created_at")
        .eq("order_id", orderId)
        .order("dispatched_at", { ascending: false }),
      getShippingZones().catch(() => []),
      opts.includeTransactionDetails
        ? db
            .from("payment_transactions")
            .select("transaction_id,payment_id,merchant_invoice_number,payment_status,refund_status,refunded_amount,created_at")
            .eq("order_id", orderId)
            .order("created_at", { ascending: false })
            .limit(10)
        : Promise.resolve({ data: null, error: null }),
    ]);

    const txRows = Array.isArray(txRes?.data) ? (txRes.data as Record<string, unknown>[]) : [];
    const preferredTx =
      txRows.find((row) =>
        ["completed", "partially_refunded", "refunded"].includes(String(row.payment_status || "").toLowerCase())
      ) ??
      txRows[0] ??
      null;
    const paymentTransaction = preferredTx
      ? {
          transaction_id: preferredTx.transaction_id ? String(preferredTx.transaction_id) : null,
          payment_id: String(preferredTx.payment_id || ""),
          merchant_invoice_number: String(preferredTx.merchant_invoice_number || ""),
          payment_status: String(preferredTx.payment_status || "initiated"),
          refund_status: preferredTx.refund_status ? String(preferredTx.refund_status) : null,
          refunded_amount:
            preferredTx.refunded_amount !== null && preferredTx.refunded_amount !== undefined
              ? Number(preferredTx.refunded_amount)
              : null,
        }
      : null;

    const latestShipment = (shipRes.data?.[0] ?? null) as CourierShipmentRow | null;
    const trackingEvents = (eventsRes.data ?? []) as CourierTrackingEventRow[];
    const dispatchRecords = (dispatchRes.data ?? []) as DispatchRecordRow[];
    const statusHistory = (Array.isArray(raw.order_status_history) ? raw.order_status_history : []) as OrderStatusHistoryRow[];

    const rawItems = (Array.isArray(raw.order_items) ? raw.order_items : []) as Record<string, unknown>[];
    const items: TrackedOrderItem[] = rawItems.map((it) => ({
      id: String(it.id),
      product_id: it.product_id ? String(it.product_id) : null,
      variant_id: it.variant_id ? String(it.variant_id) : null,
      product_name: String(it.product_name || "Item"),
      variant_title: it.variant_title ? String(it.variant_title) : null,
      quantity: Math.max(1, Number(it.quantity) || 1),
      unit_price: Number(it.unit_price) || 0,
      line_subtotal: Number(it.line_subtotal) || 0,
      thumbnail: resolveItemThumbnail(it),
    }));

    const totalItems = items.reduce((sum, it) => sum + it.quantity, 0);
    const primaryThumbnail = items.find((it) => it.thumbnail)?.thumbnail ?? null;
    const orderStatus = String(raw.order_status || "pending");

    return {
      status: "ok",
      order: {
        id: orderId,
        order_number: String(raw.order_number || cleanNumber),
        created_at: String(raw.created_at),
        updated_at: raw.updated_at ? String(raw.updated_at) : null,
        order_status: orderStatus,
        payment_method: String(raw.payment_method || "cod"),
        payment_status: raw.payment_status ? String(raw.payment_status) : null,
        customer_name: String(raw.customer_name || ""),
        customer_phone: String(raw.customer_phone || ""),
        shipping_address: String(raw.shipping_address || ""),
        shipping_city: raw.shipping_city ? String(raw.shipping_city) : null,
        shipping_zone: raw.shipping_zone ? String(raw.shipping_zone) : null,
        gross_sales: Number(raw.gross_sales) || 0,
        total_discount: Number(raw.total_discount) || 0,
        shipping_charge: Number(raw.shipping_charge) || 0,
        net_order_total: Number(raw.net_order_total) || 0,
        invoice_number: raw.invoice_number ? String(raw.invoice_number) : null,
        verification_token: raw.verification_token ? String(raw.verification_token) : null,
        payment_transaction: paymentTransaction,
        total_items: totalItems,
        primary_thumbnail: primaryThumbnail,
        items,
        status_badge: resolveStatusBadge(orderStatus, latestShipment),
        estimated_delivery_text: resolveEstimatedDeliveryText(raw, orderStatus, zones, statusHistory),
        progress: buildStepProgress(orderStatus, latestShipment, dispatchRecords, statusHistory),
        courier: buildCourierInfo(raw, latestShipment),
        timeline: buildUnifiedTimeline(raw, statusHistory, trackingEvents, dispatchRecords, latestShipment),
      },
    };
  } catch {
    return { status: "error", message: "An unexpected network error occurred while loading tracking details." };
  }
}
