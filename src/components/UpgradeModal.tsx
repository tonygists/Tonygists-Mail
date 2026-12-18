import React, { useState, useEffect, useCallback } from "react";
import { PaymentTransactionRecord, PaystackPublicConfig, UserAccount } from "../types";
import { getAuthHeaders } from "../dbService";
import {
  DEFAULT_ADMIN_PRICING,
  computeSubscriptionLifecycle,
  getTrustedPlanCatalog
} from "../../shared/paystackPlans";
import {
  X,
  ShieldCheck,
  Check,
  CreditCard,
  Sparkles,
  Loader2,
  AlertTriangle,
  ExternalLink,
  Clock,
  RefreshCw,
  XCircle,
  Calendar,
  Receipt
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export interface PaystackVerificationResultState {
  status: "verifying" | "success" | "pending" | "failed" | "cancelled";
  message: string;
  reason?: string;
  reference?: string;
  plan?: string;
  storageGb?: number;
}

interface UpgradeModalProps {
  user: UserAccount;
  onClose: () => void;
  onUpgradeSuccess: (updatedUser: UserAccount) => void;
  initialVerificationResult?: PaystackVerificationResultState | null;
}

export default function UpgradeModal({
  user,
  onClose,
  onUpgradeSuccess,
  initialVerificationResult = null
}: UpgradeModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<"Professional" | "Enterprise">(
    String(user.plan || "").toLowerCase() === "enterprise" ? "Enterprise" : "Professional"
  );
  const [stage, setStage] = useState<
    "select" | "redirecting" | "verifying" | "success" | "pending" | "failed" | "cancelled"
  >(initialVerificationResult?.status || "select");

  const [configLoading, setConfigLoading] = useState(true);
  const [paystackConfig, setPaystackConfig] = useState<PaystackPublicConfig | null>(null);
  const [pricing, setPricing] = useState(DEFAULT_ADMIN_PRICING);
  const [isInitializing, setIsInitializing] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [redirectInfo, setRedirectInfo] = useState<{
    authorizationUrl: string;
    reference: string;
    plan: string;
    amountNgn: number;
  } | null>(null);
  const [verificationState, setVerificationState] = useState<PaystackVerificationResultState | null>(
    initialVerificationResult
  );
  const [userTransactions, setUserTransactions] = useState<PaymentTransactionRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  useEffect(() => {
    if (initialVerificationResult) {
      setVerificationState(initialVerificationResult);
      setStage(initialVerificationResult.status);
    }
  }, [initialVerificationResult]);

  const loadConfigAndTransactions = useCallback(async () => {
    setConfigLoading(true);
    try {
      const [cfgRes, txRes] = await Promise.all([
        fetch("/api/paystack/config", { credentials: "include" }),
        fetch("/api/paystack/transactions", {
          headers: getAuthHeaders(),
          credentials: "include"
        }).catch(() => null)
      ]);

      if (cfgRes.ok) {
        const cfgData = await cfgRes.json();
        setPaystackConfig({
          configured: Boolean(cfgData.configured),
          publicKeyConfigured: Boolean(cfgData.publicKeyConfigured),
          secretKeyConfigured: Boolean(cfgData.secretKeyConfigured),
          webhookSecretConfigured: Boolean(cfgData.webhookSecretConfigured),
          mode: cfgData.mode || "unconfigured",
          publicKey: cfgData.publicKey,
          error: cfgData.error
        });
        if (cfgData.pricing) {
          setPricing({
            professionalPrice: Number(cfgData.pricing.professionalPrice) || 3500,
            professionalStorage: Number(cfgData.pricing.professionalStorage) || 10,
            enterprisePrice: Number(cfgData.pricing.enterprisePrice) || 10000,
            enterpriseStorage: Number(cfgData.pricing.enterpriseStorage) || 50
          });
        }
      } else {
        setPaystackConfig({
          configured: false,
          publicKeyConfigured: false,
          secretKeyConfigured: false,
          webhookSecretConfigured: false,
          mode: "unconfigured",
          error: `Unable to load Paystack gateway status (HTTP ${cfgRes.status}).`
        });
      }

      if (txRes && txRes.ok) {
        const txData = await txRes.json().catch(() => null);
        if (Array.isArray(txData?.transactions)) {
          setUserTransactions(txData.transactions);
        }
        if (txData?.user) {
          onUpgradeSuccess(txData.user);
        }
      }
    } catch (err: any) {
      setPaystackConfig({
        configured: false,
        publicKeyConfigured: false,
        secretKeyConfigured: false,
        webhookSecretConfigured: false,
        mode: "unconfigured",
        error: err?.message || "Network error loading Paystack payment gateway."
      });
    } finally {
      setConfigLoading(false);
    }
  }, [onUpgradeSuccess]);

  useEffect(() => {
    loadConfigAndTransactions();
  }, [loadConfigAndTransactions]);

  const plans = getTrustedPlanCatalog(pricing);
  const currentLifecycle = computeSubscriptionLifecycle(user);
  const currentLimitGB = Math.round((Number(user.storageLimit || 4 * 1024 * 1024 * 1024) / (1024 * 1024 * 1024)) * 100) / 100;

  const handleLaunchPaystack = async () => {
    if (isInitializing) return;
    setActionError(null);
    setIsInitializing(true);

    try {
      const response = await fetch("/api/paystack/initialize", {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({ plan: selectedPlan })
      });

      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data?.success || !data?.authorization_url) {
        throw new Error(data?.error || data?.message || `Paystack initialization failed (HTTP ${response.status}).`);
      }

      setRedirectInfo({
        authorizationUrl: data.authorization_url,
        reference: data.reference,
        plan: data.plan || selectedPlan,
        amountNgn: data.amountNgn || plans[selectedPlan].priceNGN
      });
      setStage("redirecting");

      // Redirect browser to official Paystack checkout page
      try {
        window.location.assign(data.authorization_url);
      } catch {
        // Fallback manual link remains visible in redirecting state
      }
    } catch (err: any) {
      setActionError(err?.message || "Could not initialize Paystack checkout.");
    } finally {
      setIsInitializing(false);
    }
  };

  const handleReverifyReference = async (reference: string) => {
    if (!reference) return;
    setActionError(null);
    setStage("verifying");
    setVerificationState({
      status: "verifying",
      message: "Confirming transaction with Paystack...",
      reference
    });

    try {
      const res = await fetch("/api/paystack/verify", {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        credentials: "include",
        body: JSON.stringify({ reference })
      });
      const data = await res.json().catch(() => ({}));
      const payStatus: "success" | "pending" | "failed" | "abandoned" | "cancelled" =
        data?.paymentStatus || (data?.success ? "success" : "failed");

      if (data?.success && payStatus === "success") {
        setVerificationState({
          status: "success",
          message: data.message || "Payment successful – Subscription activated",
          reference,
          plan: data?.transaction?.plan,
          storageGb: data?.transaction?.storageGb
        });
        setStage("success");
        if (data.user) {
          onUpgradeSuccess(data.user);
        }
        await loadConfigAndTransactions();
      } else if (payStatus === "cancelled" || payStatus === "abandoned") {
        setVerificationState({
          status: "cancelled",
          message: data?.message || "Payment cancelled – No changes made",
          reason: data?.reason,
          reference
        });
        setStage("cancelled");
      } else if (payStatus === "pending") {
        setVerificationState({
          status: "pending",
          message: data?.message || "Payment pending – Awaiting confirmation",
          reason: data?.reason,
          reference
        });
        setStage("pending");
      } else {
        setVerificationState({
          status: "failed",
          message: data?.message || "Payment failed – Please try again",
          reason: data?.reason,
          reference
        });
        setStage("failed");
      }
    } catch (err: any) {
      setVerificationState({
        status: "failed",
        message: "Payment failed – Please try again",
        reason: err?.message || "Network error during verification.",
        reference
      });
      setStage("failed");
    }
  };

  return (
    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto font-sans">
      <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden relative flex flex-col my-8 max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 flex-shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-blue-100 text-blue-700 rounded-lg">
              <Sparkles className="w-4 h-4 text-blue-600" />
            </div>
            <div>
              <span className="text-xs font-extrabold text-gray-900">Tonygists Storage & Plan Billing</span>
              <p className="text-[10px] text-gray-500 mt-0.5">
                Official Paystack gateway · One-time monthly payment
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-gray-700 rounded-full transition-colors cursor-pointer"
            aria-label="Close upgrade modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex-1 overflow-y-auto space-y-4">
          <AnimatePresence mode="wait">
            {/* STAGE 1: PLAN SELECTION */}
            {stage === "select" && (
              <motion.div
                key="select"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-4"
              >
                {/* Current plan state indicator */}
                <div className="p-3 bg-blue-50/70 border border-blue-100 rounded-xl text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-blue-900 font-bold">
                        Current Plan: {currentLifecycle.plan}
                      </span>
                      <p className="text-[10px] text-blue-700 mt-0.5">
                        {currentLifecycle.plan === "Free"
                          ? currentLifecycle.isExpired
                            ? "Previous paid subscription expired · Returned to Free 4GB tier"
                            : "Active default 4GB mail storage cap (Free Tier)"
                          : currentLifecycle.isExpiringSoon && currentLifecycle.daysRemaining !== null
                          ? `Expires in ${currentLifecycle.daysRemaining} day(s) — renew manually to keep ${currentLimitGB}GB`
                          : "Active workspace subscription · Manual monthly renewal"}
                      </p>
                    </div>
                    <span className="bg-blue-600 text-white font-mono font-bold px-2.5 py-0.5 text-[10px] rounded-full shrink-0">
                      {currentLimitGB.toFixed(currentLimitGB % 1 === 0 ? 0 : 2)} GB Limit
                    </span>
                  </div>
                  {currentLifecycle.subscriptionExpiresAt && (
                    <div className="flex items-center gap-1.5 text-[10px] text-blue-800 pt-1 border-t border-blue-100/80">
                      <Calendar className="w-3 h-3" />
                      <span>
                        {currentLifecycle.isExpired ? "Expired on:" : "Next renewal / expiry date:"}{" "}
                        <strong>
                          {new Date(currentLifecycle.subscriptionExpiresAt).toLocaleDateString(undefined, {
                            year: "numeric",
                            month: "short",
                            day: "numeric"
                          })}
                        </strong>
                      </span>
                    </div>
                  )}
                </div>

                {/* Plan toggle cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Professional */}
                  <div
                    onClick={() => setSelectedPlan("Professional")}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer relative overflow-hidden ${
                      selectedPlan === "Professional"
                        ? "border-blue-600 bg-blue-50/15 shadow-sm"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-gray-900">{plans.Professional.name}</span>
                      {selectedPlan === "Professional" && (
                        <div className="w-4 h-4 bg-blue-600 text-white rounded-full flex items-center justify-center text-[10px]">
                          <Check className="w-3 h-3" />
                        </div>
                      )}
                    </div>
                    <div className="flex items-baseline gap-1 mt-1.5">
                      <span className="text-base font-extrabold text-blue-700">
                        ₦{plans.Professional.priceNGN.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-gray-500 font-medium">/ month</span>
                    </div>
                    <p className="text-[10px] text-gray-500 mt-1 leading-tight">{plans.Professional.description}</p>
                    <span className="inline-block mt-2 bg-blue-50 text-blue-700 text-[9px] font-bold px-2 py-0.5 rounded font-mono">
                      {plans.Professional.storageGB}GB STORAGE
                    </span>
                  </div>

                  {/* Enterprise */}
                  <div
                    onClick={() => setSelectedPlan("Enterprise")}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer relative overflow-hidden ${
                      selectedPlan === "Enterprise"
                        ? "border-blue-600 bg-blue-50/15 shadow-sm"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-gray-900">{plans.Enterprise.name}</span>
                      {selectedPlan === "Enterprise" && (
                        <div className="w-4 h-4 bg-blue-600 text-white rounded-full flex items-center justify-center text-[10px]">
                          <Check className="w-3 h-3" />
                        </div>
                      )}
                    </div>
                    <div className="flex items-baseline gap-1 mt-1.5">
                      <span className="text-base font-extrabold text-blue-700">
                        ₦{plans.Enterprise.priceNGN.toLocaleString()}
                      </span>
                      <span className="text-[10px] text-gray-500 font-medium">/ month</span>
                    </div>
                    <p className="text-[10px] text-gray-500 mt-1 leading-tight">{plans.Enterprise.description}</p>
                    <span className="inline-block mt-2 bg-indigo-50 text-indigo-700 text-[9px] font-bold px-2 py-0.5 rounded font-mono">
                      {plans.Enterprise.storageGB}GB STORAGE
                    </span>
                  </div>
                </div>

                {/* Features detail list */}
                <div className="space-y-2 pt-1">
                  <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                    Features included in {plans[selectedPlan].name}
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {plans[selectedPlan].features.map((feat) => (
                      <div key={feat} className="flex items-start gap-1.5 text-xs text-gray-700">
                        <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 flex-shrink-0" />
                        <span className="leading-tight">{feat}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Official Paystack Connection Status */}
                {configLoading ? (
                  <div className="p-2.5 bg-gray-50 border border-gray-200 rounded-lg text-[11px] text-gray-600 flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                    <span>Checking Paystack gateway configuration...</span>
                  </div>
                ) : paystackConfig?.configured ? (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-[11px] text-emerald-800 flex items-start gap-2 leading-normal">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 flex-shrink-0" />
                    <span>
                      <strong>
                        Official Paystack Checkout ({paystackConfig.mode === "live" ? "Live Mode" : "Test Mode"})
                      </strong>
                      . You will be redirected securely to Paystack to complete payment. No card details are stored on Tonygists Mail. One-time monthly payment (no automatic recurring debit).
                    </span>
                  </div>
                ) : (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-[11px] text-red-800 flex items-start gap-2 leading-normal">
                    <AlertTriangle className="w-4 h-4 text-red-600 mt-0.5 flex-shrink-0" />
                    <div>
                      <strong>Paystack Gateway Not Ready:</strong>{" "}
                      {paystackConfig?.error ||
                        "PAYSTACK_SECRET_KEY is missing or invalid in server environment settings."}
                    </div>
                  </div>
                )}

                {actionError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-600 mt-0.5 flex-shrink-0" />
                    <span>{actionError}</span>
                  </div>
                )}

                {/* Upgrade / Renew Button */}
                <button
                  type="button"
                  onClick={handleLaunchPaystack}
                  disabled={configLoading || isInitializing || !paystackConfig?.configured}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 disabled:cursor-not-allowed text-white font-bold text-xs rounded-xl shadow-md transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  {isInitializing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Initializing Paystack Checkout...</span>
                    </>
                  ) : (
                    <>
                      <CreditCard className="w-4 h-4" />
                      <span>
                        Secure Upgrade via Paystack (₦{plans[selectedPlan].priceNGN.toLocaleString()})
                      </span>
                    </>
                  )}
                </button>

                {/* User Payment History Toggle */}
                {userTransactions.length > 0 && (
                  <div className="pt-2 border-t border-gray-100">
                    <button
                      type="button"
                      onClick={() => setShowHistory(!showHistory)}
                      className="text-[11px] font-bold text-gray-600 hover:text-blue-700 flex items-center gap-1.5 cursor-pointer"
                    >
                      <Receipt className="w-3.5 h-3.5" />
                      <span>
                        {showHistory ? "Hide" : "View"} Your Payment History ({userTransactions.length})
                      </span>
                    </button>

                    {showHistory && (
                      <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
                        {userTransactions.map((tx) => (
                          <div
                            key={tx.reference}
                            className="p-2 rounded-lg border border-gray-100 bg-gray-50/70 flex items-center justify-between gap-2 text-[10px]"
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-gray-800 truncate">
                                {tx.plan} · ₦{Number(tx.amountNgn || 0).toLocaleString()}
                              </div>
                              <div className="text-gray-500 font-mono truncate">{tx.reference}</div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded font-bold uppercase ${
                                  tx.status === "success"
                                    ? "bg-emerald-100 text-emerald-700"
                                    : tx.status === "pending"
                                    ? "bg-amber-100 text-amber-700"
                                    : "bg-red-100 text-red-700"
                                }`}
                              >
                                {tx.status}
                              </span>
                              {tx.status === "pending" && (
                                <button
                                  type="button"
                                  onClick={() => handleReverifyReference(tx.reference)}
                                  className="px-2 py-0.5 bg-blue-600 text-white rounded font-bold hover:bg-blue-700 cursor-pointer"
                                >
                                  Verify
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            )}

            {/* STAGE 2: REDIRECTING TO OFFICIAL PAYSTACK */}
            {stage === "redirecting" && redirectInfo && (
              <motion.div
                key="redirecting"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="py-8 text-center space-y-4"
              >
                <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-gray-900">Redirecting to Official Paystack Checkout...</h3>
                  <p className="text-xs text-gray-500">
                    Plan: <strong>{redirectInfo.plan}</strong> · ₦{redirectInfo.amountNgn.toLocaleString()}
                  </p>
                  <p className="text-[11px] font-mono text-gray-400">Ref: {redirectInfo.reference}</p>
                </div>
                <div className="pt-2 space-y-2">
                  <a
                    href={redirectInfo.authorizationUrl}
                    target="_top"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-sm transition-colors"
                  >
                    <span>Open Paystack Checkout Now</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <div>
                    <button
                      type="button"
                      onClick={() => handleReverifyReference(redirectInfo.reference)}
                      className="text-[11px] text-blue-600 hover:underline font-semibold cursor-pointer mt-2"
                    >
                      Already completed payment? Verify status
                    </button>
                  </div>
                </div>
              </motion.div>
            )}

            {/* STAGE 3: VERIFYING */}
            {stage === "verifying" && (
              <motion.div
                key="verifying"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="py-10 text-center space-y-4"
              >
                <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                <div>
                  <h3 className="text-sm font-bold text-gray-800">Verifying Paystack Transaction...</h3>
                  <p className="text-xs text-gray-500 mt-1">
                    {verificationState?.message || "Confirming payment authenticity with Paystack servers."}
                  </p>
                  {verificationState?.reference && (
                    <p className="text-[11px] font-mono text-gray-400 mt-1">Ref: {verificationState.reference}</p>
                  )}
                </div>
              </motion.div>
            )}

            {/* STAGE 4: SUCCESS */}
            {stage === "success" && (
              <motion.div
                key="success"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="py-6 text-center space-y-4"
              >
                <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto shadow-sm">
                  <ShieldCheck className="w-7 h-7 text-emerald-600" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-extrabold text-gray-900">
                    {verificationState?.message || "Payment successful – Subscription activated"}
                  </h3>
                  <p className="text-xs text-emerald-700 font-medium">
                    Your workspace is active on{" "}
                    <strong>{verificationState?.plan || currentLifecycle.plan} Plan</strong> (
                    <strong>{verificationState?.storageGb || currentLimitGB}GB</strong> storage).
                  </p>
                  {verificationState?.reference && (
                    <p className="text-[11px] text-gray-400 font-mono">Reference: {verificationState.reference}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl cursor-pointer"
                >
                  Continue to Mailbox
                </button>
              </motion.div>
            )}

            {/* STAGE 5: PENDING */}
            {stage === "pending" && (
              <motion.div
                key="pending"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="py-6 text-center space-y-4"
              >
                <div className="w-12 h-12 bg-amber-100 text-amber-700 rounded-full flex items-center justify-center mx-auto">
                  <Clock className="w-7 h-7 text-amber-600" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-extrabold text-gray-900">
                    {verificationState?.message || "Payment pending – Awaiting confirmation"}
                  </h3>
                  {verificationState?.reason && (
                    <p className="text-xs text-gray-600">{verificationState.reason}</p>
                  )}
                  {verificationState?.reference && (
                    <p className="text-[11px] text-gray-400 font-mono">Reference: {verificationState.reference}</p>
                  )}
                </div>
                <div className="flex items-center justify-center gap-2">
                  {verificationState?.reference && (
                    <button
                      type="button"
                      onClick={() => handleReverifyReference(verificationState.reference!)}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Re-check Status</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setStage("select")}
                    className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl cursor-pointer"
                  >
                    Back to Plans
                  </button>
                </div>
              </motion.div>
            )}

            {/* STAGE 6: FAILED / CANCELLED */}
            {(stage === "failed" || stage === "cancelled") && (
              <motion.div
                key={stage}
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="py-6 text-center space-y-4"
              >
                <div className="w-12 h-12 bg-red-100 text-red-700 rounded-full flex items-center justify-center mx-auto">
                  <XCircle className="w-7 h-7 text-red-600" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-extrabold text-gray-900">
                    {verificationState?.message ||
                      (stage === "cancelled"
                        ? "Payment cancelled – No changes made"
                        : "Payment failed – Please try again")}
                  </h3>
                  {verificationState?.reason && (
                    <p className="text-xs text-gray-600">{verificationState.reason}</p>
                  )}
                  {verificationState?.reference && (
                    <p className="text-[11px] text-gray-400 font-mono">Reference: {verificationState.reference}</p>
                  )}
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setVerificationState(null);
                      setStage("select");
                    }}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl cursor-pointer"
                  >
                    Try Again
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 bg-gray-100 hover:bg-gray-200 text-gray-700 font-bold text-xs rounded-xl cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
