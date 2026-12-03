import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { db } from "./supabase";

const COOKIE = "pa_session";
const devSecret =
  process.env.NODE_ENV === "development" && !process.env.AUTH_SECRET
    ? randomBytes(32).toString("base64url")
    : undefined;

let warnedDerivedSecret = false;

function getSigningKey(): Uint8Array | null {
  const explicitSecret =
    process.env.AUTH_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim();

  if (explicitSecret) {
    return new TextEncoder().encode(explicitSecret);
  }

  // Fallback to a domain-separated HMAC digest derived from the server-only key
  // so production registration/login never crashes if AUTH_SECRET wasn't provisioned yet.
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    if (!warnedDerivedSecret && process.env.NODE_ENV === "production") {
      warnedDerivedSecret = true;
      console.warn(
        "[session] AUTH_SECRET env var is not configured; using server-derived signing key."
      );
    }
    return new Uint8Array(
      createHmac("sha256", "pineapple:customer-session:v1")
        .update(serviceKey)
        .digest()
    );
  }

  return devSecret ? new TextEncoder().encode(devSecret) : null;
}

export type Customer = {
  id: string;
  customer_code: string;
  first_name: string;
  last_name: string | null;
  email: string | null;
  phone: string;
  status: string | null;
  total_orders: number | null;
  total_spent: number | null;
  created_at: string;
};

export async function createSession(customerId: string) {
  const signingKey = getSigningKey();
  if (!signingKey) {
    throw new Error("Session signing key is unavailable.");
  }
  const token = await new SignJWT({ sub: customerId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30d")
    .sign(signingKey);
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export async function getCustomer(): Promise<Customer | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  const signingKey = getSigningKey();
  if (!token || !signingKey) return null;
  try {
    const { payload } = await jwtVerify(token, signingKey);
    const { data } = await db
      .from("customers")
      .select("id,customer_code,first_name,last_name,email,phone,status,total_orders,total_spent,created_at")
      .eq("id", payload.sub as string)
      .maybeSingle();
    if (!data || data.status === "blocked" || data.status === "inactive") return null;
    return data as Customer;
  } catch {
    return null;
  }
}
