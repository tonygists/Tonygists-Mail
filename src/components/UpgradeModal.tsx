import React, { useState } from "react";
import { UserAccount } from "../types";
import { dbService } from "../dbService";
import { 
  X, 
  ShieldCheck, 
  Check, 
  CreditCard, 
  Sparkles, 
  Building2, 
  Server, 
  Loader2, 
  Smartphone, 
  Lock,
  ArrowRight
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

interface UpgradeModalProps {
  user: UserAccount;
  onClose: () => void;
  onUpgradeSuccess: (updatedUser: UserAccount) => void;
}

export default function UpgradeModal({ user, onClose, onUpgradeSuccess }: UpgradeModalProps) {
  const [selectedPlan, setSelectedPlan] = useState<"Professional" | "Enterprise">("Professional");
  const [paystackStage, setPaystackStage] = useState<"select" | "paystack_pop" | "processing" | "success">("select");
  const [paymentMethod, setPaymentMethod] = useState<"card" | "bank" | "ussd">("card");

  // Dynamic pricing state
  const [pricing, setPricing] = useState({
    professionalPrice: 3500,
    professionalStorage: 10,
    enterprisePrice: 10000,
    enterpriseStorage: 50
  });

  // Mock Form State
  const [cardNumber, setCardNumber] = useState("");
  const [cardExpiry, setCardExpiry] = useState("");
  const [cardCVV, setCardCVV] = useState("");

  React.useEffect(() => {
    dbService.getPricingSettings().then((res: any) => {
      if (res) {
        setPricing({
          professionalPrice: res.professionalPrice ?? 3500,
          professionalStorage: res.professionalStorage ?? 10,
          enterprisePrice: res.enterprisePrice ?? 10000,
          enterpriseStorage: res.enterpriseStorage ?? 50
        });
      }
    });
  }, []);

  const plans = {
    Professional: {
      name: "Professional Plan",
      storageGB: pricing.professionalStorage,
      priceUSD: Math.round(pricing.professionalPrice / 700) || 5,
      priceNGN: pricing.professionalPrice,
      description: "Ideal for growing creators & professionals",
      features: [
        `${pricing.professionalStorage}GB Premium cloud storage`,
        "Up to 5 verified custom domains",
        "Unlimited custom email aliases",
        "TONYGISTS AI SMART ASSIST",
        "Priority customer support routing"
      ]
    },
    Enterprise: {
      name: "Enterprise Plan",
      storageGB: pricing.enterpriseStorage,
      priceUSD: Math.round(pricing.enterprisePrice / 700) || 15,
      priceNGN: pricing.enterprisePrice,
      description: "For complete business workspaces",
      features: [
        `${pricing.enterpriseStorage}GB Dedicated cloud storage`,
        "Unlimited verified custom domains",
        "Unlimited email aliases & group lists",
        "TONYGISTS AI SMART ASSIST priority tokens",
        "Super Admin HQ audit access logs",
        "24/7 dedicated system engineer support"
      ]
    }
  };

  const handleLaunchPaystack = () => {
    const paystackKey = (import.meta as any).env.VITE_PAYSTACK_PUBLIC_KEY || "";
    if (paystackKey && paystackKey.trim() !== "") {
      setPaystackStage("processing");
      try {
        const PaystackPop = (window as any).PaystackPop;
        if (!PaystackPop) {
          throw new Error("Paystack Inline SDK is not loaded. Please check your internet connection and verify that script is loaded in head.");
        }

        const targetPlan = plans[selectedPlan];
        const amountInKobo = targetPlan.priceNGN * 100;

        const verifyPaymentOnServer = async (response: any, targetPlan: any) => {
          try {
            // Call the secure server-side verification API!
            const verifyResponse = await fetch("/api/paystack/verify", {
              method: "POST",
              headers: {
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                reference: response.reference,
                email: user.email,
                plan: selectedPlan,
                storageGB: targetPlan.storageGB
              })
            });

            const result = await verifyResponse.json();
            if (!verifyResponse.ok || !result.success) {
              throw new Error(result.message || "Failed to verify payment securely with the server.");
            }

            const newLimitBytes = targetPlan.storageGB * 1024 * 1024 * 1024;
            const updatedUser: UserAccount = {
              ...user,
              plan: selectedPlan,
              storageLimit: newLimitBytes
            };

            setPaystackStage("success");
            setTimeout(() => {
              onUpgradeSuccess(updatedUser);
              onClose();
            }, 2200);
          } catch (err: any) {
            console.error("Live activation error:", err);
            alert("Payment confirmed on Paystack, but server verification failed: " + (err.message || err) + "\nPlease email tonygiststv@gmail.com with reference: " + response.reference);
            setPaystackStage("select");
          }
        };

        const handler = PaystackPop.setup({
          key: paystackKey.trim(),
          email: user.email,
          amount: amountInKobo,
          currency: "NGN",
          ref: "tg_mail_" + Date.now() + "_" + Math.floor(Math.random() * 10000),
          callback: function (response: any) {
            console.log("Live/Test Paystack payment success:", response);
            verifyPaymentOnServer(response, targetPlan);
          },
          onClose: function () {
            console.log("Paystack Inline Widget closed");
            setPaystackStage("select");
          }
        });

        handler.openIframe();
      } catch (err: any) {
        console.error("Paystack SDK Init failed:", err);
        alert(err.message || "Failed to initialize Live Paystack Checkout.");
        setPaystackStage("select");
      }
    } else {
      setPaystackStage("paystack_pop");
    }
  };

  const handleSimulatePayment = () => {
    setPaystackStage("processing");
    setTimeout(async () => {
      try {
        const targetPlan = plans[selectedPlan];
        const newLimitBytes = targetPlan.storageGB * 1024 * 1024 * 1024;
        
        // Save in database
        await dbService.upgradeUserPlan(user.email, selectedPlan, newLimitBytes);

        // Update local object
        const updatedUser: UserAccount = {
          ...user,
          plan: selectedPlan,
          storageLimit: newLimitBytes
        };
        
        setPaystackStage("success");
        setTimeout(() => {
          onUpgradeSuccess(updatedUser);
          onClose();
        }, 2200);

      } catch (err) {
        console.error("Upgrade error:", err);
        setPaystackStage("select");
      }
    }, 2000);
  };

  return (
    <div className="fixed inset-0 bg-gray-900/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 overflow-y-auto select-none font-sans">
      <div className="bg-white rounded-2xl border border-gray-200 shadow-2xl w-full max-w-lg overflow-hidden relative flex flex-col my-8">
        
        {/* Header */}
        <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between bg-gray-50/50 flex-shrink-0">
          <div className="flex items-center gap-2">
            <div className="p-1 bg-blue-100 text-blue-700 rounded">
              <Sparkles className="w-4 h-4 text-blue-600" />
            </div>
            <div>
              <span className="text-xs font-extrabold text-gray-900">Upgrade Storage Plan</span>
              <p className="text-[9px] text-gray-400 mt-0.5">Scale your storage cap and unlock advanced custom routing controls</p>
            </div>
          </div>
          <button 
            onClick={onClose}
            className="p-1 text-gray-400 hover:text-gray-700 rounded-full transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 flex-1 overflow-y-auto space-y-4">
          <AnimatePresence mode="wait">
            
            {/* STAGE 1: PLAN SELECTION */}
            {paystackStage === "select" && (
              <motion.div
                key="select"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                className="space-y-4"
              >
                {/* Current limit state indicator */}
                <div className="p-3 bg-blue-50/50 border border-blue-100 rounded-xl text-xs flex items-center justify-between">
                  <div>
                    <span className="text-blue-800 font-bold">Your Current Plan:</span>
                    <p className="text-[10px] text-blue-600 mt-0.5">Active default 4GB mail storage cap (Free Tier)</p>
                  </div>
                  <span className="bg-blue-600 text-white font-mono font-bold px-2.5 py-0.5 text-[10px] rounded-full">4.00 GB Limit</span>
                </div>

                {/* Plan toggle cards */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  {/* Professional */}
                  <div
                    onClick={() => setSelectedPlan("Professional")}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer relative overflow-hidden ${
                      selectedPlan === "Professional"
                        ? "border-blue-600 bg-blue-50/10 shadow-sm"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-gray-900">{plans.Professional.name}</span>
                      {selectedPlan === "Professional" && <div className="w-4 h-4 bg-blue-600 text-white rounded-full flex items-center justify-center text-[10px]"><Check className="w-3 h-3" /></div>}
                    </div>
                    <div className="flex items-baseline gap-1 mt-1.5">
                      <span className="text-base font-extrabold text-blue-700">₦{plans.Professional.priceNGN.toLocaleString()}</span>
                      <span className="text-[9px] text-gray-400 font-medium">/ month</span>
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1 leading-tight">{plans.Professional.description}</p>
                    <span className="inline-block mt-2 bg-blue-50 text-blue-700 text-[9px] font-bold px-2 py-0.5 rounded font-mono">10GB STORAGE</span>
                  </div>

                  {/* Enterprise */}
                  <div
                    onClick={() => setSelectedPlan("Enterprise")}
                    className={`p-4 rounded-xl border-2 transition-all cursor-pointer relative overflow-hidden ${
                      selectedPlan === "Enterprise"
                        ? "border-blue-600 bg-blue-50/10 shadow-sm"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-xs font-bold text-gray-900">{plans.Enterprise.name}</span>
                      {selectedPlan === "Enterprise" && <div className="w-4 h-4 bg-blue-600 text-white rounded-full flex items-center justify-center text-[10px]"><Check className="w-3 h-3" /></div>}
                    </div>
                    <div className="flex items-baseline gap-1 mt-1.5">
                      <span className="text-base font-extrabold text-blue-700">₦{plans.Enterprise.priceNGN.toLocaleString()}</span>
                      <span className="text-[9px] text-gray-400 font-medium">/ month</span>
                    </div>
                    <p className="text-[10px] text-gray-400 mt-1 leading-tight">{plans.Enterprise.description}</p>
                    <span className="inline-block mt-2 bg-indigo-50 text-indigo-700 text-[9px] font-bold px-2 py-0.5 rounded font-mono">50GB STORAGE</span>
                  </div>
                </div>

                {/* Features detail list */}
                <div className="space-y-2 pt-1">
                  <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider">Features included in your upgrade</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {plans[selectedPlan].features.map((feat) => (
                      <div key={feat} className="flex items-start gap-1.5 text-xs text-gray-600">
                        <Check className="w-3.5 h-3.5 text-emerald-500 mt-0.5 flex-shrink-0" />
                        <span className="leading-tight">{feat}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Paystack status message */}
                {(import.meta as any).env.VITE_PAYSTACK_PUBLIC_KEY ? (
                  <div className="p-2.5 bg-emerald-50 border border-emerald-100 rounded-lg text-[10px] text-emerald-800 flex items-center gap-1.5 leading-normal mt-2">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse flex-shrink-0" />
                    <span><strong>Live Paystack Connected</strong>. Clicking below will launch the official Paystack secure checkout overlay.</span>
                  </div>
                ) : (
                  <div className="p-2.5 bg-amber-50 border border-amber-100 rounded-lg text-[10px] text-amber-800 flex items-center gap-1.5 leading-normal mt-2">
                    <span className="w-2 h-2 rounded-full bg-amber-500 flex-shrink-0" />
                    <span><strong>Paystack Sandbox Mode</strong>. No live key found in settings. Click below to use the built-in interactive simulated sandbox. To go live, add <code>VITE_PAYSTACK_PUBLIC_KEY</code> to environment variables.</span>
                  </div>
                )}

                {/* Upgrade Button */}
                <button
                  onClick={handleLaunchPaystack}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl shadow-md transition-colors flex items-center justify-center gap-1.5 mt-4 cursor-pointer"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>Secure Upgrade via Paystack (₦{plans[selectedPlan].priceNGN.toLocaleString()})</span>
                </button>
              </motion.div>
            )}

            {/* STAGE 2: PAYSTACK POPUP SIMULATOR */}
            {paystackStage === "paystack_pop" && (
              <motion.div
                key="paystack_pop"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                className="bg-gray-50 rounded-xl border border-gray-200 overflow-hidden shadow-lg p-5"
              >
                {/* Paystack header banner */}
                <div className="flex items-center justify-between border-b border-gray-200 pb-3 mb-4">
                  <div className="flex items-center gap-1.5">
                    <div className="w-5 h-5 rounded bg-emerald-500 flex items-center justify-center text-white font-bold text-xs">P</div>
                    <span className="text-xs font-bold text-gray-900 tracking-tight">paystack</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-gray-400 font-mono">SECURE SECURE CHECKOUT</span>
                    <div className="text-xs font-extrabold text-emerald-600">₦{plans[selectedPlan].priceNGN.toLocaleString()}</div>
                  </div>
                </div>

                {/* Paystack Navigation tabs */}
                <div className="flex bg-white rounded border border-gray-200 mb-4 text-[10px] font-bold">
                  <button
                    onClick={() => setPaymentMethod("card")}
                    className={`flex-1 py-1.5 text-center cursor-pointer flex items-center justify-center gap-1 border-r border-gray-200 ${
                      paymentMethod === "card" ? "bg-emerald-50/50 text-emerald-700 font-extrabold" : "text-gray-500 hover:bg-gray-100"
                    }`}
                  >
                    <CreditCard className="w-3.5 h-3.5 text-emerald-600" /> Card
                  </button>
                  <button
                    onClick={() => setPaymentMethod("bank")}
                    className={`flex-1 py-1.5 text-center cursor-pointer flex items-center justify-center gap-1 border-r border-gray-200 ${
                      paymentMethod === "bank" ? "bg-emerald-50/50 text-emerald-700 font-extrabold" : "text-gray-500 hover:bg-gray-100"
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5 text-emerald-600" /> Bank
                  </button>
                  <button
                    onClick={() => setPaymentMethod("ussd")}
                    className={`flex-1 py-1.5 text-center cursor-pointer flex items-center justify-center gap-1 ${
                      paymentMethod === "ussd" ? "bg-emerald-50/50 text-emerald-700 font-extrabold" : "text-gray-500 hover:bg-gray-100"
                    }`}
                  >
                    <Smartphone className="w-3.5 h-3.5 text-emerald-600" /> USSD
                  </button>
                </div>

                <div className="space-y-4">
                  {paymentMethod === "card" && (
                    <div className="space-y-3.5">
                      <div className="space-y-1">
                        <label className="block text-[9px] font-bold text-gray-500 uppercase">Card Number</label>
                        <input
                          type="text"
                          value={cardNumber}
                          onChange={(e) => setCardNumber(e.target.value.replace(/\D/g, "").substring(0, 16))}
                          placeholder="4012 3456 7890 1234"
                          className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs font-mono bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      
                      <div className="grid grid-cols-2 gap-3">
                        <div className="space-y-1">
                          <label className="block text-[9px] font-bold text-gray-500 uppercase">Expiry Date</label>
                          <input
                            type="text"
                            value={cardExpiry}
                            onChange={(e) => setCardExpiry(e.target.value.substring(0, 5))}
                            placeholder="MM / YY"
                            className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs font-mono bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-[9px] font-bold text-gray-500 uppercase">CVV Number</label>
                          <input
                            type="text"
                            value={cardCVV}
                            onChange={(e) => setCardCVV(e.target.value.replace(/\D/g, "").substring(0, 3))}
                            placeholder="123"
                            className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs font-mono bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {paymentMethod === "bank" && (
                    <div className="space-y-3 p-3 bg-white border border-gray-200 rounded text-center">
                      <span className="text-[10px] font-bold text-gray-500 uppercase block mb-1">Choose Bank Provider</span>
                      <select className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500">
                        <option>Access Bank Nigeria</option>
                        <option>Guaranty Trust Bank (GTB)</option>
                        <option>Zenith Bank Plc</option>
                        <option>United Bank for Africa (UBA)</option>
                        <option>Kuda Microfinance Bank</option>
                      </select>
                      <p className="text-[9px] text-gray-400 mt-2">Authenticates safely utilizing a secure callback direct transfer.</p>
                    </div>
                  )}

                  {paymentMethod === "ussd" && (
                    <div className="space-y-3 p-3 bg-white border border-gray-200 rounded text-center">
                      <span className="text-[10px] font-bold text-gray-500 uppercase block mb-1">Choose USSD Code</span>
                      <div className="bg-gray-50 font-mono text-emerald-800 text-sm font-bold p-2 rounded">
                        *737*1*2*₦{plans[selectedPlan].priceNGN.toLocaleString()}#
                      </div>
                      <p className="text-[9px] text-gray-400">Dial this secure code from your linked SIM card to complete authentication.</p>
                    </div>
                  )}

                  {/* Submit pay */}
                  <div className="pt-4 border-t border-gray-200 space-y-2">
                    <button
                      onClick={handleSimulatePayment}
                      className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-2xs"
                    >
                      <span>Simulate Pay ₦{plans[selectedPlan].priceNGN.toLocaleString()}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setPaystackStage("select")}
                      className="w-full text-center text-[10px] text-gray-400 hover:text-gray-600 font-semibold"
                    >
                      Cancel Payment
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-center gap-1 text-[8px] text-gray-400 font-medium mt-4">
                  <Lock className="w-3 h-3 text-emerald-600" />
                  <span>Secured by Paystack PCI-DSS compliance.</span>
                </div>
              </motion.div>
            )}

            {/* STAGE 3: PROCESSING SPINNER */}
            {paystackStage === "processing" && (
              <motion.div
                key="processing"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="py-12 text-center space-y-4"
              >
                <Loader2 className="w-8 h-8 text-emerald-600 animate-spin mx-auto" />
                <div>
                  <h3 className="text-sm font-bold text-gray-800">Processing Paystack Checkout...</h3>
                  <p className="text-xs text-gray-400 mt-1">Contacting Central CBN Switch Engine to authorize funds release</p>
                </div>
              </motion.div>
            )}

            {/* STAGE 4: SUCCESS CONGRATULATIONS */}
            {paystackStage === "success" && (
              <motion.div
                key="success"
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                className="py-8 text-center space-y-4"
              >
                <div className="w-12 h-12 bg-emerald-100 text-emerald-700 rounded-full flex items-center justify-center mx-auto shadow-sm">
                  <ShieldCheck className="w-7 h-7 text-emerald-600" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-gray-900">Payment Successfully Confirmed!</h3>
                  <p className="text-xs text-emerald-700 font-medium mt-1">
                    Congratulations! Your workspace has been upgraded to <strong>{plans[selectedPlan].name}</strong>.
                  </p>
                  <p className="text-[10px] text-gray-400 mt-1">Your new storage ceiling of <strong>{plans[selectedPlan].storageGB}GB</strong> has been fully provisioned.</p>
                </div>
              </motion.div>
            )}

          </AnimatePresence>
        </div>

      </div>
    </div>
  );
}
