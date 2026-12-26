import "server-only";
import { randomInt } from "node:crypto";
import { db } from "./supabase";
import { hashPassword } from "./password";

export const normPhone = (p: string) => p.replace(/[\s-]/g, "");
export const BD_PHONE = /^(\+?88)?01[3-9]\d{8}$/;
/** last 11 digits, e.g. 01712345678 — used to match +880.../880.../01... variants */
export const phoneKey = (p: string) => p.replace(/\D/g, "").slice(-11);
export const cleanFilter = (v: string) => v.replace(/[,()*\\"']/g, "");

/** All canonical formatting variants for an 11-digit BD mobile number. */
export function phoneVariants(raw: string): string[] {
  const cleaned = normPhone(raw);
  const key = phoneKey(cleaned);
  if (key.length !== 11 || !key.startsWith("01")) {
    return cleaned ? [cleaned] : [];
  }
  return Array.from(new Set([cleaned, key, `+88${key}`, `88${key}`]));
}

/** Recomputes real total_orders & total_spent for a customer from public.orders. */
export async function recalculateCustomerStats(customerId: string) {
  if (!customerId) return;
  try {
    const { data: rows, error } = await db
      .from("orders")
      .select("order_status,net_order_total")
      .eq("customer_id", customerId);
    if (error || !rows) return;
    const totalOrders = rows.length;
    const totalSpent = rows
      .filter((r) => String(r.order_status || "").toLowerCase() !== "cancelled")
      .reduce((sum, r) => sum + (Number(r.net_order_total) || 0), 0);
    await db
      .from("customers")
      .update({
        total_orders: totalOrders,
        total_spent: Number(totalSpent.toFixed(2)),
        updated_at: new Date().toISOString(),
      })
      .eq("id", customerId);
  } catch (err) {
    console.warn("[customers] stats sync warning:", (err as Error)?.message);
  }
}

/** Attach earlier guest orders (same phone, no customer) to this customer and refresh stats. */
export async function linkGuestOrders(customerId: string, phone: string) {
  const key = phoneKey(phone);
  if (key.length !== 11) return;
  await db
    .from("orders")
    .update({ customer_id: customerId })
    .is("customer_id", null)
    .like("customer_phone", `%${key}`);
  await recalculateCustomerStats(customerId);
}

async function generateNextCustomerCode(): Promise<string> {
  const { data } = await db
    .from("customers")
    .select("customer_code")
    .like("customer_code", "CUST-%")
    .limit(500);

  let maxNum = 0;
  for (const row of data ?? []) {
    const m = /^CUST-(\d+)$/i.exec(String(row.customer_code || "").trim());
    if (m) {
      const val = parseInt(m[1], 10);
      if (Number.isFinite(val) && val > maxNum && val < 900000) {
        maxNum = val;
      }
    }
  }
  return `CUST-${String(maxNum + 1).padStart(3, "0")}`;
}

export async function validateNewCustomerSignup(i: {
  email?: string;
  phone: string;
  password?: string;
}): Promise<{ error: string } | { passwordHash: string; email: string; phone: string }> {
  const email = (i.email ?? "").trim().toLowerCase();
  const phone = normPhone(i.phone);
  const pw = i.password ?? "";
  if (pw.length < 6) {
    return { error: "Password must be at least 6 characters." };
  }
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    return { error: "Enter a valid email address." };
  }
  const variants = phoneVariants(phone);
  if (variants.length > 0) {
    const { data: phoneDup, error: phoneErr } = await db
      .from("customers")
      .select("id")
      .in("phone", variants)
      .limit(1);
    if (phoneErr) {
      return { error: "Unable to verify mobile number right now. Please try again." };
    }
    if (phoneDup?.length) {
      return { error: "An account with this mobile number already exists. Please sign in." };
    }
  }
  if (email) {
    const { data: emailDup, error: emailErr } = await db
      .from("customers")
      .select("id")
      .ilike("email", email)
      .limit(1);
    if (emailErr) {
      return { error: "Unable to verify email right now. Please try again." };
    }
    if (emailDup?.length) {
      return { error: "An account with this email already exists. Please sign in." };
    }
  }
  return { passwordHash: hashPassword(pw), email, phone };
}

export async function createCustomer(i: {
  id?: string;
  first_name: string;
  last_name?: string;
  email?: string;
  phone: string;
  password?: string;
  passwordHash?: string;
}): Promise<{ error: string } | { id: string }> {
  const email = (i.email ?? "").trim().toLowerCase();
  const phone = normPhone(i.phone);
  const variants = phoneVariants(phone);

  // Check duplicate phone across normalized variants (+880 / 880 / 01...)
  if (variants.length > 0) {
    const { data: phoneDup, error: phoneErr } = await db
      .from("customers")
      .select("id")
      .in("phone", variants)
      .limit(1);
    if (phoneErr) {
      console.error("[createCustomer] phone duplicate check failed:", phoneErr.message);
      return { error: "Unable to verify mobile number right now. Please try again." };
    }
    if (phoneDup?.length) {
      return { error: "An account with this mobile number already exists. Please sign in." };
    }
  }

  // Check duplicate email (case-insensitive)
  if (email) {
    const { data: emailDup, error: emailErr } = await db
      .from("customers")
      .select("id")
      .ilike("email", email)
      .limit(1);
    if (emailErr) {
      console.error("[createCustomer] email duplicate check failed:", emailErr.message);
      return { error: "Unable to verify email right now. Please try again." };
    }
    if (emailDup?.length) {
      return { error: "An account with this email already exists. Please sign in." };
    }
  }

  const passwordHash = i.passwordHash || hashPassword(i.password ?? "");
  let code = await generateNextCustomerCode();

  for (let attempt = 0; attempt < 4; attempt++) {
    const insertPayload: Record<string, unknown> = {
      customer_code: code,
      first_name: i.first_name,
      last_name: i.last_name || null,
      email: email || null,
      phone,
      status: "active",
      password_hash: passwordHash,
    };
    if (i.id) {
      insertPayload.id = i.id;
    }

    const { data, error } = await db
      .from("customers")
      .insert(insertPayload)
      .select("id")
      .single();

    if (!error && data) {
      await linkGuestOrders(data.id, phone);
      return { id: data.id };
    }

    const errCode = (error as { code?: string } | null)?.code;
    const errMsg = String(error?.message || "").toLowerCase();

    // Retry only if customer_code collided under concurrency or Admin random code
    if (errCode === "23505" && errMsg.includes("customer_code")) {
      code = `CUST-${randomInt(100000, 999999)}`;
      continue;
    }

    if (errCode === "23505") {
      if (errMsg.includes("email")) {
        return { error: "An account with this email already exists. Please sign in." };
      }
      if (errMsg.includes("phone")) {
        return { error: "An account with this mobile number already exists. Please sign in." };
      }
      return { error: "An account with these details already exists. Please sign in." };
    }

    console.error("[createCustomer] insert failed:", errCode || "", error?.message);
    return { error: "Could not create your account. Please try again." };
  }

  return { error: "Could not create your account. Please try again." };
}
