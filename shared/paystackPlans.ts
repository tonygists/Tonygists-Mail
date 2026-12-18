export const GB_BYTES = 1024 * 1024 * 1024;
export const SUBSCRIPTION_PERIOD_DAYS = 30;
export const SUBSCRIPTION_PERIOD_MS = SUBSCRIPTION_PERIOD_DAYS * 24 * 60 * 60 * 1000;
export const EXPIRY_WARNING_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type PaidPlanKey = "Professional" | "Enterprise";
export type AnyPlanKey = "Free" | PaidPlanKey;

export interface TrustedPlanDefinition {
  key: AnyPlanKey;
  name: string;
  priceNGN: number;
  amountKobo: number;
  storageGB: number;
  storageBytes: number;
  description: string;
  features: string[];
  billingLabel: string;
}

export interface AdminPricingConfig {
  professionalPrice: number;
  professionalStorage: number;
  enterprisePrice: number;
  enterpriseStorage: number;
}

export const DEFAULT_ADMIN_PRICING: AdminPricingConfig = {
  professionalPrice: 3500,
  professionalStorage: 10,
  enterprisePrice: 10000,
  enterpriseStorage: 50
};

export const FREE_PLAN_STORAGE_BYTES = 4 * GB_BYTES;

export function getTrustedPlanCatalog(pricing?: Partial<AdminPricingConfig> | null): Record<AnyPlanKey, TrustedPlanDefinition> {
  const profPrice = Number(pricing?.professionalPrice);
  const profStorage = Number(pricing?.professionalStorage);
  const entPrice = Number(pricing?.enterprisePrice);
  const entStorage = Number(pricing?.enterpriseStorage);

  const safeProfPrice = Number.isFinite(profPrice) && profPrice >= 100 ? Math.round(profPrice) : DEFAULT_ADMIN_PRICING.professionalPrice;
  const safeProfStorage = Number.isFinite(profStorage) && profStorage >= 1 ? Math.round(profStorage) : DEFAULT_ADMIN_PRICING.professionalStorage;
  const safeEntPrice = Number.isFinite(entPrice) && entPrice >= 100 ? Math.round(entPrice) : DEFAULT_ADMIN_PRICING.enterprisePrice;
  const safeEntStorage = Number.isFinite(entStorage) && entStorage >= 1 ? Math.round(entStorage) : DEFAULT_ADMIN_PRICING.enterpriseStorage;

  return {
    Free: {
      key: "Free",
      name: "Free Plan",
      priceNGN: 0,
      amountKobo: 0,
      storageGB: 4,
      storageBytes: FREE_PLAN_STORAGE_BYTES,
      description: "Active default 4GB mail storage cap",
      features: [
        "4GB Cloud email storage",
        "Standard @tonygistsmail.name.ng mailbox",
        "Core folders, labels & search"
      ],
      billingLabel: "Free tier"
    },
    Professional: {
      key: "Professional",
      name: "Professional Plan",
      priceNGN: safeProfPrice,
      amountKobo: safeProfPrice * 100,
      storageGB: safeProfStorage,
      storageBytes: safeProfStorage * GB_BYTES,
      description: "Ideal for growing creators & professionals",
      features: [
        `${safeProfStorage}GB Premium cloud storage`,
        "Up to 5 verified custom domains",
        "Unlimited custom email aliases",
        "TONYGISTS AI SMART ASSIST",
        "Priority customer support routing"
      ],
      billingLabel: "One-time monthly payment (manual renewal)"
    },
    Enterprise: {
      key: "Enterprise",
      name: "Enterprise Plan",
      priceNGN: safeEntPrice,
      amountKobo: safeEntPrice * 100,
      storageGB: safeEntStorage,
      storageBytes: safeEntStorage * GB_BYTES,
      description: "For complete business workspaces",
      features: [
        `${safeEntStorage}GB Dedicated cloud storage`,
        "Unlimited verified custom domains",
        "Unlimited email aliases & group lists",
        "TONYGISTS AI SMART ASSIST priority tokens",
        "Super Admin HQ audit access logs",
        "24/7 dedicated system engineer support"
      ],
      billingLabel: "One-time monthly payment (manual renewal)"
    }
  };
}

export function resolvePaidPlan(
  planInput: unknown,
  pricing?: Partial<AdminPricingConfig> | null
): TrustedPlanDefinition | null {
  const clean = String(planInput || "").trim().toLowerCase();
  const catalog = getTrustedPlanCatalog(pricing);
  if (clean === "professional") return catalog.Professional;
  if (clean === "enterprise") return catalog.Enterprise;
  return null;
}

export function mapPaystackGatewayStatus(rawStatus: unknown): "success" | "pending" | "failed" | "abandoned" | "cancelled" {
  const s = String(rawStatus || "").trim().toLowerCase();
  if (s === "success") return "success";
  if (s === "abandoned") return "abandoned";
  if (s === "cancelled" || s === "canceled") return "cancelled";
  if (s === "pending" || s === "ongoing" || s === "queued" || s === "processing") return "pending";
  if (s === "failed" || s === "reversed") return "failed";
  return "pending";
}

