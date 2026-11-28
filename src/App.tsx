import React, { useState, useEffect, useMemo } from "react";
import { Domain, Mailbox, Email, Folder, Label, MailTab, UserAccount } from "./types";
import { dbService, triggerManualRefresh, onQuotaError, getAuthHeaders } from "./dbService";
import Sidebar from "./components/Sidebar";
import MailList from "./components/MailList";
import MailViewer from "./components/MailViewer";
import Composer from "./components/Composer";
import AdminConsole from "./components/AdminConsole";
import AuthGate from "./components/AuthGate";
import UpgradeModal from "./components/UpgradeModal";
import SettingsPanel from "./components/SettingsPanel";
import CustomDomainPortal from "./components/CustomDomainPortal";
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
  CheckCircle2,
  HelpCircle,
  Globe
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
  const [showCustomDomainPortal, setShowCustomDomainPortal] = useState(false);
  const [globalSearchQuery, setGlobalSearchQuery] = useState("");
  const [showProfileMenu, setShowProfileMenu] = useState(false);
  const [isProfileDeleted, setIsProfileDeleted] = useState(false);
  const [isSuspended, setIsSuspended] = useState(false);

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
        if (retries > 0) {
          console.log("[DEBUG] Auth not ready yet, retrying...");
          await new Promise(resolve => setTimeout(resolve, 500));
          return await checkProfileExists(retries - 1);
        }
        console.warn("Auth not ready after retries, skipping profile check");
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

  // Check server session on initial load
  useEffect(() => {
    const checkSession = async () => {
      try {
        const res = await fetch("/api/auth/me", { headers: getAuthHeaders(), cache: "no-store" });
        if (res.ok) {
          const data = await res.json();
          if (data.authenticated && data.user) {
            setRawCurrentUser(data.user);
            localStorage.setItem("tg_mail_user", JSON.stringify(data.user));
          }
        } else if (res.status === 401) {
          const tok = localStorage.getItem("tg_session_token");
          if (!tok || tok.startsWith("cf-token-")) {
            localStorage.removeItem("tg_session_token");
            localStorage.removeItem("tg_mail_user");
            setRawCurrentUser(null);
          }
        }
      } catch (e) {
        // Session check error or offline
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
    localStorage.removeItem("tg_session_token");
    localStorage.removeItem("tg_mail_user");
    setRawCurrentUser(null);
    setActiveMailbox(null);
    setShowProfileMenu(false);
  };

  // --- Global state variables ---
  const [domains, setDomains] = useState<Domain[]>([]);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [activeMailbox, setActiveMailbox] = useState<Mailbox | null>(() => {
    try {
      const saved = localStorage.getItem("tg_active_mailbox");
      if (saved) return JSON.parse(saved);
      const userSaved = localStorage.getItem("tg_mail_user");
      if (userSaved) {
        const u = JSON.parse(userSaved);
        const mbId = (u.mailboxId || u.email || "tonygiststv@tonygistsmail.name.ng").trim().toLowerCase();
        return {
          id: mbId,
          name: u.name || mbId.split("@")[0],
          domain: mbId.split("@")[1] || "tonygistsmail.name.ng",
          ownerId: u.email || mbId,
          avatarColor: "#007eff",
          createdAt: Date.now()
        };
      }
    } catch (e) {}
    return {
      id: "tonygiststv@tonygistsmail.name.ng",
      name: "Tony Gists Mail",
      domain: "tonygistsmail.name.ng",
      ownerId: "tonygiststv@gmail.com",
      avatarColor: "#007eff",
      createdAt: Date.now()
    };
  });
  const [emails, setEmails] = useState<Email[]>([]);
  const [customFolders, setCustomFolders] = useState<Folder[]>([]);
  const [customLabels, setCustomLabels] = useState<Label[]>([]);
  const [inboxUnreadCount, setInboxUnreadCount] = useState<number>(0);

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
  const [emailsHasMore, setEmailsHasMore] = useState<boolean>(false);
  const [emailsError, setEmailsError] = useState<string | null>(null);
  const [quotaError, setQuotaError] = useState<boolean>(false);
  const [dismissedQuotaError, setDismissedQuotaError] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [isEmailsLoading, setIsEmailsLoading] = useState<boolean>(true);
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const showToast = (type: "success" | "error", message: string) => {
    setToast({ type, message });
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
    if (!currentUser) return;

    const isSuperAdmin = currentUser.email.trim().toLowerCase() === "tonygiststv@gmail.com" || (currentUser.mailboxId && currentUser.mailboxId.trim().toLowerCase() === "tonygiststv@tonygistsmail.name.ng");
    const userDomain = currentUser.mailboxId ? currentUser.mailboxId.split("@")[1] : undefined;

    let cancelled = false;
    const initTimer = setTimeout(() => {
      if (cancelled) return;
      dbService.cleanLocalStorageFolders();
      dbService.seedInitialDataIfEmpty(currentUser.email).catch((err) => {
        console.error("Failed to seed initial data:", err);
      });
      dbService.cleanupDuplicateFoldersAndMigrateEmails(currentUser.mailboxId || currentUser.email).catch((err) => {
        console.warn("Background folder cleanup warning:", err);
      });
    }, 1500);

    // 2. Subscribe to general collections (optimized to restrict scope based on permissions)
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
      currentUser.mailboxId,
      isSuperAdmin
    );

    return () => {
      cancelled = true;
      clearTimeout(initTimer);
      unsubDomains();
      unsubMailboxes();
    };
  }, [currentUser]);

  // --- Active Mailbox selection relative to current logged in user ---
  useEffect(() => {
    if (currentUser) {
      const isSuperAdmin = currentUser.email.trim().toLowerCase() === "tonygiststv@gmail.com" || (currentUser.mailboxId && currentUser.mailboxId.trim().toLowerCase() === "tonygiststv@tonygistsmail.name.ng");
      if (!isSuperAdmin) {
        // Enforce signed users strictly access their own mailbox only
        const targetMbId = currentUser.mailboxId || currentUser.email;
        const userMb = mailboxes.find(m => m.id.toLowerCase() === targetMbId.toLowerCase());
        if (userMb) {
          if (!activeMailbox || activeMailbox.id !== userMb.id) {
            setActiveMailbox(userMb);
          }
        } else {
          // Set static mailbox representation for signed user's own email so they NEVER switch to someone else's email
          const ownMb: Mailbox = {
            id: targetMbId,
            name: currentUser.name || targetMbId.split("@")[0],
            domain: targetMbId.split("@")[1] || "tonygistsmail.name.ng",
            ownerId: currentUser.email,
            avatarColor: "#007eff",
            createdAt: Date.now()
          };
          if (!activeMailbox || activeMailbox.id !== ownMb.id) {
            setActiveMailbox(ownMb);
          }
        }
      } else {
        // Super admin (tonygiststv@tonygistsmail.name.ng) can select any mailbox
        if (!activeMailbox || activeMailbox.id.toLowerCase().endsWith("@gmail.com")) {
          const defaultMb = mailboxes.find(m => m.id === "tonygiststv@tonygistsmail.name.ng") || mailboxes.find(m => !m.id.toLowerCase().endsWith("@gmail.com")) || mailboxes[0];
          if (defaultMb) {
            setActiveMailbox(defaultMb);
          }
        }
      }
    }
  }, [currentUser, mailboxes, activeMailbox?.id]);

  // Auto-sync received emails from Resend Receiving API periodically and on mailbox load
  useEffect(() => {
    if (!currentUser) return;
    const syncResend = () => {
      fetch("/api/mail/sync-receiving", {
        method: "POST",
        headers: getAuthHeaders()
      })
        .then(r => r.json())
        .then(res => {
          if (res && res.result && res.result.totalSaved > 0) {
            triggerManualRefresh();
          }
        })
        .catch(() => {});
    };

    // Immediate sync on load
    syncResend();

    // Periodic sync every 25 seconds
    const interval = setInterval(syncResend, 25000);
    return () => clearInterval(interval);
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

  // --- Reset page and folder filters when mailbox changes ---
  useEffect(() => {
    if (!activeMailbox) return;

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
    setIsEmailsLoading(true);
    setEmailsError(null);

    const unsubEmails = dbService.subscribeEmails(
      activeMailbox.id,
      (data) => {
        setEmails(data);
        setSelectedEmail((prev) => {
          if (!prev) return null;
          const match = data.find((e) => e.id === prev.id);
          if (!match) return prev;
          return {
            ...prev,
            read: match.read,
            isRead: (match as any).isRead,
            starred: match.starred,
            flagged: match.flagged,
            folder: match.folder,
            labels: match.labels
          };
        });
      },
      currentFolder,
      emailLimit,
      false,
      () => setIsEmailsLoading(false),
      {
        onMeta: ({ hasMore, inboxUnreadCount: srvUnread }) => {
          setEmailsHasMore(hasMore);
          if (typeof srvUnread === "number") {
            setInboxUnreadCount(srvUnread);
          }
          setEmailsError(null);
        },
        onError: (errMsg) => {
          setEmailsError(errMsg);
        }
      }
    );

    return () => {
      unsubEmails();
    };
  }, [activeMailbox?.id, currentFolder, emailLimit]);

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
      await fetch("/api/mail/sync-receiving", {
        method: "POST",
        headers: getAuthHeaders()
      }).catch(() => {});
      await triggerManualRefresh();
    } catch (err: any) {
      console.error("Manual refresh error:", err);
      showToast("error", err?.message || "Failed to refresh mailbox. Please try again.");
    } finally {
      setIsRefreshing(false);
    }
  };

  // --- Database Update Proxies for Mail list & detail operations ---
  const handleUpdateReadStatus = async (id: string, read: boolean) => {
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, read, isRead: read } : prev));
    try {
      await dbService.updateEmailReadStatus(id, read, targetMailbox);
    } catch (err: any) {
      console.error("Failed to update read status:", err);
      setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, read: !read, isRead: !read } : prev));
      showToast("error", err?.message || "Failed to update read status. Please retry.");
    }
  };

  const handleToggleStar = async (id: string, starred: boolean) => {
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, starred } : prev));
    try {
      await dbService.toggleEmailStarred(id, starred, targetMailbox);
    } catch (err: any) {
      console.error("Failed to update star status:", err);
      setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, starred: !starred } : prev));
      showToast("error", err?.message || "Failed to update star status. Please retry.");
    }
  };

  const handleToggleFlag = async (id: string, flagged: boolean) => {
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, flagged } : prev));
    try {
      await dbService.toggleEmailFlagged(id, flagged, targetMailbox);
    } catch (err: any) {
      console.error("Failed to update flag status:", err);
      setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, flagged: !flagged } : prev));
      showToast("error", err?.message || "Failed to update flag status. Please retry.");
    }
  };

  const handleMoveToFolder = async (id: string, folder: string) => {
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    try {
      await dbService.moveEmailToFolder(id, folder, targetMailbox);
      setSelectedEmail((prev) => (prev && prev.id === id ? null : prev));
      showToast("success", `Moved email to ${folder}.`);
    } catch (err: any) {
      console.error("Failed to move email:", err);
      showToast("error", `Could not move email: ${err.message || "Operation failed"}`);
    }
  };

  const handleDeleteEmail = async (id: string) => {
    const email = emails.find(e => e.id === id) || (selectedEmail?.id === id ? selectedEmail : null);
    if (!email) return;

    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    try {
      if (email.folder === "trash" || email.deleted) {
        if (confirm("Delete this email permanently? This action is irreversible.")) {
          await dbService.deleteEmailPermanently(id, targetMailbox);
          setSelectedEmail((prev) => (prev && prev.id === id ? null : prev));
          showToast("success", "Email permanently deleted.");
        }
      } else {
        await dbService.moveEmailToFolder(id, "trash", targetMailbox);
        setSelectedEmail((prev) => (prev && prev.id === id ? null : prev));
        showToast("success", "Moved email to Trash.");
      }
    } catch (err: any) {
      console.error("Failed to delete email:", err);
      showToast("error", `Could not delete email: ${err?.message || "Operation failed"}`);
    }
  };

  const handleRestoreEmail = async (id: string) => {
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    try {
      await dbService.restoreEmailFromTrash(id, targetMailbox);
      setSelectedEmail((prev) => (prev && prev.id === id ? null : prev));
      showToast("success", "Restored email to Inbox.");
    } catch (err: any) {
      console.error("Failed to restore email:", err);
      showToast("error", `Could not restore email: ${err?.message || "Operation failed"}`);
    }
  };

  const handleBulkDeleteEmails = async (ids: string[]) => {
    if (ids.length === 0) return;
    const targetEmails = emails.filter(e => ids.includes(e.id));
    const inTrash = currentFolder.toLowerCase() === "trash" || targetEmails.some(e => e.folder === "trash" || e.deleted);
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;

    try {
      if (inTrash) {
        if (confirm(`Delete the selected ${ids.length} email(s) permanently? This action is irreversible.`)) {
          await dbService.bulkDeleteEmailsPermanently(ids, targetMailbox);
          setSelectedEmail((prev) => (prev && ids.includes(prev.id) ? null : prev));
          showToast("success", `Permanently deleted ${ids.length} email(s).`);
        }
      } else {
        await dbService.bulkMoveEmailsToFolder(ids, "trash", targetMailbox);
        setSelectedEmail((prev) => (prev && ids.includes(prev.id) ? null : prev));
        showToast("success", `Moved ${ids.length} email(s) to Trash.`);
      }
    } catch (err: any) {
      console.error("Failed to bulk delete emails:", err);
      showToast("error", `Could not delete selected emails: ${err?.message || "Operation failed"}`);
    }
  };

  const handleBulkRestoreEmails = async (ids: string[]) => {
    if (ids.length === 0) return;
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    try {
      await dbService.bulkRestoreEmailsFromTrash(ids, targetMailbox);
      setSelectedEmail((prev) => (prev && ids.includes(prev.id) ? null : prev));
      showToast("success", `Restored ${ids.length} email(s) to Inbox.`);
    } catch (err: any) {
      console.error("Failed to bulk restore emails:", err);
      showToast("error", `Could not restore selected emails: ${err.message || "Operation failed"}`);
    }
  };

  const handleEmptyTrash = async () => {
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    try {
      await dbService.emptyTrash(targetMailbox);
      setSelectedEmail(null);
      await triggerManualRefresh();
      showToast("success", "Trash emptied permanently.");
    } catch (err: any) {
      console.error("Failed to empty trash:", err);
      showToast("error", `Could not empty trash: ${err.message || "Operation failed"}`);
    }
  };

  const handleBulkMoveToFolder = async (ids: string[], folder: string) => {
    if (ids.length === 0) return;
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    try {
      await dbService.bulkMoveEmailsToFolder(ids, folder, targetMailbox);
      setSelectedEmail((prev) => (prev && ids.includes(prev.id) ? null : prev));
      showToast("success", `Moved ${ids.length} email(s) to ${folder}.`);
    } catch (err: any) {
      console.error("Failed to bulk move emails:", err);
      showToast("error", `Could not move selected emails: ${err.message || "Operation failed"}`);
    }
  };

  const handleBulkUpdateReadStatus = async (ids: string[], read: boolean) => {
    if (ids.length === 0) return;
    const targetMailbox = activeMailbox?.id || rawCurrentUser?.mailboxId || rawCurrentUser?.email;
    setSelectedEmail((prev) => (prev && ids.includes(prev.id) ? { ...prev, read, isRead: read } : prev));
    try {
      await dbService.bulkUpdateEmailReadStatus(ids, read, targetMailbox);
      showToast("success", `Marked ${ids.length} email(s) as ${read ? "read" : "unread"}.`);
    } catch (err: any) {
      console.error("Failed to bulk update read status:", err);
      setSelectedEmail((prev) => (prev && ids.includes(prev.id) ? { ...prev, read: !read, isRead: !read } : prev));
      showToast("error", `Could not update selected emails: ${err?.message || "Operation failed"}`);
    }
  };

  const handleUpdateLabels = async (id: string, labels: string[]) => {
    try {
      await dbService.updateEmailLabels(id, labels);
      setSelectedEmail((prev) => (prev && prev.id === id ? { ...prev, labels } : prev));
    } catch (err: any) {
      showToast("error", err?.message || "Failed to update email labels.");
    }
  };

  // --- Compose triggers (Reply / Forward / Edit Draft) ---
  const handleTriggerComposeAction = (
    actionType: "reply" | "replyAll" | "forward",
    originalEmail: Email,
    draftedText?: string
  ) => {
    let to = originalEmail.from;
    let cc = "";
    let subject = originalEmail.subject;
    if (!subject.startsWith("Re:")) {
      subject = `Re: ${subject}`;
    }

    if (actionType === "replyAll") {
      const activeMbEmail = (activeMailbox?.id || "").toLowerCase();
      const allTo = originalEmail.to.split(/[,\s;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
      const allCc = (originalEmail.cc || []).flatMap(c => c.split(/[,\s;]+/).map(e => e.trim().toLowerCase())).filter(Boolean);
      const otherRecipients = Array.from(new Set([...allTo, ...allCc])).filter(e => e !== activeMbEmail && e !== originalEmail.from.toLowerCase());
      cc = otherRecipients.join(", ");
    } else if (actionType === "forward") {
      to = "";
      subject = originalEmail.subject.startsWith("Fwd:") ? originalEmail.subject : `Fwd: ${originalEmail.subject}`;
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

    const rawToAddr = (originalEmail.to || "").split(",")[0]?.trim() || "";
    const angleMatch = rawToAddr.match(/<([^>]+)>/);
    const extractedToEmail = (angleMatch ? angleMatch[1] : rawToAddr).trim().toLowerCase();
    const replyFromAddress = (activeMailbox?.id || extractedToEmail || currentUser?.mailboxId || "").trim().toLowerCase();

    const newTabId = `compose-${Date.now()}`;
    const newTab: MailTab = {
      id: newTabId,
      type: "compose",
      title: `Reply: ${originalEmail.subject.substring(0, 15)}...`,
      draftData: {
        from: replyFromAddress,
        to,
        cc,
        subject,
        body: defaultReplyHTML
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
        attachments: draftEmail.attachments || []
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
      showToast("error", "Access denied. Only the super admin (tonygiststv@tonygistsmail.name.ng) is authorized to access the Admin Console.");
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
      const q = globalSearchQuery.toLowerCase();
      const subjectMatch = (email.subject || "").toLowerCase().includes(q);
      const bodyMatch = (email.body || "").toLowerCase().includes(q);
      const senderMatch = (email.fromName || "").toLowerCase().includes(q) || (email.from || "").toLowerCase().includes(q);
      const recipientMatch = (email.to || "").toLowerCase().includes(q);
      return subjectMatch || bodyMatch || senderMatch || recipientMatch;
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

  useEffect(() => {
    if (currentFolder === "inbox") {
      const count = emails.filter(e => e && (e.folder || "inbox").trim().toLowerCase() === "inbox" && !e.read).length;
      setInboxUnreadCount(count);
    }
  }, [emails, currentFolder]);

  const unreadCount = currentFolder === "inbox" 
    ? emails.filter(e => e && (e.folder || "inbox").trim().toLowerCase() === "inbox" && !e.read).length
    : inboxUnreadCount;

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
      <header className="h-11 bg-white border-b border-gray-200 px-3 sm:px-4 flex items-center justify-between shadow-2xs flex-shrink-0 z-10">
        <div className="flex items-center gap-2">
          {/* Mobile sidebar expansion trigger (Requirement 6) */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="lg:hidden p-1.5 hover:bg-gray-100 rounded text-gray-600 transition-colors"
          >
            <Menu className="w-4.5 h-4.5" />
          </button>

          <div className="flex items-center gap-1.5">
            <img 
              src="/logo.jpg" 
              className="w-5.5 h-5.5 rounded object-cover shadow-xs border border-gray-200" 
              alt="logo" 
            />
            <span className="text-xs sm:text-sm font-extrabold text-gray-950 tracking-tight flex items-center gap-1">
              Tonygists Mail
              <span className="text-[8px] font-extrabold px-1.5 py-0.2 bg-blue-50 text-blue-700 rounded-full border border-blue-100 hidden sm:inline-block uppercase tracking-wider">Workplace</span>
            </span>
          </div>
        </div>

        {/* Global Search box (Middle) */}
        <div className="flex items-center w-36 xs:w-48 sm:w-64 lg:w-80 relative">
          <input
            type="text"
            value={globalSearchQuery}
            onChange={(e) => setGlobalSearchQuery(e.target.value)}
            placeholder="Search across all custom mailboxes..."
            className="w-full pl-8 pr-8 py-1 bg-gray-100 border-none rounded text-[11px] placeholder-gray-400 outline-none text-gray-700 focus:ring-1 focus:ring-blue-500"
          />
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5" />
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
        <div className="flex items-center gap-1.5 sm:gap-2">
          
          {/* Custom Domain Request Module Button */}
          <button
            onClick={() => setShowCustomDomainPortal(true)}
            className="flex items-center gap-1 px-2.5 py-1 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 text-white font-extrabold text-[10px] sm:text-[11px] rounded border border-blue-600 transition-all shadow-3xs cursor-pointer uppercase tracking-wider"
            title="Request Custom Domain or CBT Portal"
          >
            <Globe className="w-3.5 h-3.5 animate-pulse" />
            <span className="hidden xs:inline">Request Domain</span>
          </button>

          {/* External Email SMTP Simulator Tool */}
          <button
            onClick={() => setShowSimulator(true)}
            className="flex items-center gap-1 px-2 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-extrabold text-[10px] rounded border border-emerald-200 transition-colors shadow-3xs cursor-pointer uppercase tracking-wider"
          >
            <ArrowDownCircle className="w-3.5 h-3.5 text-emerald-600" />
            <span className="hidden xs:inline">Simulate</span>
          </button>



          {(currentUser?.email?.trim().toLowerCase() === "tonygiststv@gmail.com" || currentUser?.email?.trim().toLowerCase() === "tonygists@gmail.com") && (
            <button
              onClick={handleOpenAdmin}
              className="flex items-center gap-1 px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 font-extrabold text-[10px] sm:text-[11px] rounded border border-blue-200 transition-colors shadow-2xs cursor-pointer uppercase tracking-wider"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              <span className="hidden sm:inline">Admin Console</span>
              <span className="sm:hidden">Admin</span>
            </button>
          )}

          <div className="w-px h-5 bg-gray-200 hidden sm:block" />

          {/* User Profile Avatar Card with logout capability */}
          {activeMailbox ? (
            <div className="relative">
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
                <div className="text-left hidden lg:block select-none leading-none">
                  <div className="text-[11px] font-extrabold text-gray-800 leading-none">{activeMailbox.name}</div>
                  <div className="text-[8px] font-mono text-gray-400 mt-0.5 leading-none">{activeMailbox.id}</div>
                </div>
                <LogOut 
                  onClick={(e) => {
                    e.stopPropagation();
                    handleLogout();
                  }}
                  className="w-3 h-3 text-gray-400 hover:text-red-600 hidden sm:block ml-0.5" 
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

      {/* 2. Multiple workspace tab bar (Replicating Zoho Mail's tab system) */}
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

      {/* 3. Main Workspace Area */}
      <div className="flex-1 flex overflow-hidden relative">
        
        {/* Mobile slide-out drawer backdrop */}
        {mobileMenuOpen && (
          <div 
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden fixed inset-0 bg-gray-900/40 z-30 transition-opacity"
          />
        )}

        {/* Sidebar Container (Responsive Slider & Desktop Fixed) */}
        <div className={`
          fixed lg:relative top-0 bottom-0 left-0 w-72 bg-white border-r border-gray-200 z-40 transition-transform duration-300 transform 
          ${mobileMenuOpen ? "translate-x-0 flex" : "-translate-x-full hidden lg:flex"} lg:translate-x-0 flex-shrink-0 h-full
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
            totalEmailsCount={emails.length}
            onTriggerUpgrade={() => setShowUpgradeModal(true)}
            currentUserEmail={currentUser.email}
          />
        </div>

        {/* MAIN MAIL WORKSPACE (Split panels responsive toggling) */}
        {activeTabId === "mail" ? (
          <div className="flex-1 flex overflow-hidden bg-white">
            
            {/* Middle Mail items list */}
            <div className={`
              w-full lg:w-80 xl:w-96 flex-shrink-0 h-full border-r border-gray-200 bg-white
              ${currentMobilePanel === "viewer" && selectedEmail ? "hidden lg:block" : "block"}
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
                    setSelectedEmail(email);
                    setCurrentMobilePanel("viewer");
                    if (!email.read) {
                      handleUpdateReadStatus(email.id, true);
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
                onEmptyTrash={handleEmptyTrash}
                currentFolderName={globalSearchQuery ? `SEARCH: "${globalSearchQuery}"` : currentFolder.toUpperCase()}
                onNextPage={() => setEmailLimit(prev => prev + 20)}
                hasMore={emailsHasMore}
                onManualRefresh={handleManualRefresh}
                isRefreshing={isRefreshing}
                isLoading={isEmailsLoading}
                error={emailsError}
                onRetry={handleManualRefresh}
              />
            </div>

            {/* Right Detailed Reading Area */}
            <div className={`
              flex-1 h-full bg-white flex flex-col overflow-hidden
              ${currentMobilePanel !== "viewer" || !selectedEmail ? "hidden lg:flex" : "flex"}
            `}>
              {selectedEmail ? (
                <div className="flex-1 flex flex-col overflow-hidden relative">
                  
                  {/* Mobile Back Button */}
                  <div className="lg:hidden px-4 py-2 bg-gray-50 border-b border-gray-100 flex items-center">
                    <button
                      onClick={() => setCurrentMobilePanel("list")}
                      className="flex items-center gap-1 text-xs font-bold text-blue-600"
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
          if (tab.id !== "mail" && tab.id !== "admin" && activeTabId === tab.id) {
            return (
              <div key={tab.id} className="flex-1 flex overflow-hidden bg-white z-20">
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
              </div>
            );
          }
          return null;
        })}

        {/* Render Control Panel Admin Console inside Admin tab */}
        {activeTabId === "settings" && (
          <div className="flex-1 bg-white z-20 overflow-hidden">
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
              <div className="flex-1 bg-white z-20 overflow-hidden">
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

      {/* --- SECURE PLAN UPGRADE PAYSTACK MODAL --- */}
      {showUpgradeModal && currentUser && (
        <UpgradeModal
          user={currentUser}
          onClose={() => setShowUpgradeModal(false)}
          onUpgradeSuccess={(updatedUser) => {
            setRawCurrentUser(updatedUser);
            // Refresh storage indicators
          }}
        />
      )}

      {/* --- STANDALONE CUSTOM DOMAIN REQUEST PORTAL --- */}
      {showCustomDomainPortal && currentUser && (
        <CustomDomainPortal
          currentUserEmail={currentUser.email}
          onClose={() => setShowCustomDomainPortal(false)}
        />
      )}

      {/* --- STATUS TOAST NOTIFICATION --- */}
      {toast && (
        <div className="fixed bottom-4 right-4 z-50 max-w-sm">
          <div className={`flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg shadow-lg border text-xs font-semibold ${
            toast.type === "error"
              ? "bg-red-50 text-red-800 border-red-200"
              : "bg-emerald-50 text-emerald-800 border-emerald-200"
          }`}>
            {toast.type === "error" ? (
              <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            )}
            <span className="flex-1">{toast.message}</span>
            <button
              onClick={() => setToast(null)}
              className="text-gray-400 hover:text-gray-700 cursor-pointer"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

    </div>
  );
}
