"use server";
import { redirect } from "next/navigation";
import { createClient } from "@supabase/supabase-js";
import { db } from "@/lib/supabase";
import { hashPassword, verifyPassword } from "@/lib/password";
import {
  BD_PHONE,
  createCustomer,
  linkGuestOrders,
  normPhone,
  phoneVariants,
} from "@/lib/customers";
import { createSession, destroySession } from "@/lib/session";

export type FormState = { error?: string; ok?: string } | undefined;

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const safeNext = (n: string) => (n.startsWith("/") && !n.startsWith("//") ? n : "/account");

/**
 * Verifies legacy Supabase Auth customer credentials only when a backfilled or unlinked
 * customer logs in via email without a scrypt password_hash yet.
 */
async function verifyViaSupabaseAuth(email: string, password: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anon =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !anon) return null;

  try {
    const authClient = createClient(url, anon, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });
    if (error || !data?.user) return null;
    return data.user;
  } catch {
    return null;
  }
}

export async function registerAction(_: FormState, f: FormData): Promise<FormState> {
  const first_name = s(f, "first_name");
  const last_name = s(f, "last_name");
  const email = s(f, "email").toLowerCase();
  const phone = normPhone(s(f, "phone"));
  const password = String(f.get("password") ?? "");
  const next = safeNext(s(f, "next"));

  if (!first_name) return { error: "First name is required." };
  if (!BD_PHONE.test(phone)) {
    return { error: "Enter a valid Bangladeshi mobile number (e.g. 01712345678)." };
  }
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    return { error: "Enter a valid email address." };
  }
  if (password.length < 6) {
    return { error: "Password must be at least 6 characters." };
  }
  if (password !== String(f.get("confirm") ?? "")) {
    return { error: "Passwords do not match." };
  }

  let customerId: string;
  try {
    const result = await createCustomer({ first_name, last_name, email, phone, password });
    if ("error" in result) return { error: result.error };
    customerId = result.id;
    await createSession(customerId);
  } catch (err) {
    console.error("[registerAction] failed:", (err as Error)?.message);
    return { error: "Unable to complete registration right now. Please try again." };
  }

  redirect(next);
}

export async function loginAction(_: FormState, f: FormData): Promise<FormState> {
  const identifier = s(f, "identifier").toLowerCase();
  const password = String(f.get("password") ?? "");
  const next = safeNext(s(f, "next"));

  if (!identifier || !password) {
    return { error: "Enter your email/phone and password." };
  }

  try {
    const isEmail = identifier.includes("@");
    const variants = isEmail ? [] : phoneVariants(identifier);

    const { data, error } = isEmail
      ? await db
          .from("customers")
          .select("id,phone,password_hash,status")
          .ilike("email", identifier)
          .limit(1)
          .maybeSingle()
      : await db
          .from("customers")
          .select("id,phone,password_hash,status")
          .in("phone", variants)
          .limit(1)
          .maybeSingle();

    if (error) {
      console.error("[loginAction] lookup failed:", error.message);
      return { error: "Unable to sign in right now. Please try again." };
    }

    let customer = data;

    if (customer && customer.password_hash) {
      if (!verifyPassword(password, customer.password_hash)) {
        return { error: "Incorrect email/phone or password." };
      }
    } else if (isEmail) {
      // Backwards-compatible verification for existing Supabase Auth users (e.g. backfilled profiles)
      const authUser = await verifyViaSupabaseAuth(identifier, password);
      if (!authUser) {
        return { error: "Incorrect email/phone or password." };
      }

      if (customer) {
        await db
          .from("customers")
          .update({ password_hash: hashPassword(password), updated_at: new Date().toISOString() })
          .eq("id", customer.id);
      } else {
        // Ensure we don't auto-create customer profile for staff who haven't registered as customers unless metadata has phone
        const meta = (authUser.user_metadata || {}) as Record<string, unknown>;
        const authPhone = normPhone(String(meta.phone || authUser.phone || ""));
        if (!authPhone) {
          return { error: "Please create a customer account using your mobile number." };
        }
        const created = await createCustomer({
          id: authUser.id,
          first_name: String(meta.first_name || identifier.split("@")[0] || "Customer"),
          last_name: meta.last_name ? String(meta.last_name) : undefined,
          email: identifier,
          phone: authPhone,
          password,
        });
        if ("error" in created) {
          return { error: created.error };
        }
        customer = { id: created.id, phone: authPhone, password_hash: "synced", status: "active" };
      }
    } else {
      return { error: "Incorrect email/phone or password." };
    }

    if (!customer) {
      return { error: "Incorrect email/phone or password." };
    }
    if (customer.status === "blocked" || customer.status === "inactive") {
      return { error: "This account is disabled. Please contact support." };
    }

    const customerId = String(customer.id);
    const customerPhone = String(customer.phone || "");

    await linkGuestOrders(customerId, customerPhone);
    await createSession(customerId);
  } catch (err) {
    console.error("[loginAction] failed:", (err as Error)?.message);
    return { error: "Unable to sign in right now. Please try again." };
  }

  redirect(next);
}

export async function logoutAction() {
  await destroySession();
  redirect("/");
}
