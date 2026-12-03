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
      ? "mt-3 grid grid-cols-1 gap-4 border-t border-[#EDF0F5] pt-5 sm:grid-cols-2 sm:gap-5 xl:grid-cols-1 xl:gap-4"
      : "mt-3 grid grid-cols-1 gap-4 border-t border-[#EDF0F5] pt-5 sm:grid-cols-2 sm:gap-5 lg:grid-cols-1 lg:gap-4";

  return (
    <section
      aria-label="Order items and delivery summary"
      className="min-w-0 w-full rounded-[24px] border border-[#E6EAF0] bg-white p-5 shadow-[0_10px_28px_-14px_rgba(15,23,42,0.07)] sm:rounded-[28px] sm:p-7 xl:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#EDF0F5] pb-4">
        <h3 className="text-[15px] font-semibold text-[#111827] sm:text-[17px]">Order Details</h3>
        <span className="text-[12.5px] text-[#64748B] sm:text-[13.5px]">Placed on {placedDate}</span>
      </div>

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

      <div className={infoStackClass}>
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
          <p className="text-[#64748B] tabular-nums">Phone: {phoneDisplay}</p>
        </div>

        <div className="min-w-0 space-y-2 rounded-2xl bg-[#F8FAFC] p-4 text-[13px] sm:text-[13.5px]">
          <div className="flex items-center gap-2 font-semibold text-[#111827]">
            <CreditCard className="h-4 w-4 shrink-0 text-[#1D63B8]" aria-hidden="true" />
            <span>Payment &amp; Summary</span>
          </div>
          <div className="flex justify-between gap-2 text-[#475569]">
            <span>Method</span>
            <span className="font-medium text-[#1E293B] text-right">
              {formatPaymentLabel(order.payment_method)}
              {order.payment_status ? ` (${order.payment_status})` : ""}
            </span>
          </div>
          {order.invoice_number && (
            <div className="flex justify-between gap-2 text-[#475569]">
              <span>Invoice</span>
              <span className="font-mono font-medium text-[#1E293B] break-all text-right">
                {order.invoice_number}
              </span>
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
  );
}
