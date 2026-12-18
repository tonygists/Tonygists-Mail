/**
 * Cloudflare Worker Edge Paystack Payment & Subscription Handler
 * Zero Node.js imports — uses Fetch API, Web Crypto HMAC-SHA512, and Cloudflare D1 + inMemoryEdgeDb.
 */
import {
  AdminPricingConfig,
  DEFAULT_ADMIN_PRICING,
  FREE_PLAN_STORAGE_BYTES,
  SUBSCRIPTION_PERIOD_MS,
  cleanPaystackEnvKey,
  computeSubscriptionLifecycle,
  getTrustedPlanCatalog,
  inspectPaystackConfig,
  resolvePaidPlan,
  validatePaystackVerificationData
} from "../shared/paystackPlans";

const PAYSTACK_API_BASE = "https://api.paystack.co";

export interface WorkerPaystackContext {
  request: Request;
  path: string;
  method: string;
  url: URL;
  env: any;
  inMemoryEdgeDb: Record<string, Record<string, any>>;
  getAuthenticatedUser: (request: Request, env: any) => Promise<any | null>;
  isSuperAdminEmail: (email: string, user?: any) => boolean;
  sanitizeUser: (user: any) => any;
  persistUserToD1: (env: any, user: any) => Promise<void>;
  jsonResponse: (data: any, status?: number, headers?: Record<string, string>) => Response;
}

function getWorkerPaystackSecrets(env: any) {
  const publicKey = cleanPaystackEnvKey(env?.PAYSTACK_PUBLIC_KEY);
  const legacyVitePublicKey = cleanPaystackEnvKey(env?.VITE_PAYSTACK_PUBLIC_KEY);
  const secretKey = cleanPaystackEnvKey(env?.PAYSTACK_SECRET_KEY);
  const webhookSecret = cleanPaystackEnvKey(env?.PAYSTACK_WEBHOOK_SECRET);

  const summary = inspectPaystackConfig({
    publicKey,
    legacyVitePublicKey,
    secretKey,
    webhookSecret
  });

  return {
    ...summary,
    secretKey,
    effectiveWebhookSecret: webhookSecret || secretKey
  };
}

function getWorkerPublicPaystackConfig(env: any) {
  const { configured, publicKeyConfigured, secretKeyConfigured, webhookSecretConfigured, mode, publicKey, error } =
    getWorkerPaystackSecrets(env);
  return {
    configured,
    publicKeyConfigured,
    secretKeyConfigured,
    webhookSecretConfigured,
    mode,
    publicKey: publicKeyConfigured ? publicKey : undefined,
    error
  };
}

function formatWorkerTx(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    reference: row.reference,
    userEmail: row.user_email ?? row.userEmail,
    userName: row.user_name ?? row.userName ?? (row.user_email ? row.user_email.split("@")[0] : "User"),
    plan: row.plan,
    amountKobo: Number(row.amount_kobo ?? row.amountKobo ?? 0),
    amountNgn: Number(row.amount_ngn ?? row.amountNgn ?? 0),
    currency: row.currency || "NGN",
    storageGb: Number(row.storage_gb ?? row.storageGb ?? 0),
    status: row.status || "pending",
    paystackStatus: row.paystack_status ?? row.paystackStatus ?? undefined,
    channel: row.channel || undefined,
    gatewayResponse: row.gateway_response ?? row.gatewayResponse ?? undefined,
    paidAt: row.paid_at ?? row.paidAt ?? null,
    createdAt: Number(row.created_at ?? row.createdAt ?? Date.now()),
    updatedAt: Number(row.updated_at ?? row.updatedAt ?? row.created_at ?? Date.now()),
    verifiedAt: row.verified_at ?? row.verifiedAt ?? null,
    subscriptionStartedAt: row.subscription_started_at ?? row.subscriptionStartedAt ?? null,
    subscriptionExpiresAt: row.subscription_expires_at ?? row.subscriptionExpiresAt ?? null,
    webhookReceivedAt: row.webhook_received_at ?? row.webhookReceivedAt ?? null
  };
}

