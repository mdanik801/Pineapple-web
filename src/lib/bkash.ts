import "server-only";
import { db } from "./supabase";
import {
  decryptBkashSecret,
  encryptBkashSecret,
  fingerprintCredentials,
  sanitizeBkashForLog,
} from "./bkash-crypto";

export type BkashEnvironment = "sandbox" | "live";

const SANDBOX_BASE_URL = "https://tokenized.sandbox.bka.sh/v1.2.0-beta";
const LIVE_BASE_URL = "https://tokenized.pay.bka.sh/v1.2.0-beta";
const API_TIMEOUT_MS = 30000;
const KNOWN_SANDBOX_USERNAMES = new Set(["sandboxTokenizedUser02"]);
const KNOWN_SANDBOX_APP_KEYS = new Set(["4f6o0cjiki2rfm34kfdadl1eqq"]);

const inflightTokenRefresh: Record<BkashEnvironment, Promise<{ success: boolean; idToken?: string; error?: string; cfg: ResolvedBkashConfig }> | null> = {
  sandbox: null,
  live: null,
};

export type ResolvedBkashConfig = {
  isEnabled: boolean;
  environment: BkashEnvironment;
  isSandbox: boolean;
  baseUrl: string;
  credentials: {
    username: string;
    password: string;
    appKey: string;
    appSecret: string;
  };
  credentialsValid: boolean;
  credentialsError: string | null;
  credentialFingerprint: string;
};

export type PublicPaymentMethodsState = {
  bkashEnabled: boolean;
  bkashEnvironment: BkashEnvironment;
  codEnabled: boolean;
  codConfig: {
    min_order_amount: number;
    max_order_amount: number;
    allowed_zones: string[];
    charge_enabled: boolean;
    charge_type: "fixed" | "percentage";
    fixed_charge: number;
    percentage_charge: number;
  };
};

function cleanEnvValue(raw: string | undefined): string {
  const val = (raw ?? "").trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    return val.slice(1, -1).trim();
  }
  return val;
}

function isAllowedBkashCheckoutUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "bkash.com" ||
      host.endsWith(".bkash.com") ||
      host === "bka.sh" ||
      host.endsWith(".bka.sh")
    );
  } catch {
    return false;
  }
}

function normalizeBaseUrl(environment: BkashEnvironment): string {
  if (environment === "live") {
    const envLive = cleanEnvValue(process.env.BKASH_LIVE_BASE_URL).replace(/\/+$/, "");
    if (envLive) {
      if (/sandbox/i.test(envLive)) {
        throw new Error("Configuration error: Live environment cannot use sandbox URL.");
      }
      if (!envLive.startsWith("https://")) {
        throw new Error("Configuration error: Live URL must use HTTPS.");
      }
      return envLive;
    }
    const envMode = cleanEnvValue(process.env.BKASH_ENV).toLowerCase();
    const envBase = cleanEnvValue(process.env.BKASH_BASE_URL).replace(/\/+$/, "");
    if (envMode === "live" && envBase && !/sandbox/i.test(envBase) && envBase.startsWith("https://")) {
      return envBase;
    }
    return LIVE_BASE_URL;
  }

  const envSandbox = cleanEnvValue(process.env.BKASH_BASE_URL).replace(/\/+$/, "");
  if (envSandbox && envSandbox.includes("tokenized.sandbox.bka.sh")) {
    return envSandbox;
  }
  return SANDBOX_BASE_URL;
}

