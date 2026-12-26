import "server-only";
import { randomInt } from "node:crypto";
import { db } from "./supabase";
import { getCustomer, createSession } from "./session";
import {
  createCustomer,
  validateNewCustomerSignup,
  BD_PHONE,
  linkGuestOrders,
  recalculateCustomerStats,
} from "./customers";
import { effectivePrice, resolveProductDisplayPricing } from "./format";
import { getShippingZones } from "./data";
import { getPublicPaymentMethodsState } from "./bkash";
import { grantOrderCheckoutAccess } from "./checkout-access";

export type CheckoutOrderInput = {
  items: { productId: string; variantId: string | null; qty: number }[];
  name: string;
  phone: string;
  email: string;
  address: string;
  city: string;
  zone: string;
  notes: string;
  payment: "cod" | "bkash";
  saveAddress?: boolean;
  createAccount?: boolean;
  password?: string;
};

export type ValidatedCheckoutLine = {
  product_id: string;
  variant_id: string | null;
  product_name: string;
  variant_title: string | null;
  sku: string;
  quantity: number;
  unit_price: number;
  unit_cost: number;
  line_subtotal: number;
  line_cogs: number;
};

export type ValidatedCheckoutData = {
  name: string;
  phone: string;
  email: string | null;
  address: string;
  city: string;
  zoneName: string;
  notes: string | null;
  paymentMethod: "cod" | "bkash";
  subtotal: number;
  cogs: number;
  shipping: number;
  codCharge: number;
  total: number;
  lines: ValidatedCheckoutLine[];
  customerId: string | null;
  saveAddress: boolean;
  createAccount: boolean;
  passwordHash: string | null;
};

export type CreatedCheckoutOrder = {
  orderId: string;
  orderNumber: string;
  customerId: string | null;
  customerPhone: string;
  total: number;
  subtotal: number;
  shipping: number;
  codCharge: number;
  paymentMethod: "cod" | "bkash";
};

function computeCodFee(subtotal: number, codCfg: Awaited<ReturnType<typeof getPublicPaymentMethodsState>>["codConfig"]): number {
  if (!codCfg.charge_enabled) return 0;
  if (codCfg.charge_type === "percentage") {
    return Math.max(0, Math.round(((subtotal * codCfg.percentage_charge) / 100) * 100) / 100);
  }
  return Math.max(0, Number(codCfg.fixed_charge) || 0);
}

/**
 * Validate cart items, live stock, shipping zone, server prices, gateway availability,
 * and customer / optional signup credentials WITHOUT mutating orders or inventory.
 */