async function getWorkerPricingConfig(env: any, inMemoryEdgeDb: Record<string, Record<string, any>>): Promise<AdminPricingConfig> {
  if (env?.DB) {
    try {
      const row: any = await env.DB.prepare("SELECT value FROM settings WHERE key = 'pricing_config' LIMIT 1").first();
      if (row?.value) {
        const parsed = JSON.parse(row.value);
        return {
          professionalPrice:
            Number.isFinite(Number(parsed.professionalPrice)) && Number(parsed.professionalPrice) >= 100
              ? Math.round(Number(parsed.professionalPrice))
              : DEFAULT_ADMIN_PRICING.professionalPrice,
          professionalStorage:
            Number.isFinite(Number(parsed.professionalStorage)) && Number(parsed.professionalStorage) >= 1
              ? Math.round(Number(parsed.professionalStorage))
              : DEFAULT_ADMIN_PRICING.professionalStorage,
          enterprisePrice:
            Number.isFinite(Number(parsed.enterprisePrice)) && Number(parsed.enterprisePrice) >= 100
              ? Math.round(Number(parsed.enterprisePrice))
              : DEFAULT_ADMIN_PRICING.enterprisePrice,
          enterpriseStorage:
            Number.isFinite(Number(parsed.enterpriseStorage)) && Number(parsed.enterpriseStorage) >= 1
              ? Math.round(Number(parsed.enterpriseStorage))
              : DEFAULT_ADMIN_PRICING.enterpriseStorage
        };
      }
    } catch {}
  }
  const mem = inMemoryEdgeDb.settings?.pricing_config;
  if (mem && typeof mem === "object") {
    return {
      professionalPrice: Number(mem.professionalPrice) || DEFAULT_ADMIN_PRICING.professionalPrice,
      professionalStorage: Number(mem.professionalStorage) || DEFAULT_ADMIN_PRICING.professionalStorage,
      enterprisePrice: Number(mem.enterprisePrice) || DEFAULT_ADMIN_PRICING.enterprisePrice,
      enterpriseStorage: Number(mem.enterpriseStorage) || DEFAULT_ADMIN_PRICING.enterpriseStorage
    };
  }
  return { ...DEFAULT_ADMIN_PRICING };
}

async function saveWorkerPricingConfig(
  env: any,
  inMemoryEdgeDb: Record<string, Record<string, any>>,
  body: Partial<AdminPricingConfig>
): Promise<AdminPricingConfig> {
  const current = await getWorkerPricingConfig(env, inMemoryEdgeDb);
  const next: AdminPricingConfig = {
    professionalPrice:
      Number.isFinite(Number(body.professionalPrice)) && Number(body.professionalPrice) >= 100
        ? Math.round(Number(body.professionalPrice))
        : current.professionalPrice,
    professionalStorage:
      Number.isFinite(Number(body.professionalStorage)) && Number(body.professionalStorage) >= 1
        ? Math.round(Number(body.professionalStorage))
        : current.professionalStorage,
    enterprisePrice:
      Number.isFinite(Number(body.enterprisePrice)) && Number(body.enterprisePrice) >= 100
        ? Math.round(Number(body.enterprisePrice))
        : current.enterprisePrice,
    enterpriseStorage:
      Number.isFinite(Number(body.enterpriseStorage)) && Number(body.enterpriseStorage) >= 1
        ? Math.round(Number(body.enterpriseStorage))
        : current.enterpriseStorage
  };
  if (!inMemoryEdgeDb.settings) inMemoryEdgeDb.settings = {};
  inMemoryEdgeDb.settings.pricing_config = next;
  if (env?.DB) {
    try {
      await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('pricing_config', ?)")
        .bind(JSON.stringify(next))
        .run();
    } catch {}
  }
  return next;
}

