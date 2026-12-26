import "server-only";
import crypto from "node:crypto";

const ALGO = "aes-256-gcm";

function getEncryptionKey(): Buffer {
  const explicit =
    process.env.BKASH_ENCRYPTION_KEY?.trim() ||
    process.env.APP_ENCRYPTION_KEY?.trim();
  if (explicit) {
    if (/^[a-f0-9]{64}$/i.test(explicit)) return Buffer.from(explicit, "hex");
    const b64 = Buffer.from(explicit, "base64");
    if (b64.length === 32) return b64;
    return crypto.createHash("sha256").update(explicit).digest();
  }

  const serviceRole = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (serviceRole) {
    return crypto
      .createHmac("sha256", "pineapple:bkash-secrets:v1")
      .update(serviceRole)
      .digest();
  }

  throw new Error(
    "Server encryption key unavailable (missing SUPABASE_SERVICE_ROLE_KEY or BKASH_ENCRYPTION_KEY)."
  );
}

export function encryptBkashSecret(plainText: string): string {
  if (!plainText) return "";
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString("base64")}:${tag.toString("base64")}:${enc.toString("base64")}`;
}

export function decryptBkashSecret(cipherText: string | null | undefined): string {
  if (!cipherText) return "";
  const str = String(cipherText);
  if (!str.startsWith("enc:v1:")) return "";
  try {
    const parts = str.split(":");
    if (parts.length !== 5) return "";
    const [, , ivB64, tagB64, dataB64] = parts;
    const key = getEncryptionKey();
    const decipher = crypto.createDecipheriv(
      ALGO,
      key,
      Buffer.from(ivB64, "base64")
    );
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64")),
      decipher.final(),
    ]);
    return dec.toString("utf8");
  } catch {
    return "";
  }
}

export function fingerprintCredentials(input: {
  environment: string;
  baseUrl: string;
  username: string;
  appKey: string;
}): string {
  return crypto
    .createHash("sha256")
    .update(`${input.environment}|${input.baseUrl}|${input.username}|${input.appKey}`)
    .digest("hex");
}

const SENSITIVE_KEYS = new Set([
  "password",
  "app_secret",
  "app_key",
  "username",
  "authorization",
  "x-app-key",
  "id_token",
  "refresh_token",
]);

export function sanitizeBkashForLog(value: unknown): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map((item) => sanitizeBkashForLog(item));
  if (typeof value !== "object") return value;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(k.toLowerCase())) {
      out[k] = v ? "[REDACTED]" : null;
    } else if (typeof v === "object" && v !== null) {
      out[k] = sanitizeBkashForLog(v);
    } else {
      out[k] = v;
    }
  }
  return out;
}
