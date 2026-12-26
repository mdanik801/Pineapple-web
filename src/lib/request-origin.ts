import type { NextRequest } from "next/server";

/**
 * Resolve the external origin seen by the browser / proxy / tunnel for
 * building bKash callbackURL and post-callback redirects.
 * Priority:
 *  1. BKASH_CALLBACK_BASE_URL (explicit HTTPS tunnel / canonical domain)
 *  2. x-forwarded-host + x-forwarded-proto (Vercel / reverse proxy)
 *  3. Request Host header (preserving localhost vs 127.0.0.1 & active port)
 *  4. request.nextUrl.origin
 *  5. NEXT_PUBLIC_APP_URL fallback
 */
export function resolveRequestOrigin(request: NextRequest): string {
  const explicitOrigin = process.env.BKASH_CALLBACK_BASE_URL?.trim().replace(/\/+$/, "");
  if (explicitOrigin && /^https?:\/\//i.test(explicitOrigin)) {
    return explicitOrigin;
  }

  const fwdProtoRaw = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  const fwdHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  if (fwdHost) {
    const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(fwdHost);
    const proto = fwdProtoRaw || (isLocalHost ? "http" : "https");
    return `${proto}://${fwdHost}`;
  }

  const hostHeader = request.headers.get("host")?.split(",")[0]?.trim();
  if (hostHeader) {
    const isLocalHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(hostHeader);
    const reqProto = request.nextUrl.protocol.replace(/:$/, "").toLowerCase();
    const proto = fwdProtoRaw || reqProto || (isLocalHost ? "http" : "https");
    return `${proto}://${hostHeader}`;
  }

  const reqOrigin = request.nextUrl.origin;
  if (reqOrigin && reqOrigin !== "null") {
    return reqOrigin.replace(/\/+$/, "");
  }

  return (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function isHttpsOrigin(request: NextRequest, resolvedOrigin?: string): boolean {
  const fwdProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
  if (fwdProto === "https") return true;
  if (fwdProto === "http") return false;
  if (resolvedOrigin) return resolvedOrigin.toLowerCase().startsWith("https://");
  return request.nextUrl.protocol === "https:";
}
