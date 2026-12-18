import crypto from "crypto";
import { sqlite } from "./database.js";
import { findUserByEmail, updateUser, sanitizeUser } from "./users.js";
import { addActivity, addAdminNotification } from "./audit.js";
import { getSetting, setSetting } from "./settings.js";
import {
  AdminPricingConfig,
  DEFAULT_ADMIN_PRICING,
  SUBSCRIPTION_PERIOD_MS,
  cleanPaystackEnvKey,
  getTrustedPlanCatalog,
  inspectPaystackConfig,
  resolvePaidPlan,
  validatePaystackVerificationData
} from "../../shared/paystackPlans.js";
import { executeSetDoc } from "../../src/lib/localDbEngine.js";

const PAYSTACK_API_BASE = "https://api.paystack.co";

export interface PaymentTxRow {
  id: string;
  reference: string;
  user_email: string;
  user_name: string | null;
  plan: "Professional" | "Enterprise";
  amount_kobo: number;
  amount_ngn: number;
  currency: string;
  storage_gb: number;
  status: "pending" | "success" | "failed" | "abandoned" | "cancelled";
  paystack_status: string | null;
  authorization_url: string | null;
  access_code: string | null;
  channel: string | null;
  gateway_response: string | null;
  paid_at: number | null;
  created_at: number;
  updated_at: number;
  verified_at: number | null;
  subscription_started_at: number | null;
  subscription_expires_at: number | null;
  webhook_received_at: number | null;
  raw_metadata: string | null;
}

export function formatPaymentTransaction(row: any) {
  if (!row) return null;
  return {
    id: row.id,
    reference: row.reference,
    userEmail: row.user_email,
    userName: row.user_name || row.user_email?.split("@")[0] || "User",
    plan: row.plan,
    amountKobo: Number(row.amount_kobo || 0),
    amountNgn: Number(row.amount_ngn || 0),
    currency: row.currency || "NGN",
    storageGb: Number(row.storage_gb || 0),
    status: row.status || "pending",
    paystackStatus: row.paystack_status || undefined,
    channel: row.channel || undefined,
    gatewayResponse: row.gateway_response || undefined,
    paidAt: row.paid_at ? Number(row.paid_at) : null,
    createdAt: Number(row.created_at || Date.now()),
    updatedAt: Number(row.updated_at || row.created_at || Date.now()),
    verifiedAt: row.verified_at ? Number(row.verified_at) : null,
    subscriptionStartedAt: row.subscription_started_at ? Number(row.subscription_started_at) : null,
    subscriptionExpiresAt: row.subscription_expires_at ? Number(row.subscription_expires_at) : null,
    webhookReceivedAt: row.webhook_received_at ? Number(row.webhook_received_at) : null
  };
}

