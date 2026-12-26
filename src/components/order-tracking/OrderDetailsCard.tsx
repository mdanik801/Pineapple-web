import { CreditCard, MapPin, Package } from "lucide-react";
import SmartImage from "@/components/SmartImage";
import { money } from "@/lib/format";
import type { TrackedOrderViewModel } from "@/lib/order-tracking";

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

export default function OrderDetailsCard({
  order,
  layoutVariant = "public",
  maskCustomerPhone = true,
}: {
  order: TrackedOrderViewModel;
  layoutVariant?: "public" | "account";
  maskCustomerPhone?: boolean;
}) {
  const placedDate = new Date(order.created_at).toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  });

  const phoneDisplay = maskCustomerPhone ? maskPhone(order.customer_phone) : order.customer_phone;
  const infoStackClass =
    layoutVariant === "account"
      ? "grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-1"
      : "grid grid-cols-1 gap-4 md:grid-cols-2 md:gap-5 lg:grid-cols-1";

  return (
    <section
      aria-label="Order items and delivery summary"
      className="min-w-0 w-full space-y-4 rounded-[20px] border border-[#E6EAF0] bg-white p-4 shadow-[0_12px_32px_-14px_rgba(15,23,42,0.08),0_2px_8px_-4px_rgba(15,23,42,0.04)] md:space-y-5 md:rounded-[24px] md:p-5"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-[#EDF0F5] pb-3.5 md:pb-4">
        <h3 className="text-[15.5px] font-semibold text-[#111827] md:text-[16.5px]">Order Details</h3>
        <span className="text-[12px] text-[#64748B] whitespace-nowrap md:text-[13px]">Placed on {placedDate}</span>
      </div>

      <ul className="divide-y divide-[#F1F3F6] border-b border-[#EDF0F5] pb-3.5 md:pb-4">
        {order.items.map((item, idx) => (
          <li
            key={item.id}
            className={`flex items-center gap-3 md:gap-3.5 ${idx === 0 ? "pt-0" : "pt-3.5 md:pt-4"} ${
              idx === order.items.length - 1 ? "pb-0" : "pb-3.5 md:pb-4"
            }`}
          >
            <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#EAEEF4] bg-[#F4F6F9] xl:h-14 xl:w-14">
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
              <p className="break-words text-[13.5px] font-medium leading-snug text-[#111827] md:text-[14px]">
                {item.product_name}
              </p>
              <p className="mt-1 text-[12px] text-[#64748B] md:text-[13px]">
                {item.variant_title ? `${item.variant_title} • ` : ""}
                Qty {item.quantity} × {money(item.unit_price)}
              </p>
            </div>
            <p className="shrink-0 text-right text-[13.5px] font-semibold text-[#111827] tabular-nums md:text-[14.5px]">
              {money(item.line_subtotal)}
            </p>
          </li>
        ))}
      </ul>

      <div className={infoStackClass}>
        <div className="min-w-0 space-y-2 rounded-2xl border border-[#EEF2F6] bg-[#F8FAFC] p-3.5 text-[13px] md:p-4 md:text-[13.5px]">
          <div className="flex items-center gap-2 font-semibold text-[#111827]">
            <MapPin className="h-4 w-4 shrink-0 text-[#1D63B8]" aria-hidden="true" />
            <span>Delivery Information</span>
          </div>
          <p className="font-medium text-[#1E293B]">{order.customer_name}</p>
          <p className="break-words leading-relaxed text-[#475569]">{order.shipping_address}</p>
          {(order.shipping_city || order.shipping_zone) && (
            <p className="text-[#475569]">
              {[order.shipping_city, order.shipping_zone].filter(Boolean).join(", ")}
            </p>
          )}
          <p className="text-[#64748B] tabular-nums">Phone: {phoneDisplay}</p>
        </div>

        <div className="min-w-0 space-y-2.5 rounded-2xl border border-[#EEF2F6] bg-[#F8FAFC] p-3.5 text-[13px] md:p-4 md:text-[13.5px]">
          <div className="flex items-center gap-2 font-semibold text-[#111827]">
            <CreditCard className="h-4 w-4 shrink-0 text-[#1D63B8]" aria-hidden="true" />
            <span>Payment &amp; Summary</span>
          </div>
          <div className="flex items-baseline justify-between gap-3 text-[#475569]">
            <span className="shrink-0">Method</span>
            <span className="font-medium text-[#1E293B] text-right">
              {formatPaymentLabel(order.payment_method)}
              {order.payment_status ? ` (${order.payment_status})` : ""}
            </span>
          </div>
          {order.invoice_number && (
            <div className="flex items-baseline justify-between gap-3 text-[#475569]">
              <span className="shrink-0">Invoice</span>
              <span className="font-mono font-medium text-[#1E293B] break-all text-right">
                {order.invoice_number}
              </span>
            </div>
          )}
          {order.payment_transaction?.transaction_id && (
            <div className="flex items-baseline justify-between gap-3 text-[#475569]">
              <span className="shrink-0">Transaction ID</span>
              <span className="font-mono font-medium text-[#1F7A4D] break-all text-right">
                {order.payment_transaction.transaction_id}
              </span>
            </div>
          )}
          {order.payment_transaction?.payment_id && (
            <div className="flex items-baseline justify-between gap-3 text-[#475569]">
              <span className="shrink-0">Payment Ref</span>
              <span className="font-mono text-[12px] font-medium text-[#1E293B] break-all text-right">
                {order.payment_transaction.payment_id}
              </span>
            </div>
          )}
          {order.payment_transaction && Number(order.payment_transaction.refunded_amount || 0) > 0 && (
            <div className="flex items-baseline justify-between gap-3 text-[#B42318] tabular-nums">
              <span className="shrink-0">Refunded</span>
              <span className="font-medium text-right">
                {money(Number(order.payment_transaction.refunded_amount))}
                {order.payment_transaction.refund_status
                  ? ` (${order.payment_transaction.refund_status.replace(/_/g, " ")})`
                  : ""}
              </span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-3 text-[#475569] tabular-nums">
            <span className="shrink-0">Subtotal</span>
            <span className="text-right">{money(order.gross_sales)}</span>
          </div>
          {order.total_discount > 0 && (
            <div className="flex items-baseline justify-between gap-3 text-[#1F7A4D] tabular-nums">
              <span className="shrink-0">Discount</span>
              <span className="text-right">-{money(order.total_discount)}</span>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-3 text-[#475569] tabular-nums">
            <span className="shrink-0">Shipping</span>
            <span className="text-right">
              {order.shipping_charge === 0 ? "Free" : money(order.shipping_charge)}
            </span>
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-3 border-t border-[#E2E6EC] pt-2.5 text-[14.5px] font-semibold text-[#111827] tabular-nums md:text-[15.5px]">
            <span>Total</span>
            <span>{money(order.net_order_total)}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
