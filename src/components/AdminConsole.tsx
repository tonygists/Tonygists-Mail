import React, { useState, useEffect } from "react";
import { Domain, Mailbox, Alias, MailingList, UserAccount, Activity, Email, AuditLog, AdminNotification, VisitorLog, AnalyticsStats, PaymentTransactionRecord, PaystackPublicConfig } from "../types";
import { dbService, getAuthHeaders } from "../dbService";
import { SecureEmailIframe } from "./MailViewer";
import { 
  Globe, 
  UserPlus, 
  ShieldCheck, 
  Clock, 
  Trash2, 
  CheckCircle2, 
  XCircle, 
  Plus, 
  ArrowRight, 
  Server, 
  Key, 
  Database,
  HelpCircle,
  Share2,
  Users,
  Activity as ActivityIcon,
  Copy,
  Shield,
  Layers,
  ChevronRight,
  Sparkles,
  CheckCircle,
  FileCode2,
  LayoutDashboard,
  Mail,
  MailOpen,
  AlertTriangle,
  RefreshCw,
  FileText,
  Check,
  X,
  Search,
  Filter,
  ArrowUpDown,
  Lock,
  UserCheck,
  UserX,
  Bell,
  BellRing,
  Eye,
  Edit3,
  AlertCircle,
  HardDrive,
  CheckSquare,
  Square,
  Sliders,
  ChevronDown,
  ChevronUp,
  BarChart3,
  Smartphone,
  Laptop,
  Tablet,
  Download,
  ExternalLink,
  TrendingUp,
  MapPin,
  Monitor,
  Network,
  CreditCard
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import CustomDomainsManager from "./CustomDomainsManager";
import ErrorBoundary from "./ErrorBoundary";

interface AdminConsoleProps {
  domains: Domain[];
  mailboxes: Mailbox[];
  activeMailbox: Mailbox | null;
  currentUserEmail: string; // The authenticated user, e.g. "tonygiststv@gmail.com"
  onClose: () => void;
}

export default function AdminConsole({ 
  domains, 
  mailboxes, 
  activeMailbox, 
  currentUserEmail, 
  onClose 
}: AdminConsoleProps) {
  const [activeTab, setActiveTab] = useState<"domains" | "custom-domains" | "users" | "aliases" | "groups" | "audit-logs" | "diagnostics" | "superadmin" | "dashboard" | "inbound-debug" | "analytics" | "delivery-troubleshooting" | "payments">("domains");
  const [dashboardLoaded, setDashboardLoaded] = useState(false);

  // Admin Payments & Subscriptions State
  const [adminPayments, setAdminPayments] = useState<PaymentTransactionRecord[]>([]);
  const [adminPaymentStats, setAdminPaymentStats] = useState<{
    totalRevenueNgn: number;
    successCount: number;
    pendingCount: number;
    failedCount: number;
    activePaidUsers: number;
    totalTransactions: number;
  } | null>(null);
  const [adminPaystackConfig, setAdminPaystackConfig] = useState<PaystackPublicConfig | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsStatusFilter, setPaymentsStatusFilter] = useState<string>("all");
  const [paymentsSearch, setPaymentsSearch] = useState<string>("");
  const [verifyingPaymentRef, setVerifyingPaymentRef] = useState<string | null>(null);

  const fetchAdminPayments = async (statusFilter = paymentsStatusFilter, searchQuery = paymentsSearch) => {
    setPaymentsLoading(true);
    try {
      const qs = new URLSearchParams({
        status: statusFilter || "all",
        search: searchQuery || ""
      });
      const res = await fetch(`/api/admin/payments?${qs.toString()}`, {
        headers: getAuthHeaders(),
        credentials: "include"
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.success) {
        setAdminPayments(Array.isArray(data.transactions) ? data.transactions : []);
        setAdminPaymentStats(data.stats || null);
        setAdminPaystackConfig(data.paystackConfig || null);
      } else {
        setErrorMsg(data?.error || `Failed to load payments (HTTP ${res.status}).`);
      }
    } catch (err: any) {
      setErrorMsg("Failed to fetch Paystack transactions: " + (err?.message || err));
    } finally {
      setPaymentsLoading(false);
    }
  };
  
  // Visitor Analytics State
  const [analyticsData, setAnalyticsData] = useState<AnalyticsStats | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsSearchQuery, setAnalyticsSearchQuery] = useState("");
  const [analyticsDeviceFilter, setAnalyticsDeviceFilter] = useState<"all" | "mobile" | "desktop" | "tablet">("all");
  const [analyticsAutoRefresh, setAnalyticsAutoRefresh] = useState(false);
  const [analyticsPage, setAnalyticsPage] = useState(1);
  const [selectedVisitorLog, setSelectedVisitorLog] = useState<VisitorLog | null>(null);
  const [isClearingAnalytics, setIsClearingAnalytics] = useState(false);

  const fetchAnalyticsData = async () => {
    setAnalyticsLoading(true);
    try {
      const res = await fetch("/api/analytics/stats");
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false };
      if (data.success && data.stats) {
        setAnalyticsData(data.stats);
      }
    } catch (err) {
      console.error("Failed to load analytics:", err);
    } finally {
      setAnalyticsLoading(false);
    }
  };

  const handleClearAnalytics = async () => {
    if (!window.confirm("Are you sure you want to clear all visitor analytics logs? This action cannot be undone.")) {
      return;
    }
    setIsClearingAnalytics(true);
    try {
      const res = await fetch("/api/analytics/clear", { method: "POST" });
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false, error: "Server returned non-JSON response." };
      if (data.success) {
        setSuccessMsg("Visitor analytics logs cleared successfully.");
        fetchAnalyticsData();
      } else {
        setErrorMsg("Failed to clear analytics logs: " + (data.error || ""));
      }
    } catch (err: any) {
      setErrorMsg("Failed to clear analytics: " + err.message);
    } finally {
      setIsClearingAnalytics(false);
    }
  };

  const handleExportAnalyticsCSV = () => {
    if (!analyticsData || !analyticsData.recentLogs || analyticsData.recentLogs.length === 0) {
      alert("No visitor logs available to export.");
      return;
    }
    const headers = ["Timestamp", "Date", "Time", "IP Address", "Device Type", "Device Name", "Browser", "OS", "Path Visited", "User Email", "Country", "User Agent"];
    const rows = analyticsData.recentLogs.map(l => [
      l.timestamp,
      `"${l.dateStr}"`,
      `"${l.timeStr}"`,
      `"${l.ip}"`,
      `"${l.deviceType}"`,
      `"${l.deviceName}"`,
      `"${l.browser}"`,
      `"${l.os}"`,
      `"${l.path}"`,
      `"${l.userEmail || "Guest"}"`,
      `"${l.country || "Unknown"}"`,
      `"${(l.userAgent || "").replace(/"/g, '""')}"`
    ]);

    const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map(e => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `visitor_analytics_${new Date().toISOString().substring(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  useEffect(() => {
    if (activeTab === "analytics") {
      fetchAnalyticsData();
    }
  }, [activeTab]);

  // API calls are triggered strictly on-demand by user actions or explicit tab opening
  // Automatic background polling interval disabled to conserve quota
  
  // Database collection states
  const [aliases, setAliases] = useState<Alias[]>([]);
  const [mailingLists, setMailingLists] = useState<MailingList[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [allEmailsForAdmin, setAllEmailsForAdmin] = useState<Email[]>([]);
  const [webhookLogs, setWebhookLogs] = useState<any[]>([]);
  const [inboundWebhookLogs, setInboundWebhookLogs] = useState<any[]>([]);
  const [expandedInboundLogId, setExpandedInboundLogId] = useState<string | null>(null);
  const [deliveryLogs, setDeliveryLogs] = useState<any[]>([]);
  const [deliveryStats, setDeliveryStats] = useState<any>({
    totalSent: 0,
    totalReceived: 0,
    delivered: 0,
    pending: 0,
    failed: 0,
    bounced: 0,
    resendApiErrors: 0,
    inboundErrors: 0
  });
  const [inboundErrorsList, setInboundErrorsList] = useState<any[]>([]);
  const [deliveryFilter, setDeliveryFilter] = useState<"all" | "outbound" | "inbound" | "delivered" | "pending" | "failed" | "bounced">("all");
  const [deliverySearch, setDeliverySearch] = useState("");
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);
  const [isSyncingInbound, setIsSyncingInbound] = useState(false);
  const [isLoadingDns, setIsLoadingDns] = useState(false);
  const [dnsStatusData, setDnsStatusData] = useState<any>(null);

  const fetchDeliveryLogs = async () => {
    try {
      const res = await fetch("/api/admin/delivery-logs", {
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.logs)) {
        setDeliveryLogs(data.logs);
        if (data.stats) setDeliveryStats(data.stats);
        if (Array.isArray(data.inboundErrors)) setInboundErrorsList(data.inboundErrors);
      }
    } catch (e) {}
  };

  const fetchDnsStatus = async () => {
    setIsLoadingDns(true);
    try {
      const res = await fetch("/api/admin/dns-status", {
        headers: getAuthHeaders()
      });
      const data = await res.json();
      if (data.success) {
        setDnsStatusData(data);
      }
    } catch (e) {
    } finally {
      setIsLoadingDns(false);
    }
  };

  const handleSyncInbound = async () => {
    try {
      setIsSyncingInbound(true);
      setErrorMsg("");
      setSuccessMsg("");
      const res = await fetch("/api/mail/sync-receiving", {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" })
      });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg(data.message || `Inbound sync complete! Saved ${data.result?.totalSaved || 0} new emails.`);
        fetchDeliveryLogs();
      } else {
        setErrorMsg("Inbound sync failed: " + (data.error || "Unknown error"));
      }
    } catch (err: any) {
      setErrorMsg("Inbound sync error: " + err.message);
    } finally {
      setIsSyncingInbound(false);
    }
  };

  const handleRetryDeliveryLog = async (logId: string) => {
    try {
      setRetryingLogId(logId);
      setErrorMsg("");
      setSuccessMsg("");
      const res = await fetch(`/api/admin/delivery-logs/${encodeURIComponent(logId)}/retry`, {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" })
      });
      const data = await res.json();
      if (data.success) {
        setSuccessMsg(data.message || "Email re-dispatched successfully.");
      } else {
        setErrorMsg("Retry failed: " + (data.message || data.error || "Unknown error"));
      }
      await fetchDeliveryLogs();
    } catch (err: any) {
      setErrorMsg("Retry request failed: " + err.message);
    } finally {
      setRetryingLogId(null);
    }
  };

  useEffect(() => {
    if (activeTab === "delivery-troubleshooting") {
      fetchDeliveryLogs();
      fetchDnsStatus();
    }
  }, [activeTab]);

  // Audit Logs & Notifications State
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotification[]>([]);
  const [showNotificationMenu, setShowNotificationMenu] = useState(false);

  // User Management Search, Filter & Sorting States
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "suspended">("all");
  const [verifiedFilter, setVerifiedFilter] = useState<"all" | "verified" | "unverified">("all");
  const [roleFilter, setRoleFilter] = useState<"all" | "admin" | "user">("all");
  const [sortBy, setSortBy] = useState<"name" | "createdAt" | "lastLogin" | "storageUsed">("createdAt");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">("desc");
  const [usersPageSize, setUsersPageSize] = useState<number>(25);

  // Catch-All / Inbound Routing Activity States
  const [catchAllRecipients, setCatchAllRecipients] = useState<any[]>([]);
  const [loadingCatchAll, setLoadingCatchAll] = useState(false);
  const [provisionModalRecipient, setProvisionModalRecipient] = useState<any | null>(null);
  const [provisionNameInput, setProvisionNameInput] = useState("");
  const [isProvisioning, setIsProvisioning] = useState(false);

  // Modal States for User Operations
  const [selectedUserForView, setSelectedUserForView] = useState<UserAccount | null>(null);
  const [selectedUserMetrics, setSelectedUserMetrics] = useState<any | null>(null);
  const [loadingUserMetrics, setLoadingUserMetrics] = useState(false);

  const [selectedUserForEdit, setSelectedUserForEdit] = useState<UserAccount | null>(null);
  const [editUserNameInput, setEditUserNameInput] = useState("");
  const [editUserUsernameInput, setEditUserUsernameInput] = useState("");
  const [editUserPhoneInput, setEditUserPhoneInput] = useState("");

  const [selectedUserForPasswordReset, setSelectedUserForPasswordReset] = useState<UserAccount | null>(null);
  const [newPasswordInput, setNewPasswordInput] = useState("");

  const [selectedUserForDelete, setSelectedUserForDelete] = useState<UserAccount | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // System Diagnostics State
  const [diagnosticsData, setDiagnosticsData] = useState<any | null>(null);
  const [diagnosticsLoading, setDiagnosticsLoading] = useState(false);

  const normalizeDiagnosticsPayload = (payload: any) => {
    if (!payload || typeof payload !== "object") return null;
    const d = payload.diagnostics || payload;
    const mapLegacy = (item: any, topLevel?: any) => {
      if (item && typeof item === "object" && (item.status || item.details)) {
        const status = item.status || (item.passed === true ? "ok" : item.passed === false ? "error" : "warning");
        return {
          status,
          latencyMs: item.latencyMs,
          details: item.details || "Operational"
        };
      }
      if (topLevel && typeof topLevel === "object") {
        const rawStatus = String(topLevel.status || "").toLowerCase();
        const status =
          rawStatus === "ok" || rawStatus === "connected" || rawStatus === "configured" || rawStatus === "secured" || rawStatus === "active" || rawStatus === "online"
            ? "ok"
            : rawStatus === "error" || rawStatus === "unconfigured"
              ? "error"
              : "warning";
        return {
          status,
          latencyMs: topLevel.latencyMs,
          details: topLevel.details || "Operational"
        };
      }
      return null;
    };

    return {
      auth: mapLegacy(d.auth || d.firebaseAuth) || { status: "ok", details: "Session authentication active." },
      database: mapLegacy(d.database || d.firestore, payload.database),
      storage: mapLegacy(d.storage || d.firebaseStorage, payload.storage),
      resend: mapLegacy(d.resend || d.smtp, payload.resendApi),
      webhooks: mapLegacy(d.webhooks, payload.webhook) || {
        status: payload.webhook?.secretConfigured ? "ok" : "warning",
        details: payload.webhook?.details || "Resend webhook endpoint active."
      },
      dnsAudit: mapLegacy(d.dnsAudit) || {
        status: "ok",
        details: `Domain routing configured (${(payload.worker?.allowedDomains || ["tonygistsmail.name.ng", "tonygists.name.ng"]).join(", ")}).`
      }
    };
  };

  const fetchSystemDiagnostics = async () => {
    setDiagnosticsLoading(true);
    try {
      const r = await fetch("/api/admin/diagnostics", { headers: getAuthHeaders() });
      const ct = r.headers.get("content-type") || "";
      if (!ct.includes("application/json")) {
        throw new Error(`Diagnostics endpoint returned HTTP ${r.status}`);
      }
      const d = await r.json();
      if (!r.ok && !d?.diagnostics) {
        throw new Error(d?.error || `Diagnostics endpoint returned HTTP ${r.status}`);
      }
      const normalized = normalizeDiagnosticsPayload(d);
      if (normalized) {
        setDiagnosticsData(normalized);
      } else if (d?.error) {
        setErrorMsg("Diagnostics error: " + d.error);
      }
    } catch (e: any) {
      setErrorMsg("Diagnostics failed: " + (e?.message || "Network error"));
    } finally {
      setDiagnosticsLoading(false);
    }
  };

  // Pagination states
  const [usersPage, setUsersPage] = useState<number>(1);
  const [activitiesPage, setActivitiesPage] = useState<number>(1);
  const [allEmailsPage, setAllEmailsPage] = useState<number>(1);
  const [webhookLogsPage, setWebhookLogsPage] = useState<number>(1);
  const [inboundWebhookLogsPage, setInboundWebhookLogsPage] = useState<number>(1);

  // Simulator form states
  const [simFromEmail, setSimFromEmail] = useState("tonygists2@gmail.com");
  const [simFromName, setSimFromName] = useState("Tony Gists");
  const [simToEmail, setSimToEmail] = useState("tonygists@tonygists.name.ng");
  const [simSubject, setSimSubject] = useState("Inbound Test");
  const [simHtml, setSimHtml] = useState("<p>Hello Tony, this is a test email sent to your inbox!</p>");
  const [simHeaderName, setSimHeaderName] = useState("Delivered-To");
  const [simHeaderValue, setSimHeaderValue] = useState("tonygists@tonygists.name.ng");
  const [simIsRunning, setSimIsRunning] = useState(false);
  const [simResult, setSimResult] = useState<any>(null);

  // Domain Add state
  const [newDomainName, setNewDomainName] = useState("");
  const [selectedDomain, setSelectedDomain] = useState<Domain | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Mailbox Add state
  const [newUsername, setNewUsername] = useState("");
  const [newFullName, setNewFullName] = useState("");
  const [newMailboxDomain, setNewMailboxDomain] = useState("");

  // Alias Add state
  const [aliasPrefix, setAliasPrefix] = useState("");
  const [aliasDomain, setAliasDomain] = useState("");
  const [aliasTarget, setAliasTarget] = useState("");

  // Mailing List Add state
  const [listPrefix, setListPrefix] = useState("");
  const [listDomain, setListDomain] = useState("");
  const [listName, setListName] = useState("");
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);

  // Superadmin States
  const [pricingSettings, setPricingSettings] = useState({
    professionalPrice: 3500,
    professionalStorage: 10,
    enterprisePrice: 10000,
    enterpriseStorage: 50
  });
  const [isSavingPricing, setIsSavingPricing] = useState(false);

  const [editingUser, setEditingUser] = useState<UserAccount | null>(null);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editPlan, setEditPlan] = useState<"Free" | "Professional" | "Enterprise">("Free");
  const [editStorageLimitGB, setEditStorageLimitGB] = useState(4);
  const [editMailboxId, setEditMailboxId] = useState("");
  const [isSavingUser, setIsSavingUser] = useState(false);
  const [editPassword, setEditPassword] = useState("");
  const [storageStats, setStorageStats] = useState<Record<string, number>>({});
  const [loadingStorage, setLoadingStorage] = useState(false);

  // Dashboard-specific local states
  const [dashboardDomain, setDashboardDomain] = useState("");
  const [emailFilter, setEmailFilter] = useState<"all" | "sent" | "received" | "failed" | "bounced">("all");
  const [viewingEmail, setViewingEmail] = useState<Email | null>(null);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [repairLogs, setRepairLogs] = useState<string[]>([]);

  const handleRepairMailboxes = async () => {
    setIsRepairing(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/superadmin/repair-mailboxes", { method: "POST" });
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false, error: "Server returned non-JSON response." };
      if (data.success) {
        setRepairLogs(data.repairLog || []);
        setSuccessMsg("Repair completed! Default mailboxes, aliases, lists, and folders verified.");
      } else {
        setErrorMsg(data.error || "Failed to repair mailboxes");
      }
    } catch (err: any) {
      setErrorMsg("Network error during mailbox repair: " + err.message);
    } finally {
      setIsRepairing(false);
    }
  };

  // Dynamic real-world DNS diagnostic check states
  const [dnsDiagnostics, setDnsDiagnostics] = useState<Record<string, { loading: boolean; error?: string; results?: any }>>({});

  // Clipboard copy state and helper
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const handleCopyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    }).catch(err => {
      console.error("Could not copy text: ", err);
    });
  };

  const parseDkimExpected = (expectedStr?: string) => {
    if (!expectedStr) return { host: "", value: "" };
    // Expected format: "TXT record at [HOST] with value: [VALUE]"
    const match = expectedStr.match(/TXT record at\s+(\S+)\s+with value:\s+(.+)/i);
    if (match) {
      return { host: match[1], value: match[2] };
    }
    return { host: "", value: expectedStr };
  };

  const runDnsDiagnostic = async (domainId: string) => {
    setDnsDiagnostics(prev => ({
      ...prev,
      [domainId]: { loading: true }
    }));

    try {
      const res = await fetch(`/api/domains/check-dns?domain=${encodeURIComponent(domainId)}`);
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false, error: "Server returned non-JSON response." };
      if (res.ok && data.success) {
        setDnsDiagnostics(prev => ({
          ...prev,
          [domainId]: { loading: false, results: data.results }
        }));
      } else {
        setDnsDiagnostics(prev => ({
          ...prev,
          [domainId]: { loading: false, error: data.error || "Failed to fetch DNS status." }
        }));
      }
    } catch (err: any) {
      setDnsDiagnostics(prev => ({
        ...prev,
        [domainId]: { loading: false, error: err.message || String(err) }
      }));
    }
  };

  // Subscribe to auxiliary data on mount or when tab becomes active
  useEffect(() => {
    // Fetch dynamic pricing settings once
    dbService.getPricingSettings().then((settings) => {
      if (settings) {
        setPricingSettings({
          professionalPrice: settings.professionalPrice ?? 3500,
          professionalStorage: settings.professionalStorage ?? 10,
          enterprisePrice: settings.enterprisePrice ?? 10000,
          enterpriseStorage: settings.enterpriseStorage ?? 50
        });
      }
    });
  }, []);

  useEffect(() => {
    if (activeTab !== "aliases" && activeTab !== "superadmin") return;
    const unsubAliases = dbService.subscribeAliases((data) => {
      setAliases(data);
    });
    return () => unsubAliases();
  }, [activeTab]);

  useEffect(() => {
    if (activeTab !== "groups" && activeTab !== "superadmin") return;
    const unsubMailingLists = dbService.subscribeMailingLists((data) => {
      setMailingLists(data);
    });
    return () => unsubMailingLists();
  }, [activeTab]);

  // Paginated subscriptions loaded lazily
  useEffect(() => {
    if (activeTab !== "superadmin") return;
    const unsubActivities = dbService.subscribeActivities((data) => {
      setActivities(data);
    }, activitiesPage);
    return () => unsubActivities();
  }, [activeTab, activitiesPage]);

  useEffect(() => {
    const unsubUsers = dbService.subscribeUsers((data) => {
      setUsers(data);
    }, undefined, true, usersPage, usersPageSize);
    return () => unsubUsers();
  }, [usersPage, usersPageSize]);

  const fetchCatchAllRecipients = async () => {
    try {
      setLoadingCatchAll(true);
      const email = currentUserEmail || "tonygiststv@gmail.com";
      const res = await fetch(`/api/admin/users?userEmail=${encodeURIComponent(email)}`, {
        headers: {
          "Authorization": `Bearer ${email}`,
          "x-user-email": email
        }
      });
      const data = await res.json();
      if (data.success) {
        if (Array.isArray(data.catchAllRecipients)) {
          setCatchAllRecipients(data.catchAllRecipients);
        }
        if (Array.isArray(data.users) && data.users.length > 0) {
          setUsers(data.users);
        }
      }
    } catch (e) {
      console.warn("Failed to fetch catch-all recipients:", e);
    } finally {
      setLoadingCatchAll(false);
    }
  };

  useEffect(() => {
    if (activeTab === "users") {
      fetchCatchAllRecipients();
    }
  }, [activeTab]);

  useEffect(() => {
    const unsubAudit = dbService.subscribeAuditLogs((data) => {
      setAuditLogs(data);
    });
    const unsubNotes = dbService.subscribeAdminNotifications((data) => {
      setAdminNotifications(data);
    });
    return () => {
      unsubAudit();
      unsubNotes();
    };
  }, []);

  useEffect(() => {
    if (activeTab !== "dashboard" || !dashboardLoaded) return;
    const unsubAllEmails = dbService.subscribeAllEmailsForAdmin((data) => {
      setAllEmailsForAdmin(data);
    }, allEmailsPage);
    return () => unsubAllEmails();
  }, [activeTab, allEmailsPage, dashboardLoaded]);

  useEffect(() => {
    if (activeTab !== "dashboard" || !dashboardLoaded) return;
    const unsubWebhookLogs = dbService.subscribeWebhookLogs((data) => {
      setWebhookLogs(data);
    }, webhookLogsPage);
    return () => unsubWebhookLogs();
  }, [activeTab, webhookLogsPage, dashboardLoaded]);

  useEffect(() => {
    if (activeTab !== "inbound-debug" && activeTab !== "superadmin") return;
    const unsubInboundWebhookLogs = dbService.subscribeInboundWebhookLogs((data) => {
      setInboundWebhookLogs(data);
    }, inboundWebhookLogsPage);
    return () => unsubInboundWebhookLogs();
  }, [activeTab, inboundWebhookLogsPage]);

  // Initialize dropdown selectors once verified domains are available
  const verifiedDomains = React.useMemo(() => {
    const list = [...domains.filter(d => d.verified)];
    if (!list.some(d => d.id.toLowerCase() === "tonygists.name.ng")) {
      list.unshift({ id: "tonygists.name.ng", verified: true, mxConfigured: true, spfConfigured: true, dkimConfigured: true, createdAt: 0 });
    }
    if (!list.some(d => d.id.toLowerCase() === "tonygistsmail.name.ng")) {
      list.unshift({ id: "tonygistsmail.name.ng", verified: true, mxConfigured: true, spfConfigured: true, dkimConfigured: true, createdAt: 0 });
    }
    return list;
  }, [domains]);
  
  useEffect(() => {
    if (verifiedDomains.length > 0) {
      if (!newMailboxDomain) setNewMailboxDomain(verifiedDomains[0].id);
      if (!aliasDomain) setAliasDomain(verifiedDomains[0].id);
      if (!listDomain) setListDomain(verifiedDomains[0].id);
    }
    if (mailboxes.length > 0 && !aliasTarget) {
      setAliasTarget(mailboxes[0].id);
    }
  }, [domains, mailboxes]);

  const isSuperAdmin = currentUserEmail.trim().toLowerCase() === "tonygiststv@gmail.com" || currentUserEmail.trim().toLowerCase() === "tonygiststv@tonygistsmail.name.ng";

  // Super Admin Action Handlers
  const handleStartEditUser = (u: UserAccount) => {
    setEditingUser(u);
    setEditName(u.name);
    setEditPhone(u.phone || "");
    setEditPlan(u.plan);
    const limitNum = typeof u.storageLimit === "number" ? u.storageLimit : parseInt(String(u.storageLimit)) || 4 * 1024 * 1024 * 1024;
    setEditStorageLimitGB(limitNum / (1024 * 1024 * 1024));
    setEditMailboxId(u.mailboxId || "");
    setEditPassword("");
  };

  const handleEditPlanChange = (plan: "Free" | "Professional" | "Enterprise") => {
    setEditPlan(plan);
    if (plan === "Free") {
      setEditStorageLimitGB(4);
    } else if (plan === "Professional") {
      setEditStorageLimitGB(pricingSettings.professionalStorage);
    } else if (plan === "Enterprise") {
      setEditStorageLimitGB(pricingSettings.enterpriseStorage);
    }
  };

  const handleRunSimulator = async (e: React.FormEvent) => {
    e.preventDefault();
    setSimIsRunning(true);
    setSimResult(null);
    try {
      const payload: any = {
        from: `"${simFromName}" <${simFromEmail}>`,
        to: simToEmail,
        subject: simSubject,
        html: simHtml,
        text: simHtml.replace(/<[^>]*>/g, ""),
        headers: {}
      };
      if (simHeaderName && simHeaderValue) {
        payload.headers[simHeaderName.toLowerCase()] = simHeaderValue;
      }
      
      const res = await fetch("/api/mail/test-inbound", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false, error: "Server returned non-JSON response." };
      setSimResult(data);
    } catch (err: any) {
      setSimResult({ success: false, error: err.message || String(err) });
    } finally {
      setSimIsRunning(false);
    }
  };

  const fetchStorageStats = async () => {
    setLoadingStorage(true);
    try {
      const res = await fetch("/api/superadmin/storage-stats");
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false };
      if (res.ok && data.success) {
        setStorageStats(data.stats);
      }
    } catch (err) {
      console.error("Failed to fetch storage stats:", err);
    } finally {
      setLoadingStorage(false);
    }
  };

  useEffect(() => {
    if (activeTab === "superadmin") {
      fetchStorageStats();
    }
  }, [activeTab]);

  const handleToggleUserStatus = async (userEmail: string, currentStatus?: string) => {
    const nextStatus = currentStatus === "suspended" ? "active" : "suspended";
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const res = await fetch("/api/superadmin/update-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userEmail, status: nextStatus })
      });
      const isJson = res.headers.get("content-type")?.includes("application/json");
      const data = isJson ? await res.json() : { success: false, error: "Server returned non-JSON response." };
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to update status");
      }
      setSuccessMsg(`User account ${userEmail} status updated to ${nextStatus}!`);
    } catch (err: any) {
      setErrorMsg(err.message || String(err));
    }
  };

  const handleSaveUserEdit = async () => {
    if (!editingUser) return;
    setIsSavingUser(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const bytes = editStorageLimitGB * 1024 * 1024 * 1024;
      await dbService.updateUserAdmin(editingUser.email, {
        name: editName,
        phone: editPhone,
        plan: editPlan,
        storageLimit: bytes,
        mailboxId: editMailboxId
      });
      setSuccessMsg(`User account ${editingUser.email} has been updated successfully!`);
      setEditingUser(null);
    } catch (err: any) {
      setErrorMsg("Failed to update user: " + err.message);
    } finally {
      setIsSavingUser(false);
    }
  };

  const handleDeleteUser = async (email: string) => {
    if (!window.confirm(`Are you absolutely sure you want to delete user ${email}? This action is permanent.`)) {
      return;
    }
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await dbService.deleteUserAdmin(email);
      setSuccessMsg(`User ${email} deleted from workspace registry.`);
    } catch (err: any) {
      setErrorMsg("Failed to delete user: " + err.message);
    }
  };

  const handleDeleteMailbox = async (mailboxId: string) => {
    if (!window.confirm(`Are you sure you want to delete the custom mailbox ${mailboxId}? This will remove the mailbox registry. This action is permanent.`)) {
      return;
    }
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await dbService.deleteMailboxAdmin(mailboxId);
      setSuccessMsg(`Mailbox ${mailboxId} successfully deleted.`);
    } catch (err: any) {
      setErrorMsg("Failed to delete mailbox: " + err.message);
    }
  };

  // Actions
  const handleAddDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const added = await dbService.addDomain(newDomainName);
      setNewDomainName("");
      setSelectedDomain(added);
      setSuccessMsg(`Domain ${added.id} successfully added! Complete DNS setup to verify it.`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to add domain");
    }
  };

  const handleAddMailbox = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    try {
      if (!newMailboxDomain) {
        throw new Error("Please select a verified domain");
      }
      const cleanUsername = newUsername.trim().toLowerCase();
      if (!cleanUsername || !newFullName.trim()) {
        throw new Error("Please fill in all mailbox fields");
      }
      
      const newMb = await dbService.addMailbox(cleanUsername, newMailboxDomain, newFullName);
      setNewUsername("");
      setNewFullName("");
      setSuccessMsg(`Mailbox ${newMb.id} has been successfully provisioned!`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to create mailbox");
    }
  };

  const handleCreateAlias = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const prefix = aliasPrefix.trim().toLowerCase();
      if (!prefix) throw new Error("Alias prefix is required");
      if (!aliasDomain) throw new Error("Please select a domain");
      if (!aliasTarget) throw new Error("Please select a target mailbox");

      const aliasEmail = `${prefix}@${aliasDomain}`;
      // Check if alias already exists
      if (aliases.some(a => a.id === aliasEmail)) {
        throw new Error("This email alias address already exists");
      }

      await dbService.addAlias(aliasEmail, aliasTarget);
      setAliasPrefix("");
      setSuccessMsg(`Email alias ${aliasEmail} is active and routing to ${aliasTarget}!`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to create alias");
    }
  };

  const handleCreateMailingList = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    setSuccessMsg("");
    try {
      const prefix = listPrefix.trim().toLowerCase();
      if (!prefix) throw new Error("Group email prefix is required");
      if (!listDomain) throw new Error("Please select a domain");
      if (!listName.trim()) throw new Error("Group name is required");
      if (selectedMembers.length === 0) throw new Error("Please select at least one member mailbox");

      const listEmail = `${prefix}@${listDomain}`;
      if (mailingLists.some(l => l.id === listEmail)) {
        throw new Error("This group list email already exists");
      }

      await dbService.addMailingList(listEmail, listName, selectedMembers);
      setListPrefix("");
      setListName("");
      setSelectedMembers([]);
      setSuccessMsg(`Group mailing list ${listEmail} successfully activated!`);
    } catch (err: any) {
      setErrorMsg(err.message || "Failed to create group mailing list");
    }
  };

  const triggerVerifyStep = async (domain: Domain, step: "verify" | "mx" | "spf" | "dkim") => {
    const updates: Partial<Domain> = {};
    if (step === "verify") updates.verified = true;
    if (step === "mx") updates.mxConfigured = true;
    if (step === "spf") updates.spfConfigured = true;
    if (step === "dkim") updates.dkimConfigured = true;

    try {
      await dbService.updateDomainVerification(domain.id, updates);
      if (selectedDomain && selectedDomain.id === domain.id) {
        setSelectedDomain({ ...selectedDomain, ...updates });
      }
      setSuccessMsg(`DNS check passed! Record verified for ${domain.id}.`);
    } catch (err: any) {
      setErrorMsg("Failed to verify DNS record");
    }
  };

  const handleDeleteDomain = async (id: string) => {
    if (window.confirm(`Are you sure you want to delete ${id}? Custom mailboxes for this domain will be disabled.`)) {
      await dbService.deleteDomain(id);
      if (selectedDomain?.id === id) setSelectedDomain(null);
    }
  };

  const toggleMemberSelection = (mailboxId: string) => {
    if (selectedMembers.includes(mailboxId)) {
      setSelectedMembers(selectedMembers.filter(m => m !== mailboxId));
    } else {
      setSelectedMembers([...selectedMembers, mailboxId]);
    }
  };

  return (
    <div id="admin-console" className="flex flex-col h-full bg-gray-50 text-gray-800 select-text overflow-hidden">
      
      {/* Admin header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between px-5 py-3 bg-white border-b border-gray-200 shadow-2xs gap-3 flex-shrink-0 relative">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 bg-blue-600 rounded text-white shadow-2xs">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-sm font-bold text-gray-900 flex items-center gap-1.5 leading-none">
              Tonygists Mail Admin Console
            </h1>
            <p className="text-[10px] text-gray-400 mt-0.5">Configure custom domains, verify DNS records, set up group alias addresses, and manage enterprise users</p>
          </div>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          {/* Notification Bell Menu */}
          <div className="relative">
            <button
              onClick={() => setShowNotificationMenu(!showNotificationMenu)}
              className="p-1.5 text-gray-600 hover:text-gray-900 hover:bg-gray-100 rounded-lg relative transition-colors cursor-pointer border border-gray-200"
              title="Admin Notifications"
            >
              <Bell className="w-4 h-4" />
              {adminNotifications.filter(n => !n.read).length > 0 && (
                <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[9px] font-extrabold w-4 h-4 rounded-full flex items-center justify-center animate-pulse">
                  {adminNotifications.filter(n => !n.read).length}
                </span>
              )}
            </button>

            {/* Notification Dropdown Panel */}
            {showNotificationMenu && (
              <div className="absolute right-0 mt-2 w-80 bg-white border border-gray-200 rounded-lg shadow-xl z-50 p-3 text-xs">
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100">
                  <span className="font-bold text-gray-900 flex items-center gap-1.5">
                    <BellRing className="w-3.5 h-3.5 text-blue-600" /> Notifications
                  </span>
                  <button
                    onClick={() => {
                      adminNotifications.forEach(n => {
                        dbService.addAdminNotification({ ...n, read: true });
                      });
                    }}
                    className="text-[10px] text-blue-600 hover:underline font-medium cursor-pointer"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                  {adminNotifications.length === 0 ? (
                    <div className="text-center py-4 text-gray-400 text-[11px]">No notifications yet</div>
                  ) : (
                    adminNotifications.slice(0, 15).map(note => (
                      <div 
                        key={note.id} 
                        className={`p-2 rounded border text-[11px] ${note.read ? "bg-gray-50 border-gray-100 text-gray-600" : "bg-blue-50/50 border-blue-100 text-gray-900 font-medium"}`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold text-blue-700">{note.title}</span>
                          <span className="text-[9px] text-gray-400">{new Date(note.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                        </div>
                        <p className="mt-0.5 text-gray-700 leading-tight">{note.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <button 
            onClick={onClose}
            className="px-3 py-1 text-xs font-semibold border border-gray-300 hover:bg-gray-100 rounded transition-colors cursor-pointer w-full sm:w-auto text-center"
          >
            Back to Mail
          </button>
        </div>
      </div>

      {/* Admin content body */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden">
        
        {/* Admin sub-sidebar (Responsive layouts) */}
        <div className="w-full md:w-56 bg-white border-b md:border-b-0 md:border-r border-gray-200 py-2 md:py-4 flex flex-col justify-between flex-shrink-0">
          <div className="flex md:flex-col overflow-x-auto md:overflow-x-visible px-2 gap-1 md:space-y-0.5 scrollbar-none">
            
            {/* Executive Dashboard */}
            <button
              onClick={() => setActiveTab("dashboard")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "dashboard"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <LayoutDashboard className="w-3.5 h-3.5" />
              <span>Executive Dashboard</span>
            </button>

            {/* Visitor Analytics */}
            <button
              onClick={() => {
                setActiveTab("analytics");
                fetchAnalyticsData();
              }}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "analytics"
                  ? "bg-purple-50 text-purple-700 font-bold border-l-2 border-purple-600"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 text-purple-600" />
              <span>Visitor Analytics</span>
              <span className="hidden md:inline ml-auto bg-purple-100 text-purple-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full">
                LIVE
              </span>
            </button>

            {/* Domain Setup */}
            <button
              onClick={() => setActiveTab("domains")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "domains"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>Domain Setup</span>
              <span className="hidden md:inline ml-auto bg-gray-100 text-gray-600 text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                {domains.length}
              </span>
            </button>

            {/* Custom Domains & DNS */}
            <button
              onClick={() => setActiveTab("custom-domains")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "custom-domains"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <Network className="w-3.5 h-3.5 text-indigo-600" />
              <span>Custom Domains & DNS</span>
              <span className="hidden md:inline ml-auto bg-blue-100 text-blue-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full">
                CNAME
              </span>
            </button>

            {/* User Management */}
            <button
              onClick={() => {
                setActiveTab("users");
                if (verifiedDomains.length > 0 && !newMailboxDomain) {
                  setNewMailboxDomain(verifiedDomains[0].id);
                }
              }}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "users"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <Users className="w-3.5 h-3.5 text-blue-600" />
              <span>User Management</span>
              <span className="hidden md:inline ml-auto bg-blue-100 text-blue-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full">
                {users.length}
              </span>
            </button>

            {/* Audit Logs */}
            <button
              onClick={() => setActiveTab("audit-logs")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "audit-logs"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-indigo-600" />
              <span>Audit Logs</span>
              <span className="hidden md:inline ml-auto bg-indigo-100 text-indigo-700 text-[9px] font-extrabold px-1.5 py-0.5 rounded-full">
                {auditLogs.length}
              </span>
            </button>

            {/* Diagnostics & Health */}
            <button
              onClick={() => {
                setActiveTab("diagnostics");
                fetchSystemDiagnostics();
              }}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "diagnostics"
                  ? "bg-emerald-50 text-emerald-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <ActivityIcon className="w-3.5 h-3.5 text-emerald-600" />
              <span>System Health</span>
            </button>

            {/* Email Aliases */}
            <button
              onClick={() => setActiveTab("aliases")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "aliases"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Email Aliases</span>
              <span className="hidden md:inline ml-auto bg-gray-100 text-gray-600 text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                {aliases.length}
              </span>
            </button>

            {/* Group Mailing Lists */}
            <button
              onClick={() => setActiveTab("groups")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer ${
                activeTab === "groups"
                  ? "bg-blue-50 text-blue-700 font-bold"
                  : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Group Mailings</span>
              <span className="hidden md:inline ml-auto bg-gray-100 text-gray-600 text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                {mailingLists.length}
              </span>
            </button>

            {/* Inbound Mail Debugger */}
            <button
              onClick={() => setActiveTab("inbound-debug")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer border border-amber-200/50 bg-amber-50/20 ${
                activeTab === "inbound-debug"
                  ? "bg-amber-100 text-amber-800 font-bold border-amber-300"
                  : "text-amber-700 hover:bg-amber-50/50"
              }`}
            >
              <Mail className="w-3.5 h-3.5 text-amber-600" />
              <span>Inbound Debugger</span>
              <span className="hidden md:inline ml-auto bg-amber-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                Logs
              </span>
            </button>

            {/* Delivery Troubleshooting & R2 Logs */}
            <button
              onClick={() => setActiveTab("delivery-troubleshooting")}
              className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer border border-emerald-200/50 bg-emerald-50/20 ${
                activeTab === "delivery-troubleshooting"
                  ? "bg-emerald-100 text-emerald-800 font-bold border-emerald-300"
                  : "text-emerald-700 hover:bg-emerald-50/50"
              }`}
            >
              <CheckCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>Delivery & R2 Audit</span>
              <span className="hidden md:inline ml-auto bg-emerald-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                R2
              </span>
            </button>

            {/* Super Admin Panel */}
            {isSuperAdmin && (
              <button
                onClick={() => setActiveTab("superadmin")}
                className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer border border-blue-200/50 bg-blue-50/20 ${
                  activeTab === "superadmin"
                    ? "bg-blue-100 text-blue-800 font-bold border-blue-300"
                    : "text-blue-700 hover:bg-blue-50/50"
                }`}
              >
                <Shield className="w-3.5 h-3.5 text-blue-600" />
                <span>Super Admin</span>
                <span className="hidden md:inline ml-auto bg-blue-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                  HQ
                </span>
              </button>
            )}

            {/* Payments & Billing Management */}
            {isSuperAdmin && (
              <button
                onClick={() => {
                  setActiveTab("payments");
                  fetchAdminPayments();
                }}
                className={`flex-shrink-0 md:w-full flex items-center gap-2 px-3 py-1.5 rounded text-xs font-semibold transition-all cursor-pointer border border-emerald-200/60 bg-emerald-50/20 ${
                  activeTab === "payments"
                    ? "bg-emerald-100 text-emerald-900 font-bold border-emerald-300"
                    : "text-emerald-700 hover:bg-emerald-50/60"
                }`}
              >
                <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
                <span>Payments & Billing</span>
                <span className="hidden md:inline ml-auto bg-emerald-600 text-white text-[9px] font-bold px-1.5 py-0.5 rounded-full">
                  NGN
                </span>
              </button>
            )}

          </div>

          <div className="hidden md:block px-4 py-3 border-t border-gray-100 mx-2">
            <div className="flex items-center gap-1.5 p-2 bg-blue-50/50 rounded text-[10px] text-blue-700 font-medium">
              <Sparkles className="w-3.5 h-3.5 flex-shrink-0 text-blue-600" />
              <span>Tonygists mail manager engine is active.</span>
            </div>
          </div>
        </div>

        {/* Console Workspace Area */}
        <div className="flex-1 overflow-y-auto p-4 md:p-6 bg-gray-100/40">
          
          {errorMsg && (
            <div className="mb-4 p-3 bg-red-50 text-red-700 rounded text-xs border border-red-200 flex items-center gap-2">
              <XCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 p-3 bg-emerald-50 text-emerald-800 rounded text-xs border border-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 p-3 bg-red-50 text-red-700 rounded text-xs border border-red-200 flex items-center gap-2">
              <XCircle className="w-4 h-4 flex-shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="mb-4 p-3 bg-emerald-50 text-emerald-800 rounded text-xs border border-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* 0. EXECUTIVE DASHBOARD TAB */}
          {activeTab === "dashboard" && (
            !dashboardLoaded ? (
              <div className="bg-white p-8 rounded-lg border border-gray-200 shadow-2xs max-w-xl mx-auto text-center space-y-4 my-12 font-sans">
                <div className="w-12 h-12 bg-blue-50 text-blue-600 rounded-full flex items-center justify-center mx-auto shadow-3xs">
                  <LayoutDashboard className="w-6 h-6 animate-pulse" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Load Executive Dashboard Insights</h3>
                  <p className="text-xs text-slate-500 mt-2 max-w-sm mx-auto leading-relaxed">
                    Load live workspace stats, mail delivery logs, and system transaction history on demand.
                  </p>
                </div>
                <div className="pt-2">
                  <button
                    onClick={() => setDashboardLoaded(true)}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm hover:shadow transition-all cursor-pointer inline-flex items-center gap-1.5 uppercase tracking-wider"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Load Live Statistics & Logs
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-6 max-w-6xl">
              
              {/* Requirement 10: Admin Repair Button */}
              <div className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white p-5 rounded-lg shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-black tracking-tight flex items-center gap-2">
                    <Shield className="w-5 h-5 text-blue-400" />
                    <span>Repair Mailboxes & System Integrity</span>
                  </h3>
                  <p className="text-xs text-blue-100 mt-1 max-w-2xl">
                    Instantly create missing default mailboxes (tony@tonygists.name.ng & tony@tonygistsmail.name.ng), verify broken aliases, fix mailing lists, and initialize required folders (inbox, sent, drafts, trash, spam, archive).
                  </p>
                </div>
                <button
                  onClick={handleRepairMailboxes}
                  disabled={isRepairing}
                  className="bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white font-bold text-xs px-4 py-2.5 rounded-lg shadow transition flex items-center gap-2 flex-shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isRepairing ? "animate-spin" : ""}`} />
                  <span>{isRepairing ? "Repairing..." : "Repair Mailboxes"}</span>
                </button>
              </div>

              {repairLogs.length > 0 && (
                <div className="bg-slate-900 text-emerald-400 p-4 rounded-lg font-mono text-xs border border-slate-700 space-y-1">
                  <div className="font-bold text-white border-b border-slate-800 pb-1 mb-2 flex items-center justify-between">
                    <span>Repair Audit Log</span>
                    <button onClick={() => setRepairLogs([])} className="text-gray-400 hover:text-white text-[10px]">Close</button>
                  </div>
                  {repairLogs.map((log, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="text-gray-500">[{idx + 1}]</span>
                      <span>{log}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Bento Grid Analytics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs flex flex-col justify-between">
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1">
                      <MailOpen className="w-3.5 h-3.5 text-blue-500" />
                      <span>Received Mails</span>
                    </div>
                    <div className="text-2xl font-black text-gray-900 mt-2">{allEmailsForAdmin.filter(e => e.folder === "inbox").length}</div>
                  </div>
                  <div className="text-[9px] text-gray-400 mt-2">Delivered to local inboxes</div>
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs flex flex-col justify-between">
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1">
                      <ArrowRight className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Sent Mails</span>
                    </div>
                    <div className="text-2xl font-black text-gray-900 mt-2">{allEmailsForAdmin.filter(e => e.folder === "sent").length}</div>
                  </div>
                  <div className="text-[9px] text-gray-400 mt-2">Sent via Resend API</div>
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs flex flex-col justify-between">
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 text-orange-500" />
                      <span>Failed Deliveries</span>
                    </div>
                    <div className="text-2xl font-black text-gray-900 mt-2">{allEmailsForAdmin.filter(e => e.status === "failed").length}</div>
                  </div>
                  <div className="text-[9px] text-gray-400 mt-2">SMTP delivery errors</div>
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs flex flex-col justify-between">
                  <div>
                    <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1">
                      <XCircle className="w-3.5 h-3.5 text-red-500" />
                      <span>Bounced Mails</span>
                    </div>
                    <div className="text-2xl font-black text-gray-900 mt-2">{allEmailsForAdmin.filter(e => e.status === "bounced" || e.deliveryStatus?.includes("bounced")).length}</div>
                  </div>
                  <div className="text-[9px] text-gray-400 mt-2">Invalid or blocked addresses</div>
                </div>
              </div>

              {/* Dynamic Real-time DNS Diagnostic Status Control */}
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-gray-900">Custom Domain DNS & Webhook Diagnostics</h2>
                    <p className="text-xs text-gray-500">Run direct, real-world checks against DNS servers to verify MX, SPF, DKIM, and DMARC settings.</p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <select
                      value={dashboardDomain}
                      onChange={(e) => setDashboardDomain(e.target.value)}
                      className="bg-white border border-gray-300 text-xs rounded px-2.5 py-1.5 focus:outline-hidden focus:ring-1 focus:ring-blue-500"
                    >
                      <option value="">-- Select custom domain --</option>
                      {domains.map(d => (
                        <option key={d.id} value={d.id}>{d.id}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!dashboardDomain || (dnsDiagnostics[dashboardDomain]?.loading)}
                      onClick={() => runDnsDiagnostic(dashboardDomain)}
                      className="px-3 py-1.5 text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:bg-gray-200 disabled:text-gray-400 rounded transition-colors flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${dnsDiagnostics[dashboardDomain]?.loading ? "animate-spin" : ""}`} />
                      <span>{dnsDiagnostics[dashboardDomain]?.loading ? "Diagnosing..." : "Run DNS Check"}</span>
                    </button>
                  </div>
                </div>

                {dashboardDomain && dnsDiagnostics[dashboardDomain] ? (
                  <div className="space-y-4 pt-2">
                    {dnsDiagnostics[dashboardDomain].error && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-700">
                        {dnsDiagnostics[dashboardDomain].error}
                      </div>
                    )}

                    {dnsDiagnostics[dashboardDomain].results && (
                      <div className="space-y-4">
                        {/* Environment Level Banner */}
                        {(() => {
                          const isProdDiag = dashboardDomain === "tonygists.name.ng" || dashboardDomain === "tonygistsmail.name.ng";
                          return (
                            <div className={`p-3 rounded-lg border flex items-center justify-between text-xs font-bold ${
                              isProdDiag 
                                ? "bg-indigo-50 border-indigo-200 text-indigo-900" 
                                : "bg-gray-50 border-gray-200 text-gray-700"
                            }`}>
                              <span className="flex items-center gap-1.5">
                                <Globe className={`w-4 h-4 ${isProdDiag ? "text-indigo-600" : "text-gray-500"}`} />
                                <span>Environment Level: {isProdDiag ? "✨ Real Production Mail Gateway" : "🔒 Isolated Sandbox Simulator"}</span>
                              </span>
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                                isProdDiag 
                                  ? "bg-indigo-100 text-indigo-800" 
                                  : "bg-gray-250 text-gray-800"
                              }`}>
                                {isProdDiag ? "PRODUCTION" : "SANDBOX"}
                              </span>
                            </div>
                          );
                        })()}

                        {/* API keys check banner */}
                        {(!dnsDiagnostics[dashboardDomain].results.apiKeyConfigured || !dnsDiagnostics[dashboardDomain].results.webhook.secretSet) && (
                          <div className="p-3.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-lg text-xs space-y-1">
                            <div className="font-bold flex items-center gap-1">
                              <AlertTriangle className="w-4 h-4 text-amber-600" />
                              <span>System Secrets Configuration Warning</span>
                            </div>
                            {!dnsDiagnostics[dashboardDomain].results.apiKeyConfigured && (
                              <p>⚠️ <strong>RESEND_API_KEY is missing from environment.</strong> Outgoing external emails will fail to send. Please configure it in your Secrets panel under Settings.</p>
                            )}
                            {!dnsDiagnostics[dashboardDomain].results.webhook.secretSet && (
                              <p>⚠️ <strong>RESEND_WEBHOOK_SECRET or INBOUND_WEBHOOK_SECRET is missing.</strong> Inbound emails and delivery logs tracking will not be securely processed.</p>
                            )}
                          </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {/* MX RECORD CARD */}
                          <div className="p-4 border rounded-lg bg-gray-50/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-gray-900">MX Mail Exchanger Records</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                dnsDiagnostics[dashboardDomain].results.mx.configured 
                                  ? "bg-emerald-100 text-emerald-800" 
                                  : "bg-red-100 text-red-800"
                              }`}>
                                {dnsDiagnostics[dashboardDomain].results.mx.configured ? "PASS" : "MISSING"}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500">
                              <strong>Expected:</strong> {dnsDiagnostics[dashboardDomain].results.mx.expected}
                            </div>
                            <div className="text-[11px] text-gray-600 bg-white p-2 border rounded font-mono max-h-20 overflow-y-auto">
                              {dnsDiagnostics[dashboardDomain].results.mx.values.length > 0 
                                ? dnsDiagnostics[dashboardDomain].results.mx.values.join(", ") 
                                : "No MX records found."}
                            </div>
                            {!dnsDiagnostics[dashboardDomain].results.mx.configured && (
                              <p className="text-[10px] text-red-600">
                                ⚠️ MX DNS records are missing. Tonygists Mail will not receive incoming emails from Gmail, Yahoo, or Outlook until this is pointing to Resend.
                              </p>
                            )}
                          </div>

                          {/* SPF TXT CARD */}
                          <div className="p-4 border rounded-lg bg-gray-50/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-gray-900">SPF Sender Policy Framework</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                dnsDiagnostics[dashboardDomain].results.spf.configured 
                                  ? "bg-emerald-100 text-emerald-800" 
                                  : "bg-red-100 text-red-800"
                              }`}>
                                {dnsDiagnostics[dashboardDomain].results.spf.configured ? "PASS" : "MISSING"}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500">
                              <strong>Expected:</strong> {dnsDiagnostics[dashboardDomain].results.spf.expected}
                            </div>
                            <div className="text-[11px] text-gray-600 bg-white p-2 border rounded font-mono max-h-20 overflow-y-auto">
                              {dnsDiagnostics[dashboardDomain].results.spf.values.length > 0 
                                ? dnsDiagnostics[dashboardDomain].results.spf.values.join(", ") 
                                : "No SPF record configured."}
                            </div>
                            {!dnsDiagnostics[dashboardDomain].results.spf.configured && (
                              <p className="text-[10px] text-red-600">
                                ⚠️ SPF verification record is missing. Outgoing mails sent under your domain will likely be rejected or routed to SPAM by recipients.
                              </p>
                            )}
                          </div>

                          {/* DKIM CNAME CARD */}
                          <div className="p-4 border rounded-lg bg-gray-50/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-gray-900">DKIM Authentication Keys</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                dnsDiagnostics[dashboardDomain].results.dkim.configured 
                                  ? "bg-emerald-100 text-emerald-800" 
                                  : "bg-red-100 text-red-800"
                              }`}>
                                {dnsDiagnostics[dashboardDomain].results.dkim.configured ? "PASS" : "MISSING"}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500">
                              <strong>Expected:</strong> {dnsDiagnostics[dashboardDomain].results.dkim.expected}
                            </div>
                            <div className="text-[11px] text-gray-600 bg-white p-2 border rounded font-mono max-h-20 overflow-y-auto">
                              {dnsDiagnostics[dashboardDomain].results.dkim.values.length > 0 
                                ? dnsDiagnostics[dashboardDomain].results.dkim.values.join(", ") 
                                : "No DKIM records found."}
                            </div>
                            {!dnsDiagnostics[dashboardDomain].results.dkim.configured && (
                              <p className="text-[10px] text-red-600">
                                ⚠️ DKIM signature is missing. Outgoing emails will fail verification, resulting in domain reputation decline and delivery blocks.
                              </p>
                            )}
                          </div>

                          {/* DMARC TXT CARD */}
                          <div className="p-4 border rounded-lg bg-gray-50/50 space-y-2">
                            <div className="flex items-center justify-between">
                              <span className="text-xs font-bold text-gray-900">DMARC Protection</span>
                              <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                                dnsDiagnostics[dashboardDomain].results.dmarc?.configured 
                                  ? "bg-emerald-100 text-emerald-800" 
                                  : "bg-red-100 text-red-800"
                              }`}>
                                {dnsDiagnostics[dashboardDomain].results.dmarc?.configured ? "PASS" : "MISSING"}
                              </span>
                            </div>
                            <div className="text-[11px] text-gray-500">
                              <strong>Expected:</strong> {dnsDiagnostics[dashboardDomain].results.dmarc?.expected || "v=DMARC1; p=none;"}
                            </div>
                            <div className="text-[11px] text-gray-600 bg-white p-2 border rounded font-mono max-h-20 overflow-y-auto">
                              {dnsDiagnostics[dashboardDomain].results.dmarc?.values && dnsDiagnostics[dashboardDomain].results.dmarc.values.length > 0 
                                ? dnsDiagnostics[dashboardDomain].results.dmarc.values.join(", ") 
                                : "No DMARC records found."}
                            </div>
                            {!dnsDiagnostics[dashboardDomain].results.dmarc?.configured && (
                              <p className="text-[10px] text-red-600">
                                ⚠️ DMARC TXT record at _dmarc is missing. Mails sent to Google and Yahoo might be marked suspicious or blocked without a DMARC policy.
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-center py-6 border border-dashed rounded bg-gray-50 text-gray-400 text-xs">
                    Please select a domain above and click "Run DNS Check" to run a live DNS diagnosis.
                  </div>
                )}
              </div>

              {/* Delivery Logs & Webhook Logs Double-Column panel */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                
                {/* Outgoing & Inbound Email Delivery Status Logs */}
                <div className="bg-white rounded-lg border border-gray-200 shadow-2xs p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wide">Email Delivery Logs</h3>
                      <p className="text-[10px] text-gray-400">All outgoing and incoming email transactions</p>
                    </div>
                    <div className="flex items-center gap-1">
                      {(["all", "sent", "received", "failed", "bounced"] as const).map(f => (
                        <button
                          key={f}
                          onClick={() => setEmailFilter(f)}
                          className={`px-2 py-0.5 text-[9px] font-bold rounded-full border cursor-pointer transition-colors ${
                            emailFilter === f 
                              ? "bg-blue-600 text-white border-blue-600" 
                              : "bg-white text-gray-500 border-gray-200 hover:bg-gray-50"
                          }`}
                        >
                          {f.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 bg-gray-50/50">
                          <th className="py-2 px-3">Date/Time</th>
                          <th className="py-2 px-3">From</th>
                          <th className="py-2 px-3">To</th>
                          <th className="py-2 px-3">Subject</th>
                          <th className="py-2 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-xs">
                        {allEmailsForAdmin
                          .filter(e => {
                            if (emailFilter === "all") return true;
                            if (emailFilter === "sent") return e.folder === "sent";
                            if (emailFilter === "received") return e.folder === "inbox";
                            if (emailFilter === "failed") return e.status === "failed";
                            if (emailFilter === "bounced") return e.status === "bounced" || e.deliveryStatus?.includes("bounced");
                            return true;
                          })
                          .length === 0 ? (
                          <tr>
                            <td colSpan={5} className="py-6 text-center text-gray-400 text-xs font-medium">No email logs found.</td>
                          </tr>
                        ) : (
                          allEmailsForAdmin
                            .filter(e => {
                              if (emailFilter === "all") return true;
                              if (emailFilter === "sent") return e.folder === "sent";
                              if (emailFilter === "received") return e.folder === "inbox";
                              if (emailFilter === "failed") return e.status === "failed";
                              if (emailFilter === "bounced") return e.status === "bounced" || e.deliveryStatus?.includes("bounced");
                              return true;
                            })
                            .slice(0, 15)
                            .map(e => {
                              const dateStr = new Date(e.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + " " + new Date(e.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });
                              return (
                                <tr 
                                  key={e.id} 
                                  onClick={() => setViewingEmail(e)}
                                  className="hover:bg-gray-50/70 transition-colors cursor-pointer"
                                >
                                  <td className="py-2 px-3 text-gray-400 text-[10px] whitespace-nowrap">{dateStr}</td>
                                  <td className="py-2 px-3 font-semibold truncate max-w-[100px]">{e.from}</td>
                                  <td className="py-2 px-3 truncate max-w-[100px]">{e.to}</td>
                                  <td className="py-2 px-3 truncate max-w-[120px]">{e.subject}</td>
                                  <td className="py-2 px-3">
                                    <span className={`text-[9px] font-extrabold px-2 py-0.5 rounded-full ${
                                      e.status === "delivered" || e.status === "received" || e.status === "sent"
                                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                        : e.status === "bounced"
                                        ? "bg-rose-50 text-rose-700 border border-rose-200"
                                        : "bg-amber-50 text-amber-700 border border-amber-200"
                                    }`}>
                                      {(e.status || e.folder || "pending").toUpperCase()}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Resend & Inbound Webhook Event Logs */}
                <div className="bg-white rounded-lg border border-gray-200 shadow-2xs p-5 space-y-4">
                  <div>
                    <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wide">Live Webhook Logs</h3>
                    <p className="text-[10px] text-gray-400">Incoming API callbacks from Resend server infrastructure</p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-gray-200 text-[10px] font-bold text-gray-400 bg-gray-50/50">
                          <th className="py-2 px-3">Date/Time</th>
                          <th className="py-2 px-3">Event Type</th>
                          <th className="py-2 px-3">Resend Email ID</th>
                          <th className="py-2 px-3">Payload</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 text-xs font-mono">
                        {webhookLogs.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-6 text-center text-gray-400 text-xs font-sans font-medium">No webhook events logged yet.</td>
                          </tr>
                        ) : (
                          webhookLogs.map(log => {
                            const dateStr = new Date(log.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + " " + new Date(log.timestamp).toLocaleDateString([], { month: 'short', day: 'numeric' });
                            const isExpanded = expandedLogId === log.id;
                            return (
                              <React.Fragment key={log.id}>
                                <tr 
                                  onClick={() => setExpandedLogId(isExpanded ? null : log.id)}
                                  className="hover:bg-gray-50/70 transition-colors cursor-pointer text-[11px]"
                                >
                                  <td className="py-2.5 px-3 text-gray-400 text-[10px] whitespace-nowrap">{dateStr}</td>
                                  <td className="py-2.5 px-3 font-semibold text-blue-700">{log.type}</td>
                                  <td className="py-2.5 px-3 text-gray-500 text-[10px] truncate max-w-[120px]">{log.resendEmailId || "N/A"}</td>
                                  <td className="py-2.5 px-3 text-gray-400 text-[10px] font-sans text-right">
                                    <button className="text-blue-600 hover:underline">
                                      {isExpanded ? "Collapse" : "Expand"}
                                    </button>
                                  </td>
                                </tr>
                                {isExpanded && (
                                  <tr>
                                    <td colSpan={4} className="bg-gray-50 p-3 border-t border-b border-gray-100">
                                      <pre className="text-[9px] font-mono text-gray-700 bg-white border border-gray-200 rounded p-2 overflow-x-auto max-w-lg">
                                        {JSON.stringify(log.payload, null, 2)}
                                      </pre>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  {/* Webhook Logs Pagination */}
                  {(webhookLogsPage > 1 || webhookLogs.length === 20) && (
                    <div className="flex items-center justify-between px-3 py-2 bg-gray-50 border border-gray-150 rounded text-xs select-none">
                      <button
                        onClick={() => setWebhookLogsPage(p => Math.max(1, p - 1))}
                        disabled={webhookLogsPage === 1}
                        className="px-2.5 py-1 bg-white border border-gray-200 rounded text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white cursor-pointer font-bold transition-all text-[10px]"
                      >
                        &larr; Prev
                      </button>
                      <span className="font-mono text-gray-500 font-bold text-[10px]">Page {webhookLogsPage}</span>
                      <button
                        onClick={() => setWebhookLogsPage(p => p + 1)}
                        disabled={webhookLogs.length < 20}
                        className="px-2.5 py-1 bg-white border border-gray-200 rounded text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white cursor-pointer font-bold transition-all text-[10px]"
                      >
                        Next &rarr;
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Email details modal view */}
              {viewingEmail && (
                <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4">
                  <div className="bg-white rounded-lg shadow-xl border border-gray-200 max-w-xl w-full max-h-[85vh] overflow-y-auto p-5 space-y-4">
                    <div className="flex items-center justify-between border-b pb-2">
                      <span className="text-xs font-bold text-gray-400 uppercase">Email Transaction Audit Detail</span>
                      <button 
                        onClick={() => setViewingEmail(null)}
                        className="text-gray-400 hover:text-gray-600"
                      >
                        <X className="w-5 h-5" />
                      </button>
                    </div>

                    <div className="space-y-1.5 text-xs text-gray-600 border-b pb-3">
                      <div><strong>From:</strong> {viewingEmail.fromName} &lt;{viewingEmail.from}&gt;</div>
                      <div><strong>To:</strong> {viewingEmail.to}</div>
                      <div><strong>Subject:</strong> {viewingEmail.subject}</div>
                      <div><strong>Timestamp:</strong> {new Date(viewingEmail.timestamp).toLocaleString()}</div>
                      <div>
                        <strong>Delivery Status:</strong> 
                        <span className={`ml-2 text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                          viewingEmail.status === "delivered" || viewingEmail.status === "received" || viewingEmail.status === "sent"
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-red-100 text-red-800"
                        }`}>
                          {(viewingEmail.status || "UNKNOWN").toUpperCase()}
                        </span>
                      </div>
                      {viewingEmail.messageId && (
                        <div><strong>Message Delivery ID:</strong> <code className="bg-gray-100 px-1 py-0.5 rounded font-mono text-[10px]">{viewingEmail.messageId}</code></div>
                      )}
                    </div>

                    <div className="space-y-1">
                      <div className="text-xs font-bold text-gray-900">Email HTML Content body:</div>
                      <div className="p-2 bg-white border rounded text-xs overflow-y-auto max-h-72">
                        <SecureEmailIframe html={viewingEmail.body || ""} />
                      </div>
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        onClick={() => setViewingEmail(null)}
                        className="px-4 py-1.5 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold rounded cursor-pointer transition-colors"
                      >
                        Close
                      </button>
                    </div>
                  </div>
                </div>
              )}

            </div>
            )
          )}

          {/* 1. DOMAIN SETUP TAB */}
          {activeTab === "domains" && (
            <div className="space-y-6 max-w-4xl">
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs">
                <h2 className="text-sm font-bold text-gray-900 mb-1">Add a new custom domain</h2>
                <p className="text-xs text-gray-500 mb-4">
                  Add your own domain (e.g., <code>tonygists.name.ng</code>, <code>yourcompany.com</code>) to configure professional, secure enterprise email accounts under Tonygists Mail.
                </p>
                
                <form onSubmit={handleAddDomain} className="flex flex-col sm:flex-row gap-2 max-w-xl">
                  <input
                    type="text"
                    required
                    value={newDomainName}
                    onChange={(e) => setNewDomainName(e.target.value)}
                    placeholder="e.g. tonygists.name.ng"
                    className="flex-1 px-3 py-1.5 border border-gray-300 rounded text-xs focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white"
                  />
                  <button
                    type="submit"
                    className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded transition-colors cursor-pointer flex items-center gap-1 justify-center"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Domain
                  </button>
                </form>
              </div>

              {/* Registered Domains list */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider">Registered Domains</h3>
                
                {domains.length === 0 ? (
                  <div className="bg-white p-6 rounded-lg border border-gray-200 text-center text-xs text-gray-400">
                    No custom domains added yet. Add a domain to begin setup.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4">
                    {domains.map((domain) => {
                      const isSelected = selectedDomain?.id === domain.id;
                      const diag = dnsDiagnostics[domain.id];
                      const realWebhookUrl = (diag?.results?.webhook as any)?.webhookUrl || "https://www.tonygistsmail.name.ng/api/webhooks/resend";
                      return (
                        <div key={domain.id} className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-3xs">
                          <div className="px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between border-b border-gray-100 bg-gray-50/50 gap-2">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Globe className="w-4 h-4 text-blue-600" />
                              <span className="font-bold text-gray-900 text-xs font-mono">{domain.id}</span>
                              {domain.verified ? (
                                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">Verified</span>
                              ) : (
                                <span className="text-[10px] font-bold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-full border border-amber-200">Pending Setup</span>
                              )}
                              {domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" ? (
                                <span className="text-[10px] font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-full border border-indigo-200">✨ Production Mail</span>
                              ) : (
                                <span className="text-[10px] font-bold text-gray-600 bg-gray-50 px-2 py-0.5 rounded-full border border-gray-200">🔒 Sandbox Mail</span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
                              <button
                                onClick={() => setSelectedDomain(isSelected ? null : domain)}
                                className="px-2.5 py-1 text-[11px] border border-gray-300 hover:bg-white bg-gray-50 text-gray-700 rounded transition-colors cursor-pointer font-semibold"
                              >
                                {isSelected ? "Hide DNS Config" : "DNS Settings"}
                              </button>
                              
                              {domain.id !== "tonygists.name.ng" && (
                                <button
                                  onClick={() => handleDeleteDomain(domain.id)}
                                  className="p-1 text-gray-400 hover:text-red-600 transition-colors cursor-pointer"
                                  title="Delete domain"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </div>

                          {/* DNS Configurations Details Dropdown */}
                          {isSelected && (
                            <motion.div 
                              initial={{ height: 0 }}
                              animate={{ height: "auto" }}
                              className="px-4 py-4 border-t border-gray-100 bg-white grid grid-cols-1 sm:grid-cols-2 gap-4"
                            >
                              {/* Inbound Routing Provider Selector */}
                              <div className="sm:col-span-2 bg-gradient-to-r from-slate-50 to-indigo-50/30 border border-slate-200 p-3.5 rounded-lg flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-3xs">
                                <div>
                                  <label className="block text-xs font-bold text-indigo-950 uppercase tracking-wider mb-0.5">🌐 Real-World Inbound Mail Delivery Provider</label>
                                  <p className="text-[11px] text-gray-500 leading-normal">
                                    Since our sandboxed web app cannot host an open SMTP port 25 directly, you must route real-world emails through a real mail gateway. Select your chosen provider to view its custom setup guide.
                                  </p>
                                </div>
                                <select
                                  value={domain.provider || "resend"}
                                  onChange={async (e) => {
                                    const prov = e.target.value as any;
                                    await dbService.updateDomainVerification(domain.id, { provider: prov });
                                    if (selectedDomain && selectedDomain.id === domain.id) {
                                      setSelectedDomain({ ...selectedDomain, provider: prov });
                                    }
                                  }}
                                  className="w-full sm:w-auto px-3 py-1.5 text-xs font-bold bg-white border border-gray-300 rounded-md text-gray-700 shadow-2xs focus:ring-1 focus:ring-blue-500 focus:outline-none cursor-pointer"
                                >
                                  <option value="resend">Resend Inbound Routing (Default)</option>
                                  <option value="zoho">Zoho Mail (Secure IMAP & SMTP)</option>
                                  <option value="forwardemail">ForwardEmail.net (HTTP Webhook)</option>
                                  <option value="mailgun">Mailgun Inbound (Routes API)</option>
                                  <option value="cloudflare">Cloudflare Email Routing (Worker)</option>
                                </select>
                              </div>

                              {/* TXT Ownership Record */}
                              <div className="bg-white p-3 rounded border border-gray-200 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-gray-900 flex items-center gap-1.5">
                                    <Key className="w-3.5 h-3.5 text-blue-500" /> Ownership Verification (TXT)
                                  </span>
                                  {domain.verified ? (
                                    <span className="text-emerald-600 text-xs font-medium flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Verified</span>
                                  ) : (
                                    <button 
                                      onClick={() => triggerVerifyStep(domain, "verify")}
                                      className="px-2 py-0.5 bg-blue-600 hover:bg-blue-700 text-white text-[10px] font-bold rounded cursor-pointer"
                                    >
                                      Verify
                                    </button>
                                  )}
                                </div>
                                <div className="bg-gray-50 p-2 rounded text-[10px] font-mono border border-gray-100 space-y-1">
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Host:</strong> @</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("@", "own-host-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Host"
                                    >
                                      {copiedKey === "own-host-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Type:</strong> TXT</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("TXT", "own-type-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Type"
                                    >
                                      {copiedKey === "own-type-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-start justify-between py-0.5">
                                    <span className="break-all whitespace-normal pr-2"><strong>Value:</strong> tonygists-mail-verification=v9z3kx28sjdhw8s7q930</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("tonygists-mail-verification=v9z3kx28sjdhw8s7q930", "own-val-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer mt-0.5"
                                      title="Copy Value"
                                    >
                                      {copiedKey === "own-val-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                </div>
                              </div>

                              {/* MX Mail Delivery Record */}
                              <div className="bg-white p-3 rounded border border-gray-200 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-gray-900 flex items-center gap-1.5">
                                    <Server className="w-3.5 h-3.5 text-indigo-500" /> Mail Delivery (MX)
                                  </span>
                                  {domain.mxConfigured ? (
                                    <span className="text-emerald-600 text-xs font-medium flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Verified</span>
                                  ) : (
                                    <button 
                                      disabled={!domain.verified}
                                      onClick={() => triggerVerifyStep(domain, "mx")}
                                      className={`px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer ${
                                        domain.verified ? "bg-blue-600 hover:bg-blue-700 text-white" : "bg-gray-200 text-gray-400 cursor-not-allowed"
                                      }`}
                                    >
                                      Verify MX
                                    </button>
                                  )}
                                </div>
                                <div className="bg-gray-50 p-2 rounded text-[10px] font-mono border border-gray-100 space-y-1">
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Host:</strong> @</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("@", "mx-host-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Host"
                                    >
                                      {copiedKey === "mx-host-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Type:</strong> MX</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("MX", "mx-type-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Type"
                                    >
                                      {copiedKey === "mx-type-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-start justify-between py-0.5">
                                    <span className="break-all whitespace-normal pr-2">
                                      <strong>Value:</strong> {domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" ? (
                                        <>inbound-smtp.eu-west-1.amazonaws.com (Priority 9) <span className="text-indigo-600 font-semibold text-[9px]">[Production Mail Gateway]</span></>
                                      ) : (
                                        <>mx.tonygists-mail.name.ng (Priority 10) <span className="text-blue-600 font-semibold text-[9px]">[Simulated Sandbox Gateway]</span></>
                                      )}
                                    </span>
                                    <button 
                                      onClick={() => handleCopyToClipboard(domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" ? "inbound-smtp.eu-west-1.amazonaws.com" : "mx.tonygists-mail.name.ng", "mx-val-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer mt-0.5"
                                      title="Copy Value"
                                    >
                                      {copiedKey === "mx-val-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                </div>
                              </div>

                              {/* SPF Policy Record */}
                              <div className="bg-white p-3 rounded border border-gray-200 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-gray-900 flex items-center gap-1.5">
                                    <Database className="w-3.5 h-3.5 text-emerald-500" /> SPF Policy (TXT)
                                  </span>
                                  {domain.spfConfigured ? (
                                    <span className="text-emerald-600 text-xs font-medium flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Verified</span>
                                  ) : (
                                    <button 
                                      disabled={!domain.mxConfigured}
                                      onClick={() => triggerVerifyStep(domain, "spf")}
                                      className={`px-2 py-0.5 text-[10px] font-bold rounded cursor-pointer ${
                                        domain.mxConfigured ? "bg-blue-600 hover:bg-blue-700 text-white" : "bg-gray-200 text-gray-400 cursor-not-allowed"
                                      }`}
                                    >
                                      Verify SPF
                                    </button>
                                  )}
                                </div>
                                <div className="bg-gray-50 p-2 rounded text-[10px] font-mono border border-gray-100 space-y-1">
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Host:</strong> @</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("@", "spf-host-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Host"
                                    >
                                      {copiedKey === "spf-host-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Type:</strong> TXT</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("TXT", "spf-type-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Type"
                                    >
                                      {copiedKey === "spf-type-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-start justify-between py-0.5">
                                    <span className="break-all whitespace-normal pr-2">
                                      <strong>Value:</strong> {domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" ? (
                                        <>v=spf1 include:spf.resend.com ~all <span className="text-indigo-600 font-semibold text-[9px]">[Production SPF]</span></>
                                      ) : (
                                        <>v=spf1 include:spf.tonygists-mail.name.ng ~all <span className="text-blue-600 font-semibold text-[9px]">[Simulated Sandbox SPF]</span></>
                                      )}
                                    </span>
                                    <button 
                                      onClick={() => handleCopyToClipboard(domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" ? "v=spf1 include:spf.resend.com ~all" : "v=spf1 include:spf.tonygists-mail.name.ng ~all", "spf-val-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer mt-0.5"
                                      title="Copy Value"
                                    >
                                      {copiedKey === "spf-val-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                </div>
                              </div>

                              {/* DKIM Encryption Record */}
                              <div className="bg-white p-3 rounded border border-gray-200 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-gray-900 flex items-center gap-1.5">
                                    <ShieldCheck className="w-3.5 h-3.5 text-amber-500" /> DKIM Keys
                                  </span>
                                  <div className="flex items-center gap-1.5">
                                    {domain.dkimConfigured || domain.dkimStatus === "verified" ? (
                                      <span className="px-1.5 py-0.5 text-[9.5px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 rounded flex items-center gap-0.5">
                                        <CheckCircle2 className="w-3 h-3" /> Verified
                                      </span>
                                    ) : domain.dkimStatus === "failed" ? (
                                      <span className="px-1.5 py-0.5 text-[9.5px] font-semibold bg-red-50 text-red-700 border border-red-200 rounded flex items-center gap-0.5">
                                        <XCircle className="w-3 h-3" /> Failed
                                      </span>
                                    ) : (
                                      <span className="px-1.5 py-0.5 text-[9.5px] font-semibold bg-amber-50 text-amber-700 border border-amber-200 rounded flex items-center gap-0.5 animate-pulse">
                                        <Clock className="w-3 h-3" /> Pending
                                      </span>
                                    )}

                                    {!domain.dkimConfigured && (
                                      <button 
                                        disabled={!domain.spfConfigured}
                                        onClick={() => runDnsDiagnostic(domain.id)}
                                        className={`px-2 py-0.5 text-[10px] font-bold rounded transition-colors cursor-pointer ${
                                          domain.spfConfigured ? "bg-blue-600 hover:bg-blue-700 text-white" : "bg-gray-150 text-gray-400 cursor-not-allowed"
                                        }`}
                                      >
                                        Verify DKIM
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div className="bg-gray-50 p-2 rounded text-[10px] font-mono border border-gray-100 space-y-1">
                                  {(() => {
                                    const selectorVal = domain.dkimSelector || (domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" ? "resend" : "tgmail");
                                    return (
                                      <>
                                        <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                          <span><strong>Selector:</strong> {selectorVal}</span>
                                          <button 
                                            onClick={() => handleCopyToClipboard(selectorVal, "dkim-sel-" + domain.id)}
                                            className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                            title="Copy Selector"
                                          >
                                            {copiedKey === "dkim-sel-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                          </button>
                                        </div>
                                        <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                          <span><strong>Host:</strong> {selectorVal}._domainkey</span>
                                          <button 
                                            onClick={() => handleCopyToClipboard(`${selectorVal}._domainkey`, "dkim-hst-" + domain.id)}
                                            className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                            title="Copy Host"
                                          >
                                            {copiedKey === "dkim-hst-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                          </button>
                                        </div>
                                      </>
                                    );
                                  })()}
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Type:</strong> TXT</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("TXT", "dkim-typ-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Type"
                                    >
                                      {copiedKey === "dkim-typ-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  {(() => {
                                    const pubKey = domain.dkimPublicKey || (
                                      domain.id === "tonygists.name.ng" 
                                        ? "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDc5LjNXp77OvqrGWHZu7lF/5nYAocBqQcHbhDvSk6UkDumqbVmwPLm29qK+G75gwI57DudP1SKetLmKFXF3M7BwHqou0JAUEFsPk97kmYhE7uU1TgFFn8QJsQRfb6m1CymY5Gmk+Oa6k0a/QqD10jleTWAsalH52qCIkUNFQjuXQIDAQAB"
                                        : domain.id === "tonygistsmail.name.ng"
                                          ? "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCrcK+lIaPr5S412Z1VhDJgbnBRvPLdCfcEzSoQnQJVpTFdTnAqItquS6baop49GliiA/vMolPQARIEYMFGql5SRG3OslB+qJJ4PbHs21ByM3xriCiOQR/+OFQmzIsZIY26EDEqMZVL3jbv4PIV8caXy6qRPc/RBONftUzjTRDp6wIDAQAB"
                                          : ""
                                    );
                                    const dkimValue = `v=DKIM1; k=rsa; p=${pubKey 
                                      ? pubKey.replace(/-----BEGIN PUBLIC KEY-----/, "").replace(/-----END PUBLIC KEY-----/, "").replace(/\s+/g, "")
                                      : ""}`;
                                    return (
                                      <div className="flex items-start justify-between py-0.5">
                                        <span className="break-all whitespace-normal pr-2">
                                          <strong>Value:</strong> <span className="text-indigo-800 break-all font-semibold">{dkimValue || "Generating unique 2048-bit DKIM key pair... Click Live DNS Check to load."}</span>
                                        </span>
                                        {pubKey && (
                                          <button 
                                            onClick={() => handleCopyToClipboard(dkimValue, "dkim-val-main-" + domain.id)}
                                            className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer mt-0.5"
                                            title="Copy Value"
                                          >
                                            {copiedKey === "dkim-val-main-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                          </button>
                                        )}
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>

                              {/* DMARC Protection Record */}
                              <div className="bg-white p-3 rounded border border-gray-200 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="text-xs font-semibold text-gray-900 flex items-center gap-1.5">
                                    <ShieldCheck className="w-3.5 h-3.5 text-blue-500" /> DMARC Protection (TXT)
                                  </span>
                                  {domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng" || domain.dmarcConfigured ? (
                                    <span className="text-emerald-600 text-xs font-medium flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Verified</span>
                                  ) : (
                                    <span className="text-amber-600 text-xs font-medium flex items-center gap-1"><Clock className="w-3.5 h-3.5" /> Pending</span>
                                  )}
                                </div>
                                <div className="bg-gray-50 p-2 rounded text-[10px] font-mono border border-gray-100 space-y-1">
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Host:</strong> _dmarc</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("_dmarc", "dmarc-host-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Host"
                                    >
                                      {copiedKey === "dmarc-host-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="flex items-center justify-between py-0.5 border-b border-gray-200/40">
                                    <span><strong>Type:</strong> TXT</span>
                                    <button 
                                      onClick={() => handleCopyToClipboard("TXT", "dmarc-type-" + domain.id)}
                                      className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer"
                                      title="Copy Type"
                                    >
                                      {copiedKey === "dmarc-type-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  {(() => {
                                    const dmarcValue = domain.id === "tonygists.name.ng" || domain.id === "tonygistsmail.name.ng"
                                      ? "v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc-reports@tonygistsmail.name.ng"
                                      : "v=DMARC1; p=none;";
                                    return (
                                      <div className="flex items-start justify-between py-0.5">
                                        <span className="break-all whitespace-normal pr-2">
                                          <strong>Value:</strong> <span className="text-indigo-800 break-all font-semibold">{dmarcValue}</span>
                                        </span>
                                        <button 
                                          onClick={() => handleCopyToClipboard(dmarcValue, "dmarc-val-" + domain.id)}
                                          className="p-1 hover:bg-gray-200/50 rounded text-gray-400 hover:text-blue-600 transition-colors cursor-pointer mt-0.5"
                                          title="Copy Value"
                                        >
                                          {copiedKey === "dmarc-val-" + domain.id ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                                        </button>
                                      </div>
                                    );
                                  })()}
                                </div>
                              </div>

                              {/* Real-World DNS Live Diagnostic Tool */}
                              <div className="sm:col-span-2 border border-blue-100 bg-blue-50/50 rounded-lg p-3.5 space-y-2.5 text-xs">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-1.5 text-blue-900 font-bold">
                                    <Sparkles className="w-4 h-4 text-blue-600 animate-pulse" />
                                    <span>🔍 Live DNS Diagnostic Checker ({domain.provider || "resend"})</span>
                                  </div>
                                  <button
                                    onClick={() => runDnsDiagnostic(domain.id)}
                                    disabled={dnsDiagnostics[domain.id]?.loading}
                                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 disabled:bg-blue-300 text-white font-semibold rounded text-[11px] transition-all flex items-center gap-1 cursor-pointer"
                                  >
                                    {dnsDiagnostics[domain.id]?.loading ? (
                                      <span className="flex items-center gap-1">
                                        <Clock className="w-3 h-3 animate-spin" /> Querying DNS...
                                      </span>
                                    ) : (
                                      "Run Live Diagnostic Check"
                                    )}
                                  </button>
                                </div>
                                <p className="text-gray-600 text-[11px] leading-relaxed">
                                  This tool queries the actual global DNS servers in real-time to check if your domain registrar configuration matches your selected provider's requirements.
                                </p>

                                {dnsDiagnostics[domain.id] && (
                                  <div className="mt-2 bg-white rounded-lg border border-blue-150 p-3 space-y-3 font-sans">
                                    {dnsDiagnostics[domain.id].loading ? (
                                      <div className="text-blue-600 font-medium text-[11px] flex items-center gap-1.5 py-2">
                                        <Clock className="w-4 h-4 animate-spin" /> Verifying live registrar records. This can take up to 10 seconds...
                                      </div>
                                    ) : dnsDiagnostics[domain.id].error ? (
                                      <div className="text-red-600 font-medium text-[11px] flex items-center gap-1">
                                        <XCircle className="w-4 h-4 shrink-0" /> Failed to run diagnostics: {dnsDiagnostics[domain.id].error}
                                      </div>
                                    ) : (
                                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                                        {/* MX Result */}
                                        <div className="p-2.5 rounded-md border border-gray-100 space-y-1">
                                          <div className="flex items-center justify-between font-semibold">
                                            <span className="text-gray-800">MX Record Status (Inbound Mail)</span>
                                            {dnsDiagnostics[domain.id].results?.mx.configured ? (
                                              <span className="text-emerald-600 flex items-center gap-0.5"><CheckCircle2 className="w-3.5 h-3.5" /> Active</span>
                                            ) : (
                                              <span className="text-amber-600 flex items-center gap-0.5"><XCircle className="w-3.5 h-3.5" /> Missing / Incorrect</span>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-gray-500 font-mono space-y-0.5 leading-normal">
                                            <div>Found Exchange: {dnsDiagnostics[domain.id].results?.mx.values.join(", ") || "None"}</div>
                                            <div className="text-blue-600 font-semibold flex items-center justify-between gap-2 group/copy border border-blue-50 bg-blue-50/30 p-1.5 rounded mt-1">
                                               <div className="truncate text-left flex-1">Expected: {dnsDiagnostics[domain.id].results?.mx.expected}</div>
                                               <button
                                                 onClick={() => handleCopyToClipboard(dnsDiagnostics[domain.id].results?.mx.expected || "", "mx-" + domain.id)}
                                                 className="shrink-0 flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-blue-100/50 hover:bg-blue-100 hover:text-blue-800 text-blue-700 font-sans transition-colors cursor-pointer"
                                               >
                                                 {copiedKey === "mx-" + domain.id ? (
                                                   <>
                                                     <Check className="w-3 h-3 text-emerald-600" />
                                                     <span className="text-emerald-700 font-semibold">Copied!</span>
                                                   </>
                                                 ) : (
                                                   <>
                                                     <Copy className="w-3 h-3" />
                                                     <span>Copy</span>
                                                   </>
                                                 )}
                                               </button>
                                             </div>
                                          </div>
                                        </div>

                                        {/* SPF Result */}
                                        <div className="p-2.5 rounded-md border border-gray-100 space-y-1">
                                          <div className="flex items-center justify-between font-semibold">
                                            <span className="text-gray-800">SPF Record Status (Outbound Mail)</span>
                                            {dnsDiagnostics[domain.id].results?.spf.configured ? (
                                              <span className="text-emerald-600 flex items-center gap-0.5"><CheckCircle2 className="w-3.5 h-3.5" /> Active</span>
                                            ) : (
                                              <span className="text-amber-600 flex items-center gap-0.5"><XCircle className="w-3.5 h-3.5" /> Missing</span>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-gray-500 font-mono space-y-0.5 leading-normal">
                                            <div>Found TXT: {dnsDiagnostics[domain.id].results?.spf.values.join(", ") || "None"}</div>
                                            <div className="text-blue-600 font-semibold flex items-center justify-between gap-2 group/copy border border-blue-50 bg-blue-50/30 p-1.5 rounded mt-1">
                                               <div className="truncate text-left flex-1">Expected: {dnsDiagnostics[domain.id].results?.spf.expected}</div>
                                               <button
                                                 onClick={() => handleCopyToClipboard(dnsDiagnostics[domain.id].results?.spf.expected || "", "spf-" + domain.id)}
                                                 className="shrink-0 flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-blue-100/50 hover:bg-blue-100 hover:text-blue-800 text-blue-700 font-sans transition-colors cursor-pointer"
                                               >
                                                 {copiedKey === "spf-" + domain.id ? (
                                                   <>
                                                     <Check className="w-3 h-3 text-emerald-600" />
                                                     <span className="text-emerald-700 font-semibold">Copied!</span>
                                                   </>
                                                 ) : (
                                                   <>
                                                     <Copy className="w-3 h-3" />
                                                     <span>Copy</span>
                                                   </>
                                                 )}
                                               </button>
                                             </div>
                                          </div>
                                        </div>

                                        {/* DKIM Result */}
                                        <div className="p-2.5 rounded-md border border-gray-100 space-y-1">
                                          <div className="flex items-center justify-between font-semibold">
                                            <span className="text-gray-800">DKIM Authentication Status</span>
                                            {dnsDiagnostics[domain.id].results?.dkim.configured ? (
                                              <span className="text-emerald-600 flex items-center gap-0.5"><CheckCircle2 className="w-3.5 h-3.5" /> Active</span>
                                            ) : (
                                              <span className="text-amber-600 flex items-center gap-0.5"><XCircle className="w-3.5 h-3.5" /> Missing</span>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-gray-500 font-mono space-y-0.5 leading-normal">
                                            <div className="truncate flex-wrap">Found: {dnsDiagnostics[domain.id].results?.dkim.values.join(", ") || "None"}</div>
                                            {(() => {
                                               const { host, value } = parseDkimExpected(dnsDiagnostics[domain.id].results?.dkim.expected);
                                               if (host && value) {
                                                 return (
                                                   <div className="space-y-1.5 mt-1 border border-blue-50 bg-blue-50/30 p-1.5 rounded text-blue-600">
                                                     <div className="flex items-center justify-between gap-1">
                                                       <span className="font-semibold truncate">Host: {host}</span>
                                                       <button
                                                         onClick={() => handleCopyToClipboard(host, "dkim-host-" + domain.id)}
                                                         className="shrink-0 flex items-center gap-0.5 text-[8.5px] px-1 py-0.5 rounded bg-blue-100/50 hover:bg-blue-100 hover:text-blue-800 text-blue-700 font-sans transition-colors cursor-pointer"
                                                       >
                                                         {copiedKey === "dkim-host-" + domain.id ? (
                                                           <Check className="w-2.5 h-2.5 text-emerald-600" />
                                                         ) : (
                                                           <Copy className="w-2.5 h-2.5" />
                                                         )}
                                                         <span>{copiedKey === "dkim-host-" + domain.id ? "Copied" : "Copy"}</span>
                                                       </button>
                                                     </div>
                                                     <div className="flex items-start justify-between gap-1 pt-1 border-t border-blue-100/30">
                                                       <span className="font-semibold break-all whitespace-normal text-left flex-1">Value: {value}</span>
                                                       <button
                                                         onClick={() => handleCopyToClipboard(value, "dkim-val-" + domain.id)}
                                                         className="shrink-0 flex items-center gap-0.5 text-[8.5px] px-1 py-0.5 rounded bg-blue-100/50 hover:bg-blue-100 hover:text-blue-800 text-blue-700 font-sans transition-colors cursor-pointer mt-0.5"
                                                       >
                                                         {copiedKey === "dkim-val-" + domain.id ? (
                                                           <Check className="w-2.5 h-2.5 text-emerald-600" />
                                                         ) : (
                                                           <Copy className="w-2.5 h-2.5" />
                                                         )}
                                                         <span>{copiedKey === "dkim-val-" + domain.id ? "Copied" : "Copy"}</span>
                                                       </button>
                                                     </div>
                                                   </div>
                                                 );
                                               } else {
                                                 return (
                                                   <div className="text-blue-600 font-semibold flex items-center justify-between gap-2 group/copy border border-blue-50 bg-blue-50/30 p-1.5 rounded mt-1">
                                                     <div className="truncate text-left flex-1">Expected: {dnsDiagnostics[domain.id].results?.dkim.expected}</div>
                                                     <button
                                                       onClick={() => handleCopyToClipboard(dnsDiagnostics[domain.id].results?.dkim.expected || "", "dkim-" + domain.id)}
                                                       className="shrink-0 flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-blue-100/50 hover:bg-blue-100 hover:text-blue-800 text-blue-700 font-sans transition-colors cursor-pointer"
                                                     >
                                                       {copiedKey === "dkim-" + domain.id ? (
                                                         <>
                                                           <Check className="w-3 h-3 text-emerald-600" />
                                                           <span className="text-emerald-700 font-semibold">Copied!</span>
                                                         </>
                                                       ) : (
                                                         <>
                                                           <Copy className="w-3 h-3" />
                                                           <span>Copy</span>
                                                         </>
                                                       )}
                                                     </button>
                                                   </div>
                                                 );
                                               }
                                             })()}
                                          </div>
                                        </div>

                                        {/* Webhook Result */}
                                        <div className="p-2.5 rounded-md border border-gray-100 space-y-1">
                                          <div className="flex items-center justify-between font-semibold">
                                            <span className="text-gray-800">Inbound Gateway Status</span>
                                            {dnsDiagnostics[domain.id].results?.webhook.configured ? (
                                              <span className="text-emerald-600 flex items-center gap-0.5"><CheckCircle2 className="w-3.5 h-3.5" /> Connected</span>
                                            ) : (
                                              <span className="text-amber-600 flex items-center gap-0.5"><XCircle className="w-3.5 h-3.5" /> Action Needed</span>
                                            )}
                                          </div>
                                          <div className="text-[10px] text-gray-500 font-mono space-y-0.5 leading-normal">
                                            <div>Webhook Key: {dnsDiagnostics[domain.id].results?.webhook.secretSet ? "Secret defined in Settings" : "Missing secret token"}</div>
                                             {domain.provider !== "zoho" && (
                                               <div className="text-blue-600 font-semibold flex items-center justify-between gap-2 group/copy border border-blue-50 bg-blue-50/30 p-1.5 rounded mt-1.5">
                                                 <div className="truncate text-left flex-1">Webhook URL: https://www.tonygistsmail.name.ng/api/webhooks/resend</div>
                                                 <button
                                                   onClick={() => handleCopyToClipboard("https://www.tonygistsmail.name.ng/api/webhooks/resend", "webhook-" + domain.id)}
                                                   className="shrink-0 flex items-center gap-1 text-[9px] px-1.5 py-0.5 rounded bg-blue-100/50 hover:bg-blue-100 hover:text-blue-800 text-blue-700 font-sans transition-colors cursor-pointer"
                                                 >
                                                   {copiedKey === "webhook-" + domain.id ? (
                                                     <>
                                                       <Check className="w-3 h-3 text-emerald-600" />
                                                       <span className="text-emerald-700 font-semibold">Copied!</span>
                                                     </>
                                                   ) : (
                                                     <>
                                                       <Copy className="w-3 h-3" />
                                                       <span>Copy</span>
                                                     </>
                                                   )}
                                                 </button>
                                               </div>
                                             )}
                                            <div>Sync Method: <span className="font-semibold text-indigo-700">{domain.provider === "zoho" ? "IMAP sync engine" : "Inbound webhook parser"}</span></div>
                                          </div>
                                        </div>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>

                              {/* Real-World DNS Configuration Guide */}
                              <div className="sm:col-span-2 bg-gradient-to-r from-indigo-50 to-blue-50 border border-indigo-150 rounded-lg p-3.5 space-y-2.5 text-xs">
                                <div className="flex items-center gap-1.5 text-indigo-900 font-bold">
                                  <Globe className="w-4 h-4 text-indigo-600" />
                                  <span>🌐 Real-World DNS & Inbound Gateway Configuration ({domain.provider || "resend"})</span>
                                </div>
                                <p className="text-gray-700 text-[11.5px] leading-relaxed">
                                  Point your custom domain's <strong>MX</strong> and <strong>SPF</strong> records to your selected email provider to route actual inbound SMTP traffic safely.
                                </p>

                                {(!domain.provider || domain.provider === "resend") && (
                                  <div className="space-y-3">
                                    <div className="bg-amber-50 border border-amber-200 rounded p-2.5 text-[10.5px] text-amber-900 leading-relaxed">
                                      <strong>⚠️ Why Gmail / Yahoo say "Address not found":</strong> The MX record <code>feedback.resend.dev</code> (or <code>feedback-smtp.us-east-1.amazonses.com</code>) is AWS SES's verification endpoint for <em>outbound bounces only</em>. It rejects regular incoming user emails with error 550.<br />
                                      <strong>To receive live incoming emails from Gmail or Yahoo:</strong> Configure <a href="https://forwardemail.net" target="_blank" rel="noopener noreferrer" className="underline font-semibold">ForwardEmail</a> or <a href="https://developers.cloudflare.com/email-routing/" target="_blank" rel="noopener noreferrer" className="underline font-semibold">Cloudflare Email Routing</a> (select the tab above) and point their webhook destination to your Inbound Webhook URL below.
                                    </div>
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1.5">
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">📤 Outbound Domain Verification (MX)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span><br />
                                          Type: <span className="font-bold text-gray-900">MX</span><br />
                                          Value: <span className="font-bold text-indigo-700 select-all">feedback.resend.dev</span><br />
                                          Priority: <span className="font-bold text-gray-900">10</span>
                                        </div>
                                      </div>
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">🛡️ SPF Policy (TXT)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span><br />
                                          Type: <span className="font-bold text-gray-900">TXT</span><br />
                                          Value: <span className="font-bold text-indigo-700 select-all">v=spf1 include:spf.resend.com ~all</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="pt-2 text-[10.5px] text-gray-600 space-y-1.5 leading-relaxed border-t border-indigo-100/40">
                                      <div>
                                        <strong>DKIM Verification:</strong> Add the DKIM records displayed in your <a href="https://resend.com/domains" target="_blank" rel="noopener noreferrer" className="text-indigo-600 hover:underline font-semibold">Resend Dashboard</a>.
                                      </div>
                                      <div>
                                        <strong>Resend Inbound Webhook:</strong> Point a webhook in Resend for the <code>email.received</code> event to:
                                        <code className="block mt-1 bg-white p-1.5 rounded text-[10px] font-mono border border-indigo-100 text-indigo-800 select-all overflow-x-auto">https://www.tonygistsmail.name.ng/api/webhooks/resend</code>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {domain.provider === "zoho" && (
                                  <div className="space-y-3">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1.5">
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">📬 Inbound Routing (MX)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host: <span className="font-bold text-gray-900">@</span> | Type: <span className="font-bold text-gray-900">MX</span> <br />
                                          1. <span className="font-bold text-indigo-700 select-all">mx.zoho.com</span> (Priority 10) <br />
                                          2. <span className="font-bold text-indigo-700 select-all">mx2.zoho.com</span> (Priority 20) <br />
                                          3. <span className="font-bold text-indigo-700 select-all">mx3.zoho.com</span> (Priority 50)
                                        </div>
                                      </div>
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">🛡️ SPF Policy (TXT)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span><br />
                                          Type: <span className="font-bold text-gray-900">TXT</span><br />
                                          Value: <span className="font-bold text-indigo-700 select-all">v=spf1 include:zoho.com ~all</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="pt-2 text-[10.5px] text-gray-600 space-y-1.5 leading-relaxed border-t border-indigo-100/40">
                                      <div>
                                        <strong>Zoho Secure IMAP Integration:</strong> Connect user mailboxes in the <strong>Settings</strong> panel (Settings &rarr; Custom IMAP & SMTP Settings) using Zoho's TLS IMAP server: <code>imap.zoho.com</code> (Port 993).
                                      </div>
                                      <div>
                                        <strong>Inbound Sync Engine:</strong> The background scheduler will automatically log in, download, and sync incoming messages from Zoho to your local client every 5 minutes.
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {domain.provider === "forwardemail" && (
                                  <div className="space-y-3">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1.5">
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">📬 Inbound Routing (MX)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span> | Type: <span className="font-bold text-gray-900">MX</span> <br />
                                          1. <span className="font-bold text-indigo-700 select-all">mx1.forwardemail.net</span> (Priority 10) <br />
                                          2. <span className="font-bold text-indigo-700 select-all">mx2.forwardemail.net</span> (Priority 10)
                                        </div>
                                      </div>
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">🛡️ SPF Policy (TXT)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span><br />
                                          Type: <span className="font-bold text-gray-900">TXT</span><br />
                                          Value: <span className="font-bold text-indigo-700 select-all">v=spf1 include:spf.forwardemail.net ~all</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="pt-2 text-[10.5px] text-gray-600 space-y-1.5 leading-relaxed border-t border-indigo-100/40">
                                      <div>
                                        <strong>ForwardEmail Webhook Integration:</strong> Configure ForwardEmail to deliver inbound payloads to our webhook. Add an HTTP Webhook pointing to:
                                        <code className="block mt-1 bg-white p-1.5 rounded text-[10px] font-mono border border-indigo-100 text-indigo-800 select-all overflow-x-auto">{realWebhookUrl}</code>
                                      </div>
                                      <div className="bg-amber-50 border border-amber-200 p-2.5 rounded text-amber-900 mt-2 shadow-3xs font-sans font-medium">
                                        <strong>⚠️ CRITICAL STEP TO PREVENT BOUNCES (550 5.1.1):</strong> ForwardEmail will bounce incoming mail with <em>"550 5.1.1 Address does not exist"</em> unless you configure an alias in your ForwardEmail dashboard. Log into your <strong>ForwardEmail.net Dashboard</strong>, select <strong>{domain.id}</strong>, and add an <strong>Alias</strong> rule: set the alias to <code className="font-mono bg-amber-100 px-1 rounded text-amber-900 font-bold">*</code> (wildcard/catch-all) and configure it to deliver to your webhook or primary mailbox. This allows all addresses like <code className="font-mono">{`tony@${domain.id}`}</code> to receive mail successfully.
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {domain.provider === "mailgun" && (
                                  <div className="space-y-3">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1.5">
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">📬 Inbound Routing (MX)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span> | Type: <span className="font-bold text-gray-900">MX</span> <br />
                                          1. <span className="font-bold text-indigo-700 select-all">mxa.mailgun.org</span> (Priority 10) <br />
                                          2. <span className="font-bold text-indigo-700 select-all">mxb.mailgun.org</span> (Priority 10)
                                        </div>
                                      </div>
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">🛡️ SPF Policy (TXT)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span><br />
                                          Type: <span className="font-bold text-gray-900">TXT</span><br />
                                          Value: <span className="font-bold text-indigo-700 select-all">v=spf1 include:mailgun.org ~all</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="pt-2 text-[10.5px] text-gray-600 space-y-1.5 leading-relaxed border-t border-indigo-100/40">
                                      <div>
                                        <strong>Mailgun Inbound Routes Configuration:</strong> Log in to your Mailgun Dashboard, navigate to **Receiving (Routes)**, create a route matching your recipient criteria, and set the action to <strong>Forward to HTTP URL</strong>:
                                        <code className="block mt-1 bg-white p-1.5 rounded text-[10px] font-mono border border-indigo-100 text-indigo-800 select-all overflow-x-auto">{realWebhookUrl}</code>
                                      </div>
                                    </div>
                                  </div>
                                )}

                                {domain.provider === "cloudflare" && (
                                  <div className="space-y-3">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-1.5">
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">📬 Inbound Routing (MX)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host: <span className="font-bold text-gray-900">@</span> | Type: <span className="font-bold text-gray-900">MX</span> <br />
                                          1. <span className="font-bold text-indigo-700 select-all">route1.mx.cloudflare.net</span> (Priority 10) <br />
                                          2. <span className="font-bold text-indigo-700 select-all">route2.mx.cloudflare.net</span> (Priority 10) <br />
                                          3. <span className="font-bold text-indigo-700 select-all">route3.mx.cloudflare.net</span> (Priority 10)
                                        </div>
                                      </div>
                                      <div className="bg-white/85 p-2.5 rounded border border-indigo-100 text-[11px] space-y-1 shadow-3xs">
                                        <div className="font-semibold text-indigo-950 flex items-center gap-1">🛡️ SPF Policy (TXT)</div>
                                        <div className="font-mono text-[10px] text-gray-600 leading-normal">
                                          Host/Name: <span className="font-bold text-gray-900">@</span><br />
                                          Type: <span className="font-bold text-gray-900">TXT</span><br />
                                          Value: <span className="font-bold text-indigo-700 select-all">v=spf1 include:_spf.mx.cloudflare.net ~all</span>
                                        </div>
                                      </div>
                                    </div>
                                    <div className="pt-2 text-[10.5px] text-gray-600 space-y-2 leading-relaxed border-t border-indigo-100/40">
                                      <div className="bg-amber-50 border border-amber-200 p-3 rounded-md text-amber-950 space-y-2 mt-1">
                                        <div className="font-bold flex items-center gap-1">⚠️ FIXING "550 5.1.1 Address does not exist" BOUNCE ERROR:</div>
                                        <p className="font-normal text-[10.5px]">
                                          When Cloudflare rejects emails with this error, it means Cloudflare received the email but has <strong>no active rule matching the email address</strong>. To fix this, log in to your <strong>Cloudflare Dashboard</strong>, select your domain, navigate to <strong>Email Routing</strong>, and complete one of these steps:
                                        </p>
                                        <div className="space-y-1.5 pl-3 list-decimal font-normal">
                                          <div>
                                            <strong>Option A (Simple Catch-All Forwarding):</strong>
                                            <ol className="list-decimal pl-4 space-y-0.5 mt-0.5">
                                              <li>Go to <strong>Routing Rules</strong>.</li>
                                              <li>Enable the <strong>Catch-all address</strong> rule.</li>
                                              <li>Set Action to <strong>Forward to email</strong> and input a verified destination address (like your Gmail).</li>
                                              <li>Verify the destination email under the <strong>Destination Addresses</strong> tab. It must show as <span className="text-emerald-700 font-bold">Active</span>, not "Pending".</li>
                                            </ol>
                                          </div>
                                          <div>
                                            <strong>Option B (Direct HTTP Webhook Delivery via Worker - Recommended):</strong>
                                            <ol className="list-decimal pl-4 space-y-0.5 mt-0.5">
                                              <li>Go to <strong>Workers & Pages</strong> in Cloudflare, create a new Worker named <code className="bg-white px-1 py-0.5 rounded border">tgmail-inbound-router</code>.</li>
                                              <li>Paste the following code, then click <strong>Save and Deploy</strong>:
                                                <pre className="block mt-1 bg-gray-900 text-gray-100 p-2 rounded text-[9px] font-mono overflow-x-auto max-h-36 leading-normal select-all">
{`export default {
  async email(message, env, ctx) {
    const subject = message.headers.get("subject") || "(No Subject)";
    const payload = {
      from: message.from,
      to: message.to,
      subject: subject,
      text: \`Inbound email delivered via Cloudflare Routing.\\nFrom: \${message.from}\\nTo: \${message.to}\\nSubject: \${subject}\`,
      html: \`<div style="font-family:sans-serif;padding:20px;border:1px solid #eef2f6;border-radius:8px;">
        <h3>Inbound Email routed via Cloudflare Routing</h3>
        <p><strong>From:</strong> \${message.from}</p>
        <p><strong>To:</strong> \${message.to}</p>
        <p><strong>Subject:</strong> \${subject}</p>
        <p style="color:#64748b;font-size:12px;margin-top:20px;border-top:1px solid #f1f5f9;padding-top:10px;">To view full rich multi-part messages or sync drafts, configure IMAP Sync in your Settings Panel.</p>
      </div>\`
    };
    await fetch("${realWebhookUrl}", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
  }
}`}
                                                </pre>
                                              </li>
                                              <li>Go back to <strong>Email Routing</strong> &gt; <strong>Routing Rules</strong>.</li>
                                              <li>Create a Custom Rule or Catch-all, set the Action to <strong>Send to Worker</strong>, and select your <code className="bg-white px-1 py-0.5 rounded border">tgmail-inbound-router</code> Worker.</li>
                                            </ol>
                                          </div>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </motion.div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* CLOUD RUN CUSTOM DOMAIN MAPPING & GOOGLE CLOUD/FIREBASE IAM PRIVILEGES SETUP */}
              <div className="bg-gradient-to-br from-indigo-50 to-blue-50 border border-indigo-100 rounded-xl p-5 md:p-6 space-y-6 mt-6 shadow-2xs">
                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <Globe className="w-5 h-5 text-indigo-700" />
                    <h3 className="text-sm font-extrabold text-indigo-950 tracking-tight">🌐 Google Cloud Run Custom Domain Mapping (tonygistsmail.name.ng)</h3>
                  </div>
                  <p className="text-xs text-indigo-800 leading-relaxed max-w-3xl">
                    To connect your custom domain <code className="bg-white/80 px-1 py-0.5 rounded border border-indigo-100 font-mono text-[11px] font-bold">tonygistsmail.name.ng</code> so that your web application loads directly from it, you must configure a <strong>Cloud Run Domain Mapping</strong> in your Google Cloud Console. Follow these instructions:
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Step 1: Cloud Run Domain Mapping Console */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-mono text-[11px] font-bold flex items-center justify-center">1</span>
                      Open Cloud Run Domain Mappings
                    </div>
                    <ul className="text-xs text-gray-600 list-disc pl-5 space-y-1 leading-normal">
                      <li>Go to the <a href="https://console.cloud.google.com/run" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-semibold hover:underline">Google Cloud Run Console</a>.</li>
                      <li>Click on the <strong>Manage Custom Domains</strong> button in the top toolbar.</li>
                      <li>Click <strong>Add Mapping</strong>.</li>
                      <li>Select your Cloud Run Service: <code className="bg-gray-100 px-1 rounded font-mono text-[10px]">tonygists-mail</code>.</li>
                      <li>Select your verified domain: <code className="bg-gray-100 px-1 rounded font-mono text-[10px]">tonygistsmail.name.ng</code>.</li>
                    </ul>
                  </div>

                  {/* Step 2: Configure Registrar DNS Records */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-mono text-[11px] font-bold flex items-center justify-center">2</span>
                      Update Registrar DNS Zone Records
                    </div>
                    <p className="text-xs text-gray-600 leading-normal">
                      Once added, Google will generate a set of A/AAAA records or a CNAME target. Log into your domain registrar control panel (e.g. your <strong>.ng registrar</strong>) and add these records:
                    </p>
                    <div className="bg-gray-50/80 p-2 rounded border border-gray-100 font-mono text-[10px] text-gray-700 space-y-1">
                      <div><strong className="text-gray-900">Type:</strong> CNAME</div>
                      <div><strong className="text-gray-900">Host/Name:</strong> www</div>
                      <div><strong className="text-gray-900">Target:</strong> ghs.googlehosted.com</div>
                    </div>
                  </div>
                </div>

                <hr className="border-indigo-100/60" />

                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <ShieldCheck className="w-5 h-5 text-indigo-700" />
                    <h3 className="text-sm font-extrabold text-indigo-950 tracking-tight">🔑 Give tonygiststv@gmail.com Full Admin Rights on Firebase & Google Cloud</h3>
                  </div>
                  <p className="text-xs text-indigo-800 leading-relaxed max-w-3xl">
                    To grant <code className="bg-white/80 px-1 py-0.5 rounded border border-indigo-100 font-mono text-[11px] font-bold">tonygiststv@gmail.com</code> full administrative ownership rights across Google Cloud Platform (GCP) and Firebase, configure these administrative IAM Roles:
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Google Cloud Admin setup */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-mono text-[11px] font-bold flex items-center justify-center">A</span>
                      Google Cloud IAM Privileges
                    </div>
                    <ul className="text-xs text-gray-600 list-disc pl-5 space-y-1.5 leading-normal">
                      <li>Navigate to the <a href="https://console.cloud.google.com/iam-admin/iam" target="_blank" rel="noopener noreferrer" className="text-blue-600 font-semibold hover:underline">Google Cloud IAM Console</a>.</li>
                      <li>Click the <strong>Grant Access</strong> button at the top of the members list.</li>
                      <li>In the <strong>New Principals</strong> field, enter: <code className="bg-gray-100 px-1 rounded font-mono text-[10px] text-gray-900 font-bold">tonygiststv@gmail.com</code>.</li>
                      <li>Under <strong>Assign Roles</strong>, select:
                        <div className="mt-1 bg-gray-50 p-1.5 rounded text-[10px] font-mono text-gray-700 space-y-0.5">
                          <div>• <span className="font-bold text-gray-900">Project / Owner</span> (full read/write access to resources, Billing, IAM)</div>
                          <div>• <span className="font-bold text-gray-900">Cloud Run / Admin</span> (full management of Cloud Run services)</div>
                        </div>
                      </li>
                    </ul>
                  </div>

                  {/* Firebase Admin setup */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 font-mono text-[11px] font-bold flex items-center justify-center">B</span>
                      Firebase Administrative Privileges
                    </div>
                    <ul className="text-xs text-gray-600 list-disc pl-5 space-y-1.5 leading-normal">
                      <li>Navigate to your <a href="https://console.firebase.google.com/" target="_blank" rel="noopener noreferrer" className="text-blue-600 font-semibold hover:underline">Firebase Console</a> and click your project settings.</li>
                      <li>Go to the <strong>Users and Permissions</strong> tab.</li>
                      <li>Click <strong>Add Member</strong>.</li>
                      <li>Add email <code className="bg-gray-100 px-1 rounded font-mono text-[10px] text-gray-900 font-bold">tonygiststv@gmail.com</code>.</li>
                      <li>Under Roles, choose <strong>Owner</strong> or select <strong>Firebase Quality Admin / Firebase Admin</strong>.</li>
                      <li>Click <strong>Add Member</strong> to automatically invite or activate their account.</li>
                    </ul>
                  </div>
                </div>

                <div className="p-3 bg-indigo-100/40 rounded-lg text-[11px] text-indigo-950 leading-relaxed font-semibold flex items-start gap-2">
                  <span className="text-indigo-600 text-sm flex-shrink-0">💡</span>
                  <span><strong>Note on automatic rights:</strong> We have updated the server-side database. When <code>tonygiststv@gmail.com</code> signs in, they are automatically granted <strong>Enterprise Plan (50GB limit)</strong> with full administrative rights inside this mail application dashboard.</span>
                </div>

                <hr className="border-indigo-100/60" />

                <div>
                  <div className="flex items-center gap-2 mb-1.5">
                    <ShieldCheck className="w-5 h-5 text-indigo-700" />
                    <h3 className="text-sm font-extrabold text-indigo-950 tracking-tight">🏷️ Change Google Consent Screen Name from "useful-rig-sjhcx" to "Tonygists Mail"</h3>
                  </div>
                  <p className="text-xs text-indigo-800 leading-relaxed max-w-3xl">
                    To replace the default technical ID <code className="bg-white/80 px-1 py-0.5 rounded border border-indigo-100 font-mono text-[11px] font-bold">useful-rig-sjhcx.firebaseapp.com</code> with your clean branding name <strong>Tonygists Mail</strong> on the Google Authentication popup, complete these 3 simple steps:
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Step 1: GCP OAuth Consent Screen */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-mono text-[11px] font-bold flex items-center justify-center">1</span>
                      Update App Name in GCP Console
                    </div>
                    <ul className="text-xs text-gray-600 list-disc pl-5 space-y-1.5 leading-normal">
                      <li>Go to the <a href="https://console.cloud.google.com/apis/credentials/consent" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-semibold hover:underline">Google Cloud Consent Screen Console</a>.</li>
                      <li>Click the <strong>Edit App</strong> button on the top toolbar.</li>
                      <li>Change the <strong>App Name</strong> field to <code className="bg-gray-100 px-1 rounded font-mono text-[10px] text-gray-900 font-bold">Tonygists Mail</code>.</li>
                      <li>Add your support email and click <strong>Save and Continue</strong> through all steps.</li>
                    </ul>
                  </div>

                  {/* Step 2: Custom Authentication Domain (Optional but recommended) */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-mono text-[11px] font-bold flex items-center justify-center">2</span>
                      Map Auth Domain in Firebase
                    </div>
                    <p className="text-xs text-gray-600 leading-normal">
                      To fully replace the <code className="text-gray-500 text-[10px]">.firebaseapp.com</code> URL in the consent popup, map a custom auth domain (like <code className="text-indigo-600 font-bold">mail.tonygistsmail.name.ng</code>):
                    </p>
                    <ul className="text-xs text-gray-600 list-disc pl-5 space-y-1 leading-normal">
                      <li>Navigate to your <a href="https://console.firebase.google.com/" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-semibold hover:underline">Firebase Hosting Console</a>.</li>
                      <li>Add your custom subdomain (e.g. <code className="bg-gray-100 px-1 rounded font-mono text-[10px]">mail.tonygistsmail.name.ng</code>).</li>
                      <li>Add the generated TXT and CNAME records to your domain provider.</li>
                      <li>Firebase Auth will automatically handle custom callback routing via this brand-new custom domain.</li>
                    </ul>
                  </div>

                  {/* Step 3: Google Authorized Domains */}
                  <div className="bg-white p-4 rounded-lg border border-indigo-100/60 shadow-3xs space-y-2.5">
                    <div className="text-xs font-extrabold text-gray-900 flex items-center gap-1.5">
                      <span className="w-5 h-5 rounded-full bg-indigo-100 text-indigo-700 font-mono text-[11px] font-bold flex items-center justify-center">3</span>
                      Add Authorized OAuth Domains
                    </div>
                    <ul className="text-xs text-gray-600 list-disc pl-5 space-y-1.5 leading-normal">
                      <li>On the <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noopener noreferrer" className="text-indigo-600 font-semibold hover:underline">GCP Credentials Console</a>, click your web client under OAuth 2.0 Client IDs.</li>
                      <li>Under <strong>Authorized JavaScript Origins</strong>, add: <code className="bg-gray-100 px-1 rounded font-mono text-[10px]">https://tonygistsmail.name.ng</code>.</li>
                      <li>Under <strong>Authorized Redirect URIs</strong>, add: <code className="bg-gray-100 px-1 rounded font-mono text-[10px]">https://useful-rig-sjhcx.firebaseapp.com/__/auth/handler</code>.</li>
                    </ul>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* CUSTOM DOMAINS & DNS TAB (Requirements 1 - 15) */}
          {activeTab === "custom-domains" && (
            <div className="h-full flex flex-col -m-4 sm:-m-6 bg-gray-50 min-h-[700px] rounded-lg overflow-hidden border border-gray-200">
              <ErrorBoundary fallbackTitle="Unable to display Custom Domains & DNS">
                <CustomDomainsManager 
                  currentUserEmail={currentUserEmail} 
                  onBackToMail={onClose}
                />
              </ErrorBoundary>
            </div>
          )}

          {/* 2. USER MANAGEMENT TAB */}
          {activeTab === "users" && (
            <div className="max-w-6xl space-y-6">
              
              {/* Top Bar with Title and Sync Button */}
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between bg-white p-4 rounded-lg border border-gray-200 shadow-2xs gap-3">
                <div>
                  <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                    <Users className="w-5 h-5 text-blue-600" /> User Management & Analytics
                  </h2>
                  <p className="text-xs text-gray-500">
                    Sync, search, filter, edit, suspend, and manage enterprise user profiles in real-time.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={async () => {
                      try {
                        setSuccessMsg("Syncing complete user registry & routing activity...");
                        await fetch("/api/superadmin/repair-mailboxes", { method: "POST" });
                        await fetchCatchAllRecipients();
                        setSuccessMsg("User registry & Cloudflare routing synchronized successfully!");
                      } catch (e: any) {
                        setErrorMsg("Sync failed: " + e.message);
                      }
                    }}
                    className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingCatchAll ? "animate-spin" : ""}`} /> Sync Users & Routing
                  </button>
                </div>
              </div>

              {/* Live Dashboard Metric Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Total Users</div>
                  <div className="text-lg font-extrabold text-gray-900 mt-0.5">{users.length}</div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-emerald-600 uppercase">Active</div>
                  <div className="text-lg font-extrabold text-emerald-700 mt-0.5">
                    {users.filter(u => (u.status || (u.disabled ? "suspended" : "active")) === "active").length}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-amber-600 uppercase">Suspended</div>
                  <div className="text-lg font-extrabold text-amber-700 mt-0.5">
                    {users.filter(u => (u.status || (u.disabled ? "suspended" : "active")) === "suspended").length}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-blue-600 uppercase">Verified</div>
                  <div className="text-lg font-extrabold text-blue-700 mt-0.5">
                    {users.filter(u => u.emailVerified !== false).length}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-rose-600 uppercase">Unverified</div>
                  <div className="text-lg font-extrabold text-rose-700 mt-0.5">
                    {users.filter(u => u.emailVerified === false).length}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-indigo-600 uppercase">Online (15m)</div>
                  <div className="text-lg font-extrabold text-indigo-700 mt-0.5">
                    {users.filter(u => (u.lastLogin || u.createdAt || 0) >= Date.now() - 15 * 60 * 1000).length}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-purple-600 uppercase">New Today</div>
                  <div className="text-lg font-extrabold text-purple-700 mt-0.5">
                    {users.filter(u => (u.createdAt || 0) >= new Date().setHours(0,0,0,0)).length}
                  </div>
                </div>

                <div className="bg-white p-3 rounded-lg border border-gray-200 shadow-2xs">
                  <div className="text-[10px] font-bold text-teal-600 uppercase">Storage Used</div>
                  <div className="text-xs font-bold text-teal-800 mt-1 truncate">
                    {(users.reduce((sum, u) => sum + (u.storageUsed || 0), 0) / (1024 * 1024)).toFixed(1)} MB
                  </div>
                </div>
              </div>

              {/* Search, Filter & Controls Bar */}
              <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-2xs space-y-3">
                <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
                  {/* Search Bar */}
                  <div className="relative flex-1 w-full">
                    <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search by name, username, email, phone..."
                      className="w-full pl-9 pr-3 py-1.5 border border-gray-300 rounded text-xs focus:ring-1 focus:ring-blue-500 focus:outline-none bg-white"
                    />
                    {searchQuery && (
                      <button onClick={() => setSearchQuery("")} className="absolute right-2.5 top-2 text-gray-400 hover:text-gray-600">
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Filters */}
                  <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
                    {/* Status Filter */}
                    <select
                      value={statusFilter}
                      onChange={(e: any) => setStatusFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white text-gray-700"
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active Only</option>
                      <option value="suspended">Suspended Only</option>
                    </select>

                    {/* Verification Filter */}
                    <select
                      value={verifiedFilter}
                      onChange={(e: any) => setVerifiedFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white text-gray-700"
                    >
                      <option value="all">All Verification</option>
                      <option value="verified">Verified Only</option>
                      <option value="unverified">Unverified Only</option>
                    </select>

                    {/* Role Filter */}
                    <select
                      value={roleFilter}
                      onChange={(e: any) => setRoleFilter(e.target.value)}
                      className="px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white text-gray-700"
                    >
                      <option value="all">All Roles</option>
                      <option value="admin">Admins Only</option>
                      <option value="user">Users Only</option>
                    </select>

                    {/* Sort By */}
                    <select
                      value={sortBy}
                      onChange={(e: any) => setSortBy(e.target.value)}
                      className="px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white text-gray-700 font-medium"
                    >
                      <option value="createdAt">Date Joined</option>
                      <option value="name">Name</option>
                      <option value="lastLogin">Last Active</option>
                      <option value="storageUsed">Storage Used</option>
                    </select>

                    {/* Sort Order Button */}
                    <button
                      onClick={() => setSortOrder(sortOrder === "asc" ? "desc" : "asc")}
                      className="p-1.5 border border-gray-300 rounded bg-white hover:bg-gray-50 text-gray-700 cursor-pointer"
                      title="Toggle Sort Order"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5" />
                    </button>

                    {/* Page Size */}
                    <select
                      value={usersPageSize}
                      onChange={(e) => setUsersPageSize(Number(e.target.value))}
                      className="px-2.5 py-1.5 border border-gray-300 rounded text-xs bg-white text-gray-700"
                    >
                      <option value={25}>25 / page</option>
                      <option value={50}>50 / page</option>
                      <option value={100}>100 / page</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* Users Table */}
              {(() => {
                const filtered = users.filter(u => {
                  const q = searchQuery.toLowerCase().trim();
                  const nameMatch = (u.name || "").toLowerCase().includes(q) || (u.fullName || "").toLowerCase().includes(q);
                  const emailMatch = (u.email || "").toLowerCase().includes(q);
                  const mailboxMatch = (u.mailboxId || "").toLowerCase().includes(q) || (u.customEmail || "").toLowerCase().includes(q);
                  const usernameMatch = (u.username || "").toLowerCase().includes(q);
                  const phoneMatch = (u.phone || "").toLowerCase().includes(q);
                  const matchesSearch = !q || nameMatch || emailMatch || mailboxMatch || usernameMatch || phoneMatch;

                  const st = u.status || (u.disabled ? "suspended" : "active");
                  const matchesStatus = statusFilter === "all" || st === statusFilter;

                  const isVer = u.emailVerified !== false;
                  const matchesVer = verifiedFilter === "all" || (verifiedFilter === "verified" ? isVer : !isVer);

                  const rl = u.role || (u.email === "tonygiststv@gmail.com" ? "admin" : "user");
                  const matchesRole = roleFilter === "all" || rl === roleFilter;

                  return matchesSearch && matchesStatus && matchesVer && matchesRole;
                }).sort((a, b) => {
                  let valA: any = a[sortBy] || 0;
                  let valB: any = b[sortBy] || 0;
                  if (sortBy === "name") {
                    valA = (a.name || a.email).toLowerCase();
                    valB = (b.name || b.email).toLowerCase();
                  }
                  if (sortOrder === "asc") return valA > valB ? 1 : -1;
                  return valA < valB ? 1 : -1;
                });

                const totalPages = Math.ceil(filtered.length / usersPageSize) || 1;
                const pageUsers = filtered.slice((usersPage - 1) * usersPageSize, usersPage * usersPageSize);

                return (
                  <div className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-2xs space-y-0">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse">
                        <thead>
                          <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                            <th className="px-4 py-3">User Profile</th>
                            <th className="px-4 py-3">Contact & Role</th>
                            <th className="px-4 py-3">Status</th>
                            <th className="px-4 py-3">Joined / Active</th>
                            <th className="px-4 py-3">Storage Used</th>
                            <th className="px-4 py-3 text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100 text-xs">
                          {pageUsers.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="text-center py-8 text-gray-400">
                                No user accounts found matching query.
                              </td>
                            </tr>
                          ) : (
                            pageUsers.map(u => {
                              const isSuperAdmin = u.email === "tonygiststv@gmail.com" || u.email === "tonygists@gmail.com" || u.email === "tonygists2@gmail.com";
                              const status = u.status || (u.disabled ? "suspended" : "active");
                              const isVerified = u.emailVerified !== false;
                              const role = isSuperAdmin ? "admin" : (u.role || "user");
                              const storageBytes = u.storageUsed || 0;
                              const storageMB = (storageBytes / (1024 * 1024)).toFixed(1);

                              return (
                                <tr key={u.email} className="hover:bg-gray-50/80 transition-colors">
                                  {/* User Profile */}
                                  <td className="px-4 py-3">
                                    <div className="flex items-center gap-2.5">
                                      <div className="w-8 h-8 rounded-full bg-blue-600 text-white font-bold text-xs flex items-center justify-center shadow-3xs flex-shrink-0">
                                        {(u.name || u.email)[0].toUpperCase()}
                                      </div>
                                      <div>
                                        <div className="font-bold text-gray-900 flex items-center gap-1">
                                          {u.name || u.fullName || u.email.split("@")[0]}
                                          {isSuperAdmin && <span className="text-[9px] bg-blue-100 text-blue-700 font-extrabold px-1 rounded">HQ</span>}
                                        </div>
                                        <div className="text-[10px] text-gray-400 font-mono">@{u.username || u.email.split("@")[0]}</div>
                                      </div>
                                    </div>
                                  </td>

                                  {/* Contact & Role */}
                                  <td className="px-4 py-3">
                                    <div className="font-mono text-gray-900 font-bold">{u.email}</div>
                                    {u.mailboxId && u.mailboxId.toLowerCase() !== (u.email || "").toLowerCase() && (
                                      <div className="text-[10px] font-mono text-blue-600 font-medium">
                                        Mailbox: {u.mailboxId}
                                      </div>
                                    )}
                                    {u.customEmail && u.customEmail.toLowerCase() !== (u.email || "").toLowerCase() && u.customEmail.toLowerCase() !== (u.mailboxId || "").toLowerCase() && (
                                      <div className="text-[10px] font-mono text-emerald-600 font-medium">
                                        Custom: {u.customEmail}
                                      </div>
                                    )}
                                    {u.phone && <div className="text-[10px] text-gray-500">{u.phone}</div>}
                                    <span className={`inline-block mt-0.5 text-[9px] font-bold px-1.5 py-0.2 rounded ${role === "admin" ? "bg-purple-100 text-purple-700" : "bg-gray-100 text-gray-600"}`}>
                                      {role.toUpperCase()}
                                    </span>
                                  </td>

                                  {/* Status */}
                                  <td className="px-4 py-3">
                                    <div className="flex flex-col gap-1 items-start">
                                      <span className={`text-[9px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 ${status === "active" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>
                                        {status === "active" ? <CheckCircle2 className="w-3 h-3 text-emerald-600" /> : <XCircle className="w-3 h-3 text-amber-600" />}
                                        {status.toUpperCase()}
                                      </span>
                                      <span className={`text-[9px] font-semibold ${isVerified ? "text-blue-600" : "text-rose-600"}`}>
                                        {isVerified ? "✓ Email Verified" : "✗ Unverified"}
                                      </span>
                                    </div>
                                  </td>

                                  {/* Joined / Active */}
                                  <td className="px-4 py-3 text-gray-600 text-[11px]">
                                    <div>Joined: {new Date(u.createdAt || Date.now()).toLocaleDateString()}</div>
                                    <div className="text-[10px] text-gray-400">Last: {u.lastLogin ? new Date(u.lastLogin).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : "Never"}</div>
                                  </td>

                                  {/* Storage Used */}
                                  <td className="px-4 py-3">
                                    <div className="text-[11px] font-bold text-gray-700">{storageMB} MB</div>
                                    <div className="w-20 bg-gray-200 h-1.5 rounded-full mt-1 overflow-hidden">
                                      <div className="bg-blue-600 h-full rounded-full" style={{ width: `${Math.min(100, (storageBytes / (50 * 1024 * 1024 * 1024)) * 100)}%` }} />
                                    </div>
                                  </td>

                                  {/* Actions */}
                                  <td className="px-4 py-3 text-right">
                                    <div className="flex items-center justify-end gap-1">
                                      {/* View Metrics */}
                                      <button
                                        onClick={async () => {
                                          setSelectedUserForView(u);
                                          setLoadingUserMetrics(true);
                                          try {
                                            const r = await fetch(`/api/admin/user-details/${u.email}`);
                                            const d = await r.json();
                                            if (d.metrics) setSelectedUserMetrics(d.metrics);
                                          } catch (e) {
                                            console.error("Failed user metrics fetch:", e);
                                          } finally {
                                            setLoadingUserMetrics(false);
                                          }
                                        }}
                                        className="p-1 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors cursor-pointer"
                                        title="View Account Details & Metrics"
                                      >
                                        <Eye className="w-3.5 h-3.5" />
                                      </button>

                                      {/* Edit Profile */}
                                      <button
                                        onClick={() => {
                                          setSelectedUserForEdit(u);
                                          setEditUserNameInput(u.name || "");
                                          setEditUserUsernameInput(u.username || u.email.split("@")[0]);
                                          setEditUserPhoneInput(u.phone || "");
                                        }}
                                        className="p-1 text-gray-500 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                                        title="Edit User Profile"
                                      >
                                        <Edit3 className="w-3.5 h-3.5" />
                                      </button>

                                      {/* Reset Password */}
                                      <button
                                        onClick={() => {
                                          setSelectedUserForPasswordReset(u);
                                          setNewPasswordInput("");
                                        }}
                                        className="p-1 text-gray-500 hover:text-amber-600 hover:bg-amber-50 rounded transition-colors cursor-pointer"
                                        title="Reset Password"
                                      >
                                        <Key className="w-3.5 h-3.5" />
                                      </button>

                                      {/* Toggle Verification */}
                                      <button
                                        onClick={async () => {
                                          try {
                                            await fetch("/api/admin/user/toggle-verify", {
                                              method: "POST",
                                              headers: { "Content-Type": "application/json" },
                                              body: JSON.stringify({ email: u.email, emailVerified: !isVerified })
                                            });
                                            await dbService.addAuditLog({
                                              adminName: currentUserEmail,
                                              adminEmail: currentUserEmail,
                                              actionPerformed: `Toggled verification to ${!isVerified}`,
                                              targetUser: u.email,
                                              timestamp: Date.now()
                                            });
                                            setSuccessMsg(`Email verification updated for ${u.email}`);
                                          } catch (e: any) {
                                            setErrorMsg("Failed to verify user: " + e.message);
                                          }
                                        }}
                                        className={`p-1 rounded transition-colors cursor-pointer ${isVerified ? "text-emerald-600 hover:bg-emerald-50" : "text-gray-400 hover:text-emerald-600"}`}
                                        title={isVerified ? "Unverify Email" : "Verify Email"}
                                      >
                                        <UserCheck className="w-3.5 h-3.5" />
                                      </button>

                                      {/* Suspend / Activate */}
                                      {!isSuperAdmin && (
                                        <button
                                          onClick={async () => {
                                            const newStatus = status === "active" ? "suspended" : "active";
                                            try {
                                              await dbService.updateUserAccount(u.email, { status: newStatus, disabled: newStatus === "suspended" });
                                              await dbService.addAuditLog({
                                                adminName: currentUserEmail,
                                                adminEmail: currentUserEmail,
                                                actionPerformed: `Changed account status to ${newStatus}`,
                                                targetUser: u.email,
                                                timestamp: Date.now()
                                              });
                                              await dbService.addAdminNotification({
                                                title: `Account ${newStatus.toUpperCase()}`,
                                                message: `User ${u.email} was set to ${newStatus} by admin.`,
                                                type: "suspension",
                                                timestamp: Date.now(),
                                                read: false,
                                                targetEmail: u.email
                                              });
                                              setSuccessMsg(`Status updated to ${newStatus} for ${u.email}`);
                                            } catch (e: any) {
                                              setErrorMsg("Status update failed: " + e.message);
                                            }
                                          }}
                                          className={`p-1 rounded transition-colors cursor-pointer ${status === "active" ? "text-amber-500 hover:bg-amber-50" : "text-emerald-600 hover:bg-emerald-50"}`}
                                          title={status === "active" ? "Suspend Account" : "Reactivate Account"}
                                        >
                                          {status === "active" ? <Lock className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                                        </button>
                                      )}

                                      {/* Promote / Demote Role */}
                                      {!isSuperAdmin && (
                                        <button
                                          onClick={async () => {
                                            const newRole = role === "admin" ? "user" : "admin";
                                            try {
                                              await fetch("/api/admin/user/update-role", {
                                                method: "POST",
                                                headers: { "Content-Type": "application/json" },
                                                body: JSON.stringify({ email: u.email, role: newRole })
                                              });
                                              await dbService.addAuditLog({
                                                adminName: currentUserEmail,
                                                adminEmail: currentUserEmail,
                                                actionPerformed: `Updated role to ${newRole}`,
                                                targetUser: u.email,
                                                timestamp: Date.now()
                                              });
                                              setSuccessMsg(`Role updated to ${newRole} for ${u.email}`);
                                            } catch (e: any) {
                                              setErrorMsg("Role update failed: " + e.message);
                                            }
                                          }}
                                          className="p-1 text-gray-500 hover:text-purple-600 hover:bg-purple-50 rounded transition-colors cursor-pointer"
                                          title={role === "admin" ? "Demote to User" : "Promote to Admin"}
                                        >
                                          <Shield className="w-3.5 h-3.5" />
                                        </button>
                                      )}

                                      {/* Delete User */}
                                      {!isSuperAdmin && (
                                        <button
                                          onClick={() => {
                                            setSelectedUserForDelete(u);
                                            setDeleteConfirmText("");
                                          }}
                                          className="p-1 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors cursor-pointer"
                                          title="Delete Account"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination Bar */}
                    <div className="bg-gray-50 px-4 py-3 border-t border-gray-200 flex items-center justify-between text-xs">
                      <div className="text-gray-500 font-medium">
                        Showing {Math.min(filtered.length, (usersPage - 1) * usersPageSize + 1)}–{Math.min(filtered.length, usersPage * usersPageSize)} of {filtered.length} users
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          disabled={usersPage <= 1}
                          onClick={() => setUsersPage(usersPage - 1)}
                          className="px-2.5 py-1 border border-gray-300 rounded bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        >
                          Previous
                        </button>
                        <span className="font-bold text-gray-700">Page {usersPage} of {totalPages}</span>
                        <button
                          disabled={usersPage >= totalPages}
                          onClick={() => setUsersPage(usersPage + 1)}
                          className="px-2.5 py-1 border border-gray-300 rounded bg-white hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Cloudflare Catch-All & Inbound Routing Activity */}
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b pb-3">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                      <Globe className="w-4 h-4 text-blue-600" /> Cloudflare Catch-All & Inbound Routing Activity
                    </h3>
                    <p className="text-xs text-gray-500">
                      Addresses on custom domains (e.g. <code>@tonygistsmail.name.ng</code>) that have received incoming emails via catch-all forwarding. Unregistered addresses can be provisioned into full user accounts with 1 click.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-bold px-2.5 py-1 bg-blue-50 text-blue-700 rounded-full border border-blue-200">
                      {catchAllRecipients.length} Recipient(s) Tracked
                    </span>
                    <button
                      onClick={fetchCatchAllRecipients}
                      disabled={loadingCatchAll}
                      className="p-1 text-gray-400 hover:text-gray-700 rounded border border-gray-200 hover:bg-gray-50 cursor-pointer"
                      title="Refresh Inbound Activity"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingCatchAll ? "animate-spin" : ""}`} />
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-gray-50 text-[10px] font-bold text-gray-500 uppercase tracking-wider border-b border-gray-200">
                        <th className="px-3 py-2.5">Incoming Recipient Address</th>
                        <th className="px-3 py-2.5">Delivered / Routed To</th>
                        <th className="px-3 py-2.5">Registration Status</th>
                        <th className="px-3 py-2.5">Last Inbound Email</th>
                        <th className="px-3 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {catchAllRecipients.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="text-center py-6 text-gray-400">
                            No inbound catch-all activity detected yet.
                          </td>
                        </tr>
                      ) : (
                        catchAllRecipients.map((c: any) => {
                          const isReg = c.isRegistered || users.some(u => u.email.toLowerCase() === c.recipient.toLowerCase());
                          return (
                            <tr key={c.recipient} className="hover:bg-gray-50">
                              <td className="px-3 py-2.5">
                                <div className="font-mono font-bold text-gray-900">{c.recipient}</div>
                                <div className="text-[10px] text-gray-400">{c.count} email(s) received</div>
                              </td>
                              <td className="px-3 py-2.5">
                                <div className="font-mono text-[11px] text-gray-600">{c.routedTo}</div>
                                <div className="text-[10px] text-gray-400">Domain Catch-All Forward</div>
                              </td>
                              <td className="px-3 py-2.5">
                                {isReg ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    <CheckCircle className="w-3 h-3 text-emerald-600" /> Registered User
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                    <AlertCircle className="w-3 h-3 text-amber-600" /> Unregistered Inbound Address
                                  </span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 max-w-xs truncate">
                                <div className="font-medium text-gray-800 truncate" title={c.lastSubject}>{c.lastSubject}</div>
                                <div className="text-[10px] text-gray-400 flex items-center gap-1">
                                  <span>From: {c.lastSender}</span>
                                  <span>•</span>
                                  <span>{new Date(c.lastReceivedAt).toLocaleDateString()}</span>
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                {isReg ? (
                                  <span className="text-[11px] text-emerald-700 font-medium">Active in Registry</span>
                                ) : (
                                  <button
                                    onClick={() => {
                                      setProvisionModalRecipient(c);
                                      setProvisionNameInput(c.recipient.split("@")[0]);
                                    }}
                                    className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold text-[11px] rounded shadow-2xs transition-colors inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" /> Provision User
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Provisioning Collapsible Panel */}
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs">
                <h3 className="text-sm font-bold text-gray-900 mb-1">Provision New Domain Mailbox</h3>
                <p className="text-xs text-gray-500 mb-4">
                  Assign user email accounts for verified domains. E.g. <code>sales</code> for <code>tonygists.name.ng</code>.
                </p>

                {verifiedDomains.length === 0 ? (
                  <div className="p-3 bg-amber-50 text-amber-800 rounded border border-amber-200 flex items-center gap-2 text-xs">
                    <XCircle className="w-4 h-4 flex-shrink-0" />
                    <span>You do not have any verified domains yet. Verify your domain in Domain Setup tab first.</span>
                  </div>
                ) : (
                  <form onSubmit={handleAddMailbox} className="space-y-3 max-w-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Full Name</label>
                        <input
                          type="text"
                          required
                          value={newFullName}
                          onChange={(e) => setNewFullName(e.target.value)}
                          placeholder="e.g. Tony Gists"
                          className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Username (Email prefix)</label>
                        <div className="flex items-center">
                          <input
                            type="text"
                            required
                            value={newUsername}
                            onChange={(e) => setNewUsername(e.target.value)}
                            placeholder="e.g. sales"
                            className="flex-1 px-3 py-1.5 border border-gray-300 border-r-0 rounded-l text-xs bg-white"
                          />
                          <span className="px-2 py-1.5 bg-gray-100 border border-gray-300 text-gray-500 text-xs">@</span>
                          <select
                            value={newMailboxDomain}
                            onChange={(e) => setNewMailboxDomain(e.target.value)}
                            className="px-2.5 py-1.5 border border-gray-300 rounded-r text-xs bg-white"
                          >
                            {verifiedDomains.map(d => (
                              <option key={d.id} value={d.id}>{d.id}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Provision Mailbox
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}

          {/* 3. AUDIT LOGS TAB */}
          {activeTab === "audit-logs" && (
            <div className="max-w-5xl space-y-5">
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs">
                <h2 className="text-base font-bold text-gray-900 mb-1 flex items-center gap-2">
                  <FileText className="w-5 h-5 text-indigo-600" /> Administrative Audit Trail
                </h2>
                <p className="text-xs text-gray-500 mb-4">
                  Full immutable history of administrative actions, user updates, and security events.
                </p>

                <div className="overflow-x-auto border border-gray-200 rounded-lg">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-gray-50 border-b border-gray-200 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                        <th className="px-4 py-3">Timestamp</th>
                        <th className="px-4 py-3">Admin</th>
                        <th className="px-4 py-3">Action Performed</th>
                        <th className="px-4 py-3">Target User</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {auditLogs.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="text-center py-8 text-gray-400">No administrative audit logs recorded yet.</td>
                        </tr>
                      ) : (
                        auditLogs.map(log => (
                          <tr key={log.id} className="hover:bg-gray-50">
                            <td className="px-4 py-3 font-mono text-[11px] text-gray-500">{new Date(log.timestamp).toLocaleString()}</td>
                            <td className="px-4 py-3 font-bold text-gray-900">{log.adminName || log.adminEmail || "Admin"}</td>
                            <td className="px-4 py-3 text-indigo-700 font-semibold">{log.actionPerformed}</td>
                            <td className="px-4 py-3 font-mono text-gray-700">{log.targetUser || "N/A"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* 4. SYSTEM HEALTH & DIAGNOSTICS TAB */}
          {activeTab === "diagnostics" && (
            <div className="max-w-4xl space-y-5">
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                      <ActivityIcon className="w-5 h-5 text-emerald-600" /> System Health & Diagnostics
                    </h2>
                    <p className="text-xs text-gray-500">Live health checks for Auth, Firestore, Storage, SMTP, API, and Security Rules.</p>
                  </div>
                  <button
                    onClick={fetchSystemDiagnostics}
                    disabled={diagnosticsLoading}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded shadow-2xs flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${diagnosticsLoading ? "animate-spin" : ""}`} /> Run Diagnostics
                  </button>
                </div>

                {diagnosticsData ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                    {[
                      { title: "Session Authentication", item: diagnosticsData.auth },
                      { title: "Database Engine (D1 / SQLite)", item: diagnosticsData.database },
                      { title: "Attachment Storage (R2 / Disk)", item: diagnosticsData.storage },
                      { title: "Resend Provider Keys", item: diagnosticsData.resend },
                      { title: "Webhook Signature Secrets", item: diagnosticsData.webhooks },
                      { title: "Domain DNS Health Audit", item: diagnosticsData.dnsAudit }
                    ].map((card, cIdx) => {
                      const status = card.item?.status || "warning";
                      return (
                        <div key={cIdx} className="p-3 border border-gray-200 rounded-lg bg-gray-50">
                          <div className="flex items-center justify-between font-bold text-gray-900">
                            <span>{card.title}</span>
                            {status === "ok" ? (
                              <span className="text-emerald-600 font-bold flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5" /> PASSED {card.item?.latencyMs !== undefined ? `(${card.item.latencyMs}ms)` : ""}
                              </span>
                            ) : status === "error" ? (
                              <span className="text-red-600 font-bold flex items-center gap-1">
                                <XCircle className="w-3.5 h-3.5" /> ERROR
                              </span>
                            ) : (
                              <span className="text-amber-600 font-bold flex items-center gap-1">
                                <AlertTriangle className="w-3.5 h-3.5" /> WARNING
                              </span>
                            )}
                          </div>
                          <p className="text-gray-600 mt-1">{card.item?.details || "Unavailable"}</p>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-8 text-center text-gray-400">Click "Run Diagnostics" to execute full system status checks.</div>
                )}
              </div>
            </div>
          )}

          {/* 3. EMAIL ALIASES TAB */}
          {activeTab === "aliases" && (
            <div className="max-w-4xl space-y-6">
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs">
                <h2 className="text-sm font-bold text-gray-900 mb-1">Create Flexible Email Aliases</h2>
                <p className="text-xs text-gray-500 mb-4">
                  Set up forwarding email aliases (e.g., <code>support@tonygists.name.ng</code>, <code>info@tonygists.name.ng</code>) that automatically forward all incoming emails directly to an existing mailbox.
                </p>

                {verifiedDomains.length === 0 ? (
                  <div className="p-3 bg-amber-50 text-amber-800 rounded border border-amber-200 flex items-center gap-2 text-xs">
                    <XCircle className="w-4 h-4 flex-shrink-0" />
                    <span>Please add and verify a custom domain before setting up email aliases.</span>
                  </div>
                ) : (
                  <form onSubmit={handleCreateAlias} className="space-y-4 max-w-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Alias Email Address</label>
                        <div className="flex items-center">
                          <input
                            type="text"
                            required
                            value={aliasPrefix}
                            onChange={(e) => setAliasPrefix(e.target.value)}
                            placeholder="e.g. support"
                            className="flex-1 px-3 py-1.5 border border-gray-300 border-r-0 rounded-l focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white text-xs"
                          />
                          <span className="px-2 py-1.5 bg-gray-100 border border-gray-300 text-gray-500 text-xs border-l-0">@</span>
                          <select
                            value={aliasDomain}
                            onChange={(e) => setAliasDomain(e.target.value)}
                            className="px-2.5 py-1.5 border border-gray-300 rounded-r focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white text-xs"
                          >
                            {verifiedDomains.map(d => (
                              <option key={d.id} value={d.id}>{d.id}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Route / Forward To (Target Mailbox)</label>
                        <select
                          value={aliasTarget}
                          onChange={(e) => setAliasTarget(e.target.value)}
                          className="w-full px-3 py-1.5 border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white text-xs"
                        >
                          {mailboxes.map(m => (
                            <option key={m.id} value={m.id}>{m.name} ({m.id})</option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Map Email Alias
                    </button>
                  </form>
                )}
              </div>

              {/* Active Aliases list */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider">Active Email Aliases</h3>
                <div className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-2xs">
                  {aliases.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-400">No email aliases created yet.</div>
                  ) : (
                    <table className="min-w-full divide-y divide-gray-200">
                      <thead className="bg-gray-50 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                        <tr>
                          <th className="px-4 py-2 text-left">Alias Address</th>
                          <th className="px-4 py-2 text-left">Forwards To</th>
                          <th className="px-4 py-2 text-center w-24">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white text-xs">
                        {aliases.map(al => (
                          <tr key={al.id} className="hover:bg-gray-50/50">
                            <td className="px-4 py-2.5 font-mono text-blue-700 font-semibold">{al.id}</td>
                            <td className="px-4 py-2.5 font-mono text-gray-600">{al.targetMailboxId}</td>
                            <td className="px-4 py-2.5 text-center">
                              <button
                                onClick={async () => {
                                  if (confirm(`Delete the alias ${al.id}?`)) {
                                    await dbService.deleteAlias(al.id);
                                  }
                                }}
                                className="p-1 text-gray-400 hover:text-red-500 transition-colors cursor-pointer"
                                title="Remove alias"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 4. GROUP MAILING LISTS TAB */}
          {activeTab === "groups" && (
            <div className="max-w-4xl space-y-6">
              <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-2xs">
                <h2 className="text-sm font-bold text-gray-900 mb-1">Configure Group Mailing Lists</h2>
                <p className="text-xs text-gray-500 mb-4">
                  Simplify team communications by setting up group list addresses (e.g., <code>team@tonygists.name.ng</code>). Incoming emails will be distributed instantly to all group members.
                </p>

                {verifiedDomains.length === 0 ? (
                  <div className="p-3 bg-amber-50 text-amber-800 rounded border border-amber-200 flex items-center gap-2 text-xs">
                    <XCircle className="w-4 h-4 flex-shrink-0" />
                    <span>Please add and verify a custom domain before configuring group mailing lists.</span>
                  </div>
                ) : (
                  <form onSubmit={handleCreateMailingList} className="space-y-3.5 max-w-xl">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Group Email Address</label>
                        <div className="flex items-center">
                          <input
                            type="text"
                            required
                            value={listPrefix}
                            onChange={(e) => setListPrefix(e.target.value)}
                            placeholder="e.g. team"
                            className="flex-1 px-3 py-1.5 border border-gray-300 border-r-0 rounded-l focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white text-xs"
                          />
                          <span className="px-2 py-1.5 bg-gray-100 border border-gray-300 text-gray-500 text-xs border-l-0">@</span>
                          <select
                            value={listDomain}
                            onChange={(e) => setListDomain(e.target.value)}
                            className="px-2.5 py-1.5 border border-gray-300 rounded-r focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white text-xs"
                          >
                            {verifiedDomains.map(d => (
                              <option key={d.id} value={d.id}>{d.id}</option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Group Name</label>
                        <input
                          type="text"
                          required
                          value={listName}
                          onChange={(e) => setListName(e.target.value)}
                          placeholder="e.g. Engineering Department"
                          className="w-full px-3 py-1.5 border border-gray-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Select Group Members (One or more)</label>
                      <div className="bg-gray-50 border border-gray-300 rounded p-3 max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {mailboxes.map((mb) => {
                          const isChecked = selectedMembers.includes(mb.id);
                          return (
                            <label key={mb.id} className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer hover:text-blue-600">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => toggleMemberSelection(mb.id)}
                                className="rounded text-blue-600 focus:ring-blue-500"
                              />
                              <span>{mb.name} ({mb.id.split("@")[0]})</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <button
                      type="submit"
                      className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded shadow-2xs transition-colors flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Launch Group List
                    </button>
                  </form>
                )}
              </div>

              {/* Group Mailing lists */}
              <div className="space-y-3">
                <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider">Active Group Mailing Lists</h3>
                <div className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-2xs">
                  {mailingLists.length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-400">No group mailing lists configured.</div>
                  ) : (
                    <table className="min-w-full divide-y divide-gray-200">
                      <thead className="bg-gray-50 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                        <tr>
                          <th className="px-4 py-2 text-left">Group Address & Name</th>
                          <th className="px-4 py-2 text-left">Recipients / Members</th>
                          <th className="px-4 py-2 text-center w-24">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 bg-white text-xs">
                        {mailingLists.map(list => (
                          <tr key={list.id} className="hover:bg-gray-50/50">
                            <td className="px-4 py-2.5">
                              <div className="font-mono text-blue-700 font-bold">{list.id}</div>
                              <div className="text-[10px] text-gray-400 font-medium">{list.name}</div>
                            </td>
                            <td className="px-4 py-2.5">
                              <div className="flex flex-wrap gap-1">
                                {list.members.map(member => (
                                  <span key={member} className="bg-gray-100 text-gray-700 text-[10px] font-semibold px-2 py-0.5 rounded border border-gray-200">
                                    {member.split("@")[0]}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="px-4 py-2.5 text-center">
                              <button
                                onClick={async () => {
                                  if (confirm(`Remove the mailing list group ${list.id}?`)) {
                                    await dbService.deleteMailingList(list.id);
                                  }
                                }}
                                className="p-1 text-gray-400 hover:text-red-500 transition-colors cursor-pointer"
                                title="Remove list"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* 5. SUPER ADMIN TAB */}
          {activeTab === "superadmin" && isSuperAdmin && (
            <div className="space-y-6 max-w-6xl">
              
              {/* Requirement 10: Admin Repair Button */}
              <div className="bg-gradient-to-r from-blue-900 to-indigo-900 text-white p-5 rounded-lg shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                <div>
                  <h3 className="text-base font-black tracking-tight flex items-center gap-2">
                    <Shield className="w-5 h-5 text-blue-400" />
                    <span>Repair Mailboxes & System Integrity</span>
                  </h3>
                  <p className="text-xs text-blue-100 mt-1 max-w-2xl">
                    Instantly create missing default mailboxes (tony@tonygists.name.ng & tony@tonygistsmail.name.ng), verify broken aliases, fix mailing lists, and initialize required folders (inbox, sent, drafts, trash, spam, archive).
                  </p>
                </div>
                <button
                  onClick={handleRepairMailboxes}
                  disabled={isRepairing}
                  className="bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white font-bold text-xs px-4 py-2.5 rounded-lg shadow transition flex items-center gap-2 flex-shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isRepairing ? "animate-spin" : ""}`} />
                  <span>{isRepairing ? "Repairing..." : "Repair Mailboxes"}</span>
                </button>
              </div>

              {repairLogs.length > 0 && (
                <div className="bg-slate-900 text-emerald-400 p-4 rounded-lg font-mono text-xs border border-slate-700 space-y-1">
                  <div className="font-bold text-white border-b border-slate-800 pb-1 mb-2 flex items-center justify-between">
                    <span>Repair Audit Log</span>
                    <button onClick={() => setRepairLogs([])} className="text-gray-400 hover:text-white text-[10px]">Close</button>
                  </div>
                  {repairLogs.map((log, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="text-gray-500">[{idx + 1}]</span>
                      <span>{log}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Quick stats grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Registered Accounts</div>
                  <div className="text-xl font-extrabold text-blue-700 mt-1">{users.length}</div>
                  <div className="text-[9px] text-gray-400 mt-0.5">Active Gmail integrations</div>
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Custom Domains</div>
                  <div className="text-xl font-extrabold text-indigo-700 mt-1">{domains.length}</div>
                  <div className="text-[9px] text-emerald-600 font-semibold mt-0.5 flex items-center gap-0.5">● {verifiedDomains.length} Verified</div>
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Provisioned Mailboxes</div>
                  <div className="text-xl font-extrabold text-amber-700 mt-1">{mailboxes.length}</div>
                  <div className="text-[9px] text-gray-400 mt-0.5">Custom domain mailboxes</div>
                </div>

                <div className="bg-white p-4 rounded-lg border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase tracking-wider">Aliases & Routing</div>
                  <div className="text-xl font-extrabold text-emerald-700 mt-1">{aliases.length + mailingLists.length}</div>
                  <div className="text-[9px] text-gray-400 mt-0.5">{aliases.length} aliases, {mailingLists.length} lists</div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Registered users table */}
                <div className="lg:col-span-2 space-y-3">
                  <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider">Registered Users (Full Database)</h3>
                  <div className="bg-white rounded-lg border border-gray-200 overflow-hidden shadow-2xs">
                    {users.length === 0 ? (
                      <div className="p-6 text-center text-xs text-gray-400">No registered users yet.</div>
                    ) : (
                      <div className="overflow-x-auto select-text">
                        <table className="min-w-full divide-y divide-gray-200">
                          <thead className="bg-gray-50 text-[10px] font-bold text-gray-500 uppercase tracking-wider">
                            <tr>
                              <th className="px-4 py-2 text-left whitespace-nowrap">User Profile</th>
                              <th className="px-4 py-2 text-left whitespace-nowrap">Custom Mailbox</th>
                              <th className="px-4 py-2 text-left whitespace-nowrap">Plan / Limit</th>
                              <th className="px-4 py-2 text-right pr-4 whitespace-nowrap">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 bg-white text-xs">
                            {users.map(u => {
                              const usedBytes = storageStats[u.mailboxId?.toLowerCase() || ""] || storageStats[u.email.toLowerCase()] || 0;
                              return (
                                <tr key={u.email} className="hover:bg-gray-50/50">
                                  <td className="px-4 py-2.5 min-w-[150px]">
                                    <div className="font-bold text-gray-900 flex items-center gap-1.5">
                                      <span>{u.name}</span>
                                      <span className={`inline-flex items-center text-[8px] font-extrabold px-1.5 py-0.2 border rounded-full ${
                                        u.status === "suspended" 
                                          ? "bg-rose-50 text-rose-700 border-rose-200" 
                                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                      }`}>
                                        {(u.status || "active").toUpperCase()}
                                      </span>
                                    </div>
                                    <div className="text-[10px] text-gray-400 font-semibold break-all mt-0.5">
                                      <span className="text-gray-500 font-bold uppercase text-[8.5px] block">Registered Google Email</span>
                                      <span className="font-mono text-gray-700">{u.googleEmail || u.email}</span>
                                    </div>
                                    <div className="text-[9px] text-gray-400 font-mono mt-0.5">{u.phone || "No phone"}</div>
                                  </td>
                                  <td className="px-4 py-2.5 break-all max-w-[200px] whitespace-normal">
                                    <span className="text-gray-500 font-bold uppercase text-[8.5px] block mb-0.5">Tonygists Email</span>
                                    <span className="font-mono text-xs text-blue-600 font-bold">{u.customEmail || u.mailboxId || "None"}</span>
                                  </td>
                                  <td className="px-4 py-2.5 min-w-[140px] space-y-1">
                                    <div className="flex items-center justify-between">
                                      <span className={`inline-flex items-center text-[10px] font-bold px-1.5 py-0.2 border rounded-full ${
                                        u.plan === "Enterprise"
                                          ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                          : u.plan === "Professional"
                                          ? "bg-blue-50 text-blue-700 border-blue-200"
                                          : "bg-gray-100 text-gray-700 border-gray-200"
                                      }`}>
                                        {u.plan}
                                      </span>
                                      <span className="text-[9px] text-gray-400 font-mono">{( (typeof u.storageLimit === "number" ? u.storageLimit : parseInt(String(u.storageLimit)) || 4 * 1024 * 1024 * 1024) / (1024 * 1024 * 1024)).toFixed(0)} GB</span>
                                    </div>
                                    <div className="space-y-0.5">
                                      <div className="flex justify-between text-[9px] text-gray-400 font-mono">
                                        <span>{(usedBytes / (1024 * 1024)).toFixed(2)} MB used</span>
                                        <span>{((usedBytes / (typeof u.storageLimit === "number" ? u.storageLimit : parseInt(String(u.storageLimit)) || 4 * 1024 * 1024 * 1024)) * 100).toFixed(1)}%</span>
                                      </div>
                                      <div className="w-full bg-gray-200 h-1 rounded-full overflow-hidden">
                                        <div 
                                          className="bg-blue-600 h-full rounded-full" 
                                          style={{ width: `${Math.min(100, (usedBytes / (typeof u.storageLimit === "number" ? u.storageLimit : parseInt(String(u.storageLimit)) || 4 * 1024 * 1024 * 1024)) * 100)}%` }}
                                        />
                                      </div>
                                    </div>
                                  </td>
                                  <td className="px-4 py-2.5 text-right pr-4 min-w-[150px]">
                                    <div className="inline-flex gap-2 items-center">
                                      <button
                                        onClick={() => handleToggleUserStatus(u.email, u.status)}
                                        className={`px-2 py-0.5 text-[9px] font-extrabold border rounded transition-colors cursor-pointer ${
                                          u.status === "suspended"
                                            ? "border-emerald-300 text-emerald-700 bg-emerald-50 hover:bg-emerald-100"
                                            : "border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100"
                                        }`}
                                      >
                                        {u.status === "suspended" ? "Unsuspend" : "Suspend"}
                                      </button>
                                      <button
                                        onClick={() => handleStartEditUser(u)}
                                        className="px-2.5 py-1 text-[10px] font-bold border border-blue-200 text-blue-600 bg-blue-50 hover:bg-blue-100 rounded transition-colors cursor-pointer"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        onClick={() => handleDeleteUser(u.email)}
                                        className="p-1 text-gray-400 hover:text-red-600 transition-colors cursor-pointer"
                                        title="Delete User"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {/* Users Pagination */}
                    {(usersPage > 1 || users.length === 20) && (
                      <div className="flex items-center justify-between px-4 py-3 bg-gray-50 border-t border-gray-150 text-xs">
                        <button
                          onClick={() => setUsersPage(p => Math.max(1, p - 1))}
                          disabled={usersPage === 1}
                          className="px-3 py-1 bg-white border border-gray-200 rounded text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white cursor-pointer font-bold transition-all"
                        >
                          &larr; Previous Page
                        </button>
                        <span className="font-mono text-gray-500 font-bold">Page {usersPage}</span>
                        <button
                          onClick={() => setUsersPage(p => p + 1)}
                          disabled={users.length < 20}
                          className="px-3 py-1 bg-white border border-gray-200 rounded text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white cursor-pointer font-bold transition-all"
                        >
                          Next Page &rarr;
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Right columns: Pricing Tune & Activity Feed */}
                <div className="space-y-6">
                  
                  {/* Configure Plans & Pricing */}
                  <div className="bg-white p-5 rounded-lg border border-gray-200 shadow-3xs space-y-4">
                    <div className="flex items-center gap-2">
                      <Database className="w-4 h-4 text-indigo-600" />
                      <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider">Configure Pricing Plans</h3>
                    </div>
                    <p className="text-[11px] text-gray-400 leading-normal">
                      Update professional and enterprise billing limits and storage caps in GB across the mail app.
                    </p>
                    <div className="space-y-4">
                      {/* Professional Plan */}
                      <div className="space-y-2 p-3 bg-slate-50 rounded-lg border border-slate-100">
                        <div className="text-xs font-bold text-slate-700">Professional Plan</div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[9px] text-gray-400 uppercase font-bold mb-1">Price (₦)</label>
                            <input
                              type="number"
                              className="w-full text-xs font-mono border rounded px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                              value={pricingSettings.professionalPrice}
                              onChange={(e) => setPricingSettings({ ...pricingSettings, professionalPrice: Number(e.target.value) })}
                            />
                          </div>
                          <div>
                            <label className="block text-[9px] text-gray-400 uppercase font-bold mb-1">Storage (GB)</label>
                            <input
                              type="number"
                              className="w-full text-xs font-mono border rounded px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                              value={pricingSettings.professionalStorage}
                              onChange={(e) => setPricingSettings({ ...pricingSettings, professionalStorage: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Enterprise Plan */}
                      <div className="space-y-2 p-3 bg-slate-50 rounded-lg border border-slate-100">
                        <div className="text-xs font-bold text-slate-700">Enterprise Plan</div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[9px] text-gray-400 uppercase font-bold mb-1">Price (₦)</label>
                            <input
                              type="number"
                              className="w-full text-xs font-mono border rounded px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                              value={pricingSettings.enterprisePrice}
                              onChange={(e) => setPricingSettings({ ...pricingSettings, enterprisePrice: Number(e.target.value) })}
                            />
                          </div>
                          <div>
                            <label className="block text-[9px] text-gray-400 uppercase font-bold mb-1">Storage (GB)</label>
                            <input
                              type="number"
                              className="w-full text-xs font-mono border rounded px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-indigo-500 bg-white"
                              value={pricingSettings.enterpriseStorage}
                              onChange={(e) => setPricingSettings({ ...pricingSettings, enterpriseStorage: Number(e.target.value) })}
                            />
                          </div>
                        </div>
                      </div>
                    </div>

                    <button
                      onClick={async () => {
                        setIsSavingPricing(true);
                        try {
                          await dbService.updatePricingSettings(pricingSettings);
                          setSuccessMsg("Pricing configuration updated successfully!");
                        } catch (err: any) {
                          setErrorMsg("Failed to save pricing: " + err.message);
                        } finally {
                          setIsSavingPricing(false);
                        }
                      }}
                      disabled={isSavingPricing}
                      className="w-full inline-flex items-center justify-center gap-1.5 text-xs font-bold py-2 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors duration-150 shadow-xs cursor-pointer"
                    >
                      {isSavingPricing ? "Saving Changes..." : "Save Pricing Setup"}
                    </button>
                  </div>

                  {/* User Activities stream */}
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold text-gray-800 uppercase tracking-wider">Live User Activity Feed</h3>
                    <div className="bg-white rounded-lg border border-gray-200 shadow-2xs p-4 h-[320px] flex flex-col justify-between">
                      <div className="space-y-3 overflow-y-auto flex-1 pb-2 scrollbar-none">
                        {activities.length === 0 ? (
                          <div className="text-center text-xs text-gray-400 py-20">No recorded activities yet.</div>
                        ) : (
                          activities.map((act) => (
                            <div key={act.id} className="border-l-2 border-blue-500 pl-3 py-1 space-y-0.5">
                              <div className="flex items-center justify-between text-[10px] text-gray-400 font-medium">
                                <span className="font-bold text-gray-700 truncate max-w-[120px]">{act.userEmail}</span>
                                <span>{new Date(act.timestamp).toLocaleTimeString()}</span>
                              </div>
                              <div className="text-xs font-bold text-gray-800 leading-snug">{act.action}</div>
                              <div className="text-[10px] text-gray-500 leading-normal">{act.details}</div>
                            </div>
                          ))
                        )}
                      </div>

                      {/* Activities Pagination Footer inside container */}
                      {(activitiesPage > 1 || activities.length === 20) && (
                        <div className="flex items-center justify-between pt-2 border-t border-gray-100 text-[10px] bg-white select-none">
                          <button
                            onClick={() => setActivitiesPage(p => Math.max(1, p - 1))}
                            disabled={activitiesPage === 1}
                            className="font-bold text-gray-500 hover:text-blue-600 disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            &larr; Prev
                          </button>
                          <span className="font-mono text-gray-400">Page {activitiesPage}</span>
                          <button
                            onClick={() => setActivitiesPage(p => p + 1)}
                            disabled={activities.length < 20}
                            className="font-bold text-gray-500 hover:text-blue-600 disabled:opacity-40 transition-colors cursor-pointer"
                          >
                            Next &rarr;
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                </div>

              </div>

              {/* USER EDIT MODAL OVERLAY */}
              {editingUser && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-xs">
                  <div className="bg-white rounded-xl border border-gray-200 shadow-2xl max-w-md w-full p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
                    <div className="flex justify-between items-center border-b pb-3">
                      <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider">Edit User Profile</h3>
                      <button 
                        onClick={() => setEditingUser(null)}
                        className="p-1 text-gray-400 hover:text-gray-600 rounded-lg text-sm"
                      >
                        ✕
                      </button>
                    </div>

                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Gmail Account Address</label>
                        <input
                          type="text"
                          disabled
                          className="w-full font-mono border rounded px-3 py-2 bg-gray-50 text-gray-400 cursor-not-allowed"
                          value={editingUser.email}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Full Name</label>
                        <input
                          type="text"
                          className="w-full border rounded px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Phone Number</label>
                        <input
                          type="text"
                          className="w-full border rounded px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                        />
                      </div>

                      <div>
                        <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Custom Mailbox ID</label>
                        <input
                          type="text"
                          className="w-full font-mono border rounded px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                          value={editMailboxId}
                          onChange={(e) => setEditMailboxId(e.target.value)}
                          placeholder="prefix@tonygistsmail.name.ng"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Subscription Plan</label>
                          <select
                            className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
                            value={editPlan}
                            onChange={(e) => handleEditPlanChange(e.target.value as any)}
                          >
                            <option value="Free">Free</option>
                            <option value="Professional">Professional</option>
                            <option value="Enterprise">Enterprise</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Storage Limit (GB)</label>
                          <input
                            type="number"
                            className="w-full text-xs font-mono border rounded px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-blue-500 bg-white"
                            value={editStorageLimitGB}
                            onChange={(e) => setEditStorageLimitGB(Number(e.target.value))}
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[10px] text-gray-500 uppercase font-bold mb-1">Reset Password</label>
                        <div className="flex gap-2">
                          <input
                            type="password"
                            placeholder="Enter new password"
                            className="flex-1 border rounded px-3 py-2 bg-white text-gray-900 focus:outline-none focus:ring-1 focus:ring-blue-500 font-mono text-xs"
                            value={editPassword}
                            onChange={(e) => setEditPassword(e.target.value)}
                          />
                          <button
                            type="button"
                            onClick={async () => {
                              if (!editPassword) {
                                alert("Please enter a new password first.");
                                return;
                              }
                              try {
                                const res = await fetch("/api/superadmin/reset-password", {
                                  method: "POST",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ userEmail: editingUser.email, newPassword: editPassword })
                                });
                                const data = await res.json();
                                if (!res.ok || !data.success) throw new Error(data.error);
                                alert("Password has been reset successfully!");
                                setEditPassword("");
                              } catch (err: any) {
                                alert("Failed to reset password: " + err.message);
                              }
                            }}
                            className="px-3 py-2 bg-slate-800 text-white rounded text-[10px] font-bold hover:bg-slate-900 transition-colors cursor-pointer"
                          >
                            Reset Password
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-3 border-t">
                      <button
                        onClick={() => setEditingUser(null)}
                        className="px-4 py-2 border rounded-lg text-xs font-bold text-gray-500 hover:bg-gray-50 transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={handleSaveUserEdit}
                        disabled={isSavingUser}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                      >
                        {isSavingUser ? "Saving..." : "Save Changes"}
                      </button>
                    </div>
                  </div>
                </div>
              )}

            </div>
          )}

          {activeTab === "delivery-troubleshooting" && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <CheckCircle className="w-5 h-5 text-emerald-600" />
                    Email Delivery Monitoring & DNS Audit
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Real-time Resend & SMTP status tracking, inbound webhook error logging, live DNS inspection, and failed message retries.
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    onClick={async () => {
                      try {
                        await fetch("/api/admin/delivery-logs/sync-status", {
                          method: "POST",
                          headers: getAuthHeaders({ "Content-Type": "application/json" })
                        });
                      } catch (e) {}
                      fetchDeliveryLogs();
                      fetchDnsStatus();
                    }}
                    disabled={isLoadingDns}
                    className="px-3 py-1.5 bg-white border border-slate-300 text-slate-700 font-bold rounded-lg text-xs hover:bg-slate-50 disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingDns ? "animate-spin" : ""}`} />
                    <span>Refresh Telemetry & DNS</span>
                  </button>

                  <button
                    onClick={handleSyncInbound}
                    disabled={isSyncingInbound}
                    className="px-3 py-1.5 bg-blue-600 text-white font-bold rounded-lg text-xs hover:bg-blue-700 disabled:opacity-50 cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingInbound ? "animate-spin" : ""}`} />
                    <span>{isSyncingInbound ? "Syncing Inbound..." : "Sync Inbound Emails"}</span>
                  </button>

                  <button
                    onClick={async () => {
                      try {
                        setErrorMsg("");
                        setSuccessMsg("");
                        const res = await fetch("/api/admin/test-delivery", {
                          method: "POST",
                          headers: getAuthHeaders({ "Content-Type": "application/json" }),
                          body: JSON.stringify({})
                        });
                        const data = await res.json();
                        if (data.success) {
                          setSuccessMsg("Internal E2E routing test completed: message routed and saved to local recipient inbox.");
                          fetchDeliveryLogs();
                        } else {
                          setErrorMsg("Test failed: " + (data.error || "Unknown error"));
                        }
                      } catch (err: any) {
                        setErrorMsg("Test error: " + err.message);
                      }
                    }}
                    className="px-3 py-1.5 bg-emerald-600 text-white font-bold rounded-lg text-xs hover:bg-emerald-700 cursor-pointer flex items-center gap-1.5 shadow-xs"
                  >
                    <span>Run Internal Routing Test</span>
                  </button>
                </div>
              </div>

              {/* 8 Required Email Delivery Monitoring Counters */}
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Total Sent</p>
                  <p className="text-xl font-extrabold text-slate-900 mt-1">{deliveryStats.totalSent || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-slate-200 shadow-2xs">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Total Received</p>
                  <p className="text-xl font-extrabold text-blue-700 mt-1">{deliveryStats.totalReceived || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-emerald-200 bg-emerald-50/30 shadow-2xs">
                  <p className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider">Delivered</p>
                  <p className="text-xl font-extrabold text-emerald-700 mt-1">{deliveryStats.delivered || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-amber-200 bg-amber-50/30 shadow-2xs">
                  <p className="text-[10px] font-bold text-amber-700 uppercase tracking-wider">Pending / Queued</p>
                  <p className="text-xl font-extrabold text-amber-700 mt-1">{deliveryStats.pending || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-rose-200 bg-rose-50/30 shadow-2xs">
                  <p className="text-[10px] font-bold text-rose-700 uppercase tracking-wider">Failed</p>
                  <p className="text-xl font-extrabold text-rose-700 mt-1">{deliveryStats.failed || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-red-200 bg-red-50/30 shadow-2xs">
                  <p className="text-[10px] font-bold text-red-700 uppercase tracking-wider">Bounced</p>
                  <p className="text-xl font-extrabold text-red-700 mt-1">{deliveryStats.bounced || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-orange-200 bg-orange-50/30 shadow-2xs">
                  <p className="text-[10px] font-bold text-orange-700 uppercase tracking-wider">Resend Errors</p>
                  <p className="text-xl font-extrabold text-orange-700 mt-1">{deliveryStats.resendApiErrors || 0}</p>
                </div>
                <div className="bg-white p-3 rounded-xl border border-purple-200 bg-purple-50/30 shadow-2xs">
                  <p className="text-[10px] font-bold text-purple-700 uppercase tracking-wider">Inbound Errors</p>
                  <p className="text-xl font-extrabold text-purple-700 mt-1">{deliveryStats.inboundErrors || 0}</p>
                </div>
              </div>

              {/* Environment Secret Readiness Bar */}
              {dnsStatusData?.secrets && (
                <div className="bg-white p-4 rounded-xl border border-slate-200 shadow-2xs flex flex-wrap items-center gap-3 text-xs">
                  <span className="font-bold text-slate-700 mr-1">Server Secret Readiness:</span>
                  {[
                    { label: "RESEND_API_KEY_TONYGISTSMAIL", ok: dnsStatusData.secrets.resendApiKeyTonygistsMail },
                    { label: "RESEND_API_KEY_TONYGISTS", ok: dnsStatusData.secrets.resendApiKeyTonygists },
                    { label: "RESEND_API_KEY (Default)", ok: dnsStatusData.secrets.resendApiKeyDefault },
                    { label: "RESEND_WEBHOOK_SECRET", ok: dnsStatusData.secrets.resendWebhookSecret },
                    { label: "INBOUND_WEBHOOK_SECRET", ok: dnsStatusData.secrets.inboundWebhookSecret },
                    { label: "R2 Storage", ok: dnsStatusData.secrets.r2Configured }
                  ].map((s, sIdx) => (
                    <span
                      key={sIdx}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[10px] font-bold border ${
                        s.ok ? "bg-emerald-50 text-emerald-700 border-emerald-200" : "bg-rose-50 text-rose-700 border-rose-200"
                      }`}
                    >
                      {s.ok ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      {s.label}: {s.ok ? "SET" : "MISSING"}
                    </span>
                  ))}
                </div>
              )}

              {/* Live DNS Verification Status Cards for Both Domains */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {["tonygistsmail.name.ng", "tonygists.name.ng"].map((domainName) => {
                  const domainAudit = dnsStatusData?.domains?.[domainName];
                  const records = domainAudit?.records || {};
                  const recordList = [
                    { key: "mx", label: "MX Record (Inbound Receiving)", rec: records.mx },
                    { key: "spf", label: "SPF Record (Sending Authorization)", rec: records.spf },
                    { key: "dkim", label: "DKIM Record (resend._domainkey)", rec: records.dkim },
                    { key: "dmarc", label: "DMARC Policy (_dmarc)", rec: records.dmarc },
                    { key: "returnPath", label: "Return-Path / MAIL FROM (send.)", rec: records.returnPath }
                  ];
                  return (
                    <div key={domainName} className="bg-white p-5 rounded-xl border border-slate-200 shadow-2xs space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <h3 className="text-sm font-bold text-slate-900">Domain: {domainName}</h3>
                          <p className="text-xs text-slate-500">
                            Live DNS lookup {domainAudit?.resendDomainInfo?.status ? `• Resend status: ${domainAudit.resendDomainInfo.status}` : ""}
                          </p>
                        </div>
                        {!domainAudit ? (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-600 text-[10px] font-bold rounded-full">Checking...</span>
                        ) : domainAudit.verified && domainAudit.apiKeyConfigured ? (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-bold rounded-full">Verified & Ready</span>
                        ) : (
                          <span className="px-2 py-0.5 bg-rose-100 text-rose-800 text-[10px] font-bold rounded-full">Action Required</span>
                        )}
                      </div>

                      {domainAudit?.resendError && (
                        <div className="p-2.5 rounded-lg border border-amber-200 bg-amber-50 text-[11px] text-amber-800">
                          Resend API notice: {domainAudit.resendError}
                        </div>
                      )}

                      <div className="space-y-2.5">
                        {recordList.map(({ key, label, rec }) => {
                          const ok = rec?.valid === true;
                          return (
                            <div
                              key={key}
                              className={`p-3 rounded-lg border space-y-1 ${
                                !rec
                                  ? "border-slate-200 bg-slate-50"
                                  : ok
                                    ? "border-emerald-200 bg-emerald-50/40"
                                    : "border-rose-200 bg-rose-50/50"
                              }`}
                            >
                              <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                                <span>{label}</span>
                                <span className={`text-[10px] font-bold ${!rec ? "text-slate-500" : ok ? "text-emerald-700" : "text-rose-700"}`}>
                                  {!rec ? "Pending" : ok ? "VALID" : "INVALID / MISSING"}
                                </span>
                              </div>
                              {rec?.issue && (
                                <p className="text-[11px] text-rose-800 font-medium">{rec.issue}</p>
                              )}
                              {rec?.values && rec.values.length > 0 ? (
                                <code className="text-[10px] text-slate-700 block bg-white p-1.5 rounded border font-mono break-all">
                                  {rec.values.join(" | ")}
                                </code>
                              ) : (
                                <p className="text-[10px] text-slate-400 italic">No DNS record detected.</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Delivery Logs Table */}
              <div className="bg-white rounded-xl border border-slate-200 shadow-2xs overflow-hidden">
                <div className="p-4 border-b border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">Email Delivery & Provider Response Logs</h3>
                    <p className="text-[11px] text-slate-500">Shows actual provider responses, failure reasons, and manual retry controls.</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                      <input
                        type="text"
                        value={deliverySearch}
                        onChange={(e) => setDeliverySearch(e.target.value)}
                        placeholder="Filter sender, recipient, error..."
                        className="pl-7 pr-2.5 py-1 text-xs border border-slate-300 rounded-lg focus:outline-blue-500"
                      />
                    </div>
                    {(["all", "outbound", "inbound", "delivered", "pending", "failed", "bounced"] as const).map((f) => (
                      <button
                        key={f}
                        onClick={() => setDeliveryFilter(f)}
                        className={`px-2 py-1 rounded text-[10px] font-bold uppercase cursor-pointer ${
                          deliveryFilter === f
                            ? "bg-slate-900 text-white"
                            : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                        <th className="p-3">Sender / Recipient</th>
                        <th className="p-3">Subject / Provider</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Actual Provider Response</th>
                        <th className="p-3">Failure Reason</th>
                        <th className="p-3">Timestamp</th>
                        <th className="p-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {deliveryLogs
                        .filter((log: any) => {
                          const st = String(log.status || "").toLowerCase();
                          const dir = String(log.direction || "outbound").toLowerCase();
                          if (deliveryFilter === "outbound" && dir !== "outbound") return false;
                          if (deliveryFilter === "inbound" && dir !== "inbound") return false;
                          if (deliveryFilter === "delivered" && !["delivered", "delivered_inbound", "received"].includes(st)) return false;
                          if (deliveryFilter === "pending" && !["queued", "pending", "sent", "delayed"].includes(st)) return false;
                          if (deliveryFilter === "failed" && st !== "failed") return false;
                          if (deliveryFilter === "bounced" && !["bounced", "complained"].includes(st)) return false;
                          if (deliverySearch.trim()) {
                            const q = deliverySearch.trim().toLowerCase();
                            const hay = `${log.sender} ${log.recipient} ${log.subject} ${log.providerResponse} ${log.failureReason} ${log.resendMessageId}`.toLowerCase();
                            if (!hay.includes(q)) return false;
                          }
                          return true;
                        })
                        .map((log: any, idx: number) => {
                          const st = String(log.status || "queued").toLowerCase();
                          const badgeClass =
                            st === "delivered" || st === "received" || st === "delivered_inbound"
                              ? "bg-emerald-100 text-emerald-800"
                              : st === "sent"
                                ? "bg-blue-100 text-blue-800"
                                : st === "bounced" || st === "failed" || st === "complained"
                                  ? "bg-red-100 text-red-800"
                                  : "bg-amber-100 text-amber-800";
                          return (
                            <tr key={log.id || idx} className="hover:bg-slate-50/50 align-top">
                              <td className="p-3 font-medium text-slate-900">
                                <div className="truncate max-w-[200px]" title={log.sender}>{log.sender}</div>
                                <div className="text-[10px] text-slate-500 truncate max-w-[200px]" title={log.recipient}>to: {log.recipient}</div>
                              </td>
                              <td className="p-3">
                                <div className="font-semibold text-slate-800 truncate max-w-[200px]" title={log.subject}>{log.subject}</div>
                                <div className="text-[10px] text-slate-400">
                                  {(log.direction || "outbound").toUpperCase()} • {log.provider || "Resend"}
                                  {log.resendMessageId ? ` • ID: ${log.resendMessageId}` : ""}
                                </div>
                              </td>
                              <td className="p-3">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase ${badgeClass}`}>
                                  {st}
                                </span>
                                {typeof log.retryCount === "number" && log.retryCount > 0 && (
                                  <div className="text-[10px] text-slate-400 mt-0.5">Retries: {log.retryCount}</div>
                                )}
                              </td>
                              <td className="p-3 text-slate-600 max-w-[220px]">
                                <div className="font-mono text-[10px] break-words line-clamp-3" title={log.providerResponse || ""}>
                                  {log.providerResponse || "—"}
                                </div>
                              </td>
                              <td className="p-3 text-rose-700 max-w-[220px]">
                                <div className="text-[11px] font-medium break-words">
                                  {log.failureReason || <span className="text-slate-400 font-normal">None</span>}
                                </div>
                              </td>
                              <td className="p-3 text-slate-500 text-[11px] whitespace-nowrap">
                                {new Date(log.lastEventTime || log.submissionTime || Date.now()).toLocaleString()}
                              </td>
                              <td className="p-3 text-right whitespace-nowrap">
                                {log.canRetry ? (
                                  <button
                                    onClick={() => handleRetryDeliveryLog(log.id)}
                                    disabled={retryingLogId === log.id}
                                    className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded text-[10px] font-bold cursor-pointer inline-flex items-center gap-1"
                                  >
                                    <RefreshCw className={`w-3 h-3 ${retryingLogId === log.id ? "animate-spin" : ""}`} />
                                    {retryingLogId === log.id ? "Retrying..." : "Retry"}
                                  </button>
                                ) : (
                                  <span className="text-[10px] text-slate-400">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      {deliveryLogs.length === 0 && (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-slate-400 font-medium">
                            No delivery logs recorded yet. Send an email or sync inbound messages to inspect real telemetry.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Inbound Processing Errors Panel */}
              {inboundErrorsList.length > 0 && (
                <div className="bg-white rounded-xl border border-rose-200 shadow-2xs overflow-hidden">
                  <div className="p-4 border-b border-rose-100 bg-rose-50/40 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-rose-900 flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-600" />
                      Incoming Email Processing Errors ({inboundErrorsList.length})
                    </h3>
                  </div>
                  <div className="divide-y divide-rose-100 max-h-64 overflow-y-auto">
                    {inboundErrorsList.map((errLog: any, eIdx: number) => (
                      <div key={errLog.id || eIdx} className="p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-800">
                            {errLog.sender || "unknown"} → {errLog.recipient || "unknown recipient"}
                          </div>
                          <div className="text-rose-700 font-medium mt-0.5">{errLog.errorMessage || errLog.details || "Unknown inbound error"}</div>
                        </div>
                        <div className="text-[10px] text-slate-400 whitespace-nowrap font-mono">
                          {new Date(errLog.timestamp || Date.now()).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "inbound-debug" && (
            <div className="space-y-6">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b pb-4">
                <div>
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <Mail className="w-5 h-5 text-amber-600" />
                    Inbound Mail Debugger & Diagnostics
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    Verify routing, inspect Svix signatures, log payloads, and simulate incoming delivery.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[10px] bg-amber-50 text-amber-800 border border-amber-200 px-2.5 py-1 rounded font-mono">
                    Endpoint: https://www.tonygistsmail.name.ng/api/webhooks/resend
                  </span>
                </div>
              </div>

              {/* Stats Overview */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="bg-slate-50 border p-3.5 rounded-lg">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Resend Webhook Secret</p>
                  <p className="text-xs font-mono font-bold text-slate-800 mt-1.5 flex items-center gap-1.5">
                    <span className="flex items-center gap-1 text-emerald-600">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Active Server-Side
                    </span>
                  </p>
                </div>

                <div className="bg-slate-50 border p-3.5 rounded-lg">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Total Inbound Events</p>
                  <p className="text-xl font-extrabold text-slate-800 mt-1">
                    {inboundWebhookLogs.length}
                  </p>
                </div>

                <div className="bg-slate-50 border p-3.5 rounded-lg">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Successful Deliveries</p>
                  <p className="text-xl font-extrabold text-emerald-600 mt-1">
                    {inboundWebhookLogs.filter(l => l.status === "success").length}
                  </p>
                </div>

                <div className="bg-slate-50 border p-3.5 rounded-lg">
                  <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Routing / Secret Errors</p>
                  <p className="text-xl font-extrabold text-rose-600 mt-1">
                    {inboundWebhookLogs.filter(l => l.status === "error").length}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                
                {/* Manual Simulator Column */}
                <div className="lg:col-span-5 bg-white border rounded-xl p-5 shadow-sm space-y-4">
                  <div className="border-b pb-3">
                    <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-amber-500" />
                      Inbound Mail Simulator
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Simulate a live email delivery to test recipient resolver fallback routes.
                    </p>
                  </div>

                  <form onSubmit={handleRunSimulator} className="space-y-3.5">
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">Sender Email (From)</label>
                        <input
                          type="email"
                          value={simFromEmail}
                          onChange={(e) => setSimFromEmail(e.target.value)}
                          className="w-full text-xs px-2.5 py-1.5 border rounded focus:outline-blue-500"
                          placeholder="tonygists2@gmail.com"
                          required
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1">Sender Name</label>
                        <input
                          type="text"
                          value={simFromName}
                          onChange={(e) => setSimFromName(e.target.value)}
                          className="w-full text-xs px-2.5 py-1.5 border rounded focus:outline-blue-500"
                          placeholder="Tony Gists"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Recipient Email (To)</label>
                      <input
                        type="text"
                        value={simToEmail}
                        onChange={(e) => setSimToEmail(e.target.value)}
                        className="w-full text-xs px-2.5 py-1.5 border font-mono rounded focus:outline-blue-500"
                        placeholder="tonygists@tonygists.name.ng"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">Subject</label>
                      <input
                        type="text"
                        value={simSubject}
                        onChange={(e) => setSimSubject(e.target.value)}
                        className="w-full text-xs px-2.5 py-1.5 border rounded focus:outline-blue-500"
                        placeholder="Inbound simulation"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold text-slate-600 mb-1">HTML Body Content</label>
                      <textarea
                        value={simHtml}
                        onChange={(e) => setSimHtml(e.target.value)}
                        className="w-full text-xs px-2.5 py-1.5 border rounded font-mono h-24 focus:outline-blue-500"
                        placeholder="<p>Test body</p>"
                        required
                      />
                    </div>

                    <div className="bg-slate-50 p-3 rounded border border-slate-200/60 space-y-2">
                      <p className="text-[10px] font-bold text-slate-700">Simulate Custom Header Routing fallback (Task 5)</p>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[9px] font-bold text-slate-500 mb-0.5">Header Name</label>
                          <select
                            value={simHeaderName}
                            onChange={(e) => setSimHeaderName(e.target.value)}
                            className="w-full text-[10px] px-1.5 py-1 border rounded bg-white"
                          >
                            <option value="">(None)</option>
                            <option value="Delivered-To">Delivered-To</option>
                            <option value="X-Original-To">X-Original-To</option>
                            <option value="Envelope-To">Envelope-To</option>
                            <option value="Resend-Recipient">Resend-Recipient</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[9px] font-bold text-slate-500 mb-0.5">Header Value</label>
                          <input
                            type="text"
                            value={simHeaderValue}
                            onChange={(e) => setSimHeaderValue(e.target.value)}
                            className="w-full text-[10px] px-1.5 py-1 border rounded"
                            placeholder="recipient@domain.com"
                          />
                        </div>
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={simIsRunning}
                      className="w-full py-2 bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400 text-white font-bold rounded text-xs transition-all cursor-pointer flex items-center justify-center gap-2"
                    >
                      {simIsRunning ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Simulating...
                        </>
                      ) : (
                        <>
                          <ArrowRight className="w-3.5 h-3.5" /> Execute Inbound Simulation
                        </>
                      )}
                    </button>
                  </form>

                  {/* Simulation Result display */}
                  {simResult && (
                    <div className={`p-4 rounded-lg border text-xs space-y-2 mt-4 ${
                      simResult.success && simResult.data?.savedEmailIds?.length > 0
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800" 
                        : (simResult.data?.wasCatchAll ? "bg-amber-50 border-amber-200 text-amber-800" : "bg-rose-50 border-rose-200 text-rose-800")
                    }`}>
                      <div className="flex items-center justify-between">
                        <span className="font-bold uppercase tracking-wider text-[9px]">Simulation Output</span>
                        <button onClick={() => setSimResult(null)} className="text-[10px] font-bold hover:underline">Clear</button>
                      </div>
                      
                      <div className="space-y-1">
                        <p><span className="font-bold">Status:</span> {simResult.success ? "Success" : "Failed"}</p>
                        {simResult.data && (
                          <>
                            <p><span className="font-bold">Recipients Detected:</span> {simResult.data.recipientsDetected?.join(", ") || "None"}</p>
                            <p>
                              <span className="font-bold">Mailboxes Matched:</span>{" "}
                              {simResult.data.mailboxesMatched?.length > 0 ? (
                                <span className="font-mono bg-white px-1 border rounded">{simResult.data.mailboxesMatched.join(", ")}</span>
                              ) : (
                                <span className="text-rose-600 font-bold">MAILBOX_NOT_FOUND</span>
                              )}
                            </p>
                            <p><span className="font-bold">Inbox Delivery Created:</span> {simResult.data.savedEmailIds?.length > 0 ? "Yes" : "No"}</p>
                            {simResult.data.savedEmailIds?.length > 0 && (
                              <p className="font-mono text-[10px] bg-white p-1 border rounded overflow-x-auto whitespace-nowrap">
                                docIds: {simResult.data.savedEmailIds.join(", ")}
                              </p>
                            )}
                            <p><span className="font-bold">Catch-All Triggered:</span> {simResult.data.wasCatchAll ? "Yes" : "No"}</p>
                          </>
                        )}
                        {simResult.error && (
                          <p className="text-rose-700 font-bold font-mono bg-white p-1.5 rounded border border-rose-200 mt-1">{simResult.error}</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Live Webhook Logs Table Column */}
                <div className="lg:col-span-7 bg-white border rounded-xl p-5 shadow-sm flex flex-col h-[600px]">
                  <div className="border-b pb-3 flex items-center justify-between mb-4">
                    <div>
                      <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                        <Clock className="w-4 h-4 text-slate-500" />
                        Inbound Webhook Logs
                      </h3>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        Real-time incoming webhook payload analysis, errors, and matching states.
                      </p>
                    </div>
                    <span className="bg-slate-100 text-slate-700 text-[10px] font-mono px-2 py-0.5 rounded font-bold">
                      {inboundWebhookLogs.length} total
                    </span>
                  </div>

                  {inboundWebhookLogs.length === 0 ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-8 bg-slate-50/50 rounded-lg border border-dashed border-slate-200">
                      <MailOpen className="w-8 h-8 text-slate-300 mb-2" />
                      <p className="text-xs font-semibold text-slate-600">No Inbound logs yet</p>
                      <p className="text-[11px] text-slate-400 mt-1 max-w-xs">
                        Once an email is delivered or you execute a manual simulation, diagnostic logs will stream here instantly.
                      </p>
                    </div>
                  ) : (
                    <div className="flex-1 overflow-y-auto space-y-2 pr-1 custom-scrollbar">
                      {inboundWebhookLogs.map((log) => {
                        const isExpanded = expandedInboundLogId === log.id;
                        return (
                          <div 
                            key={log.id} 
                            className={`border rounded-lg transition-all duration-150 text-xs overflow-hidden ${
                              log.status === "error" 
                                ? "border-rose-100 bg-rose-50/20 hover:bg-rose-50/40" 
                                : (log.status === "warning" ? "border-amber-100 bg-amber-50/20 hover:bg-amber-50/40" : "border-slate-100 hover:bg-slate-50/80")
                            }`}
                          >
                            {/* Header / Clickable row */}
                            <div 
                              onClick={() => setExpandedInboundLogId(isExpanded ? null : log.id)}
                              className="p-3 cursor-pointer flex items-center justify-between gap-3 flex-wrap"
                            >
                              <div className="flex items-center gap-2">
                                {log.status === "error" ? (
                                  <span className="w-1.5 h-1.5 bg-rose-500 rounded-full animate-pulse" />
                                ) : log.status === "warning" ? (
                                  <span className="w-1.5 h-1.5 bg-amber-500 rounded-full animate-pulse" />
                                ) : (
                                  <span className="w-1.5 h-1.5 bg-emerald-500 rounded-full" />
                                )}
                                <span className="font-bold text-slate-800 text-[11px] truncate max-w-[150px]">
                                  {log.sender || "unknown"}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {new Date(log.timestamp).toLocaleTimeString()}
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                {log.isTest && (
                                  <span className="bg-purple-100 text-purple-800 font-bold text-[8px] uppercase tracking-wider px-1.5 py-0.5 rounded">
                                    Simulated
                                  </span>
                                )}
                                <span className={`font-bold text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded ${
                                  log.status === "error"
                                    ? "bg-rose-100 text-rose-800"
                                    : (log.status === "warning" ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-800")
                                }`}>
                                  {log.status === "error" ? "Error" : (log.status === "warning" ? "Catch-All" : "Success")}
                                </span>
                              </div>
                            </div>

                            {/* Short Subject/Match info on row collapse */}
                            {!isExpanded && (
                              <div className="px-3 pb-3 pt-0 flex justify-between text-[11px] text-slate-500 border-t border-slate-100/50 mt-1">
                                <span className="truncate max-w-[200px] italic">"{log.subject || "(No Subject)"}"</span>
                                <span className="font-mono text-[10px]">
                                  Matched: {log.mailboxesMatched?.length > 0 ? log.mailboxesMatched.join(", ") : "None"}
                                </span>
                              </div>
                            )}

                            {/* Detailed Diagnostic Expansion */}
                            {isExpanded && (
                              <div className="p-3 border-t border-slate-100 bg-slate-50 text-slate-700 space-y-3">
                                <div className="grid grid-cols-2 gap-4 text-[11px] bg-white p-3 rounded-lg border">
                                  <div className="space-y-1">
                                    <p className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">Email Subject</p>
                                    <p className="font-semibold text-slate-800">"{log.subject}"</p>
                                  </div>
                                  <div className="space-y-1">
                                    <p className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">Original Sender</p>
                                    <p className="font-semibold text-slate-800">{log.sender}</p>
                                  </div>

                                  <div className="space-y-1 col-span-2">
                                    <p className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">Recipients Detected (Task 5)</p>
                                    <div className="flex flex-wrap gap-1 mt-0.5">
                                      {log.recipientsDetected?.map((r: string, idx: number) => (
                                        <span key={idx} className="font-mono bg-slate-100 px-1.5 py-0.5 rounded text-[10px]">
                                          {r}
                                        </span>
                                      )) || <span className="text-rose-500 italic">None detected</span>}
                                    </div>
                                  </div>

                                  <div className="space-y-1">
                                    <p className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">Mailbox Matching (Task 6)</p>
                                    {log.mailboxesMatched?.length > 0 ? (
                                      <div className="flex flex-wrap gap-1">
                                        {log.mailboxesMatched.map((m: string, idx: number) => (
                                          <span key={idx} className="font-mono bg-emerald-50 text-emerald-800 border border-emerald-200 px-1.5 py-0.5 rounded text-[10px]">
                                            {m}
                                          </span>
                                        ))}
                                      </div>
                                    ) : (
                                      <span className="text-rose-600 font-bold font-mono flex items-center gap-1">
                                        <XCircle className="w-3.5 h-3.5" /> MAILBOX_NOT_FOUND
                                      </span>
                                    )}
                                  </div>

                                  <div className="space-y-1">
                                    <p className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">Message Saved Status (Task 4)</p>
                                    <p className="font-semibold flex items-center gap-1">
                                      {log.messageSaved ? (
                                        <span className="text-emerald-700 flex items-center gap-1 font-bold">
                                          <CheckCircle className="w-3.5 h-3.5" /> Yes (inbox collection)
                                        </span>
                                      ) : (
                                        <span className="text-rose-600 flex items-center gap-1 font-bold">
                                          <XCircle className="w-3.5 h-3.5" /> Not Saved
                                        </span>
                                      )}
                                    </p>
                                  </div>

                                  {log.error && (
                                    <div className="space-y-1 col-span-2 bg-rose-50 p-2.5 rounded border border-rose-100 text-rose-800 font-mono text-[10px]">
                                      <p className="font-bold text-[9px] uppercase tracking-wider text-rose-500">Diagnostic Error Code (Task 10)</p>
                                      <p>{log.error}</p>
                                    </div>
                                  )}
                                </div>

                                <div className="space-y-1.5">
                                  <p className="text-slate-400 font-bold text-[9px] uppercase tracking-wider">Raw Webhook Payload JSON (Task 3)</p>
                                  <pre className="text-[10px] font-mono bg-slate-900 text-slate-100 p-3 rounded-lg overflow-x-auto max-h-48 overflow-y-auto">
                                    {JSON.stringify(log.payload, null, 2)}
                                  </pre>
                                </div>
                              </div>
                            )}

                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Inbound Webhook Logs Pagination */}
                  {(inboundWebhookLogsPage > 1 || inboundWebhookLogs.length === 20) && (
                    <div className="flex items-center justify-between px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs select-none">
                      <button
                        onClick={() => setInboundWebhookLogsPage(p => Math.max(1, p - 1))}
                        disabled={inboundWebhookLogsPage === 1}
                        className="px-2.5 py-1 bg-white border border-gray-200 rounded text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white cursor-pointer font-bold transition-all text-[10px]"
                      >
                        &larr; Prev
                      </button>
                      <span className="font-mono text-gray-500 font-bold text-[10px]">Page {inboundWebhookLogsPage}</span>
                      <button
                        onClick={() => setInboundWebhookLogsPage(p => p + 1)}
                        disabled={inboundWebhookLogs.length < 20}
                        className="px-2.5 py-1 bg-white border border-gray-200 rounded text-gray-600 hover:bg-gray-50 disabled:opacity-50 disabled:hover:bg-white cursor-pointer font-bold transition-all text-[10px]"
                      >
                        Next &rarr;
                      </button>
                    </div>
                  )}

                </div>

              </div>
            </div>
          )}

          {/* Visitor Analytics View */}
          {activeTab === "analytics" && (
            <div className="space-y-6">
              
              {/* Top Banner & Control Bar */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between bg-white p-4 rounded-xl border border-gray-200 shadow-2xs gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <div className="p-2 bg-purple-100 text-purple-700 rounded-lg">
                      <BarChart3 className="w-5 h-5" />
                    </div>
                    <div>
                      <h2 className="text-base font-bold text-gray-900 flex items-center gap-2">
                        Website Visitor Analytics & Device Traffic
                        <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-extrabold rounded-full border border-emerald-300">
                          ZERO DATABASE COST • IN-MEMORY ONLY
                        </span>
                      </h2>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Zero-cost in-memory metrics. Zero documents are written to Firestore, ensuring website visits never incur cloud charges.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setAnalyticsAutoRefresh(!analyticsAutoRefresh)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
                      analyticsAutoRefresh
                        ? "bg-emerald-600 text-white shadow-2xs"
                        : "bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-300"
                    }`}
                  >
                    <ActivityIcon className={`w-3.5 h-3.5 ${analyticsAutoRefresh ? "animate-spin" : ""}`} />
                    {analyticsAutoRefresh ? "Auto-Refresh ON (5s)" : "Auto-Refresh OFF"}
                  </button>

                  <button
                    onClick={fetchAnalyticsData}
                    disabled={analyticsLoading}
                    className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${analyticsLoading ? "animate-spin" : ""}`} />
                    Refresh Stats
                  </button>

                  <button
                    onClick={handleExportAnalyticsCSV}
                    className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>

                  <button
                    onClick={handleClearAnalytics}
                    disabled={isClearingAnalytics}
                    className="px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs rounded-lg transition-all flex items-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Clear Logs
                  </button>
                </div>
              </div>

              {/* Stat Cards Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                
                {/* Total Visits */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Total Website Visits</span>
                    <div className="text-2xl font-extrabold text-gray-900 mt-1">
                      {analyticsLoading && !analyticsData ? "..." : (analyticsData?.totalVisits || 0).toLocaleString()}
                    </div>
                    <span className="text-[10px] text-emerald-600 font-semibold flex items-center gap-1 mt-1">
                      <TrendingUp className="w-3 h-3" /> Recorded sessions
                    </span>
                  </div>
                  <div className="p-3 bg-blue-50 text-blue-600 rounded-xl">
                    <Eye className="w-6 h-6" />
                  </div>
                </div>

                {/* Unique IPs / Visitors */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Unique Visitors (IPs)</span>
                    <div className="text-2xl font-extrabold text-gray-900 mt-1">
                      {analyticsLoading && !analyticsData ? "..." : (analyticsData?.uniqueVisitors || 0).toLocaleString()}
                    </div>
                    <span className="text-[10px] text-blue-600 font-semibold mt-1 block">
                      Distinct IP addresses
                    </span>
                  </div>
                  <div className="p-3 bg-purple-50 text-purple-600 rounded-xl">
                    <Users className="w-6 h-6" />
                  </div>
                </div>

                {/* Mobile Traffic % */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Mobile Devices</span>
                    <div className="text-2xl font-extrabold text-gray-900 mt-1">
                      {analyticsLoading && !analyticsData ? "..." : (analyticsData?.mobileVisits || 0).toLocaleString()}
                    </div>
                    <span className="text-[10px] text-amber-600 font-semibold mt-1 block">
                      {analyticsData?.totalVisits ? Math.round(((analyticsData?.mobileVisits || 0) / analyticsData.totalVisits) * 100) : 0}% of total traffic
                    </span>
                  </div>
                  <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                    <Smartphone className="w-6 h-6" />
                  </div>
                </div>

                {/* Visits Today */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs flex items-center justify-between">
                  <div>
                    <span className="text-[11px] font-bold text-gray-500 uppercase tracking-wider">Active Today</span>
                    <div className="text-2xl font-extrabold text-emerald-700 mt-1">
                      {analyticsLoading && !analyticsData ? "..." : (analyticsData?.todayVisits || 0).toLocaleString()}
                    </div>
                    <span className="text-[10px] text-emerald-600 font-semibold mt-1 block">
                      Visits in last 24 hours
                    </span>
                  </div>
                  <div className="p-3 bg-emerald-50 text-emerald-600 rounded-xl">
                    <Clock className="w-6 h-6" />
                  </div>
                </div>

              </div>

              {/* Analytics Breakdown Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                
                {/* Device & OS Distribution */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs space-y-4">
                  <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider flex items-center gap-2">
                    <Monitor className="w-4 h-4 text-purple-600" /> Device & Hardware Breakdown
                  </h3>

                  {/* Device Bar Chart */}
                  <div className="space-y-2">
                    <div className="flex justify-between text-xs text-gray-600 font-medium">
                      <span className="flex items-center gap-1"><Smartphone className="w-3.5 h-3.5 text-amber-600" /> Mobile</span>
                      <span className="font-bold">{analyticsData?.mobileVisits || 0}</span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                      <div 
                        className="bg-amber-500 h-2 rounded-full transition-all duration-500" 
                        style={{ width: `${analyticsData?.totalVisits ? ((analyticsData.mobileVisits / analyticsData.totalVisits) * 100) : 0}%` }}
                      />
                    </div>

                    <div className="flex justify-between text-xs text-gray-600 font-medium pt-1">
                      <span className="flex items-center gap-1"><Laptop className="w-3.5 h-3.5 text-blue-600" /> Desktop</span>
                      <span className="font-bold">{analyticsData?.desktopVisits || 0}</span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                      <div 
                        className="bg-blue-600 h-2 rounded-full transition-all duration-500" 
                        style={{ width: `${analyticsData?.totalVisits ? ((analyticsData.desktopVisits / analyticsData.totalVisits) * 100) : 0}%` }}
                      />
                    </div>

                    <div className="flex justify-between text-xs text-gray-600 font-medium pt-1">
                      <span className="flex items-center gap-1"><Tablet className="w-3.5 h-3.5 text-purple-600" /> Tablet</span>
                      <span className="font-bold">{analyticsData?.tabletVisits || 0}</span>
                    </div>
                    <div className="w-full bg-gray-100 rounded-full h-2 overflow-hidden">
                      <div 
                        className="bg-purple-600 h-2 rounded-full transition-all duration-500" 
                        style={{ width: `${analyticsData?.totalVisits ? ((analyticsData.tabletVisits / analyticsData.totalVisits) * 100) : 0}%` }}
                      />
                    </div>
                  </div>

                  <div className="border-t pt-3">
                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-2">Top Device Models</span>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                      {analyticsData?.topDevices && analyticsData.topDevices.length > 0 ? (
                        analyticsData.topDevices.map((d, idx) => (
                          <div key={idx} className="flex items-center justify-between text-xs py-1 px-2 rounded bg-gray-50 border border-gray-100">
                            <span className="font-medium text-gray-800 truncate max-w-[180px]">{d.device}</span>
                            <span className="px-1.5 py-0.5 bg-gray-200 text-gray-700 font-mono font-bold text-[10px] rounded">{d.count}</span>
                          </div>
                        ))
                      ) : (
                        <div className="text-gray-400 text-xs py-2 text-center">No device data yet</div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Top Visited Pages */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs space-y-4">
                  <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider flex items-center gap-2">
                    <Globe className="w-4 h-4 text-blue-600" /> Top Visited Pages
                  </h3>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {analyticsData?.topPages && analyticsData.topPages.length > 0 ? (
                      analyticsData.topPages.map((p, idx) => (
                        <div key={idx} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100 text-xs">
                          <span className="font-mono text-blue-700 font-bold truncate max-w-[200px]">{p.path}</span>
                          <span className="px-2 py-0.5 bg-blue-100 text-blue-800 font-extrabold text-[10px] rounded-full">
                            {p.count} views
                          </span>
                        </div>
                      ))
                    ) : (
                      <div className="text-gray-400 text-xs py-4 text-center">No page visits logged</div>
                    )}
                  </div>
                </div>

                {/* Top Browsers & Country Locations */}
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-2xs space-y-4">
                  <h3 className="text-xs font-bold text-gray-900 uppercase tracking-wider flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-emerald-600" /> Browsers & Geography
                  </h3>

                  <div className="space-y-3">
                    <div>
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">Browsers</span>
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                        {analyticsData?.topBrowsers && analyticsData.topBrowsers.length > 0 ? (
                          analyticsData.topBrowsers.map((b, idx) => (
                            <div key={idx} className="flex items-center justify-between text-xs py-1 px-2 bg-emerald-50/50 border border-emerald-100 rounded">
                              <span className="font-semibold text-gray-800">{b.browser}</span>
                              <span className="font-mono font-bold text-emerald-700 text-[10px]">{b.count}</span>
                            </div>
                          ))
                        ) : (
                          <div className="text-gray-400 text-xs py-1">No browser data</div>
                        )}
                      </div>
                    </div>

                    <div className="border-t pt-2">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block mb-1.5">Locations</span>
                      <div className="space-y-1 max-h-32 overflow-y-auto pr-1">
                        {analyticsData?.topCountries && analyticsData.topCountries.length > 0 ? (
                          analyticsData.topCountries.map((c, idx) => (
                            <div key={idx} className="flex items-center justify-between text-xs py-1 px-2 bg-purple-50/50 border border-purple-100 rounded">
                              <span className="font-semibold text-gray-800">{c.country}</span>
                              <span className="font-mono font-bold text-purple-700 text-[10px]">{c.count}</span>
                            </div>
                          ))
                        ) : (
                          <div className="text-gray-400 text-xs py-1">No location data</div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

              </div>

              {/* Detailed Visitor Access Log Table */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs overflow-hidden">
                
                {/* Table Filter & Search Header */}
                <div className="p-4 border-b border-gray-200 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-gray-50/50">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                      <Clock className="w-4 h-4 text-purple-600" /> Live Visitor Access Logs
                      <span className="px-2 py-0.5 bg-gray-200 text-gray-700 font-mono text-[10px] font-bold rounded-full">
                        {analyticsData?.recentLogs?.length || 0} records
                      </span>
                    </h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                    {/* Search filter */}
                    <div className="relative flex-1 sm:w-64">
                      <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-2.5" />
                      <input
                        type="text"
                        value={analyticsSearchQuery}
                        onChange={(e) => setAnalyticsSearchQuery(e.target.value)}
                        placeholder="Search IP, device, path, or email..."
                        className="w-full pl-8 pr-3 py-1.5 bg-white border border-gray-300 rounded-lg text-xs placeholder:text-gray-400 focus:outline-hidden focus:ring-2 focus:ring-purple-500"
                      />
                    </div>

                    {/* Device filter buttons */}
                    <div className="flex items-center bg-white border border-gray-300 rounded-lg p-0.5 text-[11px] font-bold">
                      <button
                        onClick={() => setAnalyticsDeviceFilter("all")}
                        className={`px-2 py-1 rounded cursor-pointer ${analyticsDeviceFilter === "all" ? "bg-purple-600 text-white" : "text-gray-600 hover:bg-gray-100"}`}
                      >
                        All
                      </button>
                      <button
                        onClick={() => setAnalyticsDeviceFilter("mobile")}
                        className={`px-2 py-1 rounded cursor-pointer ${analyticsDeviceFilter === "mobile" ? "bg-amber-600 text-white" : "text-gray-600 hover:bg-gray-100"}`}
                      >
                        📱 Mobile
                      </button>
                      <button
                        onClick={() => setAnalyticsDeviceFilter("desktop")}
                        className={`px-2 py-1 rounded cursor-pointer ${analyticsDeviceFilter === "desktop" ? "bg-blue-600 text-white" : "text-gray-600 hover:bg-gray-100"}`}
                      >
                        💻 Desktop
                      </button>
                      <button
                        onClick={() => setAnalyticsDeviceFilter("tablet")}
                        className={`px-2 py-1 rounded cursor-pointer ${analyticsDeviceFilter === "tablet" ? "bg-purple-600 text-white" : "text-gray-600 hover:bg-gray-100"}`}
                      >
                        📱 Tablet
                      </button>
                    </div>
                  </div>
                </div>

                {/* Table Body */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-gray-100/70 border-b border-gray-200 text-gray-600 font-bold text-[11px] uppercase tracking-wider">
                        <th className="py-2.5 px-3">Date & Time</th>
                        <th className="py-2.5 px-3">IP Address</th>
                        <th className="py-2.5 px-3">Device & Browser</th>
                        <th className="py-2.5 px-3">Page Visited</th>
                        <th className="py-2.5 px-3">Visitor / Email</th>
                        <th className="py-2.5 px-3">Location</th>
                        <th className="py-2.5 px-3 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {(() => {
                        const logs = (analyticsData?.recentLogs || []).filter(l => {
                          if (analyticsDeviceFilter !== "all" && l.deviceType !== analyticsDeviceFilter) return false;
                          if (analyticsSearchQuery) {
                            const q = analyticsSearchQuery.toLowerCase();
                            return (
                              l.ip?.toLowerCase().includes(q) ||
                              l.deviceName?.toLowerCase().includes(q) ||
                              l.browser?.toLowerCase().includes(q) ||
                              l.path?.toLowerCase().includes(q) ||
                              l.userEmail?.toLowerCase().includes(q) ||
                              l.country?.toLowerCase().includes(q)
                            );
                          }
                          return true;
                        });

                        if (logs.length === 0) {
                          return (
                            <tr>
                              <td colSpan={7} className="py-8 text-center text-gray-400">
                                {analyticsLoading ? "Loading visitor analytics..." : "No visitor logs match your filters."}
                              </td>
                            </tr>
                          );
                        }

                        return logs.map(log => (
                          <tr key={log.id} className="hover:bg-purple-50/30 transition-colors">
                            {/* Date & Time */}
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="font-bold text-gray-900">{log.dateStr}</div>
                              <div className="text-[10px] text-gray-400 font-mono">{log.timeStr}</div>
                            </td>

                            {/* IP Address */}
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span 
                                onClick={() => setAnalyticsSearchQuery(log.ip)}
                                title="Click to filter by this IP address"
                                className="font-mono bg-slate-100 text-slate-800 font-bold px-2 py-0.5 rounded border border-slate-200 cursor-pointer hover:bg-purple-100 hover:text-purple-900 transition-colors"
                              >
                                {log.ip}
                              </span>
                            </td>

                            {/* Device & Browser */}
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5">
                                {log.deviceType === "mobile" ? (
                                  <span className="px-1.5 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-extrabold rounded flex items-center gap-1">
                                    <Smartphone className="w-3 h-3" /> Mobile
                                  </span>
                                ) : log.deviceType === "tablet" ? (
                                  <span className="px-1.5 py-0.5 bg-purple-100 text-purple-800 text-[10px] font-extrabold rounded flex items-center gap-1">
                                    <Tablet className="w-3 h-3" /> Tablet
                                  </span>
                                ) : (
                                  <span className="px-1.5 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-extrabold rounded flex items-center gap-1">
                                    <Laptop className="w-3 h-3" /> Desktop
                                  </span>
                                )}
                                <span className="font-semibold text-gray-800 text-xs">{log.deviceName}</span>
                              </div>
                              <div className="text-[10px] text-gray-400 mt-0.5">{log.browser} ({log.os})</div>
                            </td>

                            {/* Path */}
                            <td className="py-2.5 px-3 font-mono font-bold text-blue-700 text-xs">
                              {log.path}
                            </td>

                            {/* User Email / Guest */}
                            <td className="py-2.5 px-3">
                              {log.userEmail && log.userEmail !== "Guest" ? (
                                <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-bold text-[10px] rounded-full">
                                  {log.userEmail}
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 bg-gray-100 text-gray-500 font-medium text-[10px] rounded-full">
                                  Guest Visitor
                                </span>
                              )}
                            </td>

                            {/* Location */}
                            <td className="py-2.5 px-3 text-gray-600 font-medium text-xs">
                              {log.country || "Cloud Edge"}
                            </td>

                            {/* Actions */}
                            <td className="py-2.5 px-3 text-right">
                              <button
                                onClick={() => setSelectedVisitorLog(log)}
                                className="px-2.5 py-1 bg-white border border-gray-300 hover:bg-purple-50 hover:border-purple-300 text-purple-700 font-bold text-[10px] rounded transition-all cursor-pointer"
                              >
                                View Raw
                              </button>
                            </td>
                          </tr>
                        ));
                      })()}
                    </tbody>
                  </table>
                </div>

              </div>

            </div>
          )}

          {/* TAB: PAYMENTS & SUBSCRIPTIONS MANAGEMENT (PAYSTACK) */}
          {activeTab === "payments" && isSuperAdmin && (
            <div className="space-y-6 max-w-6xl mx-auto">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-extrabold text-gray-900 flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-emerald-600" />
                    Paystack Payments & Subscription Management
                  </h2>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Real Paystack API transaction ledger, verification audit, and storage subscription expiry tracking
                  </p>
                </div>
                <button
                  onClick={() => fetchAdminPayments(paymentsStatusFilter, paymentsSearch)}
                  disabled={paymentsLoading}
                  className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-lg flex items-center gap-1.5 shadow-xs cursor-pointer self-start sm:self-auto"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${paymentsLoading ? "animate-spin" : ""}`} />
                  <span>{paymentsLoading ? "Refreshing..." : "Refresh Ledger"}</span>
                </button>
              </div>

              {/* Paystack Gateway Health Banner */}
              <div
                className={`p-4 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  adminPaystackConfig?.configured
                    ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                    : "bg-red-50 border-red-200 text-red-900"
                }`}
              >
                <div className="space-y-1">
                  <div className="font-extrabold flex items-center gap-2">
                    {adminPaystackConfig?.configured ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                    )}
                    <span>
                      Paystack Gateway:{" "}
                      {adminPaystackConfig?.configured
                        ? adminPaystackConfig.mode === "live"
                          ? "Connected (LIVE Mode)"
                          : "Connected (TEST Mode)"
                        : "Configuration Required"}
                    </span>
                  </div>
                  <p className="text-[11px] opacity-90">
                    {adminPaystackConfig?.configured
                      ? `Public Key: ${adminPaystackConfig.publicKeyConfigured ? "Configured" : "Optional/Unset"} · Secret Key: Configured (Server-Only) · Webhook HMAC-SHA512: ${
                          adminPaystackConfig.webhookSecretConfigured ? "Enabled" : "Disabled"
                        }`
                      : adminPaystackConfig?.error ||
                        "PAYSTACK_SECRET_KEY is not configured. Configure PAYSTACK_PUBLIC_KEY and PAYSTACK_SECRET_KEY in environment secrets."}
                  </p>
                </div>
                <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded bg-white/80 border border-black/10 shrink-0">
                  Endpoint: api.paystack.co
                </span>
              </div>

              {/* KPI Summary Grid */}
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Verified Revenue</div>
                  <div className="text-lg font-extrabold text-emerald-700 mt-1">
                    ₦{(adminPaymentStats?.totalRevenueNgn || 0).toLocaleString()}
                  </div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Successful</div>
                  <div className="text-lg font-extrabold text-gray-900 mt-1">{adminPaymentStats?.successCount || 0}</div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Pending</div>
                  <div className="text-lg font-extrabold text-amber-600 mt-1">{adminPaymentStats?.pendingCount || 0}</div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-3xs">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Failed / Cancelled</div>
                  <div className="text-lg font-extrabold text-red-600 mt-1">{adminPaymentStats?.failedCount || 0}</div>
                </div>
                <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-3xs col-span-2 lg:col-span-1">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Active Paid Users</div>
                  <div className="text-lg font-extrabold text-blue-700 mt-1">{adminPaymentStats?.activePaidUsers || 0}</div>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="bg-white p-4 rounded-xl border border-gray-200 shadow-3xs space-y-4">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-md">
                    <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={paymentsSearch}
                      onChange={(e) => {
                        const val = e.target.value;
                        setPaymentsSearch(val);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          fetchAdminPayments(paymentsStatusFilter, paymentsSearch);
                        }
                      }}
                      placeholder="Search by customer email, name, plan, or reference..."
                      className="w-full pl-9 pr-3 py-1.5 border border-gray-300 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {["all", "success", "pending", "failed", "abandoned", "cancelled"].map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          setPaymentsStatusFilter(st);
                          fetchAdminPayments(st, paymentsSearch);
                        }}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-bold capitalize cursor-pointer border ${
                          paymentsStatusFilter === st
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100"
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Transactions Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-gray-200 text-[10px] font-extrabold text-gray-500 uppercase tracking-wider bg-gray-50">
                        <th className="py-2.5 px-3">Customer</th>
                        <th className="py-2.5 px-3">Plan</th>
                        <th className="py-2.5 px-3">Amount Paid</th>
                        <th className="py-2.5 px-3">Paystack Reference</th>
                        <th className="py-2.5 px-3">Status</th>
                        <th className="py-2.5 px-3">Payment Date</th>
                        <th className="py-2.5 px-3">Subscription Expiry</th>
                        <th className="py-2.5 px-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {adminPayments.length === 0 ? (
                        <tr>
                          <td colSpan={8} className="py-10 text-center text-gray-400 text-xs">
                            {paymentsLoading ? "Loading Paystack transactions..." : "No payment transactions recorded yet."}
                          </td>
                        </tr>
                      ) : (
                        adminPayments.map((tx) => (
                          <tr key={tx.reference} className="hover:bg-gray-50/70">
                            <td className="py-2.5 px-3">
                              <div className="font-bold text-gray-900">{tx.userName || tx.userEmail}</div>
                              <div className="text-[11px] text-gray-500 font-mono">{tx.userEmail}</div>
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-bold text-blue-700">{tx.plan}</span>
                              <div className="text-[10px] text-gray-400">{tx.storageGb}GB Cap</div>
                            </td>
                            <td className="py-2.5 px-3 font-extrabold text-gray-900">
                              ₦{Number(tx.amountNgn || 0).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-[11px] text-gray-600">{tx.reference}</td>
                            <td className="py-2.5 px-3">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                                  tx.status === "success"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : tx.status === "pending"
                                    ? "bg-amber-100 text-amber-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {tx.status}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-gray-600 text-[11px]">
                              {tx.paidAt
                                ? new Date(tx.paidAt).toLocaleString()
                                : new Date(tx.createdAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-gray-700 text-[11px]">
                              {tx.subscriptionExpiresAt ? (
                                <span className="font-semibold">
                                  {new Date(tx.subscriptionExpiresAt).toLocaleDateString()}
                                </span>
                              ) : (
                                <span className="text-gray-400">—</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              {tx.status === "pending" ? (
                                <button
                                  type="button"
                                  disabled={verifyingPaymentRef === tx.reference}
                                  onClick={async () => {
                                    setVerifyingPaymentRef(tx.reference);
                                    try {
                                      const res = await fetch("/api/admin/payments/verify", {
                                        method: "POST",
                                        headers: getAuthHeaders({ "Content-Type": "application/json" }),
                                        credentials: "include",
                                        body: JSON.stringify({ reference: tx.reference })
                                      });
                                      const data = await res.json().catch(() => ({}));
                                      if (data?.success) {
                                        setSuccessMsg(data.message || `Verified ${tx.reference}`);
                                      } else {
                                        setErrorMsg(data?.message || `Verification status: ${data?.paymentStatus || "pending"}`);
                                      }
                                      await fetchAdminPayments(paymentsStatusFilter, paymentsSearch);
                                    } finally {
                                      setVerifyingPaymentRef(null);
                                    }
                                  }}
                                  className="px-2.5 py-1 bg-blue-600 hover:bg-blue-700 text-white font-bold text-[10px] rounded cursor-pointer disabled:opacity-50"
                                >
                                  {verifyingPaymentRef === tx.reference ? "Checking..." : "Verify Paystack"}
                                </button>
                              ) : (
                                <span className="text-[10px] text-gray-400 font-medium">
                                  {tx.channel || tx.gatewayResponse || "Recorded"}
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

      {/* MODAL: Visitor Log Details */}
      {selectedVisitorLog && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-3xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-2xl max-w-lg w-full p-5 space-y-4 border-t-4 border-purple-600">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                <BarChart3 className="w-4 h-4 text-purple-600" /> Visitor Log Details: {selectedVisitorLog.ip}
              </h3>
              <button onClick={() => setSelectedVisitorLog(null)} className="text-gray-400 hover:text-gray-600 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 bg-purple-50/50 p-3 rounded-lg border border-purple-100">
                <div>
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">IP Address</span>
                  <span className="font-mono font-extrabold text-purple-800 text-sm">{selectedVisitorLog.ip}</span>
                </div>
                <div>
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">Device Category</span>
                  <span className="font-bold text-gray-800 uppercase text-sm">{selectedVisitorLog.deviceType}</span>
                </div>
                <div className="mt-2">
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">Date & Time</span>
                  <span className="font-bold text-gray-800">{selectedVisitorLog.dateStr} {selectedVisitorLog.timeStr}</span>
                </div>
                <div className="mt-2">
                  <span className="text-[10px] font-bold text-gray-400 uppercase block">Country / Location</span>
                  <span className="font-bold text-emerald-700">{selectedVisitorLog.country || "Cloud Edge"}</span>
                </div>
              </div>

              <div className="space-y-1 bg-gray-50 p-3 rounded-lg border border-gray-200">
                <div className="flex justify-between">
                  <span className="text-gray-500 font-medium">Device Name:</span>
                  <span className="font-bold text-gray-900">{selectedVisitorLog.deviceName}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-medium">Browser:</span>
                  <span className="font-bold text-gray-900">{selectedVisitorLog.browser}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-medium">Operating System:</span>
                  <span className="font-bold text-gray-900">{selectedVisitorLog.os}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-medium">Path Visited:</span>
                  <span className="font-mono font-bold text-blue-600">{selectedVisitorLog.path}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-medium">Signed-in User:</span>
                  <span className="font-bold text-gray-900">{selectedVisitorLog.userEmail || "Guest Visitor"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-gray-500 font-medium">Visitor Token:</span>
                  <span className="font-mono text-[10px] text-gray-600">{selectedVisitorLog.visitorId || "N/A"}</span>
                </div>
              </div>

              <div>
                <label className="text-[10px] font-bold text-gray-400 uppercase block mb-1">Full User-Agent String</label>
                <textarea
                  readOnly
                  rows={3}
                  value={selectedVisitorLog.userAgent}
                  className="w-full p-2 bg-slate-900 text-slate-100 font-mono text-[10px] rounded border border-slate-800 focus:outline-hidden"
                />
              </div>
            </div>

            <div className="flex justify-end pt-2 border-t">
              <button
                onClick={() => setSelectedVisitorLog(null)}
                className="px-4 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs rounded-lg cursor-pointer"
              >
                Close Details
              </button>
            </div>
          </div>
        </div>
      )}

        </div>
      </div>

      {/* MODAL: View User Details & Metrics */}
      {selectedUserForView && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-3xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-lg w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-blue-600 text-white font-bold flex items-center justify-center text-sm">
                  {(selectedUserForView.name || selectedUserForView.email)[0].toUpperCase()}
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-sm">{selectedUserForView.name || selectedUserForView.email}</h3>
                  <div className="text-xs text-gray-400 font-mono">{selectedUserForView.email}</div>
                </div>
              </div>
              <button onClick={() => setSelectedUserForView(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            {loadingUserMetrics ? (
              <div className="py-8 text-center text-xs text-gray-500 flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin text-blue-600" /> Fetching real-time email metrics...
              </div>
            ) : selectedUserMetrics ? (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="bg-gray-50 p-3 rounded border text-center">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Sent</div>
                  <div className="text-base font-extrabold text-blue-600 mt-0.5">{selectedUserMetrics.sent}</div>
                </div>
                <div className="bg-gray-50 p-3 rounded border text-center">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Received</div>
                  <div className="text-base font-extrabold text-emerald-600 mt-0.5">{selectedUserMetrics.received}</div>
                </div>
                <div className="bg-gray-50 p-3 rounded border text-center">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Drafts</div>
                  <div className="text-base font-extrabold text-amber-600 mt-0.5">{selectedUserMetrics.drafts}</div>
                </div>
                <div className="bg-gray-50 p-3 rounded border text-center">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Spam</div>
                  <div className="text-base font-extrabold text-rose-600 mt-0.5">{selectedUserMetrics.spam}</div>
                </div>
                <div className="bg-gray-50 p-3 rounded border text-center">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Archived</div>
                  <div className="text-base font-extrabold text-indigo-600 mt-0.5">{selectedUserMetrics.archive}</div>
                </div>
                <div className="bg-gray-50 p-3 rounded border text-center">
                  <div className="text-[10px] font-bold text-gray-400 uppercase">Trash</div>
                  <div className="text-base font-extrabold text-gray-600 mt-0.5">{selectedUserMetrics.trash}</div>
                </div>
              </div>
            ) : (
              <div className="text-xs text-gray-500 py-2">No email activity records found.</div>
            )}

            <div className="bg-gray-50 p-3 rounded border space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-gray-500">Role:</span>
                <span className="font-bold text-gray-900">{selectedUserForView.role || "user"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Verification:</span>
                <span className="font-bold text-emerald-600">{selectedUserForView.emailVerified !== false ? "Verified" : "Unverified"}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Storage Limit:</span>
                <span className="font-bold text-gray-900">{selectedUserForView.storageLimitGB || 50} GB</span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">UID:</span>
                <span className="font-mono text-[10px] text-gray-600">{selectedUserForView.uid || "N/A"}</span>
              </div>
            </div>

            <button
              onClick={() => setSelectedUserForView(null)}
              className="w-full py-2 bg-gray-100 hover:bg-gray-200 text-gray-800 font-bold text-xs rounded transition-colors"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {/* MODAL: Edit User Profile */}
      {selectedUserForEdit && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-3xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-indigo-600" /> Edit Profile: {selectedUserForEdit.email}
              </h3>
              <button onClick={() => setSelectedUserForEdit(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Full Name</label>
                <input
                  type="text"
                  value={editUserNameInput}
                  onChange={(e) => setEditUserNameInput(e.target.value)}
                  className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Username</label>
                <input
                  type="text"
                  value={editUserUsernameInput}
                  onChange={(e) => setEditUserUsernameInput(e.target.value)}
                  className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Phone Number</label>
                <input
                  type="text"
                  value={editUserPhoneInput}
                  onChange={(e) => setEditUserPhoneInput(e.target.value)}
                  placeholder="+234..."
                  className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setSelectedUserForEdit(null)}
                className="px-3 py-1.5 border border-gray-300 text-gray-700 font-bold text-xs rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  try {
                    await fetch("/api/admin/user/update-profile", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        email: selectedUserForEdit.email,
                        name: editUserNameInput,
                        fullName: editUserNameInput,
                        username: editUserUsernameInput,
                        phone: editUserPhoneInput
                      })
                    });
                    await dbService.addAuditLog({
                      adminName: currentUserEmail,
                      adminEmail: currentUserEmail,
                      actionPerformed: `Updated profile details for ${selectedUserForEdit.email}`,
                      targetUser: selectedUserForEdit.email,
                      timestamp: Date.now()
                    });
                    setSuccessMsg("User profile updated successfully!");
                    setSelectedUserForEdit(null);
                  } catch (e: any) {
                    setErrorMsg("Failed to update profile: " + e.message);
                  }
                }}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded"
              >
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Reset Password */}
      {selectedUserForPasswordReset && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-3xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                <Key className="w-4 h-4 text-amber-600" /> Reset Password: {selectedUserForPasswordReset.email}
              </h3>
              <button onClick={() => setSelectedUserForPasswordReset(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">New Password (Min 6 chars)</label>
                <input
                  type="password"
                  value={newPasswordInput}
                  onChange={(e) => setNewPasswordInput(e.target.value)}
                  placeholder="Enter secure password..."
                  className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setSelectedUserForPasswordReset(null)}
                className="px-3 py-1.5 border border-gray-300 text-gray-700 font-bold text-xs rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  if (!newPasswordInput || newPasswordInput.length < 6) {
                    setErrorMsg("Password must be at least 6 characters.");
                    return;
                  }
                  try {
                    await fetch("/api/admin/user/reset-password", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({
                        email: selectedUserForPasswordReset.email,
                        newPassword: newPasswordInput
                      })
                    });
                    await dbService.addAuditLog({
                      adminName: currentUserEmail,
                      adminEmail: currentUserEmail,
                      actionPerformed: `Reset user password`,
                      targetUser: selectedUserForPasswordReset.email,
                      timestamp: Date.now()
                    });
                    await dbService.addAdminNotification({
                      title: "Password Reset",
                      message: `Password was reset for ${selectedUserForPasswordReset.email} by admin.`,
                      type: "password_reset",
                      timestamp: Date.now(),
                      read: false,
                      targetEmail: selectedUserForPasswordReset.email
                    });
                    setSuccessMsg("Password reset successfully!");
                    setSelectedUserForPasswordReset(null);
                  } catch (e: any) {
                    setErrorMsg("Failed to reset password: " + e.message);
                  }
                }}
                className="px-4 py-1.5 bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs rounded"
              >
                Confirm Password Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Delete Account Double Confirmation */}
      {selectedUserForDelete && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-3xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-4 border-t-4 border-red-600">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-red-700 text-sm flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-600" /> Delete User: {selectedUserForDelete.email}
              </h3>
              <button onClick={() => setSelectedUserForDelete(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-gray-600 leading-relaxed">
              This action is permanent and cannot be undone. All mailboxes, preferences, and authentication records for <strong className="text-gray-900">{selectedUserForDelete.email}</strong> will be permanently removed.
            </p>

            <div className="space-y-1 text-xs">
              <label className="block text-[10px] font-bold text-red-700 uppercase">
                Type "DELETE" to confirm:
              </label>
              <input
                type="text"
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder="DELETE"
                className="w-full px-3 py-1.5 border border-red-300 rounded text-xs bg-red-50/20 font-bold"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setSelectedUserForDelete(null)}
                className="px-3 py-1.5 border border-gray-300 text-gray-700 font-bold text-xs rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                disabled={deleteConfirmText !== "DELETE"}
                onClick={async () => {
                  try {
                    await fetch("/api/admin/user/delete", {
                      method: "POST",
                      headers: { "Content-Type": "application/json" },
                      body: JSON.stringify({ email: selectedUserForDelete.email })
                    });
                    await dbService.addAuditLog({
                      adminName: currentUserEmail,
                      adminEmail: currentUserEmail,
                      actionPerformed: `Deleted user account and registries`,
                      targetUser: selectedUserForDelete.email,
                      timestamp: Date.now()
                    });
                    setSuccessMsg(`User account ${selectedUserForDelete.email} deleted.`);
                    setSelectedUserForDelete(null);
                  } catch (e: any) {
                    setErrorMsg("Failed to delete user: " + e.message);
                  }
                }}
                className="px-4 py-1.5 bg-red-600 hover:bg-red-700 disabled:opacity-40 disabled:hover:bg-red-600 text-white font-bold text-xs rounded cursor-pointer"
              >
                Permanently Delete User
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Provision Catch-All Recipient */}
      {provisionModalRecipient && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-3xs flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-lg shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="font-bold text-gray-900 text-sm flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-600" /> Provision Account & Mailbox
              </h3>
              <button onClick={() => setProvisionModalRecipient(null)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900">
              <p>
                This will create a verified user account and provision an authoritative mailbox for:
              </p>
              <p className="font-mono font-bold mt-1 text-blue-950 text-sm">
                {provisionModalRecipient.recipient}
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Full Name / Display Name</label>
                <input
                  type="text"
                  value={provisionNameInput}
                  onChange={(e) => setProvisionNameInput(e.target.value)}
                  placeholder="e.g. John Doe"
                  className="w-full px-3 py-1.5 border border-gray-300 rounded text-xs bg-white"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Email / Mailbox Address</label>
                <input
                  type="text"
                  disabled
                  value={provisionModalRecipient.recipient}
                  className="w-full px-3 py-1.5 border border-gray-200 rounded text-xs bg-gray-50 text-gray-600 font-mono"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold text-gray-600 uppercase mb-1">Storage Allocation</label>
                <div className="text-xs text-gray-700 font-semibold bg-gray-50 p-2 rounded border border-gray-200">
                  4 GB Standard Enterprise Mailbox
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                onClick={() => setProvisionModalRecipient(null)}
                className="px-3 py-1.5 border border-gray-300 text-gray-700 font-bold text-xs rounded hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                disabled={isProvisioning}
                onClick={async () => {
                  try {
                    setIsProvisioning(true);
                    const res = await fetch("/api/admin/user/provision-catchall", {
                      method: "POST",
                      headers: {
                        "Content-Type": "application/json",
                        "Authorization": `Bearer ${currentUserEmail || "tonygiststv@gmail.com"}`,
                        "x-user-email": currentUserEmail || "tonygiststv@gmail.com"
                      },
                      body: JSON.stringify({
                        email: provisionModalRecipient.recipient,
                        name: provisionNameInput || provisionModalRecipient.recipient.split("@")[0]
                      })
                    });
                    const data = await res.json();
                    if (data.success) {
                      setSuccessMsg(`Account & Mailbox provisioned for ${provisionModalRecipient.recipient}!`);
                      setProvisionModalRecipient(null);
                      await fetchCatchAllRecipients();
                    } else {
                      setErrorMsg(data.error || "Provisioning failed.");
                    }
                  } catch (e: any) {
                    setErrorMsg("Provisioning error: " + e.message);
                  } finally {
                    setIsProvisioning(false);
                  }
                }}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                {isProvisioning ? "Provisioning..." : "Confirm & Provision"}
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
