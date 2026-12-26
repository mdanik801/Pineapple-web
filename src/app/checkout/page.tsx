import type { Metadata } from "next";
import { getCustomer } from "@/lib/session";
import { db } from "@/lib/supabase";
import { getShippingZones } from "@/lib/data";
import { getPublicPaymentMethodsState } from "@/lib/bkash";
import CheckoutForm from "@/components/CheckoutForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

export default async function Checkout({ searchParams }: { searchParams: Promise<{ buy?: string }> }) {
  const [me, zones, sp, paymentConfig] = await Promise.all([
    getCustomer(),
    getShippingZones(),
    searchParams,
    getPublicPaymentMethodsState(),
  ]);
  const { data: addresses } = me
    ? await db
        .from("customer_addresses")
        .select("id,recipient_name,phone,address_line,city,zone,is_default")
        .eq("customer_id", me.id)
        .order("is_default", { ascending: false })
    : { data: [] };

  return (
    <CheckoutForm
      zones={zones}
      addresses={addresses ?? []}
      buyNowMode={sp.buy === "1"}
      paymentConfig={paymentConfig}
      me={me ? { first: me.first_name, last: me.last_name ?? "", phone: me.phone, email: me.email ?? "" } : null}
    />
  );
}