function getEnvFallbackCredentials(environment: BkashEnvironment) {
  const envMode = cleanEnvValue(process.env.BKASH_ENV).toLowerCase();
  if (environment === "live") {
    const useSharedCheckoutVars = envMode === "live";
    return {
      username:
        cleanEnvValue(process.env.BKASH_LIVE_USER_NAME) ||
        (useSharedCheckoutVars ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_USER_NAME) : ""),
      password:
        cleanEnvValue(process.env.BKASH_LIVE_PASSWORD) ||
        (useSharedCheckoutVars ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_PASSWORD) : ""),
      appKey:
        cleanEnvValue(process.env.BKASH_LIVE_APP_KEY) ||
        (useSharedCheckoutVars ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_APP_KEY) : ""),
      appSecret:
        cleanEnvValue(process.env.BKASH_LIVE_APP_SECRET) ||
        (useSharedCheckoutVars ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_APP_SECRET) : ""),
    };
  }
  const allowCheckoutVarsForSandbox = envMode !== "live";
  return {
    username:
      cleanEnvValue(process.env.BKASH_SANDBOX_USER_NAME) ||
      (allowCheckoutVarsForSandbox ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_USER_NAME) : ""),
    password:
      cleanEnvValue(process.env.BKASH_SANDBOX_PASSWORD) ||
      (allowCheckoutVarsForSandbox ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_PASSWORD) : ""),
    appKey:
      cleanEnvValue(process.env.BKASH_SANDBOX_APP_KEY) ||
      (allowCheckoutVarsForSandbox ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_APP_KEY) : ""),
    appSecret:
      cleanEnvValue(process.env.BKASH_SANDBOX_APP_SECRET) ||
      (allowCheckoutVarsForSandbox ? cleanEnvValue(process.env.BKASH_CHECKOUT_URL_APP_SECRET) : ""),
  };
}

function validateEnvironmentCredentials(
  environment: BkashEnvironment,
  creds: ResolvedBkashConfig["credentials"],
  baseUrl: string
): { valid: boolean; error?: string } {
  if (!creds.username || !creds.password || !creds.appKey || !creds.appSecret) {
    return {
      valid: false,
      error: "bKash payment gateway is currently unavailable. Please contact support or choose Cash on Delivery.",
    };
  }
  if (environment === "live") {
    if (baseUrl.includes("sandbox")) {
      return { valid: false, error: "Invalid live endpoint configuration." };
    }
    if (KNOWN_SANDBOX_USERNAMES.has(creds.username) || KNOWN_SANDBOX_APP_KEYS.has(creds.appKey)) {
      return { valid: false, error: "Sandbox credentials cannot be used in Live mode." };
    }
  } else if (!baseUrl.includes("sandbox")) {
    return { valid: false, error: "Invalid sandbox endpoint configuration." };
  }
  return { valid: true };
}

export async function getPublicPaymentMethodsState(): Promise<PublicPaymentMethodsState> {
  const { data: rows } = await db
    .from("payment_gateways_config")
    .select("gateway_id,is_enabled,is_sandbox,config")
    .in("gateway_id", ["bkash", "cod"]);

  const bkashRow = (rows ?? []).find((r) => r.gateway_id === "bkash");
  const codRow = (rows ?? []).find((r) => r.gateway_id === "cod");

  const bkashEnv: BkashEnvironment =
    bkashRow && bkashRow.is_sandbox === false && bkashRow.config?.environment === "live"
      ? "live"
      : "sandbox";

  const codCfg = (codRow?.config ?? {}) as Record<string, unknown>;

  return {
    bkashEnabled: Boolean(bkashRow?.is_enabled),
    bkashEnvironment: bkashEnv,
    codEnabled: codRow ? Boolean(codRow.is_enabled) : true,
    codConfig: {
      min_order_amount: Number(codCfg.min_order_amount) || 0,
      max_order_amount: Number(codCfg.max_order_amount) || 1000000,
      allowed_zones: Array.isArray(codCfg.allowed_zones)
        ? codCfg.allowed_zones.map(String)
        : [],
      charge_enabled: Boolean(codCfg.charge_enabled),
      charge_type: codCfg.charge_type === "percentage" ? "percentage" : "fixed",
      fixed_charge: Number(codCfg.fixed_charge) || 0,
      percentage_charge: Number(codCfg.percentage_charge) || 0,
    },
  };
}