export async function prepareValidatedCheckout(
  input: CheckoutOrderInput
): Promise<{ error: string } | ValidatedCheckoutData> {
  const name = (input.name ?? "").trim();
  const phone = (input.phone ?? "").replace(/[\s-]/g, "");
  const emailRaw = (input.email ?? "").trim();
  const address = (input.address ?? "").trim();
  const city = (input.city ?? "").trim();

  if (!name || !address || !city) {
    return { error: "Please fill in name, address and city." };
  }
  if (!BD_PHONE.test(phone)) {
    return { error: "Enter a valid Bangladeshi mobile number." };
  }
  if (emailRaw && !/^\S+@\S+\.\S+$/.test(emailRaw)) {
    return { error: "Enter a valid email address." };
  }
  if (!input.items?.length) {
    return { error: "Your cart is empty." };
  }
  if (input.items.length > 50) {
    return { error: "Too many items in one order." };
  }
  if (input.payment !== "cod" && input.payment !== "bkash") {
    return { error: "Please select a valid payment method." };
  }

  const [zones, payConfig] = await Promise.all([
    getShippingZones(),
    getPublicPaymentMethodsState(),
  ]);

  if (input.payment === "bkash" && !payConfig.bkashEnabled) {
    return { error: "bKash payment is currently unavailable. Please choose Cash on Delivery." };
  }
  if (input.payment === "cod" && !payConfig.codEnabled) {
    return { error: "Cash on Delivery is currently disabled. Please pay online with bKash." };
  }

  const zone = zones.find((z) => z.name === input.zone);
  if (!zone) {
    return { error: "Please select a delivery area." };
  }

  const ids = [...new Set(input.items.map((i) => i.productId))];
  const [{ data: products }, { data: variants }, { data: inv }] = await Promise.all([
    db.from("products").select("id,name,sku,regular_price,sale_price,cost_price,status,deleted_at").in("id", ids),
    db.from("product_variants").select("id,product_id,sku,size,color,regular_price,sale_price,cost_price,status").in("product_id", ids),
    db.from("inventory").select("product_id,variant_id,current_stock,reserved_stock").in("product_id", ids),
  ]);

  const lines: ValidatedCheckoutLine[] = [];

  for (const it of input.items) {
    const qty = Math.floor(Number(it.qty));
    if (!(qty >= 1 && qty <= 20)) return { error: "Invalid quantity." };
    const p = products?.find((x) => x.id === it.productId);
    if (!p || p.status !== "published" || p.deleted_at) {
      return { error: "A product in your cart is no longer available." };
    }
    const v = it.variantId
      ? variants?.find((x) => x.id === it.variantId && x.product_id === p.id && x.status === "active")
      : null;
    if (it.variantId && !v) {
      return { error: `"${p.name}" variant is no longer available.` };
    }
    const matchingInv = (inv ?? []).filter((r) => r.product_id === p.id && (r.variant_id ?? null) === (v?.id ?? null));
    const fallbackInv = matchingInv.length > 0 ? matchingInv : (inv ?? []).filter((r) => r.product_id === p.id && !r.variant_id);
    const avail = fallbackInv.reduce((s, r) => s + Math.max(0, r.current_stock - r.reserved_stock), 0);
    if (avail < qty) {
      return { error: `Only ${avail} left of "${p.name}".` };
    }
    const prodVariants = (variants ?? []).filter((x) => x.product_id === p.id);
    const resolved =
      v && (Number(v.regular_price) > 0 || Number(v.sale_price) > 0)
        ? { regular_price: v.regular_price, sale_price: v.sale_price }
        : resolveProductDisplayPricing({
            regular_price: p.regular_price,
            sale_price: p.sale_price,
            product_variants: prodVariants,
          });
    const src = v ?? p;
    const unit = effectivePrice(resolved.regular_price, resolved.sale_price);
    lines.push({
      product_id: p.id,
      variant_id: v?.id ?? null,
      product_name: p.name,
      variant_title: v ? [v.size, v.color].filter(Boolean).join(" / ") || null : null,
      sku: v?.sku ?? p.sku,
      quantity: qty,
      unit_price: unit,
      unit_cost: Number(src.cost_price ?? 0),
      line_subtotal: Number((unit * qty).toFixed(2)),
      line_cogs: Number((Number(src.cost_price ?? 0) * qty).toFixed(2)),
    });
  }

  const subtotal = Number(lines.reduce((s, l) => s + l.line_subtotal, 0).toFixed(2));
  const cogs = Number(lines.reduce((s, l) => s + l.line_cogs, 0).toFixed(2));
  const shipping = zone.free_shipping_threshold != null && subtotal >= zone.free_shipping_threshold ? 0 : zone.rate;

  let codCharge = 0;
  if (input.payment === "cod") {
    const cfg = payConfig.codConfig;
    if (cfg.allowed_zones.length > 0 && !cfg.allowed_zones.some((z) => z.toLowerCase() === zone.name.toLowerCase())) {
      return { error: `Cash on Delivery is not available in ${zone.name}. Please select bKash.` };
    }
    const baseTotal = subtotal + shipping;
    if (cfg.min_order_amount > 0 && baseTotal < cfg.min_order_amount) {
      return { error: `Cash on Delivery requires a minimum order of ৳${cfg.min_order_amount}.` };
    }
    if (cfg.max_order_amount > 0 && baseTotal > cfg.max_order_amount) {
      return { error: `Cash on Delivery is limited to orders under ৳${cfg.max_order_amount}. Please pay online with bKash.` };
    }
    codCharge = computeCodFee(subtotal, cfg);
  }

  const total = Number((subtotal + shipping + codCharge).toFixed(2));
  if (!(total > 0)) {
    return { error: "Payable order total must be greater than zero." };
  }

  const me = await getCustomer();
  let passwordHash: string | null = null;
  const wantsCreateAccount = Boolean(!me && input.createAccount);

  if (wantsCreateAccount) {
    const signupCheck = await validateNewCustomerSignup({
      email: emailRaw,
      phone,
      password: input.password,
    });
    if ("error" in signupCheck) {
      return { error: signupCheck.error };
    }
    passwordHash = signupCheck.passwordHash;
  }

  return {
    name,
    phone,
    email: emailRaw || null,
    address,
    city,
    zoneName: zone.name,
    notes: (input.notes ?? "").trim() || null,
    paymentMethod: input.payment,
    subtotal,
    cogs,
    shipping,
    codCharge,
    total,
    lines,
    customerId: me?.id ?? null,
    saveAddress: Boolean(me && input.saveAddress),
    createAccount: wantsCreateAccount,
    passwordHash,
  };
}

/**
 * Re-validates live product availability & prices for a stored bKash checkout payload
 * before issuing a retry session. Returns ok or friendly error.
 */
