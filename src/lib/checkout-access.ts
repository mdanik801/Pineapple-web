import "server-only";
import { createHmac, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";

const CHECKOUT_COOKIE = "pa_checkout_grant";
const devSecret =
  process.env.NODE_ENV === "development" && !process.env.AUTH_SECRET
    ? randomBytes(32).toString("base64url")
    : undefined;

function getKey(): Uint8Array | null {
  const explicitSecret =
    process.env.AUTH_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.NEXTAUTH_SECRET?.trim() ||
    process.env.JWT_SECRET?.trim();
  if (explicitSecret) {
    return new TextEncoder().encode(`checkout-grant:${explicitSecret}`);
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceKey) {
    return new Uint8Array(
      createHmac("sha256", "pineapple:checkout-grant:v1")
        .update(serviceKey)
        .digest()
    );
  }
  return devSecret ? new TextEncoder().encode(devSecret) : null;
}

export type CheckoutAccessGrant = {
  attemptToken?: string | null;
  paymentID?: string | null;
  orderId?: string | null;
  orderNumber?: string | null;
};

export async function grantCheckoutAccess(
  grant: CheckoutAccessGrant,
  options: { isHttps?: boolean } = {}
) {
  const key = getKey();
  if (!key) return;
  const payload: Record<string, string> = {};
  if (grant.attemptToken) payload.att = grant.attemptToken;
  if (grant.paymentID) payload.pid = grant.paymentID;
  if (grant.orderId) payload.oid = grant.orderId;
  if (grant.orderNumber) payload.onum = grant.orderNumber.toUpperCase();

  const token = await new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("2h")
    .sign(key);

  const secure =
    typeof options.isHttps === "boolean"
      ? options.isHttps
      : process.env.NODE_ENV === "production";

  (await cookies()).set(CHECKOUT_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure,
    path: "/",
    maxAge: 60 * 60 * 2,
  });
}

export async function readCheckoutAccessGrant(): Promise<CheckoutAccessGrant | null> {
  const token = (await cookies()).get(CHECKOUT_COOKIE)?.value;
  const key = getKey();
  if (!token || !key) return null;
  try {
    const { payload } = await jwtVerify(token, key);
    return {
      attemptToken: typeof payload.att === "string" ? payload.att : null,
      paymentID: typeof payload.pid === "string" ? payload.pid : null,
      orderId: typeof payload.oid === "string" ? payload.oid : null,
      orderNumber: typeof payload.onum === "string" ? payload.onum.toUpperCase() : null,
    };
  } catch {
    return null;
  }
}

export async function grantOrderCheckoutAccess(
  orderId: string,
  orderNumber: string,
  options: { isHttps?: boolean; attemptToken?: string | null; paymentID?: string | null } = {}
) {
  await grantCheckoutAccess(
    {
      orderId,
      orderNumber,
      attemptToken: options.attemptToken ?? null,
      paymentID: options.paymentID ?? null,
    },
    options
  );
}

export async function verifyOrderCheckoutAccess(
  orderNumber: string
): Promise<{ orderId: string; orderNumber: string } | null> {
  const grant = await readCheckoutAccessGrant();
  if (!grant?.orderId || !grant.orderNumber) return null;
  if (grant.orderNumber !== orderNumber.trim().toUpperCase()) return null;
  return { orderId: grant.orderId, orderNumber: grant.orderNumber };
}

export async function verifyAttemptCheckoutAccess(params: {
  attemptToken?: string | null;
  paymentID?: string | null;
}): Promise<boolean> {
  const grant = await readCheckoutAccessGrant();
  if (!grant) return false;
  if (params.attemptToken && grant.attemptToken && grant.attemptToken === params.attemptToken.trim()) {
    return true;
  }
  if (params.paymentID && grant.paymentID && grant.paymentID === params.paymentID.trim()) {
    return true;
  }
  return false;
}