export function getServerPaystackSecrets() {
  const publicKey = cleanPaystackEnvKey(process.env.PAYSTACK_PUBLIC_KEY);
  const legacyVitePublicKey = cleanPaystackEnvKey(process.env.VITE_PAYSTACK_PUBLIC_KEY);
  const secretKey = cleanPaystackEnvKey(process.env.PAYSTACK_SECRET_KEY);
  const webhookSecret = cleanPaystackEnvKey(process.env.PAYSTACK_WEBHOOK_SECRET);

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

export function getPublicPaystackConfig() {
  const { configured, publicKeyConfigured, secretKeyConfigured, webhookSecretConfigured, mode, publicKey, error } =
    getServerPaystackSecrets();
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

export function getServerPricingConfig(): AdminPricingConfig {
  try {
    const saved = getSetting("pricing_config");
    if (saved && typeof saved === "object") {
      return {
        professionalPrice:
          Number.isFinite(Number(saved.professionalPrice)) && Number(saved.professionalPrice) >= 100
            ? Math.round(Number(saved.professionalPrice))
            : DEFAULT_ADMIN_PRICING.professionalPrice,
        professionalStorage:
          Number.isFinite(Number(saved.professionalStorage)) && Number(saved.professionalStorage) >= 1
            ? Math.round(Number(saved.professionalStorage))
            : DEFAULT_ADMIN_PRICING.professionalStorage,
        enterprisePrice:
          Number.isFinite(Number(saved.enterprisePrice)) && Number(saved.enterprisePrice) >= 100
            ? Math.round(Number(saved.enterprisePrice))
            : DEFAULT_ADMIN_PRICING.enterprisePrice,
        enterpriseStorage:
          Number.isFinite(Number(saved.enterpriseStorage)) && Number(saved.enterpriseStorage) >= 1
            ? Math.round(Number(saved.enterpriseStorage))
            : DEFAULT_ADMIN_PRICING.enterpriseStorage
      };
    }
  } catch (e) {}
  return { ...DEFAULT_ADMIN_PRICING };
}

export function saveServerPricingConfig(config: Partial<AdminPricingConfig>): AdminPricingConfig {
  const current = getServerPricingConfig();
  const next: AdminPricingConfig = {
    professionalPrice:
      Number.isFinite(Number(config.professionalPrice)) && Number(config.professionalPrice) >= 100
        ? Math.round(Number(config.professionalPrice))
        : current.professionalPrice,
    professionalStorage:
      Number.isFinite(Number(config.professionalStorage)) && Number(config.professionalStorage) >= 1
        ? Math.round(Number(config.professionalStorage))
        : current.professionalStorage,
    enterprisePrice:
      Number.isFinite(Number(config.enterprisePrice)) && Number(config.enterprisePrice) >= 100
        ? Math.round(Number(config.enterprisePrice))
        : current.enterprisePrice,
    enterpriseStorage:
      Number.isFinite(Number(config.enterpriseStorage)) && Number(config.enterpriseStorage) >= 1
        ? Math.round(Number(config.enterpriseStorage))
        : current.enterpriseStorage
  };
  setSetting("pricing_config", next);
  try {
    executeSetDoc("pricing", "current", next, { merge: true });
  } catch (e) {}
  return next;
}

export function getPaymentTransactionByReference(reference: string): PaymentTxRow | null {
  const cleanRef = String(reference || "").trim();
  if (!cleanRef) return null;
  const row = sqlite.prepare("SELECT * FROM payment_transactions WHERE reference = ?").get(cleanRef) as unknown as
    | PaymentTxRow
    | undefined;
  return row || null;
}

export function getUserPaymentTransactions(userEmail: string, limitCount = 50) {
  const clean = userEmail.trim().toLowerCase();
  const rows = sqlite
    .prepare("SELECT * FROM payment_transactions WHERE LOWER(user_email) = ? ORDER BY created_at DESC LIMIT ?")
    .all(clean, limitCount) as unknown as PaymentTxRow[];
  return rows.map(formatPaymentTransaction);
}

export function getAllPaymentTransactions(filters?: { status?: string; search?: string; limit?: number }) {
  const limitCount = Math.min(500, Math.max(1, Number(filters?.limit || 200)));
  const rows = sqlite
    .prepare("SELECT * FROM payment_transactions ORDER BY created_at DESC LIMIT ?")
    .all(limitCount) as unknown as PaymentTxRow[];

  let mapped = rows.map(formatPaymentTransaction).filter(Boolean) as NonNullable<ReturnType<typeof formatPaymentTransaction>>[];

  if (filters?.status && filters.status !== "all") {
    const cleanStatus = filters.status.trim().toLowerCase();
    mapped = mapped.filter((tx) => tx.status === cleanStatus);
  }
  if (filters?.search && filters.search.trim()) {
    const q = filters.search.trim().toLowerCase();
    mapped = mapped.filter(
      (tx) =>
        tx.userEmail.toLowerCase().includes(q) ||
        tx.userName.toLowerCase().includes(q) ||
        tx.reference.toLowerCase().includes(q) ||
        tx.plan.toLowerCase().includes(q)
    );
  }
  return mapped;
}

export function generatePaystackReference(): string {
  const rand = crypto.randomBytes(6).toString("hex");
  return `tgm_pay_${Date.now()}_${rand}`;
}

export function verifyPaystackWebhookSignature(rawBody: Buffer | string, signatureHeader?: string): boolean {
  const secrets = getServerPaystackSecrets();
  const sig = String(signatureHeader || "").trim().toLowerCase();
  if (!secrets.effectiveWebhookSecret || !sig) {
    return false;
  }

  const computed = crypto.createHmac("sha512", secrets.effectiveWebhookSecret).update(rawBody).digest("hex").toLowerCase();
  const a = Buffer.from(computed, "utf8");
  const b = Buffer.from(sig, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

export async function initializePaystackPayment(params: {
  userEmail: string;
  userName?: string;
  userId?: string;
  plan: unknown;
  callbackBaseUrl: string;
}) {
  const secrets = getServerPaystackSecrets();
  if (!secrets.configured || !secrets.secretKey) {
    return {
      ok: false,
      statusCode: 503,
      error: secrets.error || "PAYSTACK_SECRET_KEY is not configured in server environment variables."
    };
  }

  const pricing = getServerPricingConfig();
  const trustedPlan = resolvePaidPlan(params.plan, pricing);
  if (!trustedPlan || trustedPlan.key === "Free") {
    return {
      ok: false,
      statusCode: 400,
      error: "Invalid subscription plan. Please select Professional or Enterprise."
    };
  }

  const cleanEmail = params.userEmail.trim().toLowerCase();
  const cleanName = (params.userName || cleanEmail.split("@")[0] || "Tonygists User").trim();
  const reference = generatePaystackReference();
  const now = Date.now();
  const baseUrl = params.callbackBaseUrl.replace(/\/+$/, "");
  const callbackUrl = `${baseUrl}/?paystack_callback=1&reference=${encodeURIComponent(reference)}`;

  const metadata = {
    user_email: cleanEmail,
    user_id: params.userId || cleanEmail,
    user_name: cleanName,
    plan: trustedPlan.key,
    storage_gb: trustedPlan.storageGB,
    expected_amount_kobo: trustedPlan.amountKobo,
    billing_cycle: "one_time_monthly"
  };

  sqlite
    .prepare(
      `INSERT INTO payment_transactions (
        id, reference, user_email, user_name, plan, amount_kobo, amount_ngn, currency,
        storage_gb, status, created_at, updated_at, raw_metadata
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'NGN', ?, 'pending', ?, ?, ?)`
    )
    .run(
      reference,
      reference,
      cleanEmail,
      cleanName,
      trustedPlan.key,
      trustedPlan.amountKobo,
      trustedPlan.priceNGN,
      trustedPlan.storageGB,
      now,
      now,
      JSON.stringify(metadata)
    );

  let paystackRes: Response;
  let paystackPayload: any = null;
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
    paystackPayload = await paystackRes.json().catch(() => null);
  } catch (networkErr: any) {
    const errMsg = networkErr?.message || "Failed to connect to Paystack API.";
    sqlite
      .prepare("UPDATE payment_transactions SET status = 'failed', gateway_response = ?, updated_at = ? WHERE reference = ?")
      .run(`Initialization network error: ${errMsg}`, Date.now(), reference);
    return {
      ok: false,
      statusCode: 502,
      error: `Unable to reach Paystack gateway: ${errMsg}`
    };
  }

  if (!paystackRes.ok || !paystackPayload?.status || !paystackPayload?.data?.authorization_url) {
    const apiErrMsg = paystackPayload?.message || `Paystack rejected transaction initialization (HTTP ${paystackRes.status}).`;
    console.error(`[PAYSTACK INIT ERROR] HTTP ${paystackRes.status} for ref ${reference}: ${apiErrMsg}`);
    sqlite
      .prepare("UPDATE payment_transactions SET status = 'failed', gateway_response = ?, updated_at = ? WHERE reference = ?")
      .run(apiErrMsg, Date.now(), reference);
    return {
      ok: false,
      statusCode: paystackRes.status === 401 ? 502 : 400,
      error: apiErrMsg
    };
  }

  const authUrl = String(paystackPayload.data.authorization_url);
  const accessCode = String(paystackPayload.data.access_code || "");

  sqlite
    .prepare(
      "UPDATE payment_transactions SET authorization_url = ?, access_code = ?, paystack_status = 'initialized', updated_at = ? WHERE reference = ?"
    )
    .run(authUrl, accessCode, Date.now(), reference);

  return {
    ok: true,
    statusCode: 200,
    reference,
    authorization_url: authUrl,
    access_code: accessCode,
    plan: trustedPlan.key,
    amountNgn: trustedPlan.priceNGN,
    amountKobo: trustedPlan.amountKobo,
    storageGb: trustedPlan.storageGB
  };
}

/**
 * Atomically and idempotently activates a verified Paystack transaction.
 * Guarantees repeated callback + webhook calls cannot double-activate or extend a transaction twice.
 */
function commitVerifiedPaymentAtomically(params: {
  reference: string;
  amountKobo: number;
  currency: string;
  paidAt: number;
  channel: string;
  gatewayResponse: string;
  webhookReceivedAt?: number | null;
}) {
  const now = Date.now();
  sqlite.exec("BEGIN IMMEDIATE;");
  try {
    const tx = sqlite.prepare("SELECT * FROM payment_transactions WHERE reference = ?").get(params.reference) as unknown as
      | PaymentTxRow
      | undefined;

    if (!tx) {
      sqlite.exec("ROLLBACK;");
      return { ok: false, notFound: true, alreadyProcessed: false, transaction: null };
    }

    if (tx.status === "success" && tx.subscription_started_at) {
      if (params.webhookReceivedAt && !tx.webhook_received_at) {
        sqlite
          .prepare("UPDATE payment_transactions SET webhook_received_at = ?, updated_at = ? WHERE reference = ?")
          .run(params.webhookReceivedAt, now, params.reference);
      }
      sqlite.exec("COMMIT;");
      const refreshed = getPaymentTransactionByReference(params.reference);
      return { ok: true, notFound: false, alreadyProcessed: true, transaction: refreshed };
    }

    const catalog = getTrustedPlanCatalog(getServerPricingConfig());
    const trustedPlan = resolvePaidPlan(tx.plan, getServerPricingConfig()) || catalog.Professional;

    // If user already has an active non-expired paid subscription on same or lower/higher plan,
    // calculate expiry cleanly from max(now, existingExpiresAt) or now for upgrades.
    const existingUser = findUserByEmail(tx.user_email);
    const existingExpiresAt = Number(existingUser?.subscription_expires_at || 0);
    const isRenewalExtendingActive =
      existingUser &&
      String(existingUser.plan || "").toLowerCase() === trustedPlan.key.toLowerCase() &&
      existingExpiresAt > now;

    const subscriptionStartedAt = now;
    const subscriptionExpiresAt = (isRenewalExtendingActive ? existingExpiresAt : now) + SUBSCRIPTION_PERIOD_MS;

    sqlite
      .prepare(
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
         WHERE reference = ?`
      )
      .run(
        params.channel || null,
        params.gatewayResponse || "Approved",
        params.paidAt || now,
        now,
        subscriptionStartedAt,
        subscriptionExpiresAt,
        params.webhookReceivedAt || null,
        now,
        params.reference
      );

    sqlite.exec("COMMIT;");

    // Upgrade user subscription and storage non-destructively (never touches mailboxes/emails/folders/labels/domains)
    if (existingUser) {
      updateUser(existingUser.id, {
        plan: trustedPlan.key,
        storage_limit: trustedPlan.storageBytes,
        subscription_status: "active",
        subscription_started_at: subscriptionStartedAt,
        subscription_expires_at: subscriptionExpiresAt,
        next_renewal_at: subscriptionExpiresAt,
        billing_cycle: "one_time_monthly",
        last_payment_reference: params.reference,
        last_payment_amount: tx.amount_ngn,
        last_payment_date: params.paidAt || now
      });

      addActivity(
        existingUser.email,
        "Subscription Activated (Paystack)",
        `Verified Paystack payment ${params.reference} (₦${tx.amount_ngn.toLocaleString()}) for ${trustedPlan.key} (${trustedPlan.storageGB}GB storage).`
      );
      addAdminNotification({
        title: "Paystack Payment Confirmed",
        message: `${existingUser.email} upgraded to ${trustedPlan.key} (${trustedPlan.storageGB}GB) — ₦${tx.amount_ngn.toLocaleString()} (Ref: ${params.reference}).`,
        type: "verification",
        targetEmail: existingUser.email
      });
    }

    return {
      ok: true,
      notFound: false,
      alreadyProcessed: false,
      transaction: getPaymentTransactionByReference(params.reference)
    };
  } catch (err) {
    try {
      sqlite.exec("ROLLBACK;");
    } catch {}
    throw err;
  }
}

export async function verifyAndProcessPaystackReference(params: {
  reference: string;
  requestingUserEmail?: string | null;
  isAdmin?: boolean;
  webhookReceivedAt?: number | null;
  clientCancelledHint?: boolean;
}) {
  const cleanRef = String(params.reference || "").trim();
  if (!cleanRef) {
    return {
      ok: false,
      statusCode: 400,
      paymentStatus: "failed",
      message: "Payment reference is required."
    };
  }

  const tx = getPaymentTransactionByReference(cleanRef);
  if (!tx) {
    return {
      ok: false,
      statusCode: 404,
      paymentStatus: "failed",
      message: "Transaction reference not found."
    };
  }

  if (params.requestingUserEmail && !params.isAdmin) {
    if (tx.user_email.trim().toLowerCase() !== params.requestingUserEmail.trim().toLowerCase()) {
      return {
        ok: false,
        statusCode: 403,
        paymentStatus: "failed",
        message: "Forbidden: This payment reference belongs to a different account."
      };
    }
  }

  // Idempotent shortcut if already verified & activated
  if (tx.status === "success" && tx.subscription_started_at) {
    if (params.webhookReceivedAt && !tx.webhook_received_at) {
      sqlite
        .prepare("UPDATE payment_transactions SET webhook_received_at = ?, updated_at = ? WHERE reference = ?")
        .run(params.webhookReceivedAt, Date.now(), cleanRef);
    }
    const updatedUser = findUserByEmail(tx.user_email);
    return {
      ok: true,
      statusCode: 200,
      alreadyProcessed: true,
      paymentStatus: "success",
      message: "Payment successful – Subscription activated",
      transaction: formatPaymentTransaction(getPaymentTransactionByReference(cleanRef)),
      user: updatedUser ? sanitizeUser(updatedUser) : null
    };
  }

  const secrets = getServerPaystackSecrets();
  if (!secrets.configured || !secrets.secretKey) {
    return {
      ok: false,
      statusCode: 503,
      paymentStatus: "pending",
      message: secrets.error || "PAYSTACK_SECRET_KEY is not configured in server environment variables."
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
    console.error(`[PAYSTACK VERIFY NETWORK ERROR] ref ${cleanRef}:`, netErr?.message || netErr);
    return {
      ok: false,
      statusCode: 502,
      paymentStatus: "pending",
      message: "Payment pending – Awaiting confirmation from Paystack gateway."
    };
  }

  if (!verifyRes.ok || !verifyJson?.status || !verifyJson?.data) {
    const gatewayMsg = verifyJson?.message || `Paystack verification returned HTTP ${verifyRes.status}`;
    console.error(`[PAYSTACK VERIFY API ERROR] ref ${cleanRef}: ${gatewayMsg}`);
    if (params.clientCancelledHint && (tx.status === "pending" || tx.status === "abandoned")) {
      sqlite
        .prepare("UPDATE payment_transactions SET status = 'cancelled', gateway_response = ?, updated_at = ? WHERE reference = ?")
        .run("Cancelled by user before Paystack authorization", Date.now(), cleanRef);
      return {
        ok: false,
        statusCode: 400,
        paymentStatus: "cancelled",
        message: "Payment cancelled – No changes made",
        transaction: formatPaymentTransaction(getPaymentTransactionByReference(cleanRef))
      };
    }
    return {
      ok: false,
      statusCode: verifyRes.status === 401 ? 502 : 400,
      paymentStatus: tx.status || "pending",
      message: gatewayMsg,
      transaction: formatPaymentTransaction(tx)
    };
  }

  const validation = validatePaystackVerificationData({
    paystackData: verifyJson.data,
    expectedReference: tx.reference,
    expectedAmountKobo: tx.amount_kobo,
    expectedCurrency: tx.currency || "NGN",
    expectedEmail: tx.user_email
  });

  if (!validation.valid) {
    const finalStatus =
      params.clientCancelledHint && (validation.mappedStatus === "abandoned" || validation.mappedStatus === "pending")
        ? "cancelled"
        : validation.mappedStatus;

    sqlite
      .prepare(
        `UPDATE payment_transactions
         SET status = ?,
             paystack_status = ?,
             channel = COALESCE(?, channel),
             gateway_response = ?,
             webhook_received_at = COALESCE(?, webhook_received_at),
             updated_at = ?
         WHERE reference = ? AND status != 'success'`
      )
      .run(
        finalStatus,
        String(verifyJson.data.status || finalStatus),
        validation.channel || null,
        validation.reason || validation.gatewayResponse || finalStatus,
        params.webhookReceivedAt || null,
        Date.now(),
        cleanRef
      );

    const statusMessage =
      finalStatus === "cancelled"
        ? "Payment cancelled – No changes made"
        : finalStatus === "abandoned"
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
      transaction: formatPaymentTransaction(getPaymentTransactionByReference(cleanRef))
    };
  }

  const committed = commitVerifiedPaymentAtomically({
    reference: cleanRef,
    amountKobo: validation.amountKobo || tx.amount_kobo,
    currency: validation.currency || "NGN",
    paidAt: validation.paidAt || Date.now(),
    channel: validation.channel || "",
    gatewayResponse: validation.gatewayResponse || "Approved",
    webhookReceivedAt: params.webhookReceivedAt
  });

  const updatedUser = findUserByEmail(tx.user_email);
  return {
    ok: true,
    statusCode: 200,
    alreadyProcessed: committed.alreadyProcessed,
    paymentStatus: "success",
    message: "Payment successful – Subscription activated",
    transaction: formatPaymentTransaction(committed.transaction),
    user: updatedUser ? sanitizeUser(updatedUser) : null
  };
}