export interface PaystackValidationInput {
  paystackData: any;
  expectedReference: string;
  expectedAmountKobo: number;
  expectedCurrency?: string;
  expectedEmail: string;
}

export interface PaystackValidationResult {
  valid: boolean;
  mappedStatus: "success" | "pending" | "failed" | "abandoned" | "cancelled";
  reason?: string;
  amountKobo?: number;
  currency?: string;
  paidAt?: number;
  channel?: string;
  gatewayResponse?: string;
}

export function validatePaystackVerificationData(input: PaystackValidationInput): PaystackValidationResult {
  const { paystackData, expectedReference, expectedAmountKobo, expectedEmail } = input;
  const expectedCurrency = (input.expectedCurrency || "NGN").toUpperCase();

  if (!paystackData || typeof paystackData !== "object") {
    return { valid: false, mappedStatus: "failed", reason: "Paystack verification payload is empty." };
  }

  const gatewayRef = String(paystackData.reference || "").trim();
  if (!gatewayRef || gatewayRef !== expectedReference.trim()) {
    return {
      valid: false,
      mappedStatus: "failed",
      reason: `Payment reference mismatch (expected ${expectedReference}, got ${gatewayRef || "none"}).`
    };
  }

  const mappedStatus = mapPaystackGatewayStatus(paystackData.status);
  const gatewayResponse = String(paystackData.gateway_response || paystackData.message || paystackData.status || "").trim();
  const channel = String(paystackData.channel || "").trim();
  const amountKobo = Number(paystackData.amount || 0);
  const currency = String(paystackData.currency || "").trim().toUpperCase();
  const paidAtMs = paystackData.paid_at ? Date.parse(String(paystackData.paid_at)) : (paystackData.transaction_date ? Date.parse(String(paystackData.transaction_date)) : Date.now());

  if (mappedStatus !== "success") {
    return {
      valid: false,
      mappedStatus,
      reason: gatewayResponse || `Paystack payment status is ${mappedStatus}.`,
      amountKobo,
      currency,
      channel,
      gatewayResponse
    };
  }

  if (currency !== expectedCurrency) {
    return {
      valid: false,
      mappedStatus: "failed",
      reason: `Invalid payment currency (${currency || "missing"}; expected ${expectedCurrency}).`,
      amountKobo,
      currency,
      channel,
      gatewayResponse
    };
  }

  if (!Number.isFinite(amountKobo) || amountKobo < expectedAmountKobo) {
    return {
      valid: false,
      mappedStatus: "failed",
      reason: `Paid amount (${amountKobo} kobo) is less than required plan price (${expectedAmountKobo} kobo).`,
      amountKobo,
      currency,
      channel,
      gatewayResponse
    };
  }

  const cleanExpectedEmail = expectedEmail.trim().toLowerCase();
  const customerEmail = String(paystackData.customer?.email || "").trim().toLowerCase();
  const metadataEmail = String(paystackData.metadata?.user_email || paystackData.metadata?.email || "").trim().toLowerCase();

  if (metadataEmail && metadataEmail !== cleanExpectedEmail) {
    return {
      valid: false,
      mappedStatus: "failed",
      reason: "Transaction metadata email does not match the initiating user.",
      amountKobo,
      currency,
      channel,
      gatewayResponse
    };
  }

  if (customerEmail && customerEmail !== cleanExpectedEmail) {
    return {
      valid: false,
      mappedStatus: "failed",
      reason: "Paystack customer email does not match the authenticated account email.",
      amountKobo,
      currency,
      channel,
      gatewayResponse
    };
  }

  if (!customerEmail && !metadataEmail) {
    return {
      valid: false,
      mappedStatus: "failed",
      reason: "Paystack response missing customer verification email.",
      amountKobo,
      currency,
      channel,
      gatewayResponse
    };
  }

  return {
    valid: true,
    mappedStatus: "success",
    amountKobo,
    currency,
    paidAt: Number.isFinite(paidAtMs) ? paidAtMs : Date.now(),
    channel,
    gatewayResponse
  };
}

