import React, { useState, useEffect, useMemo, Suspense, lazy } from "react";
import { Domain, Mailbox, Email, Folder, Label, MailTab, UserAccount } from "./types";
import { dbService, triggerManualRefresh, onQuotaError, getAuthHeaders, ensureFreshServerSession } from "./dbService";
import Sidebar from "./components/Sidebar";
import MailList from "./components/MailList";
import MailViewer from "./components/MailViewer";
import AuthGate from "./components/AuthGate";
import GreetingBanner from "./components/GreetingBanner";
import PublicInfoModal, { PublicPageKey } from "./components/PublicInfoModal";
import type { PaystackVerificationResultState } from "./components/UpgradeModal";

const Composer = lazy(() => import("./components/Composer"));
const AdminConsole = lazy(() => import("./components/AdminConsole"));
const UpgradeModal = lazy(() => import("./components/UpgradeModal"));
const SettingsPanel = lazy(() => import("./components/SettingsPanel"));
const CustomDomainPortal = lazy(() => import("./components/CustomDomainPortal"));
import { 
  Mail, 
  Settings, 
  Sparkles, 
  Search, 
  LogOut, 
  ShieldCheck, 
  Inbox, 
  ChevronRight, 
  Plus, 
  X,
  FileText,
  User,
  Menu,
  ChevronLeft,
  ArrowDownCircle,
  AlertCircle,
  HelpCircle,
  Globe,
  CheckCircle2,
  AlertTriangle,
  CreditCard
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { auth, signOut } from "./firebase";

export default function App() {
  // --- Auth Session States ---
  const [rawCurrentUser, setRawCurrentUser] = useState<UserAccount | null>(() => {
    const saved = localStorage.getItem("tg_mail_user");
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        return null;
      }
    }
    return null;
  });
  const [isAuthReady, setIsAuthReady] = useState(false);

  useEffect(() => {
    const unsubscribe = auth.onAuthStateChanged((user) => {
      setIsAuthReady(true);
    });
    return unsubscribe;
  }, []);

  const currentUser = useMemo(() => dbService.normalizeUser(rawCurrentUser), [rawCurrentUser]);

  const [showUpgradeModal, setShowUpgradeModal] = useState(false);
  const [paystackReturnState, setPaystackReturnState] = useState<PaystackVerificationResultState | null>(null);
  const [pendingPaystackCallback, setPendingPaystackCallback] = useState<{ reference: string; cancelled: boolean } | null>(() => {
    if (typeof window === "undefined") return null;
    try {
      const params = new URLSearchParams(window.location.search);
      const ref = (params.get("reference") || params.get("trxref") || "").trim();
      const cancelled =
        params.get("cancelled") === "1" ||
        params.get("status") === "cancelled" ||
        params.get("status") === "abandoned";
      if (ref) {
        return { reference: ref, cancelled };
      }
    } catch {}
    return null;
  });
  const [renewalBannerDismissed, setRenewalBannerDismissed] = useState(false);
  const [showCustomDomainPortal, setShowCustomDomainPortal] = useState(false);
  const [publicInfoPage, setPublicInfoPage] = useState<PublicPageKey | null>(null);
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [isProfileDeleted, setIsProfileDeleted] = useState(false);
  const [isSuspended, setIsSuspended] = useState(false);

  // Verify Paystack payment callback cleanly on return from Paystack checkout
  useEffect(() => {
    if (!pendingPaystackCallback || !rawCurrentUser?.email) return;

    const { reference, cancelled } = pendingPaystackCallback;
    setPendingPaystackCallback(null);

    try {
      const url = new URL(window.location.href);
      ["reference", "trxref", "paystack_callback", "cancelled", "status"].forEach((k) => url.searchParams.delete(k));
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ""));
    } catch {}

    let isMounted = true;
    const verifyReturn = async () => {
      setPaystackReturnState({
        status: "verifying",
        message: "Confirming transaction with Paystack...",
        reference
      });
      setShowUpgradeModal(true);

      try {
        const res = await fetch("/api/paystack/verify", {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          credentials: "include",
          body: JSON.stringify({ reference, cancelled })
        });
        const data = await res.json().catch(() => ({}));
        if (!isMounted) return;

        const payStatus = data?.paymentStatus || (data?.success ? "success" : "failed");
        if (data?.success && payStatus === "success") {
          if (data.user) {
            localStorage.setItem("tg_mail_user", JSON.stringify(data.user));
            setRawCurrentUser(data.user);
            triggerManualRefresh();
          }
          setPaystackReturnState({
            status: "success",
            message: data.message || "Payment successful – Subscription activated",
            reference,
            plan: data?.transaction?.plan,
            storageGb: data?.transaction?.storageGb
          });
        } else if (payStatus === "cancelled" || payStatus === "abandoned") {
          setPaystackReturnState({
            status: "cancelled",
            message: data?.message || "Payment cancelled – No changes made",
            reason: data?.reason,
            reference
          });
        } else if (payStatus === "pending") {
          setPaystackReturnState({
            status: "pending",
            message: data?.message || "Payment pending – Awaiting confirmation",
            reason: data?.reason,
            reference
          });
        } else {
          setPaystackReturnState({
            status: "failed",
            message: data?.message || "Payment failed – Please try again",
            reason: data?.reason,
            reference
          });
        }
      } catch (err: any) {
        if (!isMounted) return;
        setPaystackReturnState({
          status: "failed",
          message: "Payment failed – Please try again",
          reason: err?.message || "Network error confirming transaction.",
          reference
        });
      }
    };

    verifyReturn();
    return () => {
      isMounted = false;
    };
  }, [pendingPaystackCallback, rawCurrentUser?.email]);

  useEffect(() => {
    if (rawCurrentUser) {
      localStorage.setItem("tg_mail_user", JSON.stringify(rawCurrentUser));
    } else {
      localStorage.removeItem("tg_mail_user");
    }
  }, [rawCurrentUser]);

  useEffect(() => {
    if (!rawCurrentUser || !isAuthReady) {
      setIsProfileDeleted(false);
      setIsSuspended(false);
      return;
    }

    const checkProfileExists = async (retries = 3) => {
      console.log("[DEBUG] checkProfileExists called, auth.currentUser:", auth.currentUser?.email, "rawCurrentUser:", rawCurrentUser?.email, "retries left:", retries);
      
      // Ensure auth is actually ready
      if (!auth.currentUser) {
        const hasSession = typeof window !== "undefined" && Boolean(localStorage.getItem("tg_session_token"));
        if (hasSession) {
          return;
        }
        if (retries > 0) {
          await new Promise(resolve => setTimeout(resolve, 500));
          return await checkProfileExists(retries - 1);
        }
        return;
      }

      try {
        const dbUser = await dbService.getUserByEmail(rawCurrentUser.email);
        console.log("[DEBUG] dbUser result:", dbUser);
        if (!dbUser) {
          await dbService.saveUserAccount(rawCurrentUser);
        } else if (dbUser.status === "suspended") {
          setIsSuspended(true);
        } else {
          setIsSuspended(false);
        }
      } catch (err: any) {
        console.error("Failed to verify user profile state on reload:", err);
        if (retries > 0 && err.code === 'permission-denied') {
          console.log("[DEBUG] Retrying checkProfileExists due to permission-denied...");
          await new Promise(resolve => setTimeout(resolve, 1000));
          await checkProfileExists(retries - 1);
        }
      }
    };

    checkProfileExists();
  }, [rawCurrentUser, isAuthReady]);

  // Check server session on initial load without churn when cached user already matches
  useEffect(() => {
    const checkSession = async () => {
      try {
        const headers = getAuthHeaders();
        if (Object.keys(headers).length === 0) {
          return;
        }
        const res = await fetch("/api/auth/me", { headers, credentials: "include" });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user) {
            const nextSerialized = JSON.stringify(data.user);
            const prevSerialized = localStorage.getItem("tg_mail_user");
            if (prevSerialized !== nextSerialized) {
              localStorage.setItem("tg_mail_user", nextSerialized);
              setRawCurrentUser(data.user);
            }
          }
        } else if (res.status === 401) {
          const refreshed = await ensureFreshServerSession();
          if (refreshed) {
            try {
              const saved = localStorage.getItem("tg_mail_user");
              if (saved) {
                const parsed = JSON.parse(saved);
                setRawCurrentUser(prev => (JSON.stringify(prev) === JSON.stringify(parsed) ? prev : parsed));
              }
            } catch (e) {}
          }
        }
      } catch (e) {
        // Session check error or not logged in
      } finally {
        setIsAuthReady(true);
      }
    };
    checkSession();
  }, []);

  const handleLogout = async () => {
    try {
      const token = localStorage.getItem("tg_session_token");
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: token ? { "Authorization": `Bearer ${token}` } : {}
      });
      await signOut(auth);
    } catch (err) {
      console.error("Sign out failed:", err);
    }
    try {
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && (k.startsWith("tg_mail_") || k.startsWith("tg_store_") || k.startsWith("tg_session_"))) {
          keysToRemove.push(k);
        }
      }
      keysToRemove.forEach(k => localStorage.removeItem(k));
    } catch (e) {}
    localStorage.removeItem("tg_session_token");
    localStorage.removeItem("tg_mail_user");
    localStorage.removeItem("tg_active_mailbox");
    setRawCurrentUser(null);
    setActiveMailbox(null);
    setShowProfileMenu(false);
  };

  // --- Global state variables ---
  const [domains, setDomains] = useState<Domain[]>([]);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [activeMailbox, setActiveMailbox] = useState<Mailbox | null>(() => {
    try {
      const userSaved = localStorage.getItem("tg_mail_user");
      if (!userSaved) return null;
      const saved = localStorage.getItem("tg_active_mailbox");
      if (saved) return JSON.parse(saved);
      const u = JSON.parse(userSaved);
      const mbId = (u.mailboxId || u.email || "").trim().toLowerCase();
      if (!mbId) return null;
      return {
        id: mbId,
        name: u.name || mbId.split("@")[0],
        domain: mbId.split("@")[1] || "tonygistsmail.name.ng",
        ownerId: u.email || mbId,
        avatarColor: "#007eff",
        createdAt: Date.now()
      };
    } catch (e) {}
    return null;
  });
  const [emails, setEmails] = useState<Email[]>(() => {
    try {
      const userSaved = localStorage.getItem("tg_mail_user");
      if (!userSaved) return [];
      const mbSaved = localStorage.getItem("tg_active_mailbox");
      const mbObj = mbSaved ? JSON.parse(mbSaved) : null;
      const uObj = JSON.parse(userSaved);
      const mbId = String(mbObj?.id || uObj?.mailboxId || uObj?.email || "").trim().toLowerCase();
      if (!mbId) return [];
      const cached = localStorage.getItem(`tg_mail_emails_${mbId}_inbox_l20`);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (e) {}
    return [];
  });
  const [emailsLoading, setEmailsLoading] = useState<boolean>(false);
  const [emailsError, setEmailsError] = useState<string | null>(null);
  const [emailsHasMore, setEmailsHasMore] = useState<boolean>(false);
  const [customFolders, setCustomFolders] = useState<Folder[]>([]);
  const [customLabels, setCustomLabels] = useState<Label[]>([]);
  const [inboxUnreadCount, setInboxUnreadCount] = useState<number>(0);
  const [serverUnreadCount, setServerUnreadCount] = useState<number | null>(() => {
    try {
      const userSaved = localStorage.getItem("tg_mail_user");
      if (!userSaved) return null;
      const mbSaved = localStorage.getItem("tg_active_mailbox");
      const mbObj = mbSaved ? JSON.parse(mbSaved) : null;
      const uObj = JSON.parse(userSaved);
      const mbId = String(mbObj?.id || uObj?.mailboxId || uObj?.email || "").trim().toLowerCase();
      if (!mbId) return null;
      const cachedCount = localStorage.getItem(`tg_mail_unread_${mbId}`);
      if (cachedCount !== null && cachedCount !== "") {
        const parsed = Number(cachedCount);
        if (Number.isFinite(parsed) && parsed >= 0) return parsed;
      }
    } catch (e) {}
    return null;
  });

  // Keep activeMailbox persisted to localStorage
  useEffect(() => {
    if (activeMailbox) {
      try {
        localStorage.setItem("tg_active_mailbox", JSON.stringify(activeMailbox));
      } catch (e) {}
    }
  }, [activeMailbox]);

  // Pagination and Refresh States
  const [emailLimit, setEmailLimit] = useState<number>(20);
  const [quotaError, setQuotaError] = useState<boolean>(false);
  const [dismissedQuotaError, setDismissedQuotaError] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [restoringIds, setRestoringIds] = useState<string[]>([]);

  // Toast Notifications & Confirmation Modal States (replaces browser alert/confirm)
  const [toasts, setToasts] = useState<Array<{ id: string; type: "success" | "error" | "warning" | "info"; message: string }>>([]);
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => Promise<void> | void;
    onCancel?: () => void;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const addToast = (type: "success" | "error" | "warning" | "info", message: string) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts(prev => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4500);
  };

  // Filtering states
  const [currentFolder, setCurrentFolder] = useState<string>("inbox");
  const [activeLabels, setActiveLabels] = useState<string[]>([]);
  const [selectedEmail, setSelectedEmail] = useState<Email | null>(null);

  // Tab management states
  const [tabs, setTabs] = useState<MailTab[]>([
    { id: "mail", type: "inbox", title: "Inbox" }
  ]);
  const [activeTabId, setActiveTabId] = useState<string>("mail");

  // Mobile layout state management (Requirement 6)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentMobilePanel, setCurrentMobilePanel] = useState<"sidebar" | "list" | "viewer">("list");

  // External Mail Simulation Widget State
  const [showSimulator, setShowSimulator] = useState(false);
  const [simSender, setSimSender] = useState("boss@external-company.com");
  const [simRecipient, setSimRecipient] = useState("tony@tonygists.name.ng");
  const [simSubject, setSimSubject] = useState("Business inquiry for Tonygists");
  const [simBody, setSimBody] = useState("<p>Hello Tony,</p><p>We saw your workspace under Tonygists Mail and we would love to connect.</p>");
  const [simStatus, setSimStatus] = useState("");

  // --- Initialize & Subscription listeners ---
  useEffect(() => {
    if (!currentUser?.email) return;

    const cleanEmail = currentUser.email.trim().toLowerCase();
    const cleanMailboxId = currentUser.mailboxId?.trim().toLowerCase();
    const isSuperAdmin = cleanEmail === "tonygiststv@gmail.com" || cleanMailboxId === "tonygiststv@tonygistsmail.name.ng";
    const userDomain = cleanMailboxId ? cleanMailboxId.split("@")[1] : undefined;

    const initializeApp = async () => {
      try {
        dbService.cleanLocalStorageFolders();
        await dbService.seedInitialDataIfEmpty(cleanEmail);
      } catch (err) {
        console.error("Failed to seed initial data:", err);
      }
    };

    void initializeApp();

    // Subscribe to general collections in parallel
    const unsubDomains = dbService.subscribeDomains(
      (data) => {
        setDomains(data);
      },
      userDomain,
      isSuperAdmin
    );

    const unsubMailboxes = dbService.subscribeMailboxes(
      (data) => {
        setMailboxes(data);
      },
      cleanEmail,
      isSuperAdmin
    );

    return () => {
      unsubDomains();
      unsubMailboxes();
    };
  }, [currentUser?.email, currentUser?.mailboxId]);

  // --- Active Mailbox selection relative to current logged in user ---
  useEffect(() => {
    if (currentUser) {
      const superAdminEmails = [
        "tonygiststv@gmail.com",
        "tonygists@gmail.com",
        "tonygists2@gmail.com",
        "tonygiststv@tonygistsmail.name.ng"
      ];
      const isSuperAdmin = superAdminEmails.includes(currentUser.email.trim().toLowerCase()) || 
        (currentUser.mailboxId && superAdminEmails.includes(currentUser.mailboxId.trim().toLowerCase()));

      if (!isSuperAdmin) {
        // Enforce signed users strictly access their own registered mailboxes only
        const targetMbId = currentUser.mailboxId || currentUser.email;
        const isCurrentAuthorized = activeMailbox && (
          activeMailbox.id.toLowerCase() === targetMbId.toLowerCase() ||
          (activeMailbox.ownerId && activeMailbox.ownerId.toLowerCase() === currentUser.email.toLowerCase()) ||
          mailboxes.some(m => m.id.toLowerCase() === activeMailbox.id.toLowerCase())
        );

        if (!isCurrentAuthorized) {
          const userMb = mailboxes.find(m => m.id.toLowerCase() === targetMbId.toLowerCase()) || mailboxes[0];
          if (userMb) {
            setActiveMailbox(userMb);
          } else {
            const ownMb: Mailbox = {
              id: targetMbId,
              name: currentUser.name || targetMbId.split("@")[0],
              domain: targetMbId.split("@")[1] || "tonygistsmail.name.ng",
              ownerId: currentUser.email,
              avatarColor: "#007eff",
              createdAt: Date.now()
            };
            setActiveMailbox(ownMb);
          }
        }
      } else {
        // Super admin can freely select ANY registered mailbox without bouncing back
        if (!activeMailbox || (mailboxes.length > 0 && !mailboxes.some(m => m.id.toLowerCase() === activeMailbox.id.toLowerCase()))) {
          const defaultMb = mailboxes.find(m => m.id === "tonygiststv@tonygistsmail.name.ng") || mailboxes[0];
          if (defaultMb) {
            setActiveMailbox(defaultMb);
          }
        }
      }
    }
  }, [currentUser, mailboxes, activeMailbox?.id]);

  // Refresh authoritative Inbox unread counter on mailbox switch
  const refreshInboxUnreadCount = async (mbId?: string) => {
    const target = mbId || activeMailbox?.id;
    if (!target) return;
    const count = await dbService.getInboxUnreadCount(target);
    setServerUnreadCount(count);
    setInboxUnreadCount(count);
  };

  useEffect(() => {
    if (!currentUser?.email || !activeMailbox?.id) return;
    refreshInboxUnreadCount(activeMailbox.id);
  }, [currentUser?.email, activeMailbox?.id]);

  // Listen to Firestore Quota error status
  useEffect(() => {
    return onQuotaError((err) => {
      setQuotaError(err);
      if (err) {
        setDismissedQuotaError(false);
      }
    });
  }, []);

  // --- Reset page when mailbox actually switches ---
  const prevActiveMailboxIdRef = React.useRef<string | undefined>(activeMailbox?.id);
  useEffect(() => {
    if (!activeMailbox) {
      prevActiveMailboxIdRef.current = undefined;
      return;
    }
    if (prevActiveMailboxIdRef.current === activeMailbox.id) {
      return;
    }
    prevActiveMailboxIdRef.current = activeMailbox.id;

    setEmails([]);
    setEmailsError(null);
    setEmailsHasMore(false);
    let nextCachedUnread: number | null = null;
    try {
      const cachedCount = localStorage.getItem(`tg_mail_unread_${activeMailbox.id.trim().toLowerCase()}`);
      if (cachedCount !== null && cachedCount !== "") {
        const parsed = Number(cachedCount);
        if (Number.isFinite(parsed) && parsed >= 0) nextCachedUnread = parsed;
      }
    } catch (e) {}
    setServerUnreadCount(nextCachedUnread);
    setCurrentFolder("inbox");
    setEmailLimit(20);
    setActiveLabels([]);
    setSelectedEmail(null);
    setTabs([{ id: "mail", type: "inbox", title: "Inbox" }]);
    setActiveTabId("mail");
  }, [activeMailbox?.id]);

  // --- Reset page when folder changes ---
  useEffect(() => {
    setEmailLimit(20);
  }, [currentFolder]);

  // --- Subscribe to custom folders & labels ---
  useEffect(() => {
    if (!activeMailbox) return;

    const unsubFolders = dbService.subscribeCustomFolders(activeMailbox.id, (data) => {
      setCustomFolders(data);
    });

    const unsubLabels = dbService.subscribeCustomLabels(activeMailbox.id, (data) => {
      setCustomLabels(data);
    });

    return () => {
      unsubFolders();
      unsubLabels();
      setCustomFolders([]);
      setCustomLabels([]);
    };
  }, [activeMailbox?.id]);

  // --- Active Mailbox specific subscription listener with dynamic pagination ---
  useEffect(() => {
    if (!activeMailbox) return;

    const unsubEmails = dbService.subscribeEmails(
      activeMailbox.id,
      (data) => {
        setEmails(data);
      },
      currentFolder,
      emailLimit,
      false,
      {
        onLoadingChange: setEmailsLoading,
        onError: setEmailsError,
        onHasMore: setEmailsHasMore
      }
    );

    return () => {
      unsubEmails();
    };
  }, [activeMailbox?.id, currentFolder, emailLimit]);

  // --- Automatic Resend & Edge Receiving sync when viewing Inbox (on open/switch, focus, + every 30s) ---
  useEffect(() => {
    if (!activeMailbox?.id || currentFolder !== "inbox") return;
    let cancelled = false;

    const runAutoInboundSync = async () => {
      try {
        let res = await fetch("/api/mail/sync-receiving", {
          method: "POST",
          headers: getAuthHeaders(),
          credentials: "include"
        });
        if (res.status === 401 && !cancelled) {
          const refreshed = await ensureFreshServerSession();
          if (refreshed && !cancelled) {
            res = await fetch("/api/mail/sync-receiving", {
              method: "POST",
              headers: getAuthHeaders(),
              credentials: "include"
            });
          }
        }
        if (!res.ok || cancelled) return;
        const json = await res.json().catch(() => null);
        if (!cancelled && (Number(json?.result?.totalSaved || 0) > 0 || Number(json?.edgeSynced || 0) > 0)) {
          await triggerManualRefresh();
          await refreshInboxUnreadCount(activeMailbox.id);
        }
      } catch (e) {}
    };

    const handleFocusRefresh = () => {
      if (document.visibilityState === "hidden") return;
      void triggerManualRefresh();
      void refreshInboxUnreadCount(activeMailbox.id);
      void runAutoInboundSync();
    };

    void runAutoInboundSync();
    const intervalId = window.setInterval(runAutoInboundSync, 30000);
    window.addEventListener("focus", handleFocusRefresh);
    document.addEventListener("visibilitychange", handleFocusRefresh);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleFocusRefresh);
      document.removeEventListener("visibilitychange", handleFocusRefresh);
    };
  }, [activeMailbox?.id, currentFolder]);

  // Sync recipient simulation address with currently active Mailbox to make it convenient
  useEffect(() => {
    if (activeMailbox) {
      setSimRecipient(activeMailbox.id);
    }
  }, [activeMailbox?.id]);

  // --- Label Filtering Toggle Handler ---
  const toggleLabelFilter = (labelName: string) => {
    setGlobalSearchQuery("");
    if (activeLabels.includes(labelName)) {
      setActiveLabels(activeLabels.filter(l => l !== labelName));
    } else {
      setActiveLabels([...activeLabels, labelName]);
    }
  };

  const handleManualRefresh = async () => {
    setIsRefreshing(true);
    try {
      const authHeaders = getAuthHeaders();
      if (Object.keys(authHeaders).length > 0) {
        await fetch("/api/mail/sync-receiving", {
          method: "POST",
          headers: authHeaders,
          credentials: "include"
        }).catch(() => {});
      }
      await triggerManualRefresh();
      await refreshInboxUnreadCount();
      addToast("success", "Mailbox synchronized.");
    } catch (err: any) {
      console.error("Manual refresh error:", err);
      addToast("error", err?.message || "Failed to refresh mailbox.");
    } finally {
      setIsRefreshing(false);
    }
  };

  // --- Database Update Proxies for Mail list & detail operations ---
  const handleUpdateReadStatus = async (id: string, read: boolean, silent = false) => {
    const prevSelectedRead = selectedEmail && selectedEmail.id === id ? Boolean(selectedEmail.read ?? (selectedEmail as any).isRead) : undefined;
    if (selectedEmail && selectedEmail.id === id) {
      setSelectedEmail(prev => (prev && prev.id === id ? { ...prev, read, isRead: read } as any : prev));
    }
    try {
      await dbService.updateEmailReadStatus(id, read, activeMailbox?.id);
      if (selectedEmail && selectedEmail.id === id) {
        setSelectedEmail(prev => (prev && prev.id === id ? { ...prev, read, isRead: read } as any : prev));
      }
      await refreshInboxUnreadCount();
      if (!silent) {
        addToast("success", read ? "Marked as read." : "Marked as unread.");
      }
    } catch (err: any) {
      console.error("Failed to update read status:", err);
      if (prevSelectedRead !== undefined) {
        setSelectedEmail(prev => (prev && prev.id === id ? { ...prev, read: prevSelectedRead, isRead: prevSelectedRead } as any : prev));
      }
      addToast("error", err?.message || "Failed to update read status.");
    }
  };

  const handleToggleStar = async (id: string, starred: boolean) => {
    try {
      await dbService.toggleEmailStarred(id, starred);
      if (selectedEmail && selectedEmail.id === id) {
        setSelectedEmail(prev => (prev && prev.id === id ? { ...prev, starred } : prev));
      }
      addToast("success", starred ? "Email starred." : "Star removed.");
    } catch (err: any) {
      console.error("Failed to toggle star:", err);
      addToast("error", err?.message || "Failed to update star status.");
    }
  };

  const handleToggleFlag = async (id: string, flagged: boolean) => {
    try {
      await dbService.toggleEmailFlagged(id, flagged);
      if (selectedEmail && selectedEmail.id === id) {
        setSelectedEmail(prev => (prev && prev.id === id ? { ...prev, flagged } : prev));
      }
      addToast("success", flagged ? "Email flagged." : "Flag removed.");
    } catch (err: any) {
      console.error("Failed to toggle flag:", err);
      addToast("error", err?.message || "Failed to update flag status.");
    }
  };

  const handleMoveToFolder = async (id: string, folder: string) => {
    try {
      const res = await dbService.moveEmailToFolder(id, folder, activeMailbox?.id);
      if (selectedEmail && selectedEmail.id === id) {
        setSelectedEmail(null);
      }
      await refreshInboxUnreadCount();
      const destLabel = res.folder || folder;
      addToast("success", destLabel === "inbox" ? "Moved email to Inbox." : `Moved email to ${destLabel}.`);
    } catch (err: any) {
      console.error("Failed to move email:", err);
      addToast("error", err?.message || "Could not move email.");
    }
  };

  const handleDeleteEmail = async (id: string) => {
    const email = emails.find(e => e.id === id) || (selectedEmail?.id === id ? selectedEmail : null);
    if (!email) {
      addToast("error", "Email record not found in current view.");
      return;
    }

    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    const isInTrash = email.folder === "trash" || Boolean((email as any).deleted);

    if (isInTrash) {
      setConfirmDialog({
        title: "Delete Email Permanently",
        message: "Are you sure you want to permanently delete this email? This action cannot be undone.",
        confirmLabel: "Delete Permanently",
        danger: true,
        onConfirm: async () => {
          try {
            await dbService.deleteEmailPermanently(id, targetMailbox);
            if (selectedEmail?.id === id) setSelectedEmail(null);
            await refreshInboxUnreadCount();
            addToast("success", "Email permanently deleted.");
          } catch (err: any) {
            addToast("error", err?.message || "Failed to permanently delete email.");
          }
        }
      });
      return;
    }

    try {
      await dbService.moveEmailToFolder(id, "trash", targetMailbox);
      if (selectedEmail?.id === id) setSelectedEmail(null);
      await refreshInboxUnreadCount();
      addToast("success", "Moved email to Trash.");
    } catch (err: any) {
      console.error("Failed to move email to Trash:", err);
      addToast("error", err?.message || "Failed to move email to Trash.");
    }
  };

  const handleRestoreEmail = async (id: string) => {
    if (!id || restoringIds.includes(id)) return;
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    setRestoringIds(prev => (prev.includes(id) ? prev : [...prev, id]));
    try {
      await dbService.restoreEmailFromTrash(id, targetMailbox);
      if (selectedEmail?.id === id) setSelectedEmail(null);
      await refreshInboxUnreadCount();
      triggerManualRefresh().catch(() => {});
      addToast("success", "Email successfully restored.");
    } catch (err: any) {
      console.error("Failed to restore email:", err);
      addToast("error", err?.message ? `Could not restore email: ${err.message}` : "Failed to restore email from Trash.");
    } finally {
      setRestoringIds(prev => prev.filter(item => item !== id));
    }
  };

  const handleBulkDeleteEmails = async (ids: string[]): Promise<{ succeededIds: string[]; failedIds: Array<{ id: string; reason?: string }> }> => {
    if (ids.length === 0) return { succeededIds: [], failedIds: [] };
    const selectedItems = emails.filter(e => ids.includes(e.id));
    const trashIds = selectedItems.filter(e => e.folder === "trash" || (e as any).deleted).map(e => e.id);
    const nonTrashIds = ids.filter(id => !trashIds.includes(id));
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;

    const executeBulkDelete = async (): Promise<{ succeededIds: string[]; failedIds: Array<{ id: string; reason?: string }> }> => {
      const succeededIds: string[] = [];
      const failedIds: Array<{ id: string; reason?: string }> = [];

      if (trashIds.length > 0) {
        try {
          const res = await dbService.bulkDeleteEmailsPermanently(trashIds, targetMailbox);
          succeededIds.push(...(res.deletedIds || []));
          failedIds.push(...(res.failedIds || []));
        } catch (err: any) {
          trashIds.forEach(id => failedIds.push({ id, reason: err?.message || "Permanent delete failed" }));
        }
      }

      if (nonTrashIds.length > 0) {
        try {
          const res = await dbService.bulkMoveEmailsToFolder(nonTrashIds, "trash", targetMailbox);
          succeededIds.push(...(res.updatedIds || []));
          failedIds.push(...(res.failedIds || []));
        } catch (err: any) {
          nonTrashIds.forEach(id => failedIds.push({ id, reason: err?.message || "Move to trash failed" }));
        }
      }

      if (selectedEmail && succeededIds.includes(selectedEmail.id)) {
        setSelectedEmail(null);
      }
      await refreshInboxUnreadCount();

      if (succeededIds.length > 0 && failedIds.length === 0) {
        addToast(
          "success",
          trashIds.length > 0 && nonTrashIds.length === 0
            ? `Permanently deleted ${succeededIds.length} email(s).`
            : trashIds.length > 0
              ? `Processed ${succeededIds.length} selected email(s) (${trashIds.length} permanently deleted, ${nonTrashIds.length} moved to Trash).`
              : `Moved ${succeededIds.length} email(s) to Trash.`
        );
      } else if (succeededIds.length > 0 && failedIds.length > 0) {
        addToast("warning", `${succeededIds.length} succeeded, ${failedIds.length} failed.`);
      } else {
        addToast("error", failedIds[0]?.reason || "Failed to delete selected emails.");
      }

      return { succeededIds, failedIds };
    };

    if (trashIds.length > 0) {
      return new Promise((resolve) => {
        setConfirmDialog({
          title: "Delete Trash Emails Permanently",
          message:
            nonTrashIds.length > 0
              ? `${trashIds.length} email(s) in Trash will be permanently deleted and ${nonTrashIds.length} other email(s) will be moved to Trash. Continue?`
              : `Delete the selected ${trashIds.length} email(s) permanently? This action cannot be undone.`,
          confirmLabel: "Delete Permanently",
          danger: true,
          onCancel: () => resolve({ succeededIds: [], failedIds: ids.map(id => ({ id, reason: "Cancelled" })) }),
          onConfirm: async () => {
            const result = await executeBulkDelete();
            resolve(result);
          }
        });
      });
    }

    return executeBulkDelete();
  };

  const handleBulkRestoreEmails = async (ids: string[]) => {
    const pendingIds = ids.filter(id => id && !restoringIds.includes(id));
    if (pendingIds.length === 0) return { succeededIds: [], failedIds: [] };
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    setRestoringIds(prev => Array.from(new Set([...prev, ...pendingIds])));
    try {
      const res = await dbService.bulkRestoreEmailsFromTrash(pendingIds, targetMailbox);
      if (selectedEmail && res.restoredIds.includes(selectedEmail.id)) setSelectedEmail(null);
      await refreshInboxUnreadCount();
      triggerManualRefresh().catch(() => {});
      if (res.failedIds.length > 0 && res.restoredIds.length > 0) {
        addToast("warning", `Restored ${res.restoredIds.length} email(s); ${res.failedIds.length} failed.`);
      } else if (res.restoredIds.length === 1) {
        addToast("success", "Email successfully restored.");
      } else if (res.restoredIds.length > 1) {
        addToast("success", `Restored ${res.restoredIds.length} emails successfully.`);
      } else {
        addToast("error", "No emails were restored.");
      }
      return { succeededIds: res.restoredIds, failedIds: res.failedIds };
    } catch (err: any) {
      console.error("Failed to bulk restore emails:", err);
      addToast("error", err?.message ? `Could not restore selected emails: ${err.message}` : "Could not restore selected emails.");
      return { succeededIds: [], failedIds: pendingIds.map(id => ({ id, reason: err?.message })) };
    } finally {
      const doneSet = new Set(pendingIds);
      setRestoringIds(prev => prev.filter(item => !doneSet.has(item)));
    }
  };

  const handleEmptyTrash = () => {
    setConfirmDialog({
      title: "Empty Trash",
      message: "Permanently delete ALL emails in Trash for this mailbox? This action cannot be undone.",
      confirmLabel: "Empty Trash",
      danger: true,
      onConfirm: async () => {
        try {
          const data = await dbService.emptyTrash(activeMailbox?.id);
          setSelectedEmail(null);
          await triggerManualRefresh();
          await refreshInboxUnreadCount();
          const count = typeof data?.deletedCount === "number" ? data.deletedCount : (Array.isArray(data?.deletedIds) ? data.deletedIds.length : 0);
          addToast("success", count > 0 ? `Emptied Trash (${count} email(s) permanently deleted).` : "Trash is now empty.");
        } catch (err: any) {
          console.error("Failed to empty trash:", err);
          addToast("error", err?.message || "Could not empty trash.");
        }
      }
    });
  };

  const handleBulkMoveToFolder = async (ids: string[], folder: string) => {
    if (ids.length === 0) return { succeededIds: [], failedIds: [] };
    try {
      const res = await dbService.bulkMoveEmailsToFolder(ids, folder, activeMailbox?.id);
      if (selectedEmail && res.updatedIds.includes(selectedEmail.id)) {
        setSelectedEmail(null);
      }
      await refreshInboxUnreadCount();
      if (res.failedIds.length > 0 && res.updatedIds.length > 0) {
        addToast("warning", `Moved ${res.updatedIds.length} email(s) to ${res.folder}; ${res.failedIds.length} failed.`);
      } else if (res.updatedIds.length > 0) {
        addToast("success", `Moved ${res.updatedIds.length} email(s) to ${res.folder}.`);
      } else {
        addToast("error", "Could not move selected emails.");
      }
      return { succeededIds: res.updatedIds, failedIds: res.failedIds };
    } catch (err: any) {
      console.error("Failed to bulk move emails:", err);
      addToast("error", err?.message || "Could not move selected emails.");
      return { succeededIds: [], failedIds: ids.map(id => ({ id, reason: err?.message })) };
    }
  };

  const handleBulkUpdateReadStatus = async (ids: string[], read: boolean) => {
    if (ids.length === 0) return { succeededIds: [], failedIds: [] };
    const prevSelectedRead = selectedEmail && ids.includes(selectedEmail.id) ? Boolean(selectedEmail.read ?? (selectedEmail as any).isRead) : undefined;
    if (selectedEmail && ids.includes(selectedEmail.id)) {
      setSelectedEmail(prev => (prev ? { ...prev, read, isRead: read } as any : prev));
    }
    try {
      const res = await dbService.bulkUpdateEmailReadStatus(ids, read, activeMailbox?.id);
      if (selectedEmail && res.updatedIds.includes(selectedEmail.id)) {
        setSelectedEmail(prev => (prev ? { ...prev, read, isRead: read } as any : prev));
      } else if (prevSelectedRead !== undefined && selectedEmail && !res.updatedIds.includes(selectedEmail.id)) {
        setSelectedEmail(prev => (prev ? { ...prev, read: prevSelectedRead, isRead: prevSelectedRead } as any : prev));
      }
      await refreshInboxUnreadCount();
      if (res.failedIds.length > 0 && res.updatedIds.length > 0) {
        addToast("warning", `Updated ${res.updatedIds.length} email(s); ${res.failedIds.length} failed.`);
      } else if (res.updatedIds.length > 0) {
        addToast("success", `Marked ${res.updatedIds.length} email(s) as ${read ? "read" : "unread"}.`);
      } else {
        addToast("error", "Could not update read status for selected emails.");
      }
      return { succeededIds: res.updatedIds, failedIds: res.failedIds };
    } catch (err: any) {
      console.error("Failed to bulk update read status:", err);
      if (prevSelectedRead !== undefined && selectedEmail) {
        setSelectedEmail(prev => (prev ? { ...prev, read: prevSelectedRead, isRead: prevSelectedRead } as any : prev));
      }
      addToast("error", err?.message || "Could not update read status for selected emails.");
      return { succeededIds: [], failedIds: ids.map(id => ({ id, reason: err?.message })) };
    }
  };

  const handleBulkToggleStar = async (ids: string[], starred: boolean) => {
    if (ids.length === 0) return { succeededIds: [], failedIds: [] };
    try {
      const res = await dbService.bulkToggleEmailStarred(ids, starred);
      if (selectedEmail && res.updatedIds.includes(selectedEmail.id)) {
        setSelectedEmail(prev => (prev ? { ...prev, starred } : prev));
      }
      if (res.failedIds.length > 0 && res.updatedIds.length > 0) {
        addToast("warning", `Updated ${res.updatedIds.length} email(s); ${res.failedIds.length} failed.`);
      } else if (res.updatedIds.length > 0) {
        addToast("success", starred ? `Starred ${res.updatedIds.length} email(s).` : `Unstarred ${res.updatedIds.length} email(s).`);
      } else {
        addToast("error", "Could not update star status.");
      }
      return { succeededIds: res.updatedIds, failedIds: res.failedIds };
    } catch (err: any) {
      console.error("Failed to bulk toggle star:", err);
      addToast("error", err?.message || "Could not update star status for selected emails.");
      return { succeededIds: [], failedIds: ids.map(id => ({ id, reason: err?.message })) };
    }
  };

  const handleBulkToggleFlag = async (ids: string[], flagged: boolean) => {
    if (ids.length === 0) return { succeededIds: [], failedIds: [] };
    try {
      const res = await dbService.bulkToggleEmailFlagged(ids, flagged);
      if (selectedEmail && res.updatedIds.includes(selectedEmail.id)) {
        setSelectedEmail(prev => (prev ? { ...prev, flagged } : prev));
      }
      if (res.failedIds.length > 0 && res.updatedIds.length > 0) {
        addToast("warning", `Updated ${res.updatedIds.length} email(s); ${res.failedIds.length} failed.`);
      } else if (res.updatedIds.length > 0) {
        addToast("success", flagged ? `Flagged ${res.updatedIds.length} email(s).` : `Unflagged ${res.updatedIds.length} email(s).`);
      } else {
        addToast("error", "Could not update flag status.");
      }
      return { succeededIds: res.updatedIds, failedIds: res.failedIds };
    } catch (err: any) {
      console.error("Failed to bulk toggle flag:", err);
      addToast("error", err?.message || "Could not update flag status for selected emails.");
      return { succeededIds: [], failedIds: ids.map(id => ({ id, reason: err?.message })) };
    }
  };

  const handleUpdateLabels = async (id: string, labels: string[]) => {
    try {
      const res = await dbService.updateEmailLabels(id, labels);
      const updatedLabels = res.updatedItems?.[0]?.labels || labels;
      if (selectedEmail && selectedEmail.id === id) {
        setSelectedEmail(prev => (prev ? { ...prev, labels: updatedLabels } : prev));
      }
      addToast("success", "Labels updated.");
    } catch (err: any) {
      console.error("Failed to update labels:", err);
      addToast("error", err?.message || "Failed to update email labels.");
    }
  };

  const handleBulkUpdateLabels = async (
    ids: string[],
    options: { labels?: string[]; addLabels?: string[]; removeLabels?: string[] }
  ) => {
    if (ids.length === 0) return { succeededIds: [], failedIds: [] };
    try {
      const res = await dbService.bulkUpdateEmailLabels(ids, options);
      if (selectedEmail) {
        const match = res.updatedItems.find(i => i.id === selectedEmail.id);
        if (match) {
          setSelectedEmail(prev => (prev ? { ...prev, labels: match.labels } : prev));
        }
      }
      if (res.failedIds.length > 0 && res.updatedIds.length > 0) {
        addToast("warning", `Updated labels on ${res.updatedIds.length} email(s); ${res.failedIds.length} failed.`);
      } else if (res.updatedIds.length > 0) {
        const actionDesc = options.addLabels?.length ? "Added label to" : options.removeLabels?.length ? "Removed label from" : "Updated labels on";
        addToast("success", `${actionDesc} ${res.updatedIds.length} email(s).`);
      } else {
        addToast("error", "Could not update labels for selected emails.");
      }
      return { succeededIds: res.updatedIds, failedIds: res.failedIds };
    } catch (err: any) {
      console.error("Failed to bulk update labels:", err);
      addToast("error", err?.message || "Could not update labels for selected emails.");
      return { succeededIds: [], failedIds: ids.map(id => ({ id, reason: err?.message })) };
    }
  };

  // --- Compose triggers (Reply / Forward / Edit Draft) ---
  const handleTriggerComposeAction = (
    actionType: "reply" | "replyAll" | "forward",
    originalEmail: Email,
    draftedText?: string
  ) => {
    let to = originalEmail.replyTo || originalEmail.from;
    let cc = "";
    let subject = originalEmail.subject || "(No Subject)";
    if (!subject.startsWith("Re:")) {
      subject = `Re: ${subject}`;
    }

    if (actionType === "replyAll") {
      const activeMbEmail = (activeMailbox?.id || "").toLowerCase();
      const allTo = (originalEmail.to || "").split(/[,\s;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
      const allCc = (originalEmail.cc || []).flatMap(c => c.split(/[,\s;]+/).map(e => e.trim().toLowerCase())).filter(Boolean);
      const otherRecipients = Array.from(new Set([...allTo, ...allCc])).filter(
        e => e !== activeMbEmail && e !== (originalEmail.from || "").toLowerCase() && e !== (to || "").toLowerCase()
      );
      cc = otherRecipients.join(", ");
    } else if (actionType === "forward") {
      to = "";
      subject = (originalEmail.subject || "").startsWith("Fwd:") ? originalEmail.subject : `Fwd: ${originalEmail.subject}`;
    }

    const defaultReplyHTML = draftedText
      ? `<div>
          <p>${draftedText.replace(/\n/g, "<br>")}</p>
          <br>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 15px 0;">
          <p style="font-size: 11px; color: #64748b;">
            <strong>On ${new Date(originalEmail.timestamp).toLocaleString()}, ${originalEmail.fromName} wrote:</strong>
          </p>
          <blockquote style="margin: 0 0 0 10px; border-left: 2px solid #cbd5e1; padding-left: 10px; color: #475569; font-size: 11px;">
            ${originalEmail.body}
          </blockquote>
        </div>`
      : `<div>
          <p></p>
          <br>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 15px 0;">
          <p style="font-size: 11px; color: #64748b;">
            <strong>On ${new Date(originalEmail.timestamp).toLocaleString()}, ${originalEmail.fromName} wrote:</strong>
          </p>
          <blockquote style="margin: 0 0 0 10px; border-left: 2px solid #cbd5e1; padding-left: 10px; color: #475569; font-size: 11px;">
            ${originalEmail.body}
          </blockquote>
        </div>`;

    const ownedReplyFrom = (() => {
      const toLower = (originalEmail.to || "").toLowerCase();
      const matchedOwned = mailboxes.find(m => toLower.includes(m.id.toLowerCase()));
      if (matchedOwned) return matchedOwned.id;
      if (activeMailbox?.id) return activeMailbox.id;
      return originalEmail.to;
    })();

    const origMsgId = originalEmail.messageId || originalEmail.id;
    const replyRefs = actionType !== "forward"
      ? Array.from(new Set([...(originalEmail.references || []), ...(origMsgId ? [origMsgId] : [])]))
      : undefined;
    const replyThreadId = originalEmail.threadId || originalEmail.inReplyTo || origMsgId;

    const newTabId = `compose-${Date.now()}`;
    const newTab: MailTab = {
      id: newTabId,
      type: "compose",
      title: `${actionType === "forward" ? "Fwd" : "Reply"}: ${originalEmail.subject.substring(0, 15)}...`,
      draftData: {
        from: ownedReplyFrom,
        to,
        cc,
        subject,
        body: defaultReplyHTML,
        ...(actionType !== "forward" && origMsgId ? { inReplyTo: origMsgId } : {}),
        ...(replyRefs && replyRefs.length > 0 ? { references: replyRefs } : {}),
        ...(replyThreadId ? { threadId: replyThreadId } : {})
      }
    };

    setTabs([...tabs, newTab]);
    setActiveTabId(newTabId);
  };

  // Launch fresh compose
  const handleOpenCompose = () => {
    const newTabId = `compose-${Date.now()}`;
    const newTab: MailTab = {
      id: newTabId,
      type: "compose",
      title: "New Mail",
      draftData: {
        from: activeMailbox?.id || "",
        to: "",
        subject: "",
        body: ""
      }
    };
    setTabs([...tabs, newTab]);
    setActiveTabId(newTabId);
  };

  // Launch Edit Draft
  const handleEditDraft = (draftEmail: Email) => {
    const newTabId = `compose-${Date.now()}`;
    const newTab: MailTab = {
      id: newTabId,
      type: "compose",
      title: `Draft: ${draftEmail.subject.substring(0, 12)}...`,
      draftData: {
        id: draftEmail.id,
        from: draftEmail.from,
        to: draftEmail.to,
        cc: draftEmail.cc ? draftEmail.cc.join(", ") : "",
        bcc: draftEmail.bcc ? draftEmail.bcc.join(", ") : "",
        subject: draftEmail.subject,
        body: draftEmail.body,
        attachments: draftEmail.attachments || [],
        inReplyTo: draftEmail.inReplyTo,
        references: draftEmail.references,
        threadId: draftEmail.threadId
      }
    };
    setTabs([...tabs, newTab]);
    setActiveTabId(newTabId);
  };

  // Launch Admin console
  const handleOpenAdmin = () => {
    const cleanAdminEmail = currentUser?.email?.trim().toLowerCase();
    const superAdminEmails = [
      "tonygiststv@gmail.com",
      "tonygists@gmail.com",
      "tonygists2@gmail.com",
      "tonygiststv@tonygistsmail.name.ng"
    ];
    const isSuperAdmin = superAdminEmails.includes(cleanAdminEmail) || 
      superAdminEmails.includes(currentUser?.mailboxId?.trim().toLowerCase());

    if (!isSuperAdmin) {
      addToast("error", "Access denied. Only the super admin is authorized to access the Admin Console.");
      return;
    }
    const existing = tabs.find(t => t.id === "admin");
    if (existing) {
      setActiveTabId("admin");
    } else {
      const adminTab: MailTab = { id: "admin", type: "admin", title: "Admin Panel Console" };
      setTabs([...tabs, adminTab]);
      setActiveTabId("admin");
    }
  };

  // Launch Settings console
  const handleOpenSettings = () => {
    const existing = tabs.find(t => t.id === "settings");
    if (existing) {
      setActiveTabId("settings");
    } else {
      const settingsTab: MailTab = { id: "settings", type: "settings", title: "Mailbox Settings" };
      setTabs([...tabs, settingsTab]);
      setActiveTabId("settings");
    }
  };

  // Close tab operation
  const handleCloseTab = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (id === "mail") return; // persistent
    
    const index = tabs.findIndex(t => t.id === id);
    const updated = tabs.filter(t => t.id !== id);
    setTabs(updated);

    if (activeTabId === id) {
      const targetActive = updated[index - 1] || updated[0];
      setActiveTabId(targetActive.id);
    }
  };

  // Dispatch mock external mail using our routing algorithm
  const handleDispatchSimulatedIncomingMail = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimStatus("Dispatching via SMTP...");
    try {
      const to = simRecipient.trim().toLowerCase();
      const from = simSender.trim().toLowerCase();
      const prefix = from.split("@")[0] || "sender";
      const fromName = prefix.charAt(0).toUpperCase() + prefix.slice(1);

      // Trigger routing
      await dbService.sendEmail(from, fromName, to, simSubject, simBody);
      
      setSimStatus("Email successfully delivered! Check recipient Inbox.");
      setTimeout(() => {
        setSimStatus("");
        setShowSimulator(false);
      }, 2500);
    } catch (err: any) {
      setSimStatus(`SMTP Delivery Failed: ${err.message || "Error"}`);
    }
  };

  // Filter Emails list on Folder and Tag constraints
  const folderEmails = emails.filter(email => {
    if (!email) return false;

    if (globalSearchQuery.trim()) {
      const q = globalSearchQuery.trim().toLowerCase();
      const subjectMatch = (email.subject || "").toLowerCase().includes(q);
      const bodyMatch = (email.body || "").toLowerCase().includes(q);
      const senderMatch = (email.fromName || "").toLowerCase().includes(q) || (email.from || "").toLowerCase().includes(q);
      const recipientMatch = (email.to || "").toLowerCase().includes(q);
      if (!(subjectMatch || bodyMatch || senderMatch || recipientMatch)) return false;
      if (activeLabels.length > 0) {
        return activeLabels.every(l => (email.labels || []).includes(l));
      }
      return true;
    }

    const emailFolder = (email.folder || "inbox").trim().toLowerCase();
    const targetFolder = (currentFolder || "inbox").trim().toLowerCase();

    if (targetFolder === "starred") {
      if (!email.starred) return false;
    } else if (targetFolder === "flagged") {
      if (!email.flagged) return false;
    } else if (emailFolder !== targetFolder) {
      return false;
    }

    if (activeLabels.length > 0) {
      return activeLabels.every(l => (email.labels || []).includes(l));
    }
    return true;
  });

  const localInboxUnread = useMemo(() => {
    if (currentFolder !== "inbox") return inboxUnreadCount;
    return emails.filter(e => e && (e.folder || "inbox").trim().toLowerCase() === "inbox" && !Boolean(e.read ?? (e as any).isRead)).length;
  }, [emails, currentFolder, inboxUnreadCount]);

  const unreadCount = serverUnreadCount !== null ? serverUnreadCount : localInboxUnread;

  // --- Render Profile Deleted Error Screen ---
  if (isProfileDeleted) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6 select-none font-sans relative">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(239,68,68,0.08),transparent_45%)]" />
        <div className="relative w-full max-w-md bg-white border border-gray-200 shadow-2xl rounded-2xl overflow-hidden p-8 text-center flex flex-col items-center">
          <div className="w-14 h-14 bg-red-50 rounded-full flex items-center justify-center text-red-500 mb-4 shadow-sm border border-red-100">
            <AlertCircle className="w-8 h-8 text-red-600 animate-pulse" />
          </div>
          <h2 className="text-lg font-extrabold text-slate-900 tracking-tight">Profile Not Found</h2>
          <p className="text-xs text-slate-500 mt-2 max-w-sm leading-relaxed">
            Your workspace profile has been deleted by the administrator or does not exist on this server.
          </p>
          <div className="mt-6 w-full pt-4 border-t border-gray-100">
            <button
              onClick={() => {
                setIsProfileDeleted(false);
                setRawCurrentUser(null);
                setActiveMailbox(null);
              }}
              className="w-full py-3 bg-red-600 hover:bg-red-700 active:bg-red-800 text-white font-bold text-xs rounded-xl transition-all cursor-pointer shadow-md hover:shadow-lg flex items-center justify-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Return to Registration
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Render Account Suspended Error Screen ---
  if (isSuspended) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6 select-none font-sans relative">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,rgba(239,68,68,0.08),transparent_45%)]" />
        <div className="relative w-full max-w-md bg-white border border-gray-200 shadow-2xl rounded-2xl overflow-hidden p-8 text-center flex flex-col items-center">
          <div className="w-14 h-14 bg-red-100 rounded-full flex items-center justify-center text-red-600 mb-4 shadow-sm border border-red-200">
            <AlertCircle className="w-8 h-8 text-red-600 animate-bounce" />
          </div>
          <h2 className="text-lg font-extrabold text-slate-900 tracking-tight">Account Suspended</h2>
          <p className="text-sm font-semibold text-red-600 mt-1 uppercase tracking-wider">Access Denied</p>
          <p className="text-xs text-slate-500 mt-2 max-w-sm leading-relaxed">
            Your account has been suspended by the super administrator. You no longer have access to this custom workspace or mailbox.
          </p>
          <div className="mt-6 w-full pt-4 border-t border-gray-100">
            <button
              onClick={() => {
                setIsSuspended(false);
                setRawCurrentUser(null);
                setActiveMailbox(null);
                signOut(auth).catch(err => console.error(err));
              }}
              className="w-full py-3 bg-slate-900 hover:bg-slate-850 active:bg-slate-800 text-white font-bold text-xs rounded-xl transition-all cursor-pointer shadow-md hover:shadow-lg flex items-center justify-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out & Exit
            </button>
          </div>
        </div>
      </div>
    );
  }

  // --- Render Auth Gate first if not authenticated ---
  if (!currentUser) {
    return <AuthGate onSuccess={(user) => setRawCurrentUser(user)} />;
  }

  return (
    <div id="tonygists-mail-app" className="fixed inset-0 flex flex-col overflow-hidden bg-gray-50 font-sans antialiased text-gray-800 select-text">
      {/* 1. Global Branding Header Bar */}
      <header className="h-11 bg-white border-b border-gray-200 px-3 sm:px-4 flex items-center justify-between gap-2 shadow-2xs flex-shrink-0 z-10">
        <div className="flex items-center gap-2 shrink-0">
          {/* Mobile sidebar expansion trigger */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-1.5 hover:bg-gray-100 rounded text-gray-600 transition-colors cursor-pointer"
            title="Toggle Navigation Menu"
          >
            <Menu className="w-4.5 h-4.5" />
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            <img 
              src="/logo.jpg" 
              className="w-5.5 h-5.5 rounded object-cover shadow-xs border border-gray-200 shrink-0" 
              alt="logo" 
            />
            <span className="text-xs sm:text-sm font-extrabold text-violet-950 tracking-tight whitespace-nowrap">
              Tonygists Mail
            </span>
          </div>
        </div>

        {/* Global Search box (Middle) */}
        <div className="flex items-center flex-1 min-w-0 max-w-xs sm:max-w-sm lg:max-w-md mx-1 sm:mx-2 relative">
          <input
            type="text"
            value={globalSearchQuery}
            onChange={(e) => setGlobalSearchQuery(e.target.value)}
            placeholder="Search across all custom mailboxes..."
            className="w-full min-w-0 pl-8 pr-8 py-1 bg-gray-100 border-none rounded text-[11px] placeholder-gray-400 outline-none text-gray-700 focus:ring-1 focus:ring-blue-500"
          />
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 pointer-events-none" />
          {globalSearchQuery && (
            <button
              onClick={() => setGlobalSearchQuery("")}
              className="absolute right-2 text-gray-400 hover:text-gray-600 focus:outline-none cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* User profile, simulator & admin indicators */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          
          {/* Custom Domain Request Module Button */}
          <button
            onClick={() => setShowCustomDomainPortal(true)}
            className="flex items-center gap-1 px-2 sm:px-2.5 py-1 bg-gradient-to-r from-violet-900 to-purple-700 hover:from-violet-800 hover:to-purple-600 text-white font-extrabold text-[10px] sm:text-[11px] rounded border border-violet-800 transition-all shadow-3xs cursor-pointer uppercase tracking-wider whitespace-nowrap shrink-0"
            title="Request Custom Domain or Portal"
          >
            <Globe className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="hidden xl:inline">Request Domain</span>
          </button>

          {/* External Email SMTP Simulator Tool */}
          <button
            onClick={() => setShowSimulator(true)}
            className="flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-[10px] rounded border border-emerald-200 transition-colors shadow-3xs cursor-pointer uppercase tracking-wider whitespace-nowrap shrink-0"
            title="Simulate Incoming Email"
          >
            <ArrowDownCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="hidden xl:inline">Simulate</span>
          </button>

          {(currentUser?.email?.trim().toLowerCase() === "tonygiststv@gmail.com" || currentUser?.email?.trim().toLowerCase() === "tonygists@gmail.com") && (
            <button
              onClick={handleOpenAdmin}
              className="flex items-center gap-1 px-2 sm:px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 font-extrabold text-[10px] sm:text-[11px] rounded border border-blue-200 transition-colors shadow-2xs cursor-pointer uppercase tracking-wider whitespace-nowrap shrink-0"
              title="Open Multi-Domain Admin Console"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="hidden sm:inline">Admin Console</span>
              <span className="sm:hidden">Admin</span>
            </button>
          )}

          <div className="w-px h-5 bg-gray-200 hidden sm:block shrink-0" />

          {/* User Profile Avatar Card with logout capability */}
          {activeMailbox ? (
            <div className="relative shrink-0">
              <div 
                onClick={() => setShowProfileMenu(!showProfileMenu)}
                className={`flex items-center gap-1.5 py-0.5 pl-0.5 pr-1 sm:pr-2.5 rounded-full border transition-all cursor-pointer select-none ${showProfileMenu ? 'bg-indigo-50 border-indigo-200 shadow-2xs' : 'bg-gray-50 hover:bg-gray-100 border-gray-200'}`}
                title="Account Settings & Session"
              >
                <div 
                  className="w-5.5 h-5.5 rounded-full flex items-center justify-center text-white text-[9px] font-bold shadow-2xs flex-shrink-0"
                  style={{ backgroundColor: activeMailbox.avatarColor }}
                >
                  {activeMailbox.name.split(" ").map(w => w[0]).join("").toUpperCase()}
                </div>
                <div className="text-left hidden lg:block select-none leading-none min-w-0 max-w-[140px] xl:max-w-[190px]">
                  <div className="text-[11px] font-extrabold text-gray-800 leading-none truncate">{activeMailbox.name}</div>
                  <div className="text-[8px] font-mono text-gray-400 mt-0.5 leading-none truncate">{activeMailbox.id}</div>
                </div>
                <LogOut 
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLogout();
                  }}
                  className="w-3 h-3 text-gray-400 hover:text-red-600 hidden sm:block ml-0.5 shrink-0" 
                  title="Log Out of Workspace"
                />
              </div>

              {/* High-fidelity Profile & Logout Dropdown Menu */}
              {showProfileMenu && (
                <>
                  {/* Backdrop overlay for closing */}
                  <div 
                    className="fixed inset-0 z-40 bg-transparent cursor-default" 
                    onClick={() => setShowProfileMenu(false)} 
                  />
                  
                  <div className="absolute right-0 mt-2 w-64 bg-white rounded-xl shadow-lg border border-gray-100 py-3 px-4 z-50 text-left">
                    <div className="flex items-center gap-2.5 pb-2.5 border-b border-gray-100">
                      <div 
                        className="w-9 h-9 rounded-full flex items-center justify-center text-white text-[13px] font-bold shadow-2xs flex-shrink-0"
                        style={{ backgroundColor: activeMailbox.avatarColor }}
                      >
                        {activeMailbox.name.split(" ").map(w => w[0]).join("").toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-gray-900 truncate">{activeMailbox.name}</div>
                        <div className="text-[10px] font-mono text-gray-500 truncate mt-0.5">{activeMailbox.id}</div>
                      </div>
                    </div>
                    
                    <div className="py-2.5">
                      <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider mb-2">Registered Account</div>
                      <div className="text-xs text-gray-700 bg-gray-50 rounded px-2.5 py-1.5 font-mono truncate border border-gray-100">
                        {currentUser.email}
                      </div>
                    </div>

                    <div className="pt-2 border-t border-gray-100 flex flex-col gap-1.5">
                      <button
                        onClick={() => {
                          setShowProfileMenu(false);
                          setPublicInfoPage("about");
                        }}
                        className="w-full flex items-center justify-center gap-1.5 py-2 px-3 bg-violet-50 hover:bg-violet-100 text-violet-900 rounded-lg text-xs font-bold transition-colors cursor-pointer"
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-violet-700" />
                        About &amp; Legal
                      </button>
                      <button
                        onClick={handleLogout}
                        className="w-full flex items-center justify-center gap-1.5 py-2 px-3 bg-red-50 hover:bg-red-100 active:bg-red-200 text-red-600 hover:text-red-700 rounded-lg text-xs font-bold transition-all cursor-pointer shadow-3xs hover:shadow-2xs"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        Log Out of Workspace
                      </button>
                      <button
                        onClick={() => setShowProfileMenu(false)}
                        className="w-full py-1.5 px-3 bg-gray-50 hover:bg-gray-100 active:bg-gray-200 text-gray-500 hover:text-gray-700 rounded-lg text-[11px] font-bold transition-colors cursor-pointer text-center"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="w-6 h-6 rounded-full bg-gray-200 animate-pulse" />
          )}
        </div>
      </header>

      {/* 2. Workspace tab bar */}
      <div className="h-8 bg-gray-100 border-b border-gray-200 px-3 sm:px-4 flex items-center gap-1 overflow-x-auto flex-shrink-0 z-5 select-none scrollbar-none">
        {tabs.map((tab) => {
          const isActive = activeTabId === tab.id;
          return (
            <div
              key={tab.id}
              onClick={() => {
                setActiveTabId(tab.id);
                if (tab.type === "inbox") {
                  setSelectedEmail(null);
                  setCurrentMobilePanel("list");
                }
              }}
              className={`h-full px-2.5 flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold cursor-pointer transition-all border-b-2 flex-shrink-0 ${
                isActive 
                  ? "bg-white text-gray-950 border-blue-600 font-extrabold" 
                  : "text-gray-500 border-transparent hover:text-gray-800 hover:bg-white/40"
              }`}
            >
              {tab.type === "inbox" ? (
                <Inbox className="w-3 h-3 text-blue-500" />
              ) : tab.type === "admin" ? (
                <ShieldCheck className="w-3 h-3 text-blue-600" />
              ) : (
                <FileText className="w-3 h-3 text-amber-500" />
              )}
              <span>{tab.title}</span>

              {tab.id !== "mail" && (
                <button
                  onClick={(e) => handleCloseTab(tab.id, e)}
                  className="p-0.5 hover:bg-gray-200 rounded text-gray-400 hover:text-red-500 transition-colors cursor-pointer"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Subscription Pre-Expiry / Expired Notice */}
      {!renewalBannerDismissed &&
        currentUser &&
        currentUser.role !== "super_admin" &&
        (currentUser.subscriptionStatus === "expiring_soon" || currentUser.subscriptionStatus === "expired") && (
          <div
            className={`px-4 py-1.5 border-b text-xs flex items-center justify-between gap-2 flex-shrink-0 ${
              currentUser.subscriptionStatus === "expired"
                ? "bg-red-50 border-red-200 text-red-800"
                : "bg-amber-50 border-amber-200 text-amber-900"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <CreditCard className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate font-medium">
                {currentUser.subscriptionStatus === "expired"
                  ? "Your paid storage subscription has expired. Your account is on the 4GB Free tier — all existing emails remain intact."
                  : `Your ${currentUser.plan} subscription expires${
                      currentUser.subscriptionExpiresAt
                        ? ` on ${new Date(currentUser.subscriptionExpiresAt).toLocaleDateString()}`
                        : " soon"
                    }. One-time monthly billing requires manual renewal via Paystack.`}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setShowUpgradeModal(true)}
                className="px-2.5 py-0.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] rounded cursor-pointer"
              >
                Renew Plan
              </button>
              <button
                type="button"
                onClick={() => setRenewalBannerDismissed(true)}
                className="text-current opacity-60 hover:opacity-100 cursor-pointer"
                aria-label="Dismiss renewal notice"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* Dynamic Greeting, Date, Live Clock & Timezone Card */}
      {activeTabId === "mail" && (
        <GreetingBanner
          user={currentUser}
          activeMailbox={activeMailbox}
          className={currentMobilePanel === "viewer" && selectedEmail ? "hidden md:block" : ""}
        />
      )}

      {/* 3. Main Workspace Area */}
      <div className="flex-1 flex overflow-hidden relative">
        
        {/* Mobile slide-out drawer backdrop */}
        {mobileMenuOpen && (
          <div 
            onClick={() => setMobileMenuOpen(false)}
            className="md:hidden fixed inset-0 bg-gray-900/40 z-30 transition-opacity"
          />
        )}

        {/* Sidebar Container (Responsive Slider & Desktop Fixed) */}
        <div className={`
          fixed md:relative top-0 bottom-0 left-0 w-72 md:w-64 lg:w-72 bg-white border-r border-gray-200 z-40 transition-transform duration-300 transform 
          ${mobileMenuOpen ? "translate-x-0 flex" : "-translate-x-full hidden md:flex"} md:translate-x-0 flex-shrink-0 h-full
        `}>
          <Sidebar
            mailboxes={mailboxes}
            activeMailbox={activeMailbox}
            setActiveMailbox={(mb) => {
              setActiveMailbox(mb);
              setGlobalSearchQuery("");
              setMobileMenuOpen(false);
            }}
            unreadCount={unreadCount}
            currentFolder={currentFolder}
            setCurrentFolder={(f) => {
              setCurrentFolder(f);
              setGlobalSearchQuery("");
              setSelectedEmail(null);
              setCurrentMobilePanel("list");
              setMobileMenuOpen(false);
            }}
            customFolders={customFolders}
            customLabels={customLabels}
            onOpenCompose={() => {
              handleOpenCompose();
              setMobileMenuOpen(false);
            }}
            onOpenAdmin={() => {
              handleOpenAdmin();
              setMobileMenuOpen(false);
            }}
            onOpenSettings={() => {
              handleOpenSettings();
              setMobileMenuOpen(false);
            }}
            onOpenCustomDomainPortal={() => {
              setShowCustomDomainPortal(true);
              setMobileMenuOpen(false);
            }}
            activeLabels={activeLabels}
            toggleLabelFilter={toggleLabelFilter}
            userPlan={currentUser.plan}
            userStorageLimit={currentUser.storageLimit}
            subscriptionStatus={currentUser.subscriptionStatus}
            subscriptionExpiresAt={currentUser.subscriptionExpiresAt}
            totalEmailsCount={emails.length}
            onTriggerUpgrade={() => {
              setPaystackReturnState(null);
              setShowUpgradeModal(true);
            }}
            currentUserEmail={currentUser.email}
          />
        </div>

        {/* MAIN MAIL WORKSPACE (Split panels responsive toggling) */}
        {activeTabId === "mail" ? (
          <div className="flex-1 min-w-0 flex overflow-hidden bg-white">
            
            {/* Middle Mail items list */}
            <div className={`
              w-full md:w-64 lg:w-80 xl:w-96 flex-shrink-0 h-full border-r border-gray-200 bg-white
              ${currentMobilePanel === "viewer" && selectedEmail ? "hidden md:block" : "block"}
            `}>
              <MailList
                emails={folderEmails}
                customFolders={customFolders}
                customLabels={customLabels}
                selectedEmailId={selectedEmail?.id || null}
                onSelectEmail={(email) => {
                  if (email.folder === "drafts") {
                    handleEditDraft(email);
                  } else {
                    const isAlreadyRead = Boolean(email.read ?? (email as any).isRead);
                    const updatedView = !isAlreadyRead ? { ...email, read: true, isRead: true } : email;
                    setSelectedEmail(updatedView);
                    setCurrentMobilePanel("viewer");
                    if (!isAlreadyRead) {
                      handleUpdateReadStatus(email.id, true, true);
                    }
                  }
                }}
                onUpdateReadStatus={handleUpdateReadStatus}
                onToggleStar={handleToggleStar}
                onToggleFlag={handleToggleFlag}
                onMoveToFolder={handleMoveToFolder}
                onDeleteEmail={handleDeleteEmail}
                onRestoreEmail={handleRestoreEmail}
                onUpdateLabels={handleUpdateLabels}
                onBulkDeleteEmails={handleBulkDeleteEmails}
                onBulkRestoreEmails={handleBulkRestoreEmails}
                onBulkMoveToFolder={handleBulkMoveToFolder}
                onBulkUpdateReadStatus={handleBulkUpdateReadStatus}
                onBulkToggleStar={handleBulkToggleStar}
                onBulkToggleFlag={handleBulkToggleFlag}
                onBulkUpdateLabels={handleBulkUpdateLabels}
                onEmptyTrash={handleEmptyTrash}
                currentFolderName={globalSearchQuery ? `SEARCH: "${globalSearchQuery}"` : currentFolder.toUpperCase()}
                onNextPage={() => setEmailLimit(prev => prev + 20)}
                hasMore={emailsHasMore || emails.length >= emailLimit}
                onManualRefresh={handleManualRefresh}
                isRefreshing={isRefreshing}
                isLoading={emailsLoading}
                error={emailsError}
                onRetry={handleManualRefresh}
                restoringIds={restoringIds}
              />
            </div>

            {/* Right Detailed Reading Area */}
            <div className={`
              flex-1 min-w-0 h-full bg-white flex flex-col overflow-hidden
              ${currentMobilePanel !== "viewer" || !selectedEmail ? "hidden md:flex" : "flex"}
            `}>
              {selectedEmail ? (
                <div className="flex-1 flex flex-col overflow-hidden relative">
                  
                  {/* Mobile Back Button */}
                  <div className="md:hidden px-4 py-2 bg-gray-50 border-b border-gray-100 flex items-center">
                    <button
                      onClick={() => setCurrentMobilePanel("list")}
                      className="flex items-center gap-1 text-xs font-bold text-blue-600 cursor-pointer"
                    >
                      <ChevronLeft className="w-4 h-4" /> Back to List
                    </button>
                  </div>

                  <MailViewer
                    email={selectedEmail}
                    customFolders={customFolders}
                    customLabels={customLabels}
                    currentUserEmail={currentUser?.email}
                    onUpdateReadStatus={handleUpdateReadStatus}
                    onToggleStar={handleToggleStar}
                    onToggleFlag={handleToggleFlag}
                    onMoveToFolder={handleMoveToFolder}
                    onDeleteEmail={handleDeleteEmail}
                    onRestoreEmail={handleRestoreEmail}
                    isRestoring={restoringIds.includes(selectedEmail.id)}
                    onUpdateLabels={handleUpdateLabels}
                    onTriggerComposeAction={handleTriggerComposeAction}
                  />
                </div>
              ) : (
                <div className="flex-1 bg-white flex flex-col items-center justify-center p-6 text-center select-none">
                  <div className="w-14 h-14 bg-blue-50 rounded-full flex items-center justify-center text-blue-500 mb-3 shadow-3xs">
                    <Mail className="w-7 h-7 stroke-1 text-blue-600" />
                  </div>
                  <h3 className="text-xs sm:text-sm font-bold text-gray-800">Tonygists Mail Workplace</h3>
                  <p className="text-[11px] text-gray-400 mt-1 max-w-xs leading-relaxed">
                    Select an email from the list to preview details, or configure custom routing inside the Admin Console.
                  </p>
                  
                  <div className="mt-6 flex items-start gap-2 p-3 bg-blue-50/50 rounded-lg border border-blue-100 max-w-xs text-left shadow-3xs">
                    <Sparkles className="w-4 h-4 flex-shrink-0 text-blue-600 mt-0.5 animate-pulse" />
                    <span className="text-[10px] text-blue-700 font-medium leading-relaxed">Smart insights and instant replies are fully active inside your reading pane. Try selecting a message to experience Tonygists AI smart assistance.</span>
                  </div>
                </div>
              )}
            </div>

          </div>
        ) : null}

        {/* Render Compose View inside Compose tab */}
        {tabs.map((tab) => {
          if (tab.id !== "mail" && tab.id !== "admin" && tab.id !== "settings" && activeTabId === tab.id) {
            return (
              <div key={tab.id} className="flex-1 flex overflow-hidden bg-white z-20">
                <Suspense fallback={<div className="flex-1 flex items-center justify-center text-xs text-gray-400">Loading composer...</div>}>
                  <Composer
                    mailboxes={mailboxes}
                    activeMailbox={activeMailbox}
                    draftData={tab.draftData}
                    onClose={() => {
                      const updated = tabs.filter(t => t.id !== tab.id);
                      setTabs(updated);
                      setActiveTabId("mail");
                    }}
                    onMailSent={() => {
                      setCurrentFolder("sent");
                      const updated = tabs.filter(t => t.id !== tab.id);
                      setTabs(updated);
                      setActiveTabId("mail");
                    }}
                  />
                </Suspense>
              </div>
            );
          }
          return null;
        })}

        {/* Render Control Panel Admin Console inside Admin tab */}
        {activeTabId === "settings" && (
          <div className="flex-1 bg-white z-20 overflow-hidden flex">
            <Suspense fallback={<div className="flex-1 flex items-center justify-center text-xs text-gray-400">Loading mailbox settings...</div>}>
              <SettingsPanel
                activeMailbox={activeMailbox}
                customFolders={customFolders}
                customLabels={customLabels}
                currentUserEmail={currentUser?.email}
                onClose={() => {
                  const updated = tabs.filter(t => t.id !== "settings");
                  setTabs(updated);
                  setActiveTabId("mail");
                }}
              />
            </Suspense>
          </div>
        )}

        {activeTabId === "admin" ? (
          (() => {
            const superAdminEmails = [
              "tonygiststv@gmail.com",
              "tonygists@gmail.com",
              "tonygists2@gmail.com",
              "tonygiststv@tonygistsmail.name.ng"
            ];
            const cleanEmail = currentUser?.email?.trim().toLowerCase();
            const isSuperAdmin = superAdminEmails.includes(cleanEmail) || 
              superAdminEmails.includes(currentUser?.mailboxId?.trim().toLowerCase());

            return isSuperAdmin ? (
              <div className="flex-1 bg-white z-20 overflow-hidden flex">
                <Suspense fallback={<div className="flex-1 flex items-center justify-center text-xs text-gray-400">Loading Admin Console...</div>}>
                  <AdminConsole
                    domains={domains}
                    mailboxes={mailboxes}
                    activeMailbox={activeMailbox}
                    currentUserEmail={currentUser.email}
                    onClose={() => {
                      const updated = tabs.filter(t => t.id !== "admin");
                      setTabs(updated);
                      setActiveTabId("mail");
                    }}
                  />
                </Suspense>
              </div>
            ) : (
              <div className="flex-1 flex flex-col items-center justify-center bg-gray-50 text-center p-6 z-20">
                <ShieldCheck className="w-12 h-12 text-red-500 mb-3" />
                <h2 className="text-sm font-bold text-gray-800 uppercase tracking-wider">Access Denied</h2>
                <p className="text-xs text-gray-500 mt-1 max-w-sm">
                  Only the Super Admin has access to the Admin Console.
                </p>
                <button
                  onClick={() => {
                    const updated = tabs.filter(t => t.id !== "admin");
                    setTabs(updated);
                    setActiveTabId("mail");
                  }}
                  className="mt-4 px-4 py-2 bg-gray-800 hover:bg-gray-900 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  Go Back to Mail
                </button>
              </div>
            );
          })()
        ) : null}

      </div>

      {/* --- EXTERNAL SMTP INCOMING MAIL SIMULATOR MODAL --- */}
      {showSimulator && (
        <div className="fixed inset-0 bg-gray-900/50 backdrop-blur-3xs flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-xl border border-gray-200 shadow-xl w-full max-w-md overflow-hidden relative">
            <div className="px-4 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between">
              <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5 uppercase">
                <ArrowDownCircle className="w-4 h-4 text-emerald-600" /> External SMTP Mail Simulator
              </span>
              <button onClick={() => setShowSimulator(false)} className="text-gray-400 hover:text-gray-700 cursor-pointer"><X className="w-4 h-4" /></button>
            </div>

            <form onSubmit={handleDispatchSimulatedIncomingMail} className="p-4 space-y-3.5">
              <p className="text-[11px] text-gray-400 leading-normal">
                Test custom address routing in real-time! Simulate receiving an email from an external server (e.g. Gmail) to any custom recipient address.
              </p>

              {simStatus && (
                <div className="p-2.5 bg-blue-50 text-blue-800 text-xs font-semibold rounded border border-blue-200 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 animate-pulse text-blue-600" />
                  <span>{simStatus}</span>
                </div>
              )}

              <div className="space-y-1">
                <label className="block text-[10px] font-bold text-gray-500 uppercase">Sender Address (External Email)</label>
                <input
                  type="email"
                  required
                  value={simSender}
                  onChange={(e) => setSimSender(e.target.value)}
                  placeholder="e.g. boss@gmail.com"
                  className="w-full px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-bold text-gray-500 uppercase">Recipient Address (Your Custom Domain)</label>
                <input
                  type="email"
                  required
                  value={simRecipient}
                  onChange={(e) => setSimRecipient(e.target.value)}
                  placeholder="e.g. tony@tonygists.name.ng"
                  className="w-full px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
                <p className="text-[9px] text-gray-400">Works with any address under verified domains, aliases, group lists, or even brand subdomains!</p>
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-bold text-gray-500 uppercase">Subject</label>
                <input
                  type="text"
                  required
                  value={simSubject}
                  onChange={(e) => setSimSubject(e.target.value)}
                  placeholder="Subject"
                  className="w-full px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white focus:ring-1 focus:ring-emerald-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[10px] font-bold text-gray-500 uppercase">Message Body (HTML)</label>
                <textarea
                  required
                  value={simBody}
                  onChange={(e) => setSimBody(e.target.value)}
                  rows={4}
                  className="w-full px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white focus:ring-1 focus:ring-emerald-500 focus:outline-none font-sans"
                />
              </div>

              <button
                type="submit"
                className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded transition-colors cursor-pointer shadow-sm flex items-center justify-center gap-1"
              >
                <ArrowDownCircle className="w-4 h-4" /> Deliver Simulated Email
              </button>
            </form>
          </div>
        </div>
      )}

      {/* --- OFFICIAL PAYSTACK UPGRADE & BILLING MODAL --- */}
      {showUpgradeModal && currentUser && (
        <Suspense fallback={null}>
          <UpgradeModal
            user={currentUser}
            initialVerificationResult={paystackReturnState}
            onClose={() => {
              setShowUpgradeModal(false);
              setPaystackReturnState(null);
            }}
            onUpgradeSuccess={(updatedUser) => {
              localStorage.setItem("tg_mail_user", JSON.stringify(updatedUser));
              setRawCurrentUser(updatedUser);
              triggerManualRefresh();
            }}
          />
        </Suspense>
      )}

      {/* --- STANDALONE CUSTOM DOMAIN REQUEST PORTAL --- */}
      {showCustomDomainPortal && currentUser && (
        <Suspense fallback={null}>
          <CustomDomainPortal
            currentUserEmail={currentUser.email}
            onClose={() => setShowCustomDomainPortal(false)}
          />
        </Suspense>
      )}

      {/* --- ABOUT, PRIVACY, TERMS & CONTACT MODAL --- */}
      {publicInfoPage && (
        <PublicInfoModal
          page={publicInfoPage}
          onSelectPage={setPublicInfoPage}
          onClose={() => setPublicInfoPage(null)}
        />
      )}

      {/* --- IN-APP CONFIRMATION DIALOG MODAL --- */}
      {confirmDialog && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-3xs flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-xl border border-gray-200 shadow-2xl w-full max-w-sm overflow-hidden p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 ${confirmDialog.danger ? "bg-red-50 text-red-600" : "bg-blue-50 text-blue-600"}`}>
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-bold text-gray-900">{confirmDialog.title}</h3>
                <p className="text-xs text-gray-600 mt-1 leading-relaxed">{confirmDialog.message}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-100">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => {
                  const cancelCb = confirmDialog.onCancel;
                  setConfirmDialog(null);
                  cancelCb?.();
                }}
                className="px-3.5 py-1.5 text-xs font-semibold text-gray-600 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmDialog.onConfirm();
                  } finally {
                    setConfirmBusy(false);
                    setConfirmDialog(null);
                  }
                }}
                className={`px-3.5 py-1.5 text-xs font-bold text-white rounded-lg transition-colors cursor-pointer disabled:opacity-60 ${
                  confirmDialog.danger ? "bg-red-600 hover:bg-red-700" : "bg-blue-600 hover:bg-blue-700"
                }`}
              >
                {confirmBusy ? "Working..." : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* --- IN-APP TOAST NOTIFICATIONS --- */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-xs w-full pointer-events-none">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role="status"
              className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl shadow-lg border text-xs font-semibold transition-all ${
                toast.type === "success"
                  ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                  : toast.type === "error"
                    ? "bg-red-50 text-red-900 border-red-200"
                    : toast.type === "warning"
                      ? "bg-amber-50 text-amber-900 border-amber-200"
                      : "bg-blue-50 text-blue-900 border-blue-200"
              }`}
            >
              {toast.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
              ) : toast.type === "error" ? (
                <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0" />
              )}
              <span className="flex-1 leading-snug">{toast.message}</span>
              <button
                type="button"
                onClick={() => setToasts(prev => prev.filter(t => t.id !== toast.id))}
                className="text-gray-400 hover:text-gray-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

    </div>
  );
}
