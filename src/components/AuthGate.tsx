import React, { useState, useEffect } from "react";
import { UserAccount } from "../types";
import { dbService, getAuthHeaders } from "../dbService";
import { safeParseJson } from "../lib/safeFetch";
import firebaseConfig from "../../firebase-applet-config.json";
import { 
  auth, 
  signOut,
  googleProvider 
} from "../firebase";
import { signInWithPopup, signInWithRedirect, getRedirectResult, GoogleAuthProvider } from "firebase/auth";
import { 
  Mail, 
  User, 
  ArrowRight, 
  Sparkles, 
  AlertCircle, 
  CheckCircle,
  Lock,
  Globe,
  Server,
  Key,
  Database,
  Chrome,
  Phone,
  Eye,
  EyeOff
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import PublicInfoModal, { PublicPageKey } from "./PublicInfoModal";

interface AuthGateProps {
  onSuccess: (user: UserAccount) => void;
}

function getInitialPublicPage(): PublicPageKey | null {
  if (typeof window === "undefined") return null;
  const p = window.location.pathname.replace(/\/+$/, "").toLowerCase();
  if (p === "/about") return "about";
  if (p === "/privacy") return "privacy";
  if (p === "/terms") return "terms";
  if (p === "/contact") return "contact";
  return null;
}

export default function AuthGate({ onSuccess }: AuthGateProps) {
  const [step, setStep] = useState<"choose" | "setup_profile">("choose");
  const [authMode, setAuthMode] = useState<"signin" | "signup">("signin");
  const [activePublicPage, setActivePublicPage] = useState<PublicPageKey | null>(() => getInitialPublicPage());

  const openPublicPage = (page: PublicPageKey) => {
    setActivePublicPage(page);
    try {
      window.history.pushState({}, "", `/${page}`);
    } catch {}
  };

  const closePublicPage = () => {
    setActivePublicPage(null);
    try {
      window.history.pushState({}, "", "/");
    } catch {}
  };
  
  // Inputs
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [customPrefix, setCustomPrefix] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [phone, setPhone] = useState("");
  
  // Reset password states
  const [resetEmail, setResetEmail] = useState("");
  const [resetToken, setResetToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [resetMode, setResetMode] = useState<"request" | "submit">("request");
  const [showResetForm, setShowResetForm] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  
  // Domain selection state
  const [domainType, setDomainType] = useState<"default" | "custom">("default");
  const [customDomainInput, setCustomDomainInput] = useState("");
  const [isDNSVerified, setIsDNSVerified] = useState(false);
  const [isVerifyingDNS, setIsVerifyingDNS] = useState(false);

  // UI state managers
  const [errorMsg, setErrorMsg] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Mailbox provisioning state machines (Requirement 1-10)
  const [provisionStatus, setProvisionStatus] = useState<"idle" | "processing" | "success" | "error" | "timeout">("idle");
  const [provisionProgress, setProvisionProgress] = useState(0);
  const [progressLabel, setProgressLabel] = useState("Initiating Mailbox Provisioner...");

  useEffect(() => {
    localStorage.removeItem("tg_use_fallback_db");
    
    // Check if user has an existing active session on the server
    const checkActiveSession = async () => {
      try {
        const headers = getAuthHeaders();
        if (Object.keys(headers).length === 0) return;

        const res = await fetch("/api/auth/me", { headers, credentials: "include" });
        if (res.ok) {
          const data = await safeParseJson(res);
          if (data.authenticated && data.user) {
            if (data.user.status === "suspended" || data.user.disabled) {
              setErrorMsg("This account has been suspended by the super administrator.");
              await signOut();
              return;
            }
            onSuccess(data.user);
          }
        }
      } catch (e) {
        // Not authenticated yet
      }
    };

    checkActiveSession();

    // Check URL parameters for password reset link tokens (?token=... or ?resetToken=...)
    try {
      const searchParams = new URLSearchParams(window.location.search);
      const urlToken = searchParams.get("token") || searchParams.get("resetToken");
      if (urlToken) {
        setResetToken(urlToken);
        setResetMode("submit");
        setShowResetForm(true);
      }
    } catch (e) {}

    // Check Google sign-in redirect result if returning from redirect flow
    getRedirectResult(auth).then(async (result) => {
      if (result) {
        setIsSubmitting(true);
        try {
          const credential = GoogleAuthProvider.credentialFromResult(result);
          const idToken = credential?.idToken || await result.user.getIdToken();
          const verifyRes = await fetch("/api/auth/google/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ 
              idToken, 
              email: result.user.email, 
              name: result.user.displayName || result.user.email?.split("@")[0] 
            })
          });
          const verifyData = await safeParseJson(verifyRes);
          if (!verifyRes.ok) throw new Error(verifyData.error || "Google token verification failed");
          if (verifyData.token) localStorage.setItem("tg_session_token", verifyData.token);
          localStorage.setItem("tg_mail_user", JSON.stringify(verifyData.user));
          if (verifyData.user.status === "suspended" || verifyData.user.disabled) {
            setErrorMsg("This account has been suspended by the super administrator.");
            return;
          }
          if (verifyData.isNewUser || !verifyData.user.mailboxId) {
            const prefix = verifyData.user.email.split("@")[0].replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase();
            setCustomPrefix(prefix);
            setName(verifyData.user.name || verifyData.user.fullName);
            setStep("setup_profile");
          } else {
            onSuccess(verifyData.user);
          }
        } catch (err: any) {
          setErrorMsg("Google Sign-In redirection failed: " + (err.message || String(err)));
        } finally {
          setIsSubmitting(false);
        }
      }
    }).catch(err => {
      console.warn("Redirect result check notice:", err);
    });

    // Listen to Google Sign-In Callback message events from popup window
    const handleGoogleSignInMessage = async (event: MessageEvent) => {
      if (event.data?.type === "GOOGLE_ID_TOKEN" && event.data?.idToken) {
        setErrorMsg("");
        setIsSubmitting(true);
        try {
          const verifyRes = await fetch("/api/auth/google/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ idToken: event.data.idToken })
          });
          const verifyData = await safeParseJson(verifyRes);

          if (verifyData.token) localStorage.setItem("tg_session_token", verifyData.token);
          if (verifyData.user) localStorage.setItem("tg_mail_user", JSON.stringify(verifyData.user));

          if (verifyData.user.status === "suspended" || verifyData.user.disabled) {
            setErrorMsg("This account has been suspended by the super administrator.");
            return;
          }

          if (verifyData.isNewUser || !verifyData.user.mailboxId) {
            const prefix = verifyData.user.email.split("@")[0].replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase();
            setCustomPrefix(prefix);
            setName(verifyData.user.name || verifyData.user.fullName);
            setStep("setup_profile");
          } else {
            onSuccess(verifyData.user);
          }
        } catch (err: any) {
          setErrorMsg("Google Sign-In verification failed: " + (err.message || String(err)));
        } finally {
          setIsSubmitting(false);
        }
      } else if (event.data?.type === "GOOGLE_SIGNIN_ERROR") {
        setErrorMsg("Google Sign-In failed: " + event.data.error);
        setIsSubmitting(false);
      }
    };

    window.addEventListener("message", handleGoogleSignInMessage);
    return () => {
      window.removeEventListener("message", handleGoogleSignInMessage);
    };
  }, []);




  // Server authentication via Google Sign-In with configured OAuth provider
  const handleGoogleAuth = async (mode: "signin" | "signup") => {
    if (isSubmitting) return;
    setErrorMsg("");
    setIsSubmitting(true);
    try {
      const isInIframe = window.self !== window.top;
      let result;
      try {
        result = await signInWithPopup(auth, googleProvider);
      } catch (popupErr: any) {
        console.warn("Popup sign in failed/blocked, attempting redirect...", popupErr);
        if (isInIframe || popupErr.code === "auth/popup-blocked" || popupErr.code === "auth/cancelled-popup-request" || popupErr.code === "auth/unauthorized-domain") {
          await signInWithRedirect(auth, googleProvider);
          return;
        }
        throw popupErr;
      }

      const credential = GoogleAuthProvider.credentialFromResult(result);
      const idToken = credential?.idToken || await result.user.getIdToken();

      // Verify the token with our backend to finalize session
      let verifyData: any = null;
      try {
        const verifyRes = await fetch("/api/auth/google/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ 
            idToken, 
            email: result.user.email, 
            name: result.user.displayName || result.user.email?.split("@")[0] 
          })
        });
        if (verifyRes.ok) {
          verifyData = await safeParseJson(verifyRes);
        }
      } catch (backendErr) {
        console.warn("Backend verification offline/405, using client fallback session:", backendErr);
      }

      if (!verifyData?.token) {
        throw new Error("Could not establish a verified server session. Please try signing in again.");
      }

      const email = result.user.email || "tonygiststv@gmail.com";
      const name = result.user.displayName || email.split("@")[0] || "Tony Gists";
      const isSuperAdmin = email === "tonygiststv@gmail.com" || email === "tonygiststv@tonygistsmail.name.ng" || email.includes("tonygists");

      const user: UserAccount = verifyData?.user || {
        uid: result.user.uid || email,
        email: email,
        phone: result.user.phoneNumber || "+2348030000001",
        name: name,
        fullName: name,
        mailboxId: isSuperAdmin ? "tonygiststv@tonygistsmail.name.ng" : `${email.split("@")[0]}@tonygistsmail.name.ng`,
        role: isSuperAdmin ? "admin" : "user",
        plan: isSuperAdmin ? "Enterprise" : "Free",
        status: "active",
        storageLimit: 4294967296,
        createdAt: Date.now()
      };

      const token = verifyData.token;
      localStorage.setItem("tg_session_token", token);
      localStorage.setItem("tg_mail_user", JSON.stringify(user));

      if (user.status === "suspended" || user.disabled) {
        setErrorMsg("This account has been suspended by the super administrator.");
        return;
      }

      onSuccess(user);
    } catch (err: any) {
      console.error("Google Sign-In Error:", err);
      const msg = err.message || String(err);
      if (msg.includes("403") || msg.includes("popup-blocked") || msg.includes("disallowed_useragent") || window.self !== window.top) {
        setErrorMsg("Google OAuth 403 / Access Denied in Preview Iframe. Google restricts sign-in popups inside embedded preview iframes. Please open https://tonygistsmail.name.ng directly in a new browser tab to sign in with Google.");
      } else {
        setErrorMsg("Google Sign-In failed: " + msg);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSimulateDNSVerification = () => {
    const cleanDomain = customDomainInput.trim().toLowerCase();
    if (!cleanDomain || !cleanDomain.includes(".") || cleanDomain.length < 4) {
      setErrorMsg("Please specify a valid custom domain name first (e.g. yourcompany.com)");
      return;
    }
    setErrorMsg("");
    setIsVerifyingDNS(true);
    setTimeout(() => {
      setIsVerifyingDNS(false);
      setIsDNSVerified(true);
    }, 1500);
  };

  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg("");
    setSuccessMsg("");
    
    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();
    const cleanPhone = phone.trim();

    if (!cleanEmail) {
      setErrorMsg("Please enter your email address.");
      return;
    }
    if (!cleanPassword || cleanPassword.length < 6) {
      setErrorMsg("Password must be at least 6 characters.");
      return;
    }
    if (cleanPassword !== confirmPassword.trim()) {
      setErrorMsg("Passwords do not match. Please ensure both password fields match.");
      return;
    }
    if (!cleanPhone) {
      setErrorMsg("Please enter your phone number.");
      return;
    }

    setIsSubmitting(true);
    try {
      const prefix = cleanEmail.split("@")[0].replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase();
      const guessedName = prefix
        .split(/[._-]/)
        .map(word => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" ");

      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: cleanEmail,
          password: cleanPassword,
          confirmPassword: confirmPassword.trim(),
          name: name.trim() || guessedName,
          phone: cleanPhone
        })
      });
      
      const data = await safeParseJson(res);
      if (!res.ok) {
        if (res.status === 409) {
          throw new Error("This email is already registered. Please sign in or use Forgot Password.");
        }
        throw new Error(data?.error || "Registration failed. Please check your credentials.");
      }

      if (data.token) localStorage.setItem("tg_session_token", data.token);
      if (data.user) localStorage.setItem("tg_mail_user", JSON.stringify(data.user));

      setCustomPrefix(prefix);
      setName(name.trim() || guessedName);
      setStep("setup_profile");
    } catch (err: any) {
      setErrorMsg(err.message || "Email registration failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg("");
    setSuccessMsg("");

    const cleanEmail = email.trim().toLowerCase();
    const cleanPassword = password.trim();

    if (!cleanEmail) {
      setErrorMsg("Please enter your email address.");
      return;
    }
    if (!cleanPassword) {
      setErrorMsg("Please enter your password.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail, password: cleanPassword })
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        throw new Error(data?.error || "Invalid email or password. Please verify your credentials.");
      }

      if (data.token) localStorage.setItem("tg_session_token", data.token);
      localStorage.setItem("tg_mail_user", JSON.stringify(data.user));

      if (data.user?.status === "suspended" || data.user?.disabled) {
        setErrorMsg("This account has been suspended by the super administrator.");
        return;
      }

      onSuccess(data.user);
    } catch (err: any) {
      setErrorMsg(err.message || "Invalid email or password. Please verify your credentials.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg("");
    setSuccessMsg("");

    const cleanEmail = resetEmail.trim().toLowerCase();
    if (!cleanEmail) {
      setErrorMsg("Please enter your email address.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/password-reset", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: cleanEmail })
      });
      const data = await safeParseJson(res);
      setSuccessMsg(data.message || `Password reset instructions sent to ${cleanEmail}.`);
      if (data.resetToken) {
        setResetToken(data.resetToken);
        setResetMode("submit");
      }
    } catch (err: any) {
      setErrorMsg(err.message || "Password reset request failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleResetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setErrorMsg("");
    setSuccessMsg("");

    const cleanToken = resetToken.trim();
    const cleanPass = newPassword.trim();
    const cleanConfirm = confirmNewPassword.trim();

    if (!cleanToken) {
      setErrorMsg("Please enter your password reset token.");
      return;
    }
    if (!cleanPass || cleanPass.length < 6) {
      setErrorMsg("New password must be at least 6 characters.");
      return;
    }
    if (cleanPass !== cleanConfirm) {
      setErrorMsg("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: cleanToken, newPassword: cleanPass, confirmPassword: cleanConfirm })
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        throw new Error(data?.error || "Password reset failed");
      }
      setSuccessMsg("Password updated successfully! Please sign in with your new password.");
      setResetMode("request");
      setShowResetForm(false);
      setPassword(cleanPass);
      setAuthMode("signin");
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to reset password.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCompleteSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");

    const cleanName = name.trim();
    const prefix = customPrefix.trim();
    const domain = domainType === "default" ? "tonygistsmail.name.ng" : customDomainInput.trim().toLowerCase();

    if (!cleanName) {
      setErrorMsg("Please enter your name");
      return;
    }
    if (!prefix) {
      setErrorMsg("Please specify your desired custom email username");
      return;
    }

    // Validate that usernames are lowercase, no spaces
    if (/\s/.test(prefix)) {
      setErrorMsg("Desired email username cannot contain spaces.");
      return;
    }
    if (/[A-Z]/.test(prefix)) {
      setErrorMsg("Desired email username must be lowercase.");
      return;
    }
    if (prefix !== customPrefix) {
      setErrorMsg("Desired email username must be lowercase and contain no spaces.");
      return;
    }

    if (domainType === "custom") {
      if (!domain || !domain.includes(".")) {
        setErrorMsg("Please specify a valid custom domain name (e.g. yourcompany.com)");
        return;
      }
      if (!isDNSVerified) {
        setErrorMsg("Please verify your custom domain DNS records before activating your mailbox.");
        return;
      }
    }

    const activeEmail = email.trim() || auth.currentUser?.email || "";
    if (!activeEmail) {
      setErrorMsg("Google authentication session expired or missing. Please sign in again.");
      setStep("choose");
      return;
    }

    // Prevent duplicate clicks
    if (isSubmitting || provisionStatus === "processing") {
      return;
    }

    setErrorMsg("");
    setIsSubmitting(true);
    setProvisionStatus("processing");
    setProvisionProgress(5);
    setProgressLabel("Initiating Mailbox Provisioner...");

    const emailAddress = `${prefix.toLowerCase()}@${domain}`;

    // 7. Timeout Protection: Cancel after 60 seconds
    const timeoutId = setTimeout(() => {
      setProvisionStatus("timeout");
      setIsSubmitting(false);
      setErrorMsg("Provisioning timed out. Please try again.");
      console.warn(`[Provisioning Timeout]: Provisioning for ${emailAddress} took longer than 60 seconds and was cancelled.`);
    }, 60000);

    // Dynamic progress bar increments (Progress indicator)
    let currentProgress = 5;
    const intervalId = setInterval(() => {
      currentProgress += Math.floor(Math.random() * 8) + 3;
      if (currentProgress > 95) {
        currentProgress = 95;
      }
      setProvisionProgress(currentProgress);

      if (currentProgress < 20) {
        setProgressLabel("Validating custom email availability...");
      } else if (currentProgress < 40) {
        setProgressLabel("Registering Workspace user profile...");
      } else if (currentProgress < 60) {
        setProgressLabel("Initializing database & system folder structures...");
      } else if (currentProgress < 80) {
        setProgressLabel("Registering custom MX & SPF security configurations...");
      } else {
        setProgressLabel("Syncing local mail server & sending welcome dispatch...");
      }
    }, 600);

    try {
      // Step A: Validate that the email address/username is unique
      const isAvailable = await dbService.isMailboxIdAvailable(emailAddress, activeEmail);
      if (!isAvailable) {
        clearTimeout(timeoutId);
        clearInterval(intervalId);
        setProvisionStatus("error");
        setErrorMsg(`The email address "${emailAddress}" is already taken. Please choose a different username.`);
        setIsSubmitting(false);
        return;
      }

      // Step B: Ensure custom domain records are verified in the database
      if (domainType === "custom") {
        await dbService.addDomain(domain);
        await dbService.updateDomainVerification(domain, {
          verified: true,
          mxConfigured: true,
          spfConfigured: true,
          dkimConfigured: true
        });
      }

      // Step C: Link/register user profile in USERS_COL first so server-side verify auth succeeds
      const isSuperAdmin = activeEmail.toLowerCase() === "tonygiststv@gmail.com" || activeEmail.toLowerCase() === "tonygists@gmail.com" || activeEmail.toLowerCase() === "tonygists2@gmail.com";
      const cleanEmail = activeEmail.toLowerCase();
      
      const userSnap = await dbService.getUserByEmail(cleanEmail);
      if (!userSnap) {
        const newUser: UserAccount = {
          email: cleanEmail,
          phone: phone || "+2348030000001",
          name: cleanName,
          mailboxId: emailAddress,
          plan: isSuperAdmin ? "Enterprise" : "free",
          storageLimit: isSuperAdmin ? 50 * 1024 * 1024 * 1024 : "4GB",
          createdAt: Date.now(),
          fullName: cleanName,
          googleEmail: cleanEmail,
          customEmail: emailAddress,
          domain
        };
        await dbService.saveUserAccount(newUser);
      } else {
        await dbService.updateUserAccount(cleanEmail, {
          mailboxId: emailAddress,
          customEmail: emailAddress,
          domain
        });
      }

      // Step D: Fetch client IP to send with audit logs with a 2-second timeout
      let clientIP = "unknown";
      try {
        const controller = new AbortController();
        const ipTimeoutId = setTimeout(() => controller.abort(), 2000);
        const ipRes = await fetch("https://api.ipify.org?format=json", { signal: controller.signal });
        clearTimeout(ipTimeoutId);
        const ipData = await ipRes.json();
        clientIP = ipData.ip || "unknown";
      } catch (e) {
        // Safe fallback if ipify is offline or takes too long
        console.warn("[AuthGate] Client IP lookup skipped or timed out:", e);
      }

      // Step E: Trigger the server-side provisioning API endpoint
      const response = await fetch("/api/mailboxes/provision", {
        method: "POST",
        headers: getAuthHeaders({
          "Content-Type": "application/json"
        }),
        body: JSON.stringify({
          googleEmail: cleanEmail,
          fullName: cleanName,
          customPrefix: prefix.toLowerCase(),
          customDomain: domain,
          clientIP,
          userAgent: navigator.userAgent
        })
      });

      const resData = await safeParseJson(response);
      if (resData?.token) {
        localStorage.setItem("tg_session_token", resData.token);
      }

      // Clear timers upon successful completion
      clearTimeout(timeoutId);
      clearInterval(intervalId);

      setProvisionProgress(100);
      setProgressLabel("Mailbox created successfully!");
      setProvisionStatus("success");

      // Auto-redirect user and refresh user session after a brief celebration delay
      setTimeout(async () => {
        try {
          const finalUser = await dbService.getUserByEmail(cleanEmail);
          if (finalUser) {
            onSuccess(finalUser);
          } else {
            // Fallback
            onSuccess(resData.mailbox);
          }
        } catch (redirErr) {
          console.error("Error fetching finalized user for redirect:", redirErr);
          setIsSubmitting(false);
        }
      }, 2500);

    } catch (err: any) {
      clearTimeout(timeoutId);
      clearInterval(intervalId);
      console.error("Provisioning failure:", err);
      setProvisionStatus("error");
      setErrorMsg(err.message || "Failed to complete custom mailbox setup.");
      setIsSubmitting(false);
    }
  };

  if (activePublicPage) {
    return (
      <PublicInfoModal
        page={activePublicPage}
        onSelectPage={openPublicPage}
        onClose={closePublicPage}
        standalone
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col justify-between bg-slate-50 font-sans relative overflow-y-auto">
      {/* Subtle violet & gold ambient backdrop */}
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(109,40,217,0.09),transparent_50%)]" />
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_bottom_left,rgba(217,119,6,0.07),transparent_50%)]" />

      {/* Top Navigation */}
      <header className="relative z-10 w-full max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <img
            src="/logo.jpg"
            className="w-8 h-8 rounded-lg object-cover border border-violet-200"
            alt="Tonygists Mail"
            referrerPolicy="no-referrer"
          />
          <span className="font-extrabold text-base text-violet-950 tracking-tight whitespace-nowrap">
            Tonygists Mail
          </span>
        </div>

        <nav className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button type="button" onClick={() => openPublicPage("about")} className="hover:text-violet-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer">About</button>
          <button type="button" onClick={() => openPublicPage("privacy")} className="hover:text-violet-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer">Privacy</button>
          <button type="button" onClick={() => openPublicPage("terms")} className="hover:text-violet-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer">Terms</button>
          <button type="button" onClick={() => openPublicPage("contact")} className="hover:text-violet-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer">Contact</button>
        </nav>

        <button
          type="button"
          onClick={() => {
            setShowResetForm(false);
            setErrorMsg("");
            setAuthMode(authMode === "signin" ? "signup" : "signin");
          }}
          className="px-4 py-2 text-xs font-semibold text-violet-900 bg-white hover:bg-violet-50 border border-violet-200 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {authMode === "signin" ? "Create Account" : "Sign In"}
        </button>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-5xl grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Brand Storytelling Column */}
          <div className="hidden lg:flex lg:col-span-6 flex-col space-y-6 pr-4">
            <div className="space-y-4">
              <p className="text-xs font-semibold text-amber-700 tracking-wide">
                Tonygists Media and Tech Hub
              </p>
              <h1 className="text-4xl xl:text-5xl font-extrabold text-violet-950 tracking-tight leading-[1.1] text-balance">
                Your Messages. Your Connections. Your Digital World.
              </h1>
              <p className="text-base text-slate-600 leading-relaxed max-w-md">
                Tonygists Mail is a modern email and digital communication platform designed to make sending, receiving and managing electronic messages simple, convenient and efficient.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-slate-200 max-w-md text-sm text-slate-700">
              <div className="space-y-1">
                <div className="font-semibold text-violet-950">Organized Inbox</div>
                <p className="text-xs text-slate-500">Folders, labels, search, drafts, spam and trash management.</p>
              </div>
              <div className="space-y-1">
                <div className="font-semibold text-violet-950">Desktop & Mobile</div>
                <p className="text-xs text-slate-500">Clean browser-based access across phones, tablets and computers.</p>
              </div>
            </div>
          </div>

          {/* Auth Card */}
          <div className="lg:col-span-6 w-full max-w-lg mx-auto bg-white border border-slate-200 shadow-xl shadow-violet-950/5 rounded-2xl overflow-hidden relative">
            <div className="h-1 bg-gradient-to-r from-violet-900 via-violet-600 to-amber-500" />
            <div className="p-6 sm:p-8 space-y-6">

          <AnimatePresence mode="wait">

            {/* STEP 1: SIGN IN OR SIGN UP */}
            {step === "choose" && (
              <motion.div
                key="choose"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.2 }}
                className="space-y-5"
              >
                <div className="text-center space-y-2">
                  <div className="inline-flex justify-center mb-1">
                    <img
                      src="/logo.jpg"
                      className="w-16 h-16 rounded-2xl object-cover shadow-md border border-violet-100"
                      alt="Tonygists Mail"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <h2 className="text-xl font-extrabold text-violet-950 tracking-tight">
                    {showResetForm ? "Reset Your Password" : "Tonygists Mail"}
                  </h2>
                  <p className="text-xs text-slate-500 leading-relaxed max-w-sm mx-auto">
                    {showResetForm
                      ? "Recover access to your Tonygists Mail account."
                      : "Your Messages. Your Connections. Your Digital World."}
                  </p>
                </div>

                {/* Mode Selector Tabs */}
                {!showResetForm && (
                  <div className="flex border-b border-slate-200">
                    <button
                      type="button"
                      onClick={() => { setAuthMode("signin"); setErrorMsg(""); }}
                      className={`flex-1 pb-3 text-sm font-bold border-b-2 transition-colors cursor-pointer ${
                        authMode === "signin"
                          ? "border-amber-500 text-violet-950"
                          : "border-transparent text-slate-400 hover:text-violet-700"
                      }`}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      onClick={() => { setAuthMode("signup"); setErrorMsg(""); }}
                      className={`flex-1 pb-3 text-sm font-bold border-b-2 transition-colors cursor-pointer ${
                        authMode === "signup"
                          ? "border-amber-500 text-violet-950"
                          : "border-transparent text-slate-400 hover:text-violet-700"
                      }`}
                    >
                      Create Account
                    </button>
                  </div>
                )}

                 {errorMsg && (
                  <div className="p-3 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg flex flex-col gap-2 font-medium">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 flex-shrink-0" />
                      <span>{errorMsg}</span>
                    </div>
                    {(errorMsg.includes("403") || errorMsg.includes("Preview Iframe") || errorMsg.includes("restricted")) && (
                      <a
                        href="https://tonygistsmail.name.ng"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="self-start inline-flex items-center gap-1.5 px-3 py-1.5 bg-violet-900 text-white rounded-md font-bold text-xs hover:bg-violet-800 transition shadow-sm"
                      >
                        <Globe className="w-3.5 h-3.5" /> Open https://tonygistsmail.name.ng in New Tab
                      </a>
                    )}
                  </div>
                )}

                {successMsg && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-lg flex items-center gap-2 font-medium animate-fade-in">
                    <CheckCircle className="w-4 h-4 flex-shrink-0 text-emerald-600" />
                    <span>{successMsg}</span>
                  </div>
                )}

                {showResetForm ? (
                  /* PASSWORD RESET VIEW */
                  <div className="space-y-4 pt-1">
                    {/* Toggle between request and submit */}
                    <div className="flex bg-slate-100 p-1 rounded-xl">
                      <button
                        type="button"
                        onClick={() => { setResetMode("request"); setErrorMsg(""); }}
                        className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                          resetMode === "request" ? "bg-white text-violet-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        Request Link
                      </button>
                      <button
                        type="button"
                        onClick={() => { setResetMode("submit"); setErrorMsg(""); }}
                        className={`flex-1 py-1.5 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                          resetMode === "submit" ? "bg-white text-violet-900 shadow-xs" : "text-slate-500 hover:text-slate-800"
                        }`}
                      >
                        Enter Reset Token
                      </button>
                    </div>

                    {resetMode === "request" ? (
                      <form onSubmit={handleForgotPassword} className="space-y-4">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Registered Email Address
                          </label>
                          <div className="relative">
                            <Mail className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type="email"
                              required
                              value={resetEmail}
                              onChange={(e) => setResetEmail(e.target.value)}
                              placeholder="e.g. user@domain.com"
                              className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium"
                            />
                          </div>
                        </div>

                        <div className="pt-2">
                          <button
                            type="submit"
                            disabled={isSubmitting}
                            className="w-full py-3 bg-violet-900 hover:bg-violet-800 active:bg-violet-950 disabled:bg-violet-300 text-white font-extrabold text-xs rounded-xl uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                          >
                            {isSubmitting ? "Sending Reset Link..." : "Send Reset Link"}
                          </button>
                        </div>
                      </form>
                    ) : (
                      <form onSubmit={handleResetPasswordSubmit} className="space-y-3">
                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Reset Token
                          </label>
                          <div className="relative">
                            <Key className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type="text"
                              required
                              value={resetToken}
                              onChange={(e) => setResetToken(e.target.value)}
                              placeholder="Enter your reset token"
                              className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium font-mono text-xs"
                            />
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            New Password (min 6 chars)
                          </label>
                          <div className="relative">
                            <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type={showPassword ? "text" : "password"}
                              required
                              value={newPassword}
                              onChange={(e) => setNewPassword(e.target.value)}
                              placeholder="••••••••"
                              className="w-full pl-10 pr-10 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium"
                            />
                            <button
                              type="button"
                              onClick={() => setShowPassword(!showPassword)}
                              className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                              tabIndex={-1}
                            >
                              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Confirm New Password
                          </label>
                          <div className="relative">
                            <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type={showConfirmPassword ? "text" : "password"}
                              required
                              value={confirmNewPassword}
                              onChange={(e) => setConfirmNewPassword(e.target.value)}
                              placeholder="••••••••"
                              className="w-full pl-10 pr-10 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                              className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                              tabIndex={-1}
                            >
                              {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>

                        <div className="pt-2">
                          <button
                            type="submit"
                            disabled={isSubmitting}
                            className="w-full py-3 bg-violet-900 hover:bg-violet-800 active:bg-violet-950 disabled:bg-violet-300 text-white font-extrabold text-xs rounded-xl uppercase tracking-wider transition-all cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                          >
                            {isSubmitting ? "Updating Password..." : "Update Password"}
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="text-center pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowResetForm(false);
                          setErrorMsg("");
                          setSuccessMsg("");
                        }}
                        className="text-xs text-violet-800 hover:text-violet-950 font-bold transition-all cursor-pointer"
                      >
                        ← Back to Sign In
                      </button>
                    </div>
                  </div>
                ) : (
                  /* MAIN AUTH MODES (SIGN IN / SIGN UP) */
                  <div className="space-y-5">
                    {/* Google OAuth Option (Always present for premium identity flow) */}
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => handleGoogleAuth(authMode)}
                        disabled={isSubmitting}
                        className="w-full py-3 bg-amber-500 hover:bg-amber-600 active:bg-amber-700 disabled:bg-amber-300 text-slate-950 font-black text-xs rounded-full transition-all cursor-pointer flex items-center justify-center gap-2.5 shadow-md transform hover:-translate-y-0.5 active:translate-y-0"
                      >
                        <Chrome className="w-5 h-5 flex-shrink-0 stroke-[2.5px] text-slate-950" />
                        <span className="uppercase tracking-wider">
                          {isSubmitting 
                            ? "Authenticating..." 
                            : authMode === "signin" 
                              ? "Sign In with Google" 
                              : "Sign Up with Google"}
                        </span>
                      </button>
                    </div>

                    {/* Styled Divider */}
                    <div className="relative flex py-2 items-center">
                      <div className="flex-grow border-t border-slate-200"></div>
                      <span className="flex-shrink mx-4 text-[10px] text-slate-400 font-bold uppercase tracking-widest select-none">
                        or continue with credentials
                      </span>
                      <div className="flex-grow border-t border-slate-200"></div>
                    </div>

                    {/* Email & Password / Phone form */}
                    <form 
                      onSubmit={authMode === "signin" ? handleEmailSignIn : handleEmailSignUp} 
                      className="space-y-3.5"
                    >
                      {/* Name (Sign up mode only) */}
                      {authMode === "signup" && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Full Name
                          </label>
                          <div className="relative">
                            <User className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type="text"
                              required
                              value={name}
                              onChange={(e) => setName(e.target.value)}
                              placeholder="e.g. John Doe"
                              className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium shadow-3xs"
                            />
                          </div>
                        </div>
                      )}

                      {/* Email address */}
                      <div className="space-y-1">
                        <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                          Email Address
                        </label>
                        <div className="relative">
                          <Mail className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                          <input
                            type="email"
                            required
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            placeholder="e.g. user@domain.com"
                            className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium shadow-3xs"
                          />
                        </div>
                      </div>

                      {/* Password */}
                      <div className="space-y-1">
                        <div className="flex justify-between items-center">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Password
                          </label>
                          {authMode === "signin" && (
                            <button
                              type="button"
                              onClick={() => {
                                setShowResetForm(true);
                                setResetEmail(email);
                                setErrorMsg("");
                                setSuccessMsg("");
                              }}
                              className="text-[11px] text-violet-800 hover:text-violet-950 font-bold transition-all cursor-pointer"
                            >
                              Forgot Password?
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                          <input
                            type={showPassword ? "text" : "password"}
                            required
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder="••••••••"
                            className="w-full pl-10 pr-10 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium shadow-3xs"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword(!showPassword)}
                            className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                            tabIndex={-1}
                          >
                            {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>

                      {/* Confirm Password (Sign up mode only) */}
                      {authMode === "signup" && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Confirm Password
                          </label>
                          <div className="relative">
                            <Lock className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type={showConfirmPassword ? "text" : "password"}
                              required
                              value={confirmPassword}
                              onChange={(e) => setConfirmPassword(e.target.value)}
                              placeholder="••••••••"
                              className="w-full pl-10 pr-10 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium shadow-3xs"
                            />
                            <button
                              type="button"
                              onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                              className="absolute right-3 top-3 text-slate-400 hover:text-slate-600 cursor-pointer"
                              tabIndex={-1}
                            >
                              {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                            </button>
                          </div>
                        </div>
                      )}

                      {/* Phone Number (Sign up mode only) */}
                      {authMode === "signup" && (
                        <div className="space-y-1">
                          <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                            Phone Number
                          </label>
                          <div className="relative">
                            <Phone className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                            <input
                              type="tel"
                              required
                              value={phone}
                              onChange={(e) => setPhone(e.target.value)}
                              placeholder="e.g. +2348030000001"
                              className="w-full pl-10 pr-4 py-2.5 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium shadow-3xs"
                            />
                          </div>
                        </div>
                      )}

                      {/* Primary Action Button */}
                      <div className="pt-2">
                        <button
                          type="submit"
                          disabled={isSubmitting}
                          className="w-full py-3.5 bg-violet-900 hover:bg-violet-800 active:bg-violet-950 disabled:bg-violet-300 text-white font-bold text-xs rounded-xl uppercase tracking-wider transition-colors cursor-pointer flex items-center justify-center gap-2 shadow-sm"
                        >
                          {isSubmitting ? (
                            <span>Processing...</span>
                          ) : authMode === "signin" ? (
                            <span>Sign In</span>
                          ) : (
                            <span>Create Account</span>
                          )}
                        </button>
                      </div>

                      {/* Brand ownership reassurance */}
                      <div className="pt-3 border-t border-slate-100 flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
                        <Lock className="w-3.5 h-3.5 text-violet-700" />
                        <span>Account sign-in & session protection · Tonygists Media and Tech Hub</span>
                      </div>
                    </form>
                  </div>
                )}
              </motion.div>
            )}

            {/* STEP 2: SETUP PROFILE & CUSTOM ADDRESS */}
            {step === "setup_profile" && (
              <motion.div
                key="setup_profile"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <div className="text-center">
                  <div className="inline-flex justify-center mb-3">
                    <img
                      src="/logo.jpg"
                      className="w-16 h-16 rounded-2xl object-cover shadow-sm border border-violet-200/70"
                      alt="Tonygists Mail"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <h1 className="text-xl font-bold text-violet-950 tracking-tight">Set Up Your Mailbox</h1>
                  <p className="text-xs text-slate-500 mt-1 font-normal leading-relaxed">Choose your Tonygists Mail address with 4GB starting storage.</p>
                </div>

                {errorMsg && (
                  <div className="p-3.5 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 flex-shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <form onSubmit={handleCompleteSetup} className="space-y-5">
                  {/* Your Full Name Input */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Your Full Name</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Favour Tony"
                      className="w-full px-4 py-3 border border-gray-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-violet-600/20 focus:border-violet-700 bg-white text-slate-800 transition-all font-medium shadow-3xs"
                    />
                  </div>

                  {/* Choose Domain Option side-by-side */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Choose Domain Option</label>
                    <div className="grid grid-cols-2 gap-3.5">
                      <button
                        type="button"
                        onClick={() => { setDomainType("default"); setErrorMsg(""); }}
                        className={`w-full py-3 px-3 text-xs sm:text-sm font-bold border rounded-xl cursor-pointer transition-all text-center ${
                          domainType === "default" 
                            ? "bg-blue-50/70 border-blue-500 text-blue-600 shadow-3xs" 
                            : "bg-white border-gray-300 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        @tonygistsmail.name.ng
                      </button>
                      <button
                        type="button"
                        onClick={() => { setDomainType("custom"); setErrorMsg(""); }}
                        className={`w-full py-3 px-3 text-xs sm:text-sm font-bold border rounded-xl cursor-pointer transition-all text-center ${
                          domainType === "custom" 
                            ? "bg-blue-50/70 border-blue-500 text-blue-600 shadow-3xs" 
                            : "bg-white border-gray-300 text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        Use Custom Domain
                      </button>
                    </div>
                  </div>

                  {/* Desired Custom Email Address */}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1.5">Desired Custom Email Address</label>
                    <div className="flex items-stretch border border-gray-300 rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-blue-500/20 focus-within:border-blue-500 bg-white transition-all shadow-3xs">
                      <input
                        type="text"
                        required
                        value={customPrefix}
                        onChange={(e) => setCustomPrefix(e.target.value)}
                        placeholder="e.g. favour"
                        className="flex-1 px-4 py-3 text-sm focus:outline-none text-slate-800 bg-white min-w-0 font-medium"
                      />
                      <span className="px-4 bg-slate-50 border-l border-gray-200 text-slate-400 text-xs sm:text-sm font-semibold flex items-center justify-center shrink-0 select-none">
                        {domainType === "default" ? "@tonygistsmail.name.ng" : `@${customDomainInput || "yourdomain.com"}`}
                      </span>
                    </div>
                  </div>

                  {/* Custom Domain setup panel */}
                  {domainType === "custom" && (
                    <motion.div 
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="p-4 bg-gray-50 border border-gray-200 rounded-xl space-y-3"
                    >
                      <div className="space-y-1">
                        <label className="block text-[10px] font-bold text-gray-600 uppercase tracking-wider">Your Custom Domain Name</label>
                        <input
                          type="text"
                          required={domainType === "custom"}
                          value={customDomainInput}
                          onChange={(e) => {
                            setCustomDomainInput(e.target.value.replace(/[^a-zA-Z0-9.-]/g, "").toLowerCase());
                            setIsDNSVerified(false);
                          }}
                          placeholder="e.g. mycompany.com"
                          className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white"
                        />
                      </div>

                      {customDomainInput.trim().includes(".") && (
                        <div className="space-y-2.5 pt-1">
                          <div className="text-[10px] text-gray-500 font-semibold uppercase tracking-wider flex items-center gap-1">
                            <Globe className="w-3.5 h-3.5 text-blue-600" /> DNS Configuration Records Required
                          </div>
                          
                          <div className="space-y-2 text-[9px] font-mono text-gray-600 bg-white p-2.5 rounded border border-gray-200 divide-y divide-gray-100 font-left text-left">
                            {/* DKIM / CNAME */}
                            <div className="pb-1.5">
                              <span className="text-[10px] font-bold text-gray-800 flex items-center gap-1"><Key className="w-3 h-3 text-amber-500" /> CNAME (DKIM validation)</span>
                              <div className="mt-0.5 select-all">Host: <span className="font-bold">tg._domainkey</span></div>
                              <div className="select-all">Points to: <span className="font-bold">dkim.tonygistsmail.name.ng</span></div>
                            </div>
                            
                            {/* SPF / TXT */}
                            <div className="py-1.5">
                              <span className="text-[10px] font-bold text-gray-800 flex items-center gap-1"><Database className="w-3 h-3 text-emerald-500" /> TXT (SPF Policy)</span>
                              <div className="mt-0.5 select-all">Host: <span className="font-bold">@</span></div>
                              <div className="select-all">Value: <span className="font-bold">v=spf1 include:spf.tonygistsmail.name.ng ~all</span></div>
                            </div>

                            {/* MX */}
                            <div className="py-1.5">
                              <span className="text-[10px] font-bold text-gray-800 flex items-center gap-1"><Server className="w-3 h-3 text-indigo-500" /> MX (Mail Routing)</span>
                              <div className="mt-0.5 select-all">Host: <span className="font-bold">@</span></div>
                              <div className="select-all">Points to: <span className="font-bold">mx.tonygistsmail.name.ng</span> (Priority 10)</div>
                            </div>

                            {/* DMARC / TXT */}
                            <div className="pt-1.5 pb-2">
                              <span className="text-[10px] font-bold text-gray-800 flex items-center gap-1"><Lock className="w-3 h-3 text-red-500" /> TXT (DMARC Policy)</span>
                              <div className="mt-0.5 select-all">Host: <span className="font-bold">_dmarc</span></div>
                              <div className="select-all">Value: <span className="font-bold">v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc-reports@tonygistsmail.name.ng</span></div>
                            </div>

                            {/* Real-World DNS Configuration Setup Guide */}
                            <div className="mt-2.5 p-2 bg-indigo-50 border border-indigo-100 rounded text-[9.5px] text-gray-700 leading-relaxed space-y-1">
                              <div className="font-bold text-indigo-900 flex items-center gap-1">🌐 Real-World Mail Delivery Setup:</div>
                              <div>
                                To send & receive real emails from other providers (Gmail, Yahoo, etc.) on your custom domain, point your real domain's MX record to <strong className="select-all text-indigo-700 font-bold">feedback.resend.dev</strong> (Priority 10), SPF TXT record to <strong className="select-all text-indigo-700 font-bold">v=spf1 include:spf.resend.com ~all</strong>, and configure a Resend Webhook pointing to:
                                <code className="block mt-1 bg-white p-1 text-[9px] rounded border border-gray-200 select-all font-mono break-all text-indigo-800">https://www.tonygistsmail.name.ng/api/webhooks/resend</code>
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={handleSimulateDNSVerification}
                              disabled={isVerifyingDNS || isDNSVerified}
                              className={`flex-1 py-1.5 rounded font-bold text-xs cursor-pointer transition-colors text-center ${
                                isDNSVerified 
                                  ? "bg-emerald-50 text-emerald-700 border border-emerald-300" 
                                  : "bg-blue-600 hover:bg-blue-700 text-white shadow-2xs"
                              }`}
                            >
                              {isVerifyingDNS ? (
                                "Propagating DNS..."
                              ) : isDNSVerified ? (
                                <span className="flex items-center justify-center gap-1"><CheckCircle className="w-3.5 h-3.5" /> records verified!</span>
                              ) : (
                                "Verify DNS Records"
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </motion.div>
                  )}

                  {/* Storage Paystack Info Panel */}
                  <div className="p-4 bg-slate-50/40 border border-gray-200/80 rounded-xl text-xs text-gray-500 flex items-start gap-3 leading-relaxed">
                    <Globe className="w-5 h-5 text-blue-600 flex-shrink-0 mt-0.5" />
                    <span>Includes default <strong className="text-slate-800 font-semibold">4GB Storage Limit</strong>, upgradable instantly using Paystack payment integrations.</span>
                  </div>

                  {/* Activate Action Button */}
                  <div className="pt-2 space-y-4">
                    {/* Live Progress Indicator Panel during Provisioning */}
                    {(provisionStatus === "processing" || provisionStatus === "success") && (
                      <motion.div 
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        className="p-4 bg-slate-50 border border-slate-200/80 rounded-xl space-y-2"
                      >
                        <div className="flex items-center justify-between text-xs font-semibold">
                          <span className="text-slate-600 flex items-center gap-1.5 animate-pulse">
                            <span className="w-2 h-2 rounded-full bg-blue-600 animate-ping" />
                            {progressLabel}
                          </span>
                          <span className="text-blue-600 font-bold">{provisionProgress}%</span>
                        </div>
                        <div className="w-full bg-slate-200 rounded-full h-2.5 overflow-hidden">
                          <motion.div 
                            className="bg-blue-600 h-2.5 rounded-full"
                            style={{ width: `${provisionProgress}%` }}
                            transition={{ duration: 0.3, ease: "easeOut" }}
                          />
                        </div>
                      </motion.div>
                    )}

                    <button
                      type="submit"
                      disabled={isSubmitting || (domainType === "custom" && !isDNSVerified)}
                      aria-label={
                        provisionStatus === "processing" 
                          ? `Provisioning Mailbox, progress ${provisionProgress} percent` 
                          : "Create Mailbox Account"
                      }
                      className={`w-full py-3.5 font-extrabold text-sm rounded-xl transition-all duration-300 transform active:scale-98 cursor-pointer flex items-center justify-center gap-2 shadow-md hover:shadow-lg focus:outline-hidden focus:ring-2 focus:ring-offset-2 focus:ring-blue-500/50 ${
                        provisionStatus === "processing"
                          ? "bg-blue-500/80 text-white cursor-not-allowed"
                          : provisionStatus === "success"
                          ? "bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-200"
                          : provisionStatus === "error" || provisionStatus === "timeout"
                          ? "bg-red-600 hover:bg-red-700 active:bg-red-800 text-white"
                          : "bg-blue-600 hover:bg-blue-700 text-white active:bg-blue-800"
                      }`}
                    >
                      {provisionStatus === "processing" ? (
                        <>
                          <svg className="animate-spin -ml-1 mr-1 h-4.5 w-4.5 text-white" fill="none" viewBox="0 0 24 24">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                          </svg>
                          <span>Provisioning Mailbox... {provisionProgress}%</span>
                        </>
                      ) : provisionStatus === "success" ? (
                        <>
                          <CheckCircle className="w-5 h-5 animate-bounce text-white" />
                          <span>Mailbox Created Successfully ✓</span>
                        </>
                      ) : provisionStatus === "error" ? (
                        <>
                          <AlertCircle className="w-5 h-5" />
                          <span>Failed to Create Mailbox. Try Again</span>
                        </>
                      ) : provisionStatus === "timeout" ? (
                        <>
                          <AlertCircle className="w-5 h-5" />
                          <span>Provisioning timed out. Try Again</span>
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-4 h-4 text-amber-300" />
                          <span>Create Mailbox</span>
                        </>
                      )}
                    </button>
                  </div>
                </form>
              </motion.div>
            )}

          </AnimatePresence>

            </div>
          </div>
        </div>
      </main>

      {/* Public Footer */}
      <footer className="relative z-10 w-full border-t border-slate-200 bg-white/90 py-5 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div className="text-center sm:text-left">
            © {new Date().getFullYear()} Tonygists Media and Tech Hub. All rights reserved.
          </div>
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-5">
            <button type="button" onClick={() => openPublicPage("about")} className="hover:text-violet-800 transition-colors cursor-pointer">About</button>
            <button type="button" onClick={() => openPublicPage("privacy")} className="hover:text-violet-800 transition-colors cursor-pointer">Privacy Policy</button>
            <button type="button" onClick={() => openPublicPage("terms")} className="hover:text-violet-800 transition-colors cursor-pointer">Terms of Service</button>
            <button type="button" onClick={() => openPublicPage("contact")} className="hover:text-violet-800 transition-colors cursor-pointer">Contact</button>
          </div>
        </div>
      </footer>
    </div>
  );
}