export function cleanPaystackEnvKey(val?: string | null): string {
  if (!val) return "";
  const trimmed = String(val).trim().replace(/^["']|["']$/g, "").trim();
  if (
    !trimmed ||
    trimmed === "YOUR_PAYSTACK_PUBLIC_KEY" ||
    trimmed === "YOUR_PAYSTACK_SECRET_KEY" ||
    trimmed === "MY_PAYSTACK_KEY"
  ) {
    return "";
  }
  return trimmed;
}

export interface PaystackServerConfigSummary {
  configured: boolean;
  publicKeyConfigured: boolean;
  secretKeyConfigured: boolean;
  webhookSecretConfigured: boolean;
  mode: "live" | "test" | "mismatch" | "unconfigured";
  publicKey: string;
  error?: string;
}

export function inspectPaystackConfig(opts: {
  publicKey?: string | null;
  legacyVitePublicKey?: string | null;
  secretKey?: string | null;
  webhookSecret?: string | null;
}): PaystackServerConfigSummary {
  const pub = cleanPaystackEnvKey(opts.publicKey) || cleanPaystackEnvKey(opts.legacyVitePublicKey);
  const sec = cleanPaystackEnvKey(opts.secretKey);
  const wh = cleanPaystackEnvKey(opts.webhookSecret);

  const publicKeyConfigured = Boolean(pub);
  const secretKeyConfigured = Boolean(sec);
  const webhookSecretConfigured = Boolean(wh || sec);

  const secIsLive = sec.startsWith("sk_live_");
  const secIsTest = sec.startsWith("sk_test_");
  const pubIsLive = pub.startsWith("pk_live_");
  const pubIsTest = pub.startsWith("pk_test_");

  let mode: PaystackServerConfigSummary["mode"] = "unconfigured";
  let error: string | undefined;

  if (!secretKeyConfigured) {
    mode = "unconfigured";
    error = "PAYSTACK_SECRET_KEY is not configured in server environment variables.";
  } else if (!secIsLive && !secIsTest) {
    mode = "mismatch";
    error = "PAYSTACK_SECRET_KEY does not appear to be a valid Paystack sk_live_ or sk_test_ secret key.";
  } else if (publicKeyConfigured && ((secIsLive && pubIsTest) || (secIsTest && pubIsLive))) {
    mode = "mismatch";
    error = "PAYSTACK_PUBLIC_KEY and PAYSTACK_SECRET_KEY are from different modes (live vs test).";
  } else {
    mode = secIsLive ? "live" : "test";
  }

  return {
    configured: secretKeyConfigured && (secIsLive || secIsTest) && mode !== "mismatch",
    publicKeyConfigured,
    secretKeyConfigured,
    webhookSecretConfigured,
    mode,
    publicKey: pub,
    error
  };
}

export interface ComputedSubscriptionLifecycle {
  plan: AnyPlanKey;
  subscriptionStatus: "free" | "active" | "expiring_soon" | "expired";
  isExpired: boolean;
  isExpiringSoon: boolean;
  daysRemaining: number | null;
  subscriptionStartedAt: number | null;
  subscriptionExpiresAt: number | null;
  nextRenewalAt: number | null;
  billingCycle: string;
}

export function computeSubscriptionLifecycle(user: any, now = Date.now()): ComputedSubscriptionLifecycle {
  const rawPlan = String(user?.plan || "Free").trim().toLowerCase();
  const plan: AnyPlanKey =
    rawPlan === "enterprise"
      ? "Enterprise"
      : rawPlan === "professional"
      ? "Professional"
      : "Free";

  const startedAt = Number(user?.subscription_started_at ?? user?.subscriptionStartedAt ?? 0) || null;
  const expiresAt = Number(user?.subscription_expires_at ?? user?.subscriptionExpiresAt ?? 0) || null;
  const nextRenewalAt = Number(user?.next_renewal_at ?? user?.nextRenewalAt ?? expiresAt ?? 0) || null;
  const billingCycle = String(user?.billing_cycle ?? user?.billingCycle ?? "one_time_monthly");

  if (plan === "Free") {
    const rawSubStatus = String(user?.subscription_status ?? user?.subscriptionStatus ?? "").toLowerCase();
    return {
      plan: "Free",
      subscriptionStatus: rawSubStatus === "expired" ? "expired" : "free",
      isExpired: rawSubStatus === "expired",
      isExpiringSoon: false,
      daysRemaining: null,
      subscriptionStartedAt: startedAt,
      subscriptionExpiresAt: expiresAt,
      nextRenewalAt,
      billingCycle
    };
  }

  if (!expiresAt) {
    return {
      plan,
      subscriptionStatus: "active",
      isExpired: false,
      isExpiringSoon: false,
      daysRemaining: null,
      subscriptionStartedAt: startedAt,
      subscriptionExpiresAt: null,
      nextRenewalAt: null,
      billingCycle
    };
  }

  const remainingMs = expiresAt - now;
  const daysRemaining = Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
  if (remainingMs <= 0) {
    return {
      plan,
      subscriptionStatus: "expired",
      isExpired: true,
      isExpiringSoon: false,
      daysRemaining: 0,
      subscriptionStartedAt: startedAt,
      subscriptionExpiresAt: expiresAt,
      nextRenewalAt,
      billingCycle
    };
  }

  const isExpiringSoon = remainingMs <= EXPIRY_WARNING_WINDOW_MS;
  return {
    plan,
    subscriptionStatus: isExpiringSoon ? "expiring_soon" : "active",
    isExpired: false,
    isExpiringSoon,
    daysRemaining,
    subscriptionStartedAt: startedAt,
    subscriptionExpiresAt: expiresAt,
    nextRenewalAt,
    billingCycle
  };
}