export async function revalidateStoredBkashItems(
  lines: ValidatedCheckoutLine[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!Array.isArray(lines) || lines.length === 0) {
    return { ok: false, error: "Original checkout items are missing." };
  }
  const ids = [...new Set(lines.map((i) => i.product_id))];
  const [{ data: products }, { data: variants }, { data: inv }] = await Promise.all([
    db.from("products").select("id,name,status,deleted_at").in("id", ids),
    db.from("product_variants").select("id,product_id,status").in("product_id", ids),
    db.from("inventory").select("product_id,variant_id,current_stock,reserved_stock").in("product_id", ids),
  ]);

  for (const it of lines) {
    const p = products?.find((x) => x.id === it.product_id);
    if (!p || p.status !== "published" || p.deleted_at) {
      return { ok: false, error: `"${it.product_name}" is no longer available.` };
    }
    if (it.variant_id) {
      const v = variants?.find((x) => x.id === it.variant_id && x.product_id === p.id && x.status === "active");
      if (!v) {
        return { ok: false, error: `"${it.product_name}" variant is no longer available.` };
      }
    }
    const matchingInv = (inv ?? []).filter((r) => r.product_id === p.id && (r.variant_id ?? null) === (it.variant_id ?? null));
    const fallbackInv = matchingInv.length > 0 ? matchingInv : (inv ?? []).filter((r) => r.product_id === p.id && !r.variant_id);
    const avail = fallbackInv.reduce((s, r) => s + Math.max(0, r.current_stock - r.reserved_stock), 0);
    if (avail < it.quantity) {
      return { ok: false, error: `Only ${avail} left of "${p.name}".` };
    }
  }
  return { ok: true };
}

/**
 * COD order creation lifecycle — completely unchanged.
 */
export async function createCheckoutOrderOnServer(
  input: CheckoutOrderInput
): Promise<{ error: string } | CreatedCheckoutOrder> {
  const prep = await prepareValidatedCheckout(input);
  if ("error" in prep) {
    return { error: prep.error };
  }

  let customerId = prep.customerId;
  if (!customerId && prep.createAccount && prep.passwordHash) {
    const [first, ...rest] = prep.name.split(/\s+/);
    const r = await createCustomer({
      first_name: first,
      last_name: rest.join(" "),
      email: prep.email ?? "",
      phone: prep.phone,
      passwordHash: prep.passwordHash,
    });
    if ("error" in r) return { error: r.error };
    await createSession(r.id);
    customerId = r.id;
  } else if (customerId) {
    await linkGuestOrders(customerId, prep.phone);
  }

  const orderNumber = `PA-${randomInt(100000, 999999)}`;
  const isCod = prep.paymentMethod === "cod";

  const { data: order, error } = await db
    .from("orders")
    .insert({
      order_number: orderNumber,
      customer_id: customerId,
      customer_name: prep.name,
      customer_phone: prep.phone,
      customer_email: prep.email,
      shipping_address: prep.address,
      shipping_city: prep.city,
      shipping_zone: prep.zoneName,
      gross_sales: prep.subtotal,
      product_discount: 0,
      coupon_discount: 0,
      order_discount: 0,
      shipping_charge: prep.shipping,
      tax_amount: 0,
      net_order_total: prep.total,
      cogs_amount: prep.cogs,
      payment_method: prep.paymentMethod,
      payment_status: "pending",
      order_status: "pending",
      cod_charge: isCod ? prep.codCharge : 0,
      cod_amount_due: isCod ? prep.total : 0,
      cod_collection_status: isCod ? "collection_pending" : null,
      cod_collected_amount: 0,
      cod_remitted_amount: 0,
      order_notes: prep.notes,
    })
    .select("id")
    .single();

  if (error || !order) {
    return { error: "Could not place your order. Please try again." };
  }

  const { error: iErr } = await db.from("order_items").insert(
    prep.lines.map((l) => ({
      order_id: order.id,
      product_id: l.product_id,
      variant_id: l.variant_id,
      product_name: l.product_name,
      variant_title: l.variant_title,
      sku: l.sku,
      quantity: l.quantity,
      unit_price: l.unit_price,
      unit_cost: l.unit_cost,
      allocated_discount: 0,
      line_subtotal: l.line_subtotal,
      line_net_revenue: l.line_subtotal,
      line_cogs: l.line_cogs,
    }))
  );

  if (iErr) {
    await db.from("orders").delete().eq("id", order.id);
    return { error: "Could not save order items. Please try again." };
  }

  await db.from("order_status_history").insert({
    order_id: order.id,
    new_status: "pending",
    comment: isCod ? "Order placed on website (Cash on Delivery)" : "Order placed on website (awaiting bKash payment)",
  });

  if (isCod) {
    await db.from("payments").insert({
      payment_number: `PAY-COD-${randomInt(100000, 999999)}`,
      order_id: order.id,
      payment_method: "cod",
      payment_provider: "cod",
      gross_amount: prep.total,
      gateway_fee: 0,
      status: "pending",
    });
  }

  if (customerId) {
    await recalculateCustomerStats(customerId);
  }

  if (customerId && prep.saveAddress) {
    const { count } = await db
      .from("customer_addresses")
      .select("id", { count: "exact", head: true })
      .eq("customer_id", customerId);
    await db.from("customer_addresses").insert({
      customer_id: customerId,
      address_type: "home",
      recipient_name: prep.name,
      phone: prep.phone,
      address_line: prep.address,
      city: prep.city,
      zone: prep.zoneName,
      is_default: (count ?? 0) === 0,
    });
  }

  await grantOrderCheckoutAccess(order.id, orderNumber);

  return {
    orderId: order.id,
    orderNumber,
    customerId,
    customerPhone: prep.phone,
    total: prep.total,
    subtotal: prep.subtotal,
    shipping: prep.shipping,
    codCharge: prep.codCharge,
    paymentMethod: prep.paymentMethod,
  };
}