async function verifyWorkerPaystackWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string
): Promise<boolean> {
  const sig = String(signatureHeader || "").trim().toLowerCase();
  if (!secret || !sig) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const computedHex = Array.from(new Uint8Array(sigBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  if (computedHex.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < computedHex.length; i++) {
    diff |= computedHex.charCodeAt(i) ^ sig.charCodeAt(i);
  }
  return diff === 0;
}

async function loadTxByReference(reference: string, env: any, inMemoryEdgeDb: Record<string, Record<string, any>>) {
  if (env?.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM payment_transactions WHERE reference = ? LIMIT 1")
        .bind(reference)
        .first();
      if (row) return row;
    } catch {}
  }
  return inMemoryEdgeDb.payment_transactions?.[reference] || null;
}

async function saveTxRecord(tx: any, env: any, inMemoryEdgeDb: Record<string, Record<string, any>>) {
  if (!inMemoryEdgeDb.payment_transactions) inMemoryEdgeDb.payment_transactions = {};
  inMemoryEdgeDb.payment_transactions[tx.reference] = tx;

  if (env?.DB) {
    try {
      await env.DB.prepare(
        `INSERT OR REPLACE INTO payment_transactions (
          id, reference, user_email, user_name, plan, amount_kobo, amount_ngn, currency,
          storage_gb, status, paystack_status, authorization_url, access_code, channel,
          gateway_response, paid_at, created_at, updated_at, verified_at,
          subscription_started_at, subscription_expires_at, webhook_received_at, raw_metadata
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          tx.id || tx.reference,
          tx.reference,
          tx.user_email,
          tx.user_name || null,
          tx.plan,
          Number(tx.amount_kobo),
          Number(tx.amount_ngn),
          tx.currency || "NGN",
          Number(tx.storage_gb),
          tx.status || "pending",
          tx.paystack_status || null,
          tx.authorization_url || null,
          tx.access_code || null,
          tx.channel || null,
          tx.gateway_response || null,
          tx.paid_at || null,
          Number(tx.created_at),
          Number(tx.updated_at),
          tx.verified_at || null,
          tx.subscription_started_at || null,
          tx.subscription_expires_at || null,
          tx.webhook_received_at || null,
          tx.raw_metadata || null
        )
        .run();
    } catch (e) {
      console.warn("[WORKER PAYSTACK D1 SAVE WARN]:", e);
    }
  }
}

async function loadUserByEmail(email: string, env: any, inMemoryEdgeDb: Record<string, Record<string, any>>) {
  const clean = email.trim().toLowerCase();
  if (env?.DB) {
    try {
      const row = await env.DB.prepare("SELECT * FROM users WHERE LOWER(email) = ? LIMIT 1").bind(clean).first();
      if (row) {
        inMemoryEdgeDb.users[clean] = { ...(inMemoryEdgeDb.users[clean] || {}), ...row };
        return inMemoryEdgeDb.users[clean];
      }
    } catch {}
  }
  return inMemoryEdgeDb.users?.[clean] || null;
}

export async function evaluateWorkerUserSubscriptionExpiry(
  user: any,
  env: any,
  inMemoryEdgeDb: Record<string, Record<string, any>>,
  isSuperAdminFn: (email: string, u?: any) => boolean,
  persistUserToD1: (env: any, u: any) => Promise<void>
) {
  if (!user || !user.email) return user;
  const cleanEmail = String(user.email).trim().toLowerCase();
  if (isSuperAdminFn(cleanEmail, user)) return user;

  const lifecycle = computeSubscriptionLifecycle(user);
  if (lifecycle.isExpired && String(user.plan || "").toLowerCase() !== "free") {
    const downgraded = {
      ...user,
      plan: "Free",
      storage_limit: FREE_PLAN_STORAGE_BYTES,
      storageLimit: FREE_PLAN_STORAGE_BYTES,
      subscription_status: "expired",
      subscriptionStatus: "expired",
      updated_at: Date.now()
    };
    inMemoryEdgeDb.users[cleanEmail] = downgraded;
    await persistUserToD1(env, downgraded);
    return downgraded;
  }
  return user;
}

async function processWorkerVerifyReference(params: {
  reference: string;
  requestingUserEmail?: string | null;
  isAdmin?: boolean;
  webhookReceivedAt?: number | null;
  clientCancelledHint?: boolean;
  ctx: WorkerPaystackContext;
}) {
  const { env, inMemoryEdgeDb, isSuperAdminEmail, sanitizeUser, persistUserToD1 } = params.ctx;
  const cleanRef = String(params.reference || "").trim();
  if (!cleanRef) {
    return {
      ok: false,
      statusCode: 400,
      paymentStatus: "failed",
      message: "Payment reference is required."
    };
  }

  const tx = await loadTxByReference(cleanRef, env, inMemoryEdgeDb);
  if (!tx) {
    return {
      ok: false,
      statusCode: 404,
      paymentStatus: "failed",
      message: "Transaction reference not found."
    };
  }

  if (params.requestingUserEmail && !params.isAdmin) {
    if (String(tx.user_email || "").trim().toLowerCase() !== params.requestingUserEmail.trim().toLowerCase()) {
      return {
        ok: false,
        statusCode: 403,
        paymentStatus: "failed",
        message: "Forbidden: This payment reference belongs to a different account."
      };
    }
  }

  if (tx.status === "success" && tx.subscription_started_at) {
    if (params.webhookReceivedAt && !tx.webhook_received_at) {
      await saveTxRecord({ ...tx, webhook_received_at: params.webhookReceivedAt, updated_at: Date.now() }, env, inMemoryEdgeDb);
    }
    const existingUser = await loadUserByEmail(tx.user_email, env, inMemoryEdgeDb);
    return {
      ok: true,
      statusCode: 200,
      alreadyProcessed: true,
      paymentStatus: "success",
      message: "Payment successful – Subscription activated",
      transaction: formatWorkerTx(tx),
      user: existingUser ? sanitizeUser(existingUser) : null
    };
  }

  const secrets = getWorkerPaystackSecrets(env);
  if (!secrets.configured || !secrets.secretKey) {
    return {
      ok: false,
      statusCode: 503,
      paymentStatus: "pending",
      message: secrets.error || "PAYSTACK_SECRET_KEY is not configured in Cloudflare environment secrets."
    };
  }

  let verifyRes: Response;
  let verifyJson: any = null;
  try {
    verifyRes = await fetch(`${PAYSTACK_API_BASE}/transaction/verify/${encodeURIComponent(cleanRef)}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${secrets.secretKey}`,
        "Content-Type": "application/json"
      }
    });
    verifyJson = await verifyRes.json().catch(() => null);
  } catch (netErr: any) {
    console.error(`[WORKER PAYSTACK VERIFY NETWORK ERROR] ref ${cleanRef}:`, netErr?.message || netErr);
    return {
      ok: false,
      statusCode: 502,
      paymentStatus: "pending",
      message: "Payment pending – Awaiting confirmation from Paystack gateway."
    };
  }

  if (!verifyRes.ok || !verifyJson?.status || !verifyJson?.data) {
    const gatewayMsg = verifyJson?.message || `Paystack verification returned HTTP ${verifyRes.status}`;
    console.error(`[WORKER PAYSTACK VERIFY API ERROR] ref ${cleanRef}: ${gatewayMsg}`);
    if (params.clientCancelledHint && (tx.status === "pending" || tx.status === "abandoned")) {
      const cancelledTx = {
        ...tx,
        status: "cancelled",
        gateway_response: "Cancelled by user before Paystack authorization",
        updated_at: Date.now()
      };
      await saveTxRecord(cancelledTx, env, inMemoryEdgeDb);
      return {
        ok: false,
        statusCode: 400,
        paymentStatus: "cancelled",
        message: "Payment cancelled – No changes made",
        transaction: formatWorkerTx(cancelledTx)
      };
    }
    return {
      ok: false,
      statusCode: verifyRes.status === 401 ? 502 : 400,
      paymentStatus: tx.status || "pending",
      message: gatewayMsg,
      transaction: formatWorkerTx(tx)
    };
  }

  const validation = validatePaystackVerificationData({
    paystackData: verifyJson.data,
    expectedReference: tx.reference,
    expectedAmountKobo: Number(tx.amount_kobo),
    expectedCurrency: tx.currency || "NGN",
    expectedEmail: tx.user_email
  });

  const now = Date.now();
  if (!validation.valid) {
    const finalStatus =
      params.clientCancelledHint && (validation.mappedStatus === "abandoned" || validation.mappedStatus === "pending")
        ? "cancelled"
        : validation.mappedStatus;

    const failedTx = {
      ...tx,
      status: tx.status === "success" ? "success" : finalStatus,
      paystack_status: String(verifyJson.data.status || finalStatus),
      channel: validation.channel || tx.channel || null,
      gateway_response: validation.reason || validation.gatewayResponse || finalStatus,
      webhook_received_at: params.webhookReceivedAt || tx.webhook_received_at || null,
      updated_at: now
    };
    if (tx.status !== "success") {
      await saveTxRecord(failedTx, env, inMemoryEdgeDb);
    }

    const statusMessage =
      finalStatus === "cancelled" || finalStatus === "abandoned"
        ? "Payment cancelled – No changes made"
        : finalStatus === "pending"
        ? "Payment pending – Awaiting confirmation"
        : "Payment failed – Please try again";

    return {
      ok: false,
      statusCode: finalStatus === "pending" ? 202 : 400,
      paymentStatus: finalStatus,
      message: statusMessage,
      reason: validation.reason,
      transaction: formatWorkerTx(failedTx)
    };
  }

  // Idempotent conditional D1 update so concurrent webhook + callback cannot double-apply
  const pricing = await getWorkerPricingConfig(env, inMemoryEdgeDb);
  const trustedPlan = resolvePaidPlan(tx.plan, pricing) || getTrustedPlanCatalog(pricing).Professional;
  const existingUser = await loadUserByEmail(tx.user_email, env, inMemoryEdgeDb);
  const existingExpiresAt = Number(existingUser?.subscription_expires_at ?? existingUser?.subscriptionExpiresAt ?? 0);
  const isRenewalExtendingActive =
    existingUser &&
    String(existingUser.plan || "").toLowerCase() === trustedPlan.key.toLowerCase() &&
    existingExpiresAt > now;

  const subscriptionStartedAt = now;
  const subscriptionExpiresAt = (isRenewalExtendingActive ? existingExpiresAt : now) + SUBSCRIPTION_PERIOD_MS;

  if (env?.DB) {
    try {
      const updateRes: any = await env.DB.prepare(
        `UPDATE payment_transactions
         SET status = 'success',
             paystack_status = 'success',
             channel = COALESCE(?, channel),
             gateway_response = ?,
             paid_at = COALESCE(?, paid_at),
             verified_at = COALESCE(verified_at, ?),
             subscription_started_at = ?,
             subscription_expires_at = ?,
             webhook_received_at = COALESCE(?, webhook_received_at),
             updated_at = ?
         WHERE reference = ? AND status != 'success'`
      )
        .bind(
          validation.channel || null,
          validation.gatewayResponse || "Approved",
          validation.paidAt || now,
          now,
          subscriptionStartedAt,
          subscriptionExpiresAt,
          params.webhookReceivedAt || null,
          now,
          cleanRef
        )
        .run();

      const changes = Number(updateRes?.meta?.changes ?? updateRes?.changes ?? 1);
      if (changes === 0) {
        const latestTx = await loadTxByReference(cleanRef, env, inMemoryEdgeDb);
        const refreshedUser = await loadUserByEmail(tx.user_email, env, inMemoryEdgeDb);
        return {
          ok: true,
          statusCode: 200,
          alreadyProcessed: true,
          paymentStatus: "success",
          message: "Payment successful – Subscription activated",
          transaction: formatWorkerTx(latestTx || tx),
          user: refreshedUser ? sanitizeUser(refreshedUser) : null
        };
      }
    } catch (d1Err) {
      console.warn("[WORKER PAYSTACK D1 UPDATE WARN]:", d1Err);
    }
  }

  const activatedTx = {
    ...tx,
    status: "success",
    paystack_status: "success",
    channel: validation.channel || tx.channel || null,
    gateway_response: validation.gatewayResponse || "Approved",
    paid_at: validation.paidAt || now,
    verified_at: tx.verified_at || now,
    subscription_started_at: subscriptionStartedAt,
    subscription_expires_at: subscriptionExpiresAt,
    webhook_received_at: params.webhookReceivedAt || tx.webhook_received_at || null,
    updated_at: now
  };
  await saveTxRecord(activatedTx, env, inMemoryEdgeDb);

  let updatedUser = existingUser;
  if (existingUser) {
    const cleanEmail = String(existingUser.email || tx.user_email).trim().toLowerCase();
    const isSuper = isSuperAdminEmail(cleanEmail, existingUser);
    updatedUser = {
      ...existingUser,
      plan: isSuper ? "Enterprise" : trustedPlan.key,
      storage_limit: isSuper ? Math.max(Number(existingUser.storage_limit || 0), 50 * 1024 * 1024 * 1024) : trustedPlan.storageBytes,
      storageLimit: isSuper ? Math.max(Number(existingUser.storageLimit || 0), 50 * 1024 * 1024 * 1024) : trustedPlan.storageBytes,
      subscription_status: "active",
      subscriptionStatus: "active",
      subscription_started_at: subscriptionStartedAt,
      subscriptionStartedAt: subscriptionStartedAt,
      subscription_expires_at: subscriptionExpiresAt,
      subscriptionExpiresAt: subscriptionExpiresAt,
      next_renewal_at: subscriptionExpiresAt,
      nextRenewalAt: subscriptionExpiresAt,
      billing_cycle: "one_time_monthly",
      billingCycle: "one_time_monthly",
      last_payment_reference: cleanRef,
      lastPaymentReference: cleanRef,
      last_payment_amount: Number(tx.amount_ngn),
      lastPaymentAmountNgn: Number(tx.amount_ngn),
      last_payment_date: validation.paidAt || now,
      lastPaymentDate: validation.paidAt || now,
      updated_at: now
    };
    inMemoryEdgeDb.users[cleanEmail] = updatedUser;
    await persistUserToD1(env, updatedUser);
  }

  return {
    ok: true,
    statusCode: 200,
    alreadyProcessed: false,
    paymentStatus: "success",
    message: "Payment successful – Subscription activated",
    transaction: formatWorkerTx(activatedTx),
    user: updatedUser ? sanitizeUser(updatedUser) : null
  };
}

export async function handlePaystackWorkerRoute(ctx: WorkerPaystackContext): Promise<Response | null> {
  const { request, path, method, url, env, inMemoryEdgeDb, getAuthenticatedUser, isSuperAdminEmail, sanitizeUser, persistUserToD1, jsonResponse } =
    ctx;

  if (path === "/api/paystack/config" && method === "GET") {
    const config = getWorkerPublicPaystackConfig(env);
    const pricing = await getWorkerPricingConfig(env, inMemoryEdgeDb);
    return jsonResponse({
      success: true,
      ...config,
      pricing,
      plans: getTrustedPlanCatalog(pricing)
    });
  }

  if (path === "/api/pricing/settings" && method === "GET") {
    const pricing = await getWorkerPricingConfig(env, inMemoryEdgeDb);
    return jsonResponse({ success: true, pricing, plans: getTrustedPlanCatalog(pricing) });
  }

  if (path === "/api/pricing/settings" && method === "POST") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !isSuperAdminEmail(user.email, user)) {
      return jsonResponse({ success: false, error: "Forbidden: Super Admin privileges required" }, 403);
    }
    const body: any = await request.json().catch(() => ({}));
    const pricing = await saveWorkerPricingConfig(env, inMemoryEdgeDb, body);
    return jsonResponse({ success: true, pricing, plans: getTrustedPlanCatalog(pricing) });
  }

  if (path === "/api/paystack/initialize" && method === "POST") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !user.email) {
      return jsonResponse({ success: false, error: "Unauthorized: Please sign in before upgrading your plan." }, 401);
    }

    const secrets = getWorkerPaystackSecrets(env);
    if (!secrets.configured || !secrets.secretKey) {
      return jsonResponse(
        {
          success: false,
          error: secrets.error || "PAYSTACK_SECRET_KEY is not configured in Cloudflare environment secrets."
        },
        503
      );
    }

    const body: any = await request.json().catch(() => ({}));
    const pricing = await getWorkerPricingConfig(env, inMemoryEdgeDb);
    const trustedPlan = resolvePaidPlan(body?.plan, pricing);
    if (!trustedPlan || trustedPlan.key === "Free") {
      return jsonResponse({ success: false, error: "Invalid subscription plan. Please select Professional or Enterprise." }, 400);
    }

    const cleanEmail = String(user.email).trim().toLowerCase();
    const cleanName = String(user.fullName || user.name || cleanEmail.split("@")[0]).trim();
    const randHex = Array.from(crypto.getRandomValues(new Uint8Array(6)))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const reference = `tgm_pay_${Date.now()}_${randHex}`;
    const now = Date.now();

    const originHeader = String(request.headers.get("origin") || "").trim().replace(/\/+$/, "");
    const baseUrl =
      originHeader && /^https?:\/\/[^/\s]+$/i.test(originHeader)
        ? originHeader
        : `${url.protocol}//${url.host}`;
    const callbackUrl = `${baseUrl}/?paystack_callback=1&reference=${encodeURIComponent(reference)}`;

    const metadata = {
      user_email: cleanEmail,
      user_id: user.id || cleanEmail,
      user_name: cleanName,
      plan: trustedPlan.key,
      storage_gb: trustedPlan.storageGB,
      expected_amount_kobo: trustedPlan.amountKobo,
      billing_cycle: "one_time_monthly"
    };

    const pendingTx: any = {
      id: reference,
      reference,
      user_email: cleanEmail,
      user_name: cleanName,
      plan: trustedPlan.key,
      amount_kobo: trustedPlan.amountKobo,
      amount_ngn: trustedPlan.priceNGN,
      currency: "NGN",
      storage_gb: trustedPlan.storageGB,
      status: "pending",
      paystack_status: "pending",
      authorization_url: null,
      access_code: null,
      channel: null,
      gateway_response: null,
      paid_at: null,
      created_at: now,
      updated_at: now,
      verified_at: null,
      subscription_started_at: null,
      subscription_expires_at: null,
      webhook_received_at: null,
      raw_metadata: JSON.stringify(metadata)
    };
    await saveTxRecord(pendingTx, env, inMemoryEdgeDb);

    let paystackRes: Response;
    let paystackJson: any = null;
    try {
      paystackRes = await fetch(`${PAYSTACK_API_BASE}/transaction/initialize`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${secrets.secretKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          email: cleanEmail,
          amount: trustedPlan.amountKobo,
          currency: "NGN",
          reference,
          callback_url: callbackUrl,
          metadata
        })
      });
      paystackJson = await paystackRes.json().catch(() => null);
    } catch (netErr: any) {
      const msg = netErr?.message || "Failed to connect to Paystack API.";
      await saveTxRecord({ ...pendingTx, status: "failed", gateway_response: msg, updated_at: Date.now() }, env, inMemoryEdgeDb);
      return jsonResponse({ success: false, error: `Unable to reach Paystack gateway: ${msg}` }, 502);
    }

    if (!paystackRes.ok || !paystackJson?.status || !paystackJson?.data?.authorization_url) {
      const apiErrMsg = paystackJson?.message || `Paystack rejected transaction initialization (HTTP ${paystackRes.status}).`;
      console.error(`[WORKER PAYSTACK INIT ERROR] HTTP ${paystackRes.status} for ref ${reference}: ${apiErrMsg}`);
      await saveTxRecord({ ...pendingTx, status: "failed", gateway_response: apiErrMsg, updated_at: Date.now() }, env, inMemoryEdgeDb);
      return jsonResponse({ success: false, error: apiErrMsg }, paystackRes.status === 401 ? 502 : 400);
    }

    const authUrl = String(paystackJson.data.authorization_url);
    const accessCode = String(paystackJson.data.access_code || "");
    await saveTxRecord(
      {
        ...pendingTx,
        authorization_url: authUrl,
        access_code: accessCode,
        paystack_status: "initialized",
        updated_at: Date.now()
      },
      env,
      inMemoryEdgeDb
    );

    return jsonResponse({
      success: true,
      reference,
      authorization_url: authUrl,
      access_code: accessCode,
      plan: trustedPlan.key,
      amountNgn: trustedPlan.priceNGN,
      amountKobo: trustedPlan.amountKobo,
      storageGb: trustedPlan.storageGB
    });
  }

  if (path === "/api/paystack/verify" && method === "POST") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !user.email) {
      return jsonResponse({ success: false, message: "Unauthorized: Active session required to verify payment." }, 401);
    }
    const body: any = await request.json().catch(() => ({}));
    const reference = String(body?.reference || body?.trxref || "").trim();
    const result = await processWorkerVerifyReference({
      reference,
      requestingUserEmail: user.email,
      isAdmin: isSuperAdminEmail(user.email, user),
      clientCancelledHint: Boolean(body?.cancelled),
      ctx
    });
    return jsonResponse(
      {
        success: result.ok,
        alreadyProcessed: Boolean(result.alreadyProcessed),
        paymentStatus: result.paymentStatus,
        message: result.message,
        reason: result.reason,
        transaction: result.transaction,
        user: result.user
      },
      result.statusCode || 200
    );
  }

  if (path.startsWith("/api/paystack/verify/") && method === "GET") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !user.email) {
      return jsonResponse({ success: false, message: "Unauthorized: Active session required to verify payment." }, 401);
    }
    const reference = decodeURIComponent(path.slice("/api/paystack/verify/".length)).trim();
    const result = await processWorkerVerifyReference({
      reference,
      requestingUserEmail: user.email,
      isAdmin: isSuperAdminEmail(user.email, user),
      ctx
    });
    return jsonResponse(
      {
        success: result.ok,
        alreadyProcessed: Boolean(result.alreadyProcessed),
        paymentStatus: result.paymentStatus,
        message: result.message,
        reason: result.reason,
        transaction: result.transaction,
        user: result.user
      },
      result.statusCode || 200
    );
  }

  if (path === "/api/paystack/webhook" && method === "POST") {
    const rawBody = await request.text();
    const sigHeader = request.headers.get("x-paystack-signature");
    const secrets = getWorkerPaystackSecrets(env);

    const sigValid = await verifyWorkerPaystackWebhookSignature(rawBody, sigHeader, secrets.effectiveWebhookSecret);
    if (!sigValid) {
      console.warn("[WORKER PAYSTACK WEBHOOK] Rejected request due to missing or invalid x-paystack-signature.");
      return jsonResponse({ received: false, error: "Invalid Paystack webhook signature" }, 401);
    }

    let payload: any = null;
    try {
      payload = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ received: false, error: "Invalid JSON webhook payload" }, 400);
    }

    const event = String(payload?.event || "").toLowerCase();
    const ref = String(payload?.data?.reference || "").trim();
    if (!ref) {
      return jsonResponse({ received: true, ignored: "No transaction reference in webhook payload" });
    }

    if (event === "charge.success") {
      const result = await processWorkerVerifyReference({
        reference: ref,
        isAdmin: true,
        webhookReceivedAt: Date.now(),
        ctx
      });
      return jsonResponse({
        received: true,
        processed: result.ok,
        alreadyProcessed: Boolean(result.alreadyProcessed),
        paymentStatus: result.paymentStatus
      });
    }

    if (event === "charge.failed") {
      const tx = await loadTxByReference(ref, env, inMemoryEdgeDb);
      if (tx && tx.status !== "success") {
        await processWorkerVerifyReference({
          reference: ref,
          isAdmin: true,
          webhookReceivedAt: Date.now(),
          ctx
        });
      }
      return jsonResponse({ received: true, event });
    }

    return jsonResponse({ received: true, event });
  }

  if (path === "/api/paystack/transactions" && method === "GET") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !user.email) {
      return jsonResponse({ success: false, error: "Unauthorized" }, 401);
    }
    const cleanEmail = String(user.email).trim().toLowerCase();
    const evaluatedUser = await evaluateWorkerUserSubscriptionExpiry(user, env, inMemoryEdgeDb, isSuperAdminEmail, persistUserToD1);
    const safeUser = sanitizeUser(evaluatedUser || user);

    let rows: any[] = [];
    if (env?.DB) {
      try {
        const res = await env.DB.prepare("SELECT * FROM payment_transactions WHERE LOWER(user_email) = ? ORDER BY created_at DESC LIMIT 50")
          .bind(cleanEmail)
          .all();
        if (res?.results) rows = res.results;
      } catch {}
    }
    if (rows.length === 0) {
      rows = Object.values(inMemoryEdgeDb.payment_transactions || {})
        .filter((t: any) => String(t.user_email || "").trim().toLowerCase() === cleanEmail)
        .sort((a: any, b: any) => Number(b.created_at || 0) - Number(a.created_at || 0));
    }

    return jsonResponse({
      success: true,
      transactions: rows.map(formatWorkerTx),
      user: safeUser,
      lifecycle: computeSubscriptionLifecycle(safeUser)
    });
  }

  if (path === "/api/admin/payments" && method === "GET") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !isSuperAdminEmail(user.email, user)) {
      return jsonResponse({ success: false, error: "Forbidden: Super Admin privileges required" }, 403);
    }

    const statusFilter = (url.searchParams.get("status") || "all").trim().toLowerCase();
    const search = (url.searchParams.get("search") || "").trim().toLowerCase();

    const txMap = new Map<string, any>();
    if (env?.DB) {
      try {
        const res = await env.DB.prepare("SELECT * FROM payment_transactions ORDER BY created_at DESC LIMIT 500").all();
        for (const r of res?.results || []) {
          const formatted = formatWorkerTx(r);
          if (formatted) txMap.set(formatted.reference, formatted);
        }
      } catch {}
    }
    for (const r of Object.values(inMemoryEdgeDb.payment_transactions || {})) {
      const formatted = formatWorkerTx(r);
      if (formatted && !txMap.has(formatted.reference)) {
        txMap.set(formatted.reference, formatted);
      }
    }

    const unfiltered = Array.from(txMap.values()).sort((a, b) => b.createdAt - a.createdAt);
    let filtered = unfiltered;
    if (statusFilter && statusFilter !== "all") {
      filtered = filtered.filter((t) => t.status === statusFilter);
    }
    if (search) {
      filtered = filtered.filter(
        (t) =>
          t.userEmail.toLowerCase().includes(search) ||
          t.userName.toLowerCase().includes(search) ||
          t.reference.toLowerCase().includes(search) ||
          t.plan.toLowerCase().includes(search)
      );
    }

    const totalRevenueNgn = unfiltered
      .filter((t) => t.status === "success")
      .reduce((sum, t) => sum + Number(t.amountNgn || 0), 0);
    const successCount = unfiltered.filter((t) => t.status === "success").length;
    const pendingCount = unfiltered.filter((t) => t.status === "pending").length;
    const failedCount = unfiltered.filter((t) => ["failed", "abandoned", "cancelled"].includes(t.status)).length;
    const activePaidUsers = Object.values(inMemoryEdgeDb.users || {}).filter((u: any) => {
      const s = sanitizeUser(u);
      return String(s?.plan || "").toLowerCase() !== "free" && s?.subscriptionStatus !== "expired";
    }).length;

    return jsonResponse({
      success: true,
      transactions: filtered,
      stats: {
        totalRevenueNgn,
        successCount,
        pendingCount,
        failedCount,
        activePaidUsers,
        totalTransactions: unfiltered.length
      },
      paystackConfig: getWorkerPublicPaystackConfig(env)
    });
  }

  if (path === "/api/admin/payments/verify" && method === "POST") {
    const user = await getAuthenticatedUser(request, env);
    if (!user || !isSuperAdminEmail(user.email, user)) {
      return jsonResponse({ success: false, error: "Forbidden: Super Admin privileges required" }, 403);
    }
    const body: any = await request.json().catch(() => ({}));
    const reference = String(body?.reference || "").trim();
    const result = await processWorkerVerifyReference({
      reference,
      isAdmin: true,
      ctx
    });
    return jsonResponse(
      {
        success: result.ok,
        paymentStatus: result.paymentStatus,
        message: result.message,
        transaction: result.transaction,
        user: result.user
      },
      result.statusCode || 200
    );
  }

  return null;
}