export async function resolveBkashConfig(): Promise<ResolvedBkashConfig> {
  const [{ data: gwRow }, { data: secretsRows }] = await Promise.all([
    db.from("payment_gateways_config").select("gateway_id,is_enabled,is_sandbox,config").eq("gateway_id", "bkash").maybeSingle(),
    db.from("payment_gateway_secrets").select("environment,encrypted_username,encrypted_password,encrypted_app_key,encrypted_app_secret").eq("gateway_id", "bkash"),
  ]);

  const environment: BkashEnvironment =
    process.env.BKASH_ENV?.trim().toLowerCase() === "live" && gwRow?.is_sandbox === false
      ? "live"
      : gwRow && gwRow.is_sandbox === false && gwRow.config?.environment === "live"
      ? "live"
      : "sandbox";

  const secretRow = (secretsRows ?? []).find((r) => r.environment === environment) ?? null;
  const fallback = getEnvFallbackCredentials(environment);

  const decUsername = decryptBkashSecret(secretRow?.encrypted_username);
  const decPassword = decryptBkashSecret(secretRow?.encrypted_password);
  const decAppKey = decryptBkashSecret(secretRow?.encrypted_app_key);
  const decAppSecret = decryptBkashSecret(secretRow?.encrypted_app_secret);

  if (secretRow && (secretRow.encrypted_username || secretRow.encrypted_app_secret) && (!decUsername || !decAppSecret)) {
    console.error(`[bkash] Encrypted ${environment} credentials in payment_gateway_secrets failed decryption. Check BKASH_ENCRYPTION_KEY / SUPABASE_SERVICE_ROLE_KEY consistency.`);
  }

  const credentials = {
    username: decUsername || fallback.username,
    password: decPassword || fallback.password,
    appKey: decAppKey || fallback.appKey,
    appSecret: decAppSecret || fallback.appSecret,
  };

  const baseUrl = normalizeBaseUrl(environment);
  const check = validateEnvironmentCredentials(environment, credentials, baseUrl);
  const credentialFingerprint = fingerprintCredentials({
    environment,
    baseUrl,
    username: credentials.username,
    appKey: credentials.appKey,
  });

  return {
    isEnabled: Boolean(gwRow?.is_enabled),
    environment,
    isSandbox: environment !== "live",
    baseUrl,
    credentials,
    credentialsValid: check.valid,
    credentialsError: check.error ?? null,
    credentialFingerprint,
  };
}

async function writeApiLog(entry: {
  environment: BkashEnvironment;
  operation: string;
  orderId?: string | null;
  paymentId?: string | null;
  transactionId?: string | null;
  httpStatus?: number | null;
  bkashStatusCode?: string | null;
  bkashStatusMessage?: string | null;
  success: boolean;
  errorMessage?: string | null;
  durationMs: number;
  requestPayload?: unknown;
  responsePayload?: unknown;
}) {
  try {
    await db.from("bkash_api_logs").insert({
      environment: entry.environment,
      operation: entry.operation,
      order_id: entry.orderId ?? null,
      payment_id: entry.paymentId ?? null,
      transaction_id: entry.transactionId ?? null,
      http_status: entry.httpStatus ?? null,
      bkash_status_code: entry.bkashStatusCode ?? null,
      bkash_status_message: entry.bkashStatusMessage ?? null,
      success: entry.success,
      error_message: entry.errorMessage ? String(entry.errorMessage).slice(0, 1000) : null,
      duration_ms: Math.max(0, Math.round(entry.durationMs)),
      sanitized_request: sanitizeBkashForLog(entry.requestPayload),
      sanitized_response: sanitizeBkashForLog(entry.responsePayload),
    });
  } catch (err) {
    console.warn("[bkash] API log insert warning:", (err as Error)?.message);
  }
}

type FetchBkashResult = {
  ok: boolean;
  httpStatus: number | null;
  isTimeout: boolean;
  isTokenExpired: boolean;
  data: Record<string, unknown> | null;
  statusCode: string | null;
  statusMessage: string;
};

async function fetchBkashJson(opts: {
  environment: BkashEnvironment;
  operation: string;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  meta?: { orderId?: string | null; paymentId?: string | null; transactionId?: string | null };
}): Promise<FetchBkashResult> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  let httpStatus: number | null = null;
  let parsed: Record<string, unknown> | null = null;
  let rawText = "";

  try {
    const res = await fetch(opts.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...opts.headers,
      },
      body: JSON.stringify(opts.body),
      signal: controller.signal,
      cache: "no-store",
    });

    httpStatus = res.status;
    rawText = await res.text();
    try {
      parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    const durationMs = Date.now() - startedAt;
    const statusCode = parsed?.statusCode != null ? String(parsed.statusCode) : null;
    const statusMessage = String(parsed?.statusMessage ?? parsed?.message ?? (res.ok ? "Unknown response" : `HTTP ${res.status}`));
    const isOk = res.ok && parsed !== null && statusCode === "0000";

    await writeApiLog({
      environment: opts.environment,
      operation: opts.operation,
      orderId: opts.meta?.orderId,
      paymentId: typeof parsed?.paymentID === "string" ? parsed.paymentID : opts.meta?.paymentId,
      transactionId: typeof parsed?.trxID === "string" ? parsed.trxID : opts.meta?.transactionId,
      httpStatus,
      bkashStatusCode: statusCode,
      bkashStatusMessage: statusMessage,
      success: isOk,
      errorMessage: isOk ? null : statusMessage,
      durationMs,
      requestPayload: opts.body,
      responsePayload: parsed ?? (rawText ? { raw_preview: rawText.slice(0, 300) } : null),
    });

    return {
      ok: isOk,
      httpStatus,
      isTimeout: false,
      isTokenExpired: res.status === 401 || /token.*expired|invalid.*token|unauthorized/i.test(statusMessage),
      data: parsed,
      statusCode,
      statusMessage,
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const msg = String((err as Error)?.message || "Network error");
    const isTimeout = (err as Error)?.name === "AbortError" || /abort|timeout/i.test(msg);
    const errText = isTimeout ? "bKash request timed out after 30 seconds" : msg;

    await writeApiLog({
      environment: opts.environment,
      operation: opts.operation,
      orderId: opts.meta?.orderId,
      paymentId: opts.meta?.paymentId,
      transactionId: opts.meta?.transactionId,
      httpStatus,
      bkashStatusCode: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
      bkashStatusMessage: errText,
      success: false,
      errorMessage: errText,
      durationMs,
      requestPayload: opts.body,
      responsePayload: null,
    });

    return {
      ok: false,
      httpStatus,
      isTimeout,
      isTokenExpired: false,
      data: null,
      statusCode: isTimeout ? "TIMEOUT" : "NETWORK_ERROR",
      statusMessage: errText,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function grantBkashToken(cfg: ResolvedBkashConfig) {
  if (!cfg.credentialsValid) {
    return { success: false, error: cfg.credentialsError || "Missing bKash credentials" };
  }

  const res = await fetchBkashJson({
    environment: cfg.environment,
    operation: "grant_token",
    url: `${cfg.baseUrl}/tokenized/checkout/token/grant`,
    headers: {
      username: cfg.credentials.username,
      password: cfg.credentials.password,
    },
    body: {
      app_key: cfg.credentials.appKey,
      app_secret: cfg.credentials.appSecret,
    },
  });

  const idToken = typeof res.data?.id_token === "string" ? res.data.id_token : "";
  if (!res.ok || !idToken) {
    return { success: false, error: res.statusMessage || "bKash authentication failed." };
  }

  const expiresInSec = Math.max(300, Number(res.data?.expires_in) || 3600);
  const expiresAt = new Date(Date.now() + Math.max(60, expiresInSec - 120) * 1000).toISOString();
  const refreshExpiresAt = new Date(Date.now() + 27 * 24 * 60 * 60 * 1000).toISOString();
  const refreshToken = typeof res.data?.refresh_token === "string" ? res.data.refresh_token : "";

  await db.from("bkash_token_cache").upsert(
    {
      environment: cfg.environment,
      credential_fingerprint: cfg.credentialFingerprint,
      encrypted_id_token: encryptBkashSecret(idToken),
      encrypted_refresh_token: refreshToken ? encryptBkashSecret(refreshToken) : null,
      token_type: typeof res.data?.token_type === "string" ? res.data.token_type : "Bearer",
      expires_at: expiresAt,
      refresh_expires_at: refreshExpiresAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "environment" }
  );

  return { success: true, idToken, refreshToken };
}

export async function refreshBkashToken(cfg: ResolvedBkashConfig, explicitRefreshToken?: string) {
  if (!cfg.credentialsValid) {
    return { success: false, error: cfg.credentialsError || "Missing bKash credentials" };
  }

  let refreshTok = explicitRefreshToken || "";
  if (!refreshTok) {
    const { data: cacheRow } = await db
      .from("bkash_token_cache")
      .select("*")
      .eq("environment", cfg.environment)
      .maybeSingle();
    if (cacheRow && cacheRow.credential_fingerprint === cfg.credentialFingerprint) {
      refreshTok = decryptBkashSecret(cacheRow.encrypted_refresh_token);
    }
  }

  if (!refreshTok) {
    return await grantBkashToken(cfg);
  }

  const res = await fetchBkashJson({
    environment: cfg.environment,
    operation: "refresh_token",
    url: `${cfg.baseUrl}/tokenized/checkout/token/refresh`,
    headers: {
      username: cfg.credentials.username,
      password: cfg.credentials.password,
    },
    body: {
      app_key: cfg.credentials.appKey,
      app_secret: cfg.credentials.appSecret,
      refresh_token: refreshTok,
    },
  });

  const idToken = typeof res.data?.id_token === "string" ? res.data.id_token : "";
  if (!res.ok || !idToken) {
    return await grantBkashToken(cfg);
  }

  const expiresInSec = Math.max(300, Number(res.data?.expires_in) || 3600);
  const expiresAt = new Date(Date.now() + Math.max(60, expiresInSec - 120) * 1000).toISOString();
  const refreshExpiresAt = new Date(Date.now() + 27 * 24 * 60 * 60 * 1000).toISOString();
  const nextRefresh = typeof res.data?.refresh_token === "string" ? res.data.refresh_token : refreshTok;

  await db.from("bkash_token_cache").upsert(
    {
      environment: cfg.environment,
      credential_fingerprint: cfg.credentialFingerprint,
      encrypted_id_token: encryptBkashSecret(idToken),
      encrypted_refresh_token: encryptBkashSecret(nextRefresh),
      token_type: typeof res.data?.token_type === "string" ? res.data.token_type : "Bearer",
      expires_at: expiresAt,
      refresh_expires_at: refreshExpiresAt,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "environment" }
  );

  return { success: true, idToken, refreshToken: nextRefresh };
}

export async function getBkashAccessToken(forceRefresh = false) {
  const cfg = await resolveBkashConfig();
  if (!cfg.credentialsValid) {
    return { success: false, error: cfg.credentialsError || "bKash credentials unconfigured.", cfg };
  }

  const envKey = cfg.environment;
  if (!forceRefresh) {
    const { data: cacheRow } = await db
      .from("bkash_token_cache")
      .select("*")
      .eq("environment", envKey)
      .maybeSingle();

    if (cacheRow && cacheRow.credential_fingerprint === cfg.credentialFingerprint) {
      const expMs = new Date(cacheRow.expires_at).getTime();
      if (Number.isFinite(expMs) && expMs > Date.now() + 30000) {
        const cached = decryptBkashSecret(cacheRow.encrypted_id_token);
        if (cached) return { success: true, idToken: cached, cfg };
      }
    }
  }

  if (inflightTokenRefresh[envKey]) {
    return await inflightTokenRefresh[envKey]!;
  }

  inflightTokenRefresh[envKey] = (async () => {
    try {
      const { data: cacheRow } = await db
        .from("bkash_token_cache")
        .select("*")
        .eq("environment", envKey)
        .maybeSingle();

      const canRefresh =
        cacheRow &&
        cacheRow.credential_fingerprint === cfg.credentialFingerprint &&
        cacheRow.refresh_expires_at &&
        new Date(cacheRow.refresh_expires_at).getTime() > Date.now() + 60000;

      const tok = canRefresh
        ? await refreshBkashToken(cfg, decryptBkashSecret(cacheRow.encrypted_refresh_token))
        : await grantBkashToken(cfg);

      if (!tok.success || !tok.idToken) {
        return { success: false, error: tok.error || "bKash authentication failed.", cfg };
      }
      return { success: true, idToken: tok.idToken, cfg };
    } finally {
      inflightTokenRefresh[envKey] = null;
    }
  })();

  return await inflightTokenRefresh[envKey]!;
}

async function authorizedBkashPost(opts: {
  operation: string;
  path: string;
  body: Record<string, unknown>;
  meta?: { orderId?: string | null; paymentId?: string | null; transactionId?: string | null };
}): Promise<FetchBkashResult & { cfg: ResolvedBkashConfig }> {
  const preCfg = await resolveBkashConfig();
  if (!preCfg.isEnabled && (opts.operation === "create_payment" || opts.operation === "execute_payment")) {
    return {
      ok: false,
      httpStatus: 403,
      isTimeout: false,
      isTokenExpired: false,
      data: null,
      statusCode: "GATEWAY_DISABLED",
      statusMessage: "bKash payment is currently unavailable.",
      cfg: preCfg,
    };
  }

  let tok = await getBkashAccessToken(false);
  if (!tok.success || !tok.idToken) {
    return {
      ok: false,
      httpStatus: null,
      isTimeout: false,
      isTokenExpired: false,
      data: null,
      statusCode: "AUTH_FAILED",
      statusMessage: tok.error || "Unable to authenticate with bKash gateway.",
      cfg: tok.cfg,
    };
  }

  if (!tok.cfg.isEnabled && (opts.operation === "create_payment" || opts.operation === "execute_payment")) {
    return {
      ok: false,
      httpStatus: 403,
      isTimeout: false,
      isTokenExpired: false,
      data: null,
      statusCode: "GATEWAY_DISABLED",
      statusMessage: "bKash payment is currently unavailable.",
      cfg: tok.cfg,
    };
  }

  let res = await fetchBkashJson({
    environment: tok.cfg.environment,
    operation: opts.operation,
    url: `${tok.cfg.baseUrl}${opts.path}`,
    headers: {
      authorization: tok.idToken,
      "x-app-key": tok.cfg.credentials.appKey,
    },
    body: opts.body,
    meta: opts.meta,
  });

  if (!res.ok && res.isTokenExpired) {
    tok = await getBkashAccessToken(true);
    if (tok.success && tok.idToken) {
      res = await fetchBkashJson({
        environment: tok.cfg.environment,
        operation: opts.operation,
        url: `${tok.cfg.baseUrl}${opts.path}`,
        headers: {
          authorization: tok.idToken,
          "x-app-key": tok.cfg.credentials.appKey,
        },
        body: opts.body,
        meta: opts.meta,
      });
    }
  }

  return { ...res, cfg: tok.cfg };
}

export async function createBkashPayment(params: {
  amount: number;
  merchantInvoiceNumber: string;
  callbackURL: string;
  payerReference: string;
  orderId?: string | null;
}) {
  const numericAmount = Number(params.amount);
  if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { success: false as const, error: "Invalid payment amount." };
  }

  const res = await authorizedBkashPost({
    operation: "create_payment",
    path: "/tokenized/checkout/create",
    meta: { orderId: params.orderId },
    body: {
      mode: "0011",
      payerReference: String(params.payerReference || "Customer").slice(0, 120),
      callbackURL: params.callbackURL,
      amount: numericAmount.toFixed(2),
      currency: "BDT",
      intent: "sale",
      merchantInvoiceNumber: params.merchantInvoiceNumber,
    },
  });

  const paymentID = typeof res.data?.paymentID === "string" ? res.data.paymentID : "";
  const bkashURL = typeof res.data?.bkashURL === "string" ? res.data.bkashURL : "";

  if (!res.ok || !paymentID || !bkashURL) {
    return {
      success: false as const,
      isTimeout: res.isTimeout,
      statusCode: res.statusCode,
      error: res.statusMessage || "Unable to initiate bKash payment.",
    };
  }

  if (!isAllowedBkashCheckoutUrl(bkashURL)) {
    return {
      success: false as const,
      isTimeout: false,
      statusCode: "INVALID_REDIRECT_URL",
      error: "Gateway returned an unrecognized checkout redirect URL.",
    };
  }

  return {
    success: true as const,
    environment: res.cfg.environment,
    paymentID,
    bkashURL,
    amount: String(res.data?.amount ?? numericAmount.toFixed(2)),
    currency: String(res.data?.currency ?? "BDT"),
    merchantInvoiceNumber: String(res.data?.merchantInvoiceNumber ?? params.merchantInvoiceNumber),
    statusCode: res.statusCode,
    statusMessage: res.statusMessage,
    rawResponse: res.data,
  };
}

export async function executeBkashPayment(paymentID: string, orderId?: string | null) {
  const res = await authorizedBkashPost({
    operation: "execute_payment",
    path: "/tokenized/checkout/execute",
    meta: { orderId, paymentId: paymentID },
    body: { paymentID },
  });

  return {
    success: res.ok,
    isTimeout: res.isTimeout,
    statusCode: res.statusCode,
    statusMessage: res.statusMessage,
    paymentID: typeof res.data?.paymentID === "string" ? res.data.paymentID : paymentID,
    trxID: typeof res.data?.trxID === "string" ? res.data.trxID : null,
    transactionStatus: typeof res.data?.transactionStatus === "string" ? res.data.transactionStatus : null,
    amount: res.data?.amount != null ? Number(res.data.amount) : null,
    currency: typeof res.data?.currency === "string" ? res.data.currency : null,
    merchantInvoiceNumber:
      typeof res.data?.merchantInvoiceNumber === "string"
        ? res.data.merchantInvoiceNumber
        : typeof res.data?.merchantInvoice === "string"
        ? res.data.merchantInvoice
        : null,
    customerMsisdn:
      typeof res.data?.customerMsisdn === "string"
        ? res.data.customerMsisdn
        : typeof res.data?.payerAccount === "string"
        ? res.data.payerAccount
        : null,
    paymentExecuteTime: typeof res.data?.paymentExecuteTime === "string" ? res.data.paymentExecuteTime : null,
    rawResponse: res.data,
  };
}

export async function queryBkashPayment(paymentID: string, orderId?: string | null) {
  const res = await authorizedBkashPost({
    operation: "query_payment",
    path: "/tokenized/checkout/payment/status",
    meta: { orderId, paymentId: paymentID },
    body: { paymentID },
  });

  return {
    success: res.ok,
    isTimeout: res.isTimeout,
    statusCode: res.statusCode,
    statusMessage: res.statusMessage,
    paymentID: typeof res.data?.paymentID === "string" ? res.data.paymentID : paymentID,
    trxID: typeof res.data?.trxID === "string" ? res.data.trxID : null,
    transactionStatus: typeof res.data?.transactionStatus === "string" ? res.data.transactionStatus : null,
    amount: res.data?.amount != null ? Number(res.data.amount) : null,
    currency: typeof res.data?.currency === "string" ? res.data.currency : null,
    merchantInvoiceNumber:
      typeof res.data?.merchantInvoiceNumber === "string"
        ? res.data.merchantInvoiceNumber
        : typeof res.data?.merchantInvoice === "string"
        ? res.data.merchantInvoice
        : null,
    customerMsisdn:
      typeof res.data?.customerMsisdn === "string"
        ? res.data.customerMsisdn
        : typeof res.data?.payerAccount === "string"
        ? res.data.payerAccount
        : null,
    paymentExecuteTime: typeof res.data?.paymentExecuteTime === "string" ? res.data.paymentExecuteTime : null,
    rawResponse: res.data,
  };
}

export async function searchBkashTransaction(trxID: string, orderId?: string | null) {
  const res = await authorizedBkashPost({
    operation: "search_transaction",
    path: "/tokenized/checkout/general/searchTransaction",
    meta: { orderId, transactionId: trxID },
    body: { trxID },
  });

  return {
    success: res.ok,
    isTimeout: res.isTimeout,
    statusCode: res.statusCode,
    statusMessage: res.statusMessage,
    trxID: typeof res.data?.trxID === "string" ? res.data.trxID : trxID,
    transactionStatus: typeof res.data?.transactionStatus === "string" ? res.data.transactionStatus : null,
    amount: res.data?.amount != null ? Number(res.data.amount) : null,
    currency: typeof res.data?.currency === "string" ? res.data.currency : null,
    customerMsisdn: typeof res.data?.customerMsisdn === "string" ? res.data.customerMsisdn : null,
    rawResponse: res.data,
  };
}
