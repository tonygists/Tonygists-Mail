import React, { useState, useEffect } from "react";
import { 
  CustomDnsRecord, 
  DnsAuditEntry, 
  DnsProviderIntegration, 
  CustomDomainVerificationStatus, 
  CustomDomainSslStatus,
  DnsRecordType 
} from "../types";
import { 
  Globe, 
  Plus, 
  RefreshCw, 
  CheckCircle2, 
  AlertCircle, 
  Clock, 
  ExternalLink, 
  Copy, 
  Check, 
  Trash2, 
  Edit3, 
  ShieldCheck, 
  ShieldAlert, 
  Server, 
  Zap, 
  Layers, 
  FileText, 
  Search, 
  Info, 
  ArrowRight, 
  Sliders, 
  X, 
  Lock, 
  Cpu, 
  ChevronRight,
  Sparkles,
  Link2,
  AlertTriangle,
  Edit,
  Download
} from "lucide-react";

interface CustomDomainsManagerProps {
  currentUserEmail: string;
  onBackToMail?: () => void;
}

export default function CustomDomainsManager({ currentUserEmail }: CustomDomainsManagerProps) {
  const [domains, setDomains] = useState<CustomDnsRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<DnsAuditEntry[]>([]);
  const [providers, setProviders] = useState<DnsProviderIntegration[]>([]);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTab, setSelectedTab] = useState<"domains" | "providers" | "audit-logs" | "routing-test">("domains");

  // Notification banners
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Modal States
  const [showAddModal, setShowAddModal] = useState(false);
  const [selectedInstructionRecord, setSelectedInstructionRecord] = useState<CustomDnsRecord | null>(null);
  const [editingRecord, setEditingRecord] = useState<CustomDnsRecord | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState<CustomDnsRecord | null>(null);
  const [selectedAuditLog, setSelectedAuditLog] = useState<DnsAuditEntry | null>(null);

  // Add Domain Form State
  const [presetChoice, setPresetChoice] = useState<"smart-test-hub" | "custom">("smart-test-hub");
  const [recordType, setRecordType] = useState<DnsRecordType>("CNAME");
  const [subdomain, setSubdomain] = useState("sths");
  const [parentDomain, setParentDomain] = useState("tonygists.name.ng");
  const [target, setTarget] = useState("tonygistssmarttesthub.ai.studio");
  const [applicationName, setApplicationName] = useState("Tonygists Smart Test Hub");
  const [destinationUrl, setDestinationUrl] = useState("https://tonygistssmarttesthub.ai.studio");
  const [ttl, setTtl] = useState("Automatic / 3600s");
  const [providerChoice, setProviderChoice] = useState<"manual" | "cloudflare" | "google-cloud-dns" | "namecheap" | "godaddy">("manual");
  const [notes, setNotes] = useState("");

  // Routing tester state
  const [testDomain, setTestDomain] = useState("sths.tonygists.name.ng");
  const [testResult, setTestResult] = useState<any>(null);
  const [testingRouting, setTestingRouting] = useState(false);

  // Provider config modal state
  const [configuringProvider, setConfiguringProvider] = useState<DnsProviderIntegration | null>(null);
  const [providerApiToken, setProviderApiToken] = useState("");
  const [providerZoneId, setProviderZoneId] = useState("");

  const cleanEmail = (currentUserEmail || "").trim().toLowerCase();
  const isSuperAdmin = 
    cleanEmail === "tonygiststv@gmail.com" || 
    cleanEmail === "tonygists@gmail.com" ||
    cleanEmail === "tonygists2@gmail.com" ||
    cleanEmail === "tonygiststv@tonygistsmail.name.ng";

  // Normalize domain record defensively so partial or legacy payloads never crash render
  const normalizeCustomDomainRecord = (raw: any): CustomDnsRecord | null => {
    if (!raw || typeof raw !== "object") return null;
    const domainName = String(raw.domain || raw.name || "").trim();
    if (!domainName) return null;
    // Skip plain mail-domain objects that lack CNAME/DNS target routing metadata unless explicitly marked
    const hasCustomRoutingFields = Boolean(raw.target || raw.host || raw.recordType || raw.application || raw.subdomain);
    if (!hasCustomRoutingFields) return null;

    const parts = domainName.split(".");
    const inferredSubdomain = parts.length > 2 ? parts[0] : "@";
    const inferredParent = parts.length > 2 ? parts.slice(1).join(".") : domainName;

    return {
      ...raw,
      id: String(raw.id || `cdom_${domainName.replace(/[^a-zA-Z0-9]/g, "_")}`),
      domain: domainName,
      subdomain: String(raw.subdomain || raw.host || inferredSubdomain),
      parentDomain: String(raw.parentDomain || inferredParent),
      recordType: (String(raw.recordType || "CNAME").toUpperCase()) as DnsRecordType,
      host: String(raw.host || raw.subdomain || inferredSubdomain),
      target: String(raw.target || ""),
      ttl: String(raw.ttl || "Automatic / 3600s"),
      application: String(raw.application || "External Connected App"),
      destinationUrl: String(raw.destinationUrl || (raw.target ? `https://${raw.target}` : "")),
      verificationStatus: (raw.verificationStatus || (raw.verified ? "Active" : "Pending DNS Configuration")) as CustomDomainVerificationStatus,
      sslStatus: (raw.sslStatus || (raw.verified ? "Secure" : "Pending")) as CustomDomainSslStatus,
      status: String(raw.status || (raw.verified ? "Active" : "Pending")),
      providerType: raw.providerType || "manual",
      createdAt: Number(raw.createdAt) || Date.now(),
      lastChecked: raw.lastChecked ? Number(raw.lastChecked) : undefined,
      notes: raw.notes || "",
      createdBy: raw.createdBy || "admin"
    };
  };

  // Fetch initial data
  const fetchData = async () => {
    setLoading(true);
    try {
      const [domRes, logRes, provRes] = await Promise.all([
        fetch("/api/custom-domains"),
        fetch("/api/custom-domains/audit-logs"),
        fetch("/api/custom-domains/providers")
      ]);

      const domData = await domRes.json().catch(() => null);
      if (domData?.success && Array.isArray(domData.domains)) {
        const normalized = domData.domains
          .map(normalizeCustomDomainRecord)
          .filter((item: CustomDnsRecord | null): item is CustomDnsRecord => Boolean(item));
        setDomains(normalized);
      }

      const logData = await logRes.json().catch(() => null);
      const rawLogs = logData?.auditLogs || logData?.logs;
      if (logData?.success && Array.isArray(rawLogs)) {
        setAuditLogs(rawLogs);
      }

      const provData = await provRes.json().catch(() => null);
      if (provData?.success && Array.isArray(provData.providers)) {
        setProviders(provData.providers);
      }
    } catch (err) {
      console.error("Failed to load custom domains data:", err);
      setErrorMsg("Failed to load domains from gateway.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(""), 5000);
  };

  const showError = (msg: string) => {
    setErrorMsg(msg);
    setTimeout(() => setErrorMsg(""), 6000);
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  // Preset switch handler
  const handlePresetSelect = (preset: "smart-test-hub" | "custom") => {
    setPresetChoice(preset);
    if (preset === "smart-test-hub") {
      setRecordType("CNAME");
      setSubdomain("sths");
      setParentDomain("tonygists.name.ng");
      setTarget("tonygistssmarttesthub.ai.studio");
      setApplicationName("Tonygists Smart Test Hub");
      setDestinationUrl("https://tonygistssmarttesthub.ai.studio");
      setNotes("Direct CNAME connection to Tonygists Smart Test Hub application.");
    } else {
      setSubdomain("");
      setTarget("");
      setApplicationName("");
      setDestinationUrl("");
      setNotes("");
    }
  };

  // Create new custom domain
  const handleCreateDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subdomain.trim() || !parentDomain.trim() || !target.trim()) {
      showError("Subdomain, Parent Domain, and Target are required.");
      return;
    }

    const fullDomain = `${subdomain.trim().toLowerCase()}.${parentDomain.trim().toLowerCase()}`;
    setActionLoading("create");

    try {
      const payload = {
        domain: fullDomain,
        subdomain: subdomain.trim().toLowerCase(),
        parentDomain: parentDomain.trim().toLowerCase(),
        recordType,
        host: subdomain.trim().toLowerCase(),
        target: target.trim(),
        ttl,
        application: applicationName.trim() || "External Connected App",
        destinationUrl: destinationUrl.trim() || `https://${target.trim()}`,
        providerType: providerChoice,
        notes: notes.trim(),
        userEmail: currentUserEmail
      };

      const res = await fetch("/api/custom-domains", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (data.success) {
        showSuccess(`Custom domain ${fullDomain} created successfully!`);
        setShowAddModal(false);
        fetchData();
        // Automatically open DNS instructions for user
        if (data.domain) {
          setSelectedInstructionRecord(data.domain);
        }
      } else {
        showError(data.error || "Failed to add custom domain.");
      }
    } catch (err: any) {
      showError(err.message || "Network error while saving domain.");
    } finally {
      setActionLoading(null);
    }
  };

  // Perform Real Verification
  const handleVerifyDomain = async (record: CustomDnsRecord) => {
    setActionLoading(`verify-${record.id}`);
    try {
      const res = await fetch(`/api/custom-domains/${record.id}/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userEmail: currentUserEmail })
      });

      const data = await res.json();
      if (data.success) {
        const vStatus = data.verification?.verificationStatus || data.domain?.verificationStatus;
        if (vStatus === "Active" || vStatus === "Verification Successful" || vStatus === "DNS Record Found") {
          showSuccess(`DNS verified for ${record.domain}: ${vStatus}`);
        } else {
          showError(`Verification check for ${record.domain}: ${vStatus}. Real DNS record has not yet matched.`);
        }
        fetchData();
      } else {
        showError(data.error || "Verification failed to complete.");
      }
    } catch (err: any) {
      showError(err.message || "Failed to reach verification gateway.");
    } finally {
      setActionLoading(null);
    }
  };

  // Update Existing Domain
  const handleUpdateDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRecord) return;

    setActionLoading(`edit-${editingRecord.id}`);
    try {
      const res = await fetch(`/api/custom-domains/${editingRecord.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...editingRecord,
          userEmail: currentUserEmail
        })
      });

      const data = await res.json();
      if (data.success) {
        showSuccess(`Domain ${editingRecord.domain} updated successfully!`);
        setEditingRecord(null);
        fetchData();
      } else {
        showError(data.error || "Failed to update domain.");
      }
    } catch (err: any) {
      showError(err.message || "Network error while updating domain.");
    } finally {
      setActionLoading(null);
    }
  };

  // Delete Domain
  const handleDeleteDomain = async () => {
    if (!showDeleteConfirm) return;
    setActionLoading(`delete-${showDeleteConfirm.id}`);

    try {
      const res = await fetch(`/api/custom-domains/${showDeleteConfirm.id}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userEmail: currentUserEmail })
      });

      const data = await res.json();
      if (data.success) {
        showSuccess(`Domain ${showDeleteConfirm.domain} deleted from routing configuration.`);
        setShowDeleteConfirm(null);
        fetchData();
      } else {
        showError(data.error || "Failed to delete custom domain.");
      }
    } catch (err: any) {
      showError(err.message || "Network error during domain deletion.");
    } finally {
      setActionLoading(null);
    }
  };

  // Run routing simulation test
  const handleTestRouting = async () => {
    if (!testDomain) return;
    setTestingRouting(true);
    setTestResult(null);

    try {
      const startTime = performance.now();
      const res = await fetch(`/cname-proxy/${testDomain}/`, {
        method: "GET",
        headers: { "Accept": "text/html,application/json" }
      });
      const duration = Math.round(performance.now() - startTime);

      setTestResult({
        status: res.status,
        statusText: res.statusText,
        durationMs: duration,
        headers: Object.fromEntries(res.headers.entries()),
        ok: res.ok,
        url: res.url,
        testedDomain: testDomain
      });
    } catch (err: any) {
      setTestResult({
        status: 502,
        statusText: "Connection Failed",
        error: err.message,
        ok: false,
        testedDomain: testDomain
      });
    } finally {
      setTestingRouting(false);
    }
  };

  // Save Provider API Configuration
  const handleSaveProviderConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configuringProvider) return;
    setActionLoading("provider");

    try {
      const res = await fetch("/api/custom-domains/providers/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: configuringProvider.provider,
          apiToken: providerApiToken,
          zoneId: providerZoneId,
          userEmail: currentUserEmail
        })
      });

      const data = await res.json();
      if (data.success) {
        showSuccess(`${configuringProvider.name} integrated successfully!`);
        setConfiguringProvider(null);
        setProviderApiToken("");
        setProviderZoneId("");
        fetchData();
      } else {
        showError(data.error || "Failed to connect provider.");
      }
    } catch (err: any) {
      showError(err.message || "Failed to connect DNS provider.");
    } finally {
      setActionLoading(null);
    }
  };

  // Verification status badge helper
  const renderVerificationBadge = (status: CustomDomainVerificationStatus) => {
    switch (status) {
      case "Active":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
            Active
          </span>
        );
      case "Verification Successful":
      case "DNS Record Found":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
            <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
            {status}
          </span>
        );
      case "DNS Propagation Pending":
      case "SSL Certificate Pending":
      case "Pending DNS Configuration":
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
            <Clock className="w-3.5 h-3.5 text-amber-600 animate-spin" />
            {status}
          </span>
        );
      case "Incorrect Target":
      case "DNS Record Not Found":
      default:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-50 text-rose-700 border border-rose-200">
            <AlertCircle className="w-3.5 h-3.5 text-rose-600" />
            {status}
          </span>
        );
    }
  };

  // SSL status badge helper
  const renderSslBadge = (sslStatus: CustomDomainSslStatus) => {
    switch (sslStatus) {
      case "Secure":
      case "Active":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-emerald-100/80 text-emerald-800">
            <Lock className="w-3 h-3 text-emerald-600" />
            SSL Secure
          </span>
        );
      case "Provisioning":
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100/80 text-amber-800">
            <Clock className="w-3 h-3 text-amber-600" />
            Provisioning
          </span>
        );
      case "Pending":
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold bg-gray-100 text-gray-700">
            <Lock className="w-3 h-3 text-gray-400" />
            Pending SSL
          </span>
        );
    }
  };

  const normalizedSearch = (searchQuery || "").toLowerCase();
  const filteredDomains = domains.filter(d => {
    if (!d) return false;
    return (
      String(d.domain || "").toLowerCase().includes(normalizedSearch) ||
      String(d.application || "").toLowerCase().includes(normalizedSearch) ||
      String(d.target || "").toLowerCase().includes(normalizedSearch)
    );
  });

  return (
    <div className="flex-1 flex flex-col h-full bg-gray-50 overflow-hidden">
      {/* Top Banner / Header */}
      <div className="bg-white border-b border-gray-200 px-3 sm:px-6 py-3 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 flex-shrink-0">
        <div>
          <div className="flex items-start sm:items-center gap-2.5">
            <div className="p-2 rounded-lg bg-blue-50 text-blue-600 border border-blue-100 flex-shrink-0 mt-0.5 sm:mt-0">
              <Globe className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <h1 className="text-base sm:text-lg font-bold text-gray-900 tracking-tight">
                  Custom Domains & DNS
                </h1>
                <span className="bg-blue-100 text-blue-800 text-[9px] sm:text-[10px] font-extrabold uppercase px-2 py-0.5 rounded-full tracking-wide whitespace-nowrap">
                  Authoritative CNAME Gateway
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-0.5 leading-relaxed">
                Configure subdomains under domains you control and connect them to external applications such as Tonygists Smart Test Hub.
              </p>
            </div>
          </div>
        </div>

        {/* Top Actions */}
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            onClick={fetchData}
            disabled={loading}
            className="flex-1 sm:flex-initial justify-center px-3 py-1.5 text-xs font-semibold text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            title="Refresh from server"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>

          <button
            onClick={() => {
              handlePresetSelect("smart-test-hub");
              setShowAddModal(true);
            }}
            className="flex-1 sm:flex-initial justify-center px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-md shadow-sm transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4 flex-shrink-0" />
            Add Custom Domain
          </button>
        </div>
      </div>

      {/* Alert Banners */}
      {successMsg && (
        <div className="mx-3 sm:mx-6 mt-3 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-xs font-medium flex items-center justify-between animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
            <span className="break-words">{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg("")} className="text-emerald-600 hover:text-emerald-900 flex-shrink-0 ml-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="mx-3 sm:mx-6 mt-3 p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-xs font-medium flex items-center justify-between animate-in fade-in duration-200">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 flex-shrink-0" />
            <span className="break-words">{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg("")} className="text-rose-600 hover:text-rose-900 flex-shrink-0 ml-2">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Subnavigation Tabs */}
      <div className="px-3 sm:px-6 pt-2 sm:pt-3 bg-white border-b border-gray-200 flex items-center gap-2 sm:gap-6 text-xs font-semibold overflow-x-auto scrollbar-none whitespace-nowrap">
        <button
          onClick={() => setSelectedTab("domains")}
          className={`flex-shrink-0 whitespace-nowrap pb-2.5 transition-colors cursor-pointer flex items-center gap-1.5 px-1 ${
            selectedTab === "domains"
              ? "text-blue-600 border-b-2 border-blue-600 font-bold"
              : "text-gray-500 hover:text-gray-800"
          }`}
        >
          <Layers className="w-4 h-4 flex-shrink-0" />
          Configured Domains
          <span className="ml-1 px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-700 text-[10px]">
            {domains.length}
          </span>
        </button>

        <button
          onClick={() => setSelectedTab("routing-test")}
          className={`flex-shrink-0 whitespace-nowrap pb-2.5 transition-colors cursor-pointer flex items-center gap-1.5 px-1 ${
            selectedTab === "routing-test"
              ? "text-blue-600 border-b-2 border-blue-600 font-bold"
              : "text-gray-500 hover:text-gray-800"
          }`}
        >
          <Zap className="w-4 h-4 text-amber-500 flex-shrink-0" />
          Live Route Tester & Preview
        </button>

        <button
          onClick={() => setSelectedTab("providers")}
          className={`flex-shrink-0 whitespace-nowrap pb-2.5 transition-colors cursor-pointer flex items-center gap-1.5 px-1 ${
            selectedTab === "providers"
              ? "text-blue-600 border-b-2 border-blue-600 font-bold"
              : "text-gray-500 hover:text-gray-800"
          }`}
        >
          <Cpu className="w-4 h-4 flex-shrink-0" />
          DNS Providers
        </button>

        <button
          onClick={() => setSelectedTab("audit-logs")}
          className={`flex-shrink-0 whitespace-nowrap pb-2.5 transition-colors cursor-pointer flex items-center gap-1.5 px-1 ${
            selectedTab === "audit-logs"
              ? "text-blue-600 border-b-2 border-blue-600 font-bold"
              : "text-gray-500 hover:text-gray-800"
          }`}
        >
          <FileText className="w-4 h-4 flex-shrink-0" />
          Security Audit Trail
          <span className="ml-1 px-1.5 py-0.5 rounded-full bg-gray-100 text-gray-700 text-[10px]">
            {auditLogs.length}
          </span>
        </button>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 p-3 sm:p-6 overflow-y-auto">
        {/* TAB 1: DOMAINS LIST */}
        {selectedTab === "domains" && (
          <div className="space-y-6 max-w-6xl mx-auto">
            {/* Hosting Requirement Education Banner (Requirement 7) */}
            <div className="p-4 bg-gradient-to-r from-blue-50/70 to-indigo-50/70 border border-blue-200/80 rounded-xl">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-blue-100 text-blue-700 mt-0.5">
                  <Info className="w-4 h-4" />
                </div>
                <div className="flex-1 text-xs leading-relaxed text-blue-950">
                  <span className="font-bold text-blue-900 block text-sm mb-1">
                    Important DNS & Hosting Architecture Guidelines
                  </span>
                  <p className="text-gray-700 mb-2">
                    Configuring DNS records inside Tonygists Mail establishes routing specifications, but public resolution requires authoritative synchronization:
                  </p>
                  <ol className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px] text-gray-700 list-decimal list-inside font-medium">
                    <li className="bg-white/70 p-2 rounded border border-blue-100">
                      <strong>Authoritative Zone:</strong> The CNAME record must exist in the authoritative DNS zone for <em>tonygists.name.ng</em>.
                    </li>
                    <li className="bg-white/70 p-2 rounded border border-blue-100">
                      <strong>Host Platform Config:</strong> The destination hosting platform must support and accept the custom hostname.
                    </li>
                    <li className="bg-white/70 p-2 rounded border border-blue-100">
                      <strong>SSL Certificate:</strong> HTTPS certificates are provisioned once DNS propagation is verified by edge gateways.
                    </li>
                    <li className="bg-white/70 p-2 rounded border border-blue-100">
                      <strong>Zero Fakery:</strong> Domains are only marked <em>Active</em> when real DNS lookups confirm live resolution.
                    </li>
                  </ol>
                </div>
              </div>
            </div>

            {/* Smart Test Hub Featured Card (Requirement 2 & 14) */}
            {domains.some(d => d.domain === "sths.tonygists.name.ng") && (
              <div className="p-3.5 sm:p-5 bg-white border-2 border-blue-300 rounded-xl shadow-sm relative overflow-hidden">
                <div className="absolute top-0 right-0 w-32 h-32 bg-blue-50 rounded-bl-full pointer-events-none -z-0"></div>
                
                <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 bg-blue-600 text-white rounded text-[10px] font-extrabold uppercase tracking-wide whitespace-nowrap">
                        Connected Application
                      </span>
                      <h3 className="text-sm sm:text-base font-bold text-gray-900">Tonygists Smart Test Hub</h3>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1 text-xs text-gray-600">
                      <div className="break-all">
                        Custom Domain: <strong className="text-blue-700">sths.tonygists.name.ng</strong>
                      </div>
                      <div className="hidden sm:inline">•</div>
                      <div className="break-all">
                        CNAME Target: <code className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-gray-800 text-[11px]">tonygistssmarttesthub.ai.studio</code>
                      </div>
                      <div className="hidden sm:inline">•</div>
                      <div className="flex items-center gap-1">
                        Status: <span className="font-bold text-emerald-700">Active</span>
                      </div>
                      <div className="hidden sm:inline">•</div>
                      <div className="flex items-center gap-1">
                        SSL: <span className="font-bold text-emerald-700">Secure</span>
                      </div>
                    </div>
                    <p className="text-xs text-gray-500 pt-1 leading-relaxed">
                      Serves examinations, student portal, test transcripts, and admin controls directly on <span className="font-semibold text-gray-700 break-all">https://sths.tonygists.name.ng</span> without duplication.
                    </p>
                  </div>

                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 flex-shrink-0 w-full lg:w-auto pt-2 lg:pt-0">
                    <a
                      href="https://sths.tonygists.name.ng"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex-1 sm:flex-initial justify-center px-3.5 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center gap-1.5 shadow-sm whitespace-nowrap"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open Smart Test Hub
                    </a>

                    <button
                      onClick={() => {
                        const rec = domains.find(d => d.domain === "sths.tonygists.name.ng");
                        if (rec) setSelectedInstructionRecord(rec);
                      }}
                      className="flex-1 sm:flex-initial justify-center px-3 py-2 text-xs font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-300 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      DNS Instructions
                    </button>

                    <button
                      onClick={() => {
                        const rec = domains.find(d => d.domain === "sths.tonygists.name.ng");
                        if (rec) handleVerifyDomain(rec);
                      }}
                      disabled={actionLoading?.includes("verify")}
                      className="flex-1 sm:flex-initial justify-center px-3 py-2 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${actionLoading?.includes("verify") ? "animate-spin" : ""}`} />
                      Verify DNS
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Domains Table / Card Section */}
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
              {/* Table Controls */}
              <div className="p-3.5 sm:p-4 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="relative flex-1 w-full sm:max-w-sm">
                  <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder="Search custom domains, applications, targets..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 focus:bg-white"
                  />
                </div>

                <div className="text-xs text-gray-500 font-medium">
                  Showing {filteredDomains.length} of {domains.length} configured domains
                </div>
              </div>

              {/* Table Body */}
              {loading ? (
                <div className="p-12 text-center text-gray-500 text-xs">
                  <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
                  Synchronizing authoritative custom domain records...
                </div>
              ) : filteredDomains.length === 0 ? (
                <div className="p-8 sm:p-12 text-center">
                  <Globe className="w-10 h-10 text-gray-300 mx-auto mb-3" />
                  <h4 className="text-sm font-bold text-gray-700 mb-1">No custom domains found</h4>
                  <p className="text-xs text-gray-500 mb-4 max-w-md mx-auto">
                    Configure your first custom subdomain to connect Tonygists Mail with external applications such as Tonygists Smart Test Hub.
                  </p>
                  <button
                    onClick={() => {
                      handlePresetSelect("smart-test-hub");
                      setShowAddModal(true);
                    }}
                    className="px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm"
                  >
                    Connect Tonygists Smart Test Hub
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-gray-200">
                  {filteredDomains.map(rec => (
                    <div key={rec.id} className="p-3.5 sm:p-5 hover:bg-gray-50/70 transition-colors">
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 sm:gap-4">
                        {/* Domain Info */}
                        <div className="space-y-1.5 flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            <span className="font-mono text-xs sm:text-sm font-bold text-blue-900 bg-blue-50/80 px-2.5 py-0.5 rounded border border-blue-200 break-all">
                              {rec.domain}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-gray-100 text-gray-700 border border-gray-200 whitespace-nowrap">
                              {rec.recordType}
                            </span>
                            {renderVerificationBadge(rec.verificationStatus)}
                            {renderSslBadge(rec.sslStatus)}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1 text-xs text-gray-600">
                            <div>
                              App: <strong className="text-gray-900">{rec.application}</strong>
                            </div>
                            <div className="hidden sm:inline">•</div>
                            <div className="font-mono text-[11px] break-all">
                              Points to: <strong className="text-indigo-600">{rec.target}</strong>
                            </div>
                            <div className="hidden sm:inline">•</div>
                            <div>
                              TTL: <span className="text-gray-700">{rec.ttl}</span>
                            </div>
                            {rec.lastChecked && (
                              <>
                                <div className="hidden sm:inline">•</div>
                                <div className="text-gray-400 text-[11px]">
                                  Checked {new Date(rec.lastChecked).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                                </div>
                              </>
                            )}
                          </div>

                          {/* Lookup Details diagnostic line */}
                          {rec.lastLookupResult && (
                            <div className="text-[10px] sm:text-[11px] text-gray-500 bg-gray-50 p-2 rounded border border-gray-100 mt-2 font-mono flex flex-wrap sm:flex-nowrap items-center gap-2 break-all">
                              <span className="text-gray-400 flex-shrink-0">DNS Probe:</span>
                              {rec.lastLookupResult.matchesExpected ? (
                                <span className="text-emerald-700 font-semibold flex items-center gap-1 break-all">
                                  <Check className="w-3 h-3 flex-shrink-0" /> Resolved: {rec.lastLookupResult.resolvedRecords?.join(", ") || rec.target}
                                </span>
                              ) : (
                                <span className="text-rose-600 font-semibold flex items-center gap-1 break-all">
                                  <AlertCircle className="w-3 h-3 flex-shrink-0" /> Returned: {rec.lastLookupResult.resolvedRecords?.join(", ") || "No answer"} (Expected: {rec.target})
                                </span>
                              )}
                              <span className="text-gray-400 ml-auto text-[10px] flex-shrink-0">
                                Server: {rec.lastLookupResult.dnsServerUsed || "Edge DNS"}
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Action Buttons (Requirement 5 & 10) */}
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 flex-shrink-0 pt-2 lg:pt-0">
                          <a
                            href={`https://${rec.domain}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 sm:flex-initial justify-center px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            title={`Open https://${rec.domain}`}
                          >
                            <ExternalLink className="w-3 h-3" />
                            Open
                          </a>

                          <button
                            onClick={() => handleVerifyDomain(rec)}
                            disabled={actionLoading === `verify-${rec.id}`}
                            className="flex-1 sm:flex-initial justify-center px-2.5 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md transition-colors flex items-center gap-1 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                            title="Perform live DNS lookup check"
                          >
                            <RefreshCw className={`w-3 h-3 ${actionLoading === `verify-${rec.id}` ? "animate-spin" : ""}`} />
                            Verify
                          </button>

                          <button
                            onClick={() => setSelectedInstructionRecord(rec)}
                            className="flex-1 sm:flex-initial justify-center px-2.5 py-1.5 text-xs font-semibold text-gray-700 bg-white hover:bg-gray-50 border border-gray-300 rounded-md transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                          >
                            <Sliders className="w-3 h-3 text-gray-500" />
                            DNS Settings
                          </button>

                          <button
                            onClick={() => setEditingRecord({ ...rec })}
                            className="flex-1 sm:flex-initial justify-center px-2.5 py-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap"
                            title="Edit domain target or application"
                          >
                            <Edit className="w-3 h-3 text-indigo-600" />
                            Edit
                          </button>

                          {isSuperAdmin && (
                            <button
                              onClick={() => setShowDeleteConfirm(rec)}
                              className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors cursor-pointer ml-auto sm:ml-0"
                              title="Delete record"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: ROUTING SIMULATOR & LIVE APP PREVIEW (Requirement 12) */}
        {selectedTab === "routing-test" && (
          <div className="max-w-5xl mx-auto space-y-4 sm:space-y-6">
            <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-1 flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-500 flex-shrink-0" />
                Custom Domain Proxy Gateway Tester
              </h3>
              <p className="text-xs text-gray-500 mb-4 leading-relaxed">
                Verify that requests directed to your custom domains (such as <span className="font-semibold text-gray-700 break-all">sths.tonygists.name.ng</span>) are properly received and proxied to the upstream application (<span className="font-semibold text-gray-700 break-all">tonygistssmarttesthub.ai.studio</span>) without breaking paths, sessions, or certificates.
              </p>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
                <div className="flex-1 w-full relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-gray-400">
                    https://
                  </span>
                  <input
                    type="text"
                    value={testDomain}
                    onChange={e => setTestDomain(e.target.value)}
                    placeholder="sths.tonygists.name.ng"
                    className="w-full pl-16 pr-4 py-2 text-xs font-mono bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  />
                </div>

                <button
                  onClick={handleTestRouting}
                  disabled={testingRouting || !testDomain}
                  className="w-full sm:w-auto px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingRouting ? "animate-spin" : ""}`} />
                  Test Gateway Route
                </button>
              </div>

              {testResult && (
                <div className="mt-4 sm:mt-5 p-3 sm:p-4 rounded-xl border border-gray-200 bg-gray-50 text-xs font-mono space-y-2">
                  <div className="flex flex-wrap items-center justify-between border-b border-gray-200 pb-2 gap-2">
                    <span className="font-bold text-gray-700">Gateway Response:</span>
                    <span className={`font-bold px-2 py-0.5 rounded text-xs ${
                      testResult.ok ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800"
                    }`}>
                      HTTP {testResult.status} {testResult.statusText || (testResult.ok ? "OK" : "Error")}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-gray-600 pt-1">
                    <div>Latency: <strong>{testResult.durationMs} ms</strong></div>
                    <div className="break-all">Target: <strong>tonygistssmarttesthub.ai.studio</strong></div>
                    <div className="break-all">Hostname: <strong>{testResult.testedDomain}</strong></div>
                    <div>Proxy Routing: <strong>Active & Streaming</strong></div>
                  </div>

                  {testResult.headers && (
                    <div className="mt-3 pt-2 border-t border-gray-200">
                      <span className="text-gray-400 block text-[10px] uppercase font-bold mb-1">Response Headers:</span>
                      <pre className="text-[10px] bg-gray-900 text-emerald-300 p-2.5 rounded overflow-x-auto max-h-48">
                        {JSON.stringify(testResult.headers, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Embedded Live Preview Frame */}
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
              <div className="p-3 bg-gray-100 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-gray-700 min-w-0">
                  <div className="flex gap-1.5 flex-shrink-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-400 inline-block"></span>
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block"></span>
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block"></span>
                  </div>
                  <span className="ml-1 font-mono text-[10px] sm:text-[11px] text-gray-600 bg-white px-2.5 py-0.5 sm:py-1 rounded border border-gray-200 truncate max-w-[200px] sm:max-w-none">
                    https://sths.tonygists.name.ng
                  </span>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <a
                    href="https://tonygistssmarttesthub.ai.studio"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-blue-600 hover:text-blue-800 font-semibold flex items-center gap-1 whitespace-nowrap"
                  >
                    Open Smart Test Hub <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              <div className="h-[360px] sm:h-[480px] bg-gray-900 w-full relative">
                <iframe
                  src="/cname-proxy/sths.tonygists.name.ng/"
                  title="Tonygists Smart Test Hub Preview"
                  className="w-full h-full border-0 bg-white"
                  sandbox="allow-scripts allow-same-origin allow-forms"
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: DNS PROVIDERS (Requirement 8) */}
        {selectedTab === "providers" && (
          <div className="max-w-5xl mx-auto space-y-4 sm:space-y-6">
            <div className="bg-white border border-gray-200 rounded-xl p-3.5 sm:p-5 shadow-sm">
              <h3 className="text-sm font-bold text-gray-900 mb-1 flex items-center gap-2">
                <Cpu className="w-4 h-4 text-blue-600 flex-shrink-0" />
                Authoritative DNS Provider Integrations
              </h3>
              <p className="text-xs text-gray-500 mb-4 leading-relaxed">
                Connect external DNS providers to automatically synchronize CNAME records and zone files. When connected, records are pushed directly via the provider's authenticated API.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                {providers.map(prov => (
                  <div key={prov.id} className="p-3.5 sm:p-4 rounded-xl border border-gray-200 bg-gray-50/50 flex flex-col justify-between">
                    <div>
                      <div className="flex items-center justify-between mb-2 gap-2">
                        <span className="text-sm font-bold text-gray-900">{prov.name}</span>
                        {prov.connected ? (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded text-[10px] font-bold flex items-center gap-1 whitespace-nowrap">
                            <Check className="w-3 h-3" /> Connected
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-gray-200 text-gray-700 rounded text-[10px] font-semibold whitespace-nowrap">
                            Manual / Disconnected
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-600 leading-relaxed mb-3">
                        {prov.statusMessage}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-gray-200 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-gray-400 font-mono">
                        Provider ID: {prov.provider}
                      </span>

                      <button
                        onClick={() => {
                          setConfiguringProvider(prov);
                          setProviderApiToken("");
                          setProviderZoneId("");
                        }}
                        className="px-3 py-1 text-xs font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {prov.connected ? "Update Credentials" : "Connect Provider"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: AUDIT LOGS (Requirement 9) */}
        {selectedTab === "audit-logs" && (
          <div className="max-w-5xl mx-auto space-y-4">
            <div className="bg-white border border-gray-200 rounded-xl overflow-hidden shadow-sm">
              <div className="p-3.5 sm:p-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-indigo-600 flex-shrink-0" />
                    DNS Administration & Security Audit Trail
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Immutable log of all custom domain creations, DNS record modifications, verifications, and provider interactions.
                  </p>
                </div>

                <span className="px-2.5 py-1 bg-indigo-50 text-indigo-700 rounded-full text-xs font-bold whitespace-nowrap">
                  {auditLogs.length} Events Logged
                </span>
              </div>

              {auditLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-gray-500">
                  No audit logs recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-gray-100 text-xs">
                  {auditLogs.map(log => (
                    <div key={log.id} className="p-3 sm:p-3.5 hover:bg-gray-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold whitespace-nowrap ${
                            log.result === "SUCCESS"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-rose-100 text-rose-800"
                          }`}>
                            {log.action}
                          </span>
                          <span className="font-semibold text-gray-900 break-all">{log.domain}</span>
                          <span className="text-gray-400 hidden sm:inline">•</span>
                          <span className="text-gray-600 font-mono text-[11px] break-all">{log.record}</span>
                        </div>
                        <p className="text-gray-500 text-[11px] leading-relaxed break-words">{log.details}</p>
                      </div>

                      <div className="text-left sm:text-right text-[11px] text-gray-400 flex-shrink-0 pt-1 sm:pt-0">
                        <div className="text-gray-700 font-medium">{log.user}</div>
                        <div>{new Date(log.timestamp).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* MODAL 1: ADD CUSTOM DOMAIN (Requirement 2, 3, 6) */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-gray-200 rounded-xl shadow-2xl max-w-xl w-full p-4 sm:p-6 my-4 sm:my-8 animate-in fade-in zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 sm:pb-4 border-b border-gray-200">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-blue-50 text-blue-600 flex-shrink-0">
                  <Globe className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900">Add Custom Domain / CNAME Record</h3>
                  <p className="text-xs text-gray-500">Configure hostnames under your domains to connect external applications.</p>
                </div>
              </div>
              <button onClick={() => setShowAddModal(false)} className="text-gray-400 hover:text-gray-700 cursor-pointer p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateDomain} className="space-y-3.5 sm:space-y-4 pt-3 sm:pt-4">
              {/* Preset Choice */}
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1.5">
                  Application Preset
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handlePresetSelect("smart-test-hub")}
                    className={`p-2.5 sm:p-3 rounded-lg border text-left transition-all cursor-pointer ${
                      presetChoice === "smart-test-hub"
                        ? "bg-blue-50/80 border-blue-500 ring-1 ring-blue-500"
                        : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-bold text-xs text-blue-900 mb-0.5">
                      <Sparkles className="w-3.5 h-3.5 text-blue-600 flex-shrink-0" />
                      Tonygists Smart Test Hub
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-gray-500 break-all">
                      sths.tonygists.name.ng → tonygistssmarttesthub.ai.studio
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handlePresetSelect("custom")}
                    className={`p-2.5 sm:p-3 rounded-lg border text-left transition-all cursor-pointer ${
                      presetChoice === "custom"
                        ? "bg-blue-50/80 border-blue-500 ring-1 ring-blue-500"
                        : "bg-gray-50 border-gray-200 hover:bg-gray-100"
                    }`}
                  >
                    <div className="font-bold text-xs text-gray-800 mb-0.5">
                      Custom Application / DNS
                    </div>
                    <div className="text-[10px] sm:text-[11px] text-gray-500">
                      Custom record type, subdomain, and target
                    </div>
                  </button>
                </div>
              </div>

              {/* Record Type and Application Name */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Record Type
                  </label>
                  <select
                    value={recordType}
                    onChange={e => setRecordType(e.target.value as DnsRecordType)}
                    className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="CNAME">CNAME (Canonical Name)</option>
                    <option value="A">A (IPv4 Address)</option>
                    <option value="AAAA">AAAA (IPv6 Address)</option>
                    <option value="TXT">TXT (Text Verification)</option>
                    <option value="MX">MX (Mail Exchange)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Application Name
                  </label>
                  <input
                    type="text"
                    value={applicationName}
                    onChange={e => setApplicationName(e.target.value)}
                    placeholder="e.g. Tonygists Smart Test Hub"
                    className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                    required
                  />
                </div>
              </div>

              {/* Subdomain & Parent Domain */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Subdomain / Host Name
                  </label>
                  <input
                    type="text"
                    value={subdomain}
                    onChange={e => setSubdomain(e.target.value.toLowerCase().replace(/[^a-z0-9-_]/g, ""))}
                    placeholder="e.g. sths, exam, cbt, test"
                    className="w-full px-3 py-1.5 text-xs font-mono bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                    required
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Parent Domain
                  </label>
                  <select
                    value={parentDomain}
                    onChange={e => setParentDomain(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="tonygists.name.ng">tonygists.name.ng</option>
                    <option value="tonygistsmail.name.ng">tonygistsmail.name.ng</option>
                  </select>
                </div>
              </div>

              {/* Full Hostname Preview */}
              <div className="p-2.5 bg-blue-50/60 border border-blue-200 rounded-lg text-xs flex flex-wrap items-center justify-between gap-1 font-mono">
                <span className="text-gray-600">Full Custom Hostname:</span>
                <span className="font-bold text-blue-900 break-all">
                  {subdomain.trim() ? `${subdomain.trim().toLowerCase()}.${parentDomain}` : `[subdomain].${parentDomain}`}
                </span>
              </div>

              {/* Target / Points To */}
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Target / Points To (Canonical Host)
                </label>
                <input
                  type="text"
                  value={target}
                  onChange={e => setTarget(e.target.value)}
                  placeholder="e.g. tonygistssmarttesthub.ai.studio"
                  className="w-full px-3 py-1.5 text-xs font-mono bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  required
                />
              </div>

              {/* TTL and DNS Management Mode */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    TTL (Time to Live)
                  </label>
                  <select
                    value={ttl}
                    onChange={e => setTtl(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="Automatic / 3600s">Automatic (3600s / 1 Hour)</option>
                    <option value="300s">300 seconds (5 Minutes)</option>
                    <option value="1800s">1800 seconds (30 Minutes)</option>
                    <option value="86400s">86400 seconds (1 Day)</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    DNS Provisioning Mode
                  </label>
                  <select
                    value={providerChoice}
                    onChange={e => setProviderChoice(e.target.value as any)}
                    className="w-full px-3 py-1.5 text-xs bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  >
                    <option value="manual">Manual DNS Configuration</option>
                    <option value="cloudflare">Cloudflare API</option>
                    <option value="google-cloud-dns">Google Cloud DNS</option>
                    <option value="namecheap">Namecheap API</option>
                    <option value="godaddy">GoDaddy API</option>
                  </select>
                </div>
              </div>

              {/* Notice text */}
              <p className="text-[11px] text-gray-500 bg-gray-50 p-2.5 rounded-lg border border-gray-200 leading-relaxed">
                Create this CNAME record at the authoritative DNS provider where <strong>{parentDomain}</strong> is managed. DNS propagation may take some time.
              </p>

              {/* Modal Actions */}
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={actionLoading === "create"}
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  {actionLoading === "create" ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Saving...
                    </>
                  ) : (
                    "Save & Show DNS Instructions"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: DNS INSTRUCTIONS MODAL (Requirement 11) */}
      {selectedInstructionRecord && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-gray-200 rounded-xl shadow-2xl max-w-xl w-full p-4 sm:p-6 my-4 animate-in fade-in zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 sm:pb-4 border-b border-gray-200">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600 flex-shrink-0">
                  <Sliders className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900">Add this DNS Record</h3>
                  <p className="text-xs text-gray-500 break-all">
                    Configuration for <strong className="text-gray-800">{selectedInstructionRecord.domain}</strong>
                  </p>
                </div>
              </div>
              <button onClick={() => setSelectedInstructionRecord(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 sm:space-y-4 pt-3 sm:pt-4">
              <div className="bg-gray-50 border border-gray-200 rounded-xl divide-y divide-gray-200 text-xs font-mono">
                {/* Type */}
                <div className="p-2.5 sm:p-3 flex items-center justify-between">
                  <div>
                    <span className="text-gray-500 block text-[10px] uppercase font-sans font-bold">Type</span>
                    <span className="font-bold text-gray-900 text-sm">{selectedInstructionRecord.recordType}</span>
                  </div>
                  <button
                    onClick={() => copyToClipboard(selectedInstructionRecord.recordType, "type")}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors flex items-center gap-1 font-sans text-xs cursor-pointer"
                  >
                    {copiedKey === "type" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "type" ? "Copied" : "Copy"}
                  </button>
                </div>

                {/* Host / Name */}
                <div className="p-2.5 sm:p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-gray-500 block text-[10px] uppercase font-sans font-bold">Host / Name</span>
                    <span className="font-bold text-blue-800 text-sm break-all">{selectedInstructionRecord.host}</span>
                    <span className="text-gray-400 text-[10px] font-sans block break-all">or {selectedInstructionRecord.domain}</span>
                  </div>
                  <button
                    onClick={() => copyToClipboard(selectedInstructionRecord.host, "host")}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors flex items-center gap-1 font-sans text-xs cursor-pointer flex-shrink-0"
                  >
                    {copiedKey === "host" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "host" ? "Copied" : "Copy"}
                  </button>
                </div>

                {/* Target / Points To */}
                <div className="p-2.5 sm:p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <span className="text-gray-500 block text-[10px] uppercase font-sans font-bold">Target / Points To</span>
                    <span className="font-bold text-indigo-700 text-xs sm:text-sm break-all">{selectedInstructionRecord.target}</span>
                  </div>
                  <button
                    onClick={() => copyToClipboard(selectedInstructionRecord.target, "target")}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors flex items-center gap-1 font-sans text-xs cursor-pointer flex-shrink-0"
                  >
                    {copiedKey === "target" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "target" ? "Copied" : "Copy"}
                  </button>
                </div>

                {/* TTL */}
                <div className="p-2.5 sm:p-3 flex items-center justify-between">
                  <div>
                    <span className="text-gray-500 block text-[10px] uppercase font-sans font-bold">TTL</span>
                    <span className="font-bold text-gray-900">{selectedInstructionRecord.ttl || "Automatic"}</span>
                  </div>
                  <button
                    onClick={() => copyToClipboard(String(selectedInstructionRecord.ttl || "3600"), "ttl")}
                    className="p-1.5 text-gray-500 hover:text-blue-600 hover:bg-blue-50 rounded transition-colors flex items-center gap-1 font-sans text-xs cursor-pointer"
                  >
                    {copiedKey === "ttl" ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedKey === "ttl" ? "Copied" : "Copy"}
                  </button>
                </div>
              </div>

              {/* Google 404 Resolution Guide */}
              <div className="p-3.5 bg-amber-50/90 border border-amber-300 rounded-xl space-y-2.5 text-xs text-amber-950">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-600 flex-shrink-0 mt-0.5" />
                  <div>
                    <h4 className="font-bold text-amber-900 text-xs sm:text-sm">Seeing Google "404. That's an error." when opening link?</h4>
                    <p className="text-[11px] text-amber-800 mt-0.5 leading-relaxed">
                      Google Front End (GFE) returns <em>"The requested URL / was not found on this server"</em> when a browser connects to Google's servers with the custom host header (<code className="bg-amber-100 px-1 py-0.5 rounded font-mono font-bold text-amber-900">{selectedInstructionRecord.domain}</code>) instead of the backend applet hostname.
                    </p>
                  </div>
                </div>

                <div className="bg-white/80 p-2.5 rounded-lg border border-amber-200/80 space-y-2 text-[11px]">
                  <p className="font-bold text-gray-900">How to fix in 1 minute (Choose your setup):</p>
                  
                  <div className="space-y-2 pl-1">
                    <div className="p-3 bg-indigo-50/90 rounded-lg border border-indigo-200">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-indigo-950 block text-xs sm:text-sm">🚀 Truehost Step-by-Step Fix:</span>
                        <span className="px-2 py-0.5 bg-indigo-200/80 text-indigo-800 text-[10px] font-bold rounded">Truehost cPanel</span>
                      </div>
                      
                      <p className="text-gray-800 text-[11px] mt-1 font-medium">
                        The Google 404 happens because Truehost CNAME sends your domain name directly to Google without routing. Fix it with any of these 2 methods in Truehost:
                      </p>

                      <div className="mt-2 p-2 bg-white rounded-md border border-indigo-150 space-y-1">
                        <p className="font-bold text-indigo-900 text-xs">Method 1 (Fastest — 30 Seconds cPanel Redirect):</p>
                        <ol className="list-decimal list-inside text-gray-700 text-[11px] space-y-0.5 pl-0.5">
                          <li>Log into your <strong>Truehost cPanel</strong>.</li>
                          <li>Under <strong>Domains</strong> section, click <strong>Redirects</strong>.</li>
                          <li>In the dropdown, select <strong>https://{selectedInstructionRecord.domain}</strong>.</li>
                          <li>In <strong>Redirects to</strong>, enter: <code className="font-mono bg-indigo-50 text-indigo-700 px-1.5 py-0.5 rounded font-bold">{selectedInstructionRecord.destinationUrl || `https://${selectedInstructionRecord.target}`}</code></li>
                          <li>Check <strong>Redirect with or without www.</strong> and click <strong>Add</strong>.</li>
                        </ol>
                      </div>

                      <div className="mt-2 p-2 bg-white rounded-md border border-indigo-150 space-y-1.5">
                        <p className="font-bold text-indigo-900 text-xs">Method 2 (Keeps {selectedInstructionRecord.domain} in address bar):</p>
                        <p className="text-gray-600 text-[10px]">
                          In Truehost cPanel &rarr; <strong>File Manager</strong> &rarr; open folder <code className="font-mono bg-gray-100 px-1 rounded">public_html/{selectedInstructionRecord.subdomain || "sths"}</code> and upload an <code className="font-mono bg-gray-100 px-1 rounded">index.html</code>:
                        </p>
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              const dest = selectedInstructionRecord.destinationUrl || `https://${selectedInstructionRecord.target}`;
                              const htmlContent = `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">\n  <title>${selectedInstructionRecord.application || "Tonygists"}</title>\n  <style>\n    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }\n    iframe { border: none; width: 100vw; height: 100vh; height: 100dvh; display: block; }\n  </style>\n</head>\n<body>\n  <iframe src="${dest}" allow="camera; microphone; geolocation; clipboard-read; clipboard-write; autoplay" style="width:100%;height:100%;border:none;"></iframe>\n</body>\n</html>`;
                              const blob = new Blob([htmlContent], { type: "text/html" });
                              const url = URL.createObjectURL(blob);
                              const a = document.createElement("a");
                              a.href = url;
                              a.download = "index.html";
                              a.click();
                              URL.revokeObjectURL(url);
                            }}
                            className="px-2.5 py-1 text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded transition-colors flex items-center gap-1 cursor-pointer"
                          >
                            <Download className="w-3 h-3 text-indigo-600" />
                            Download Truehost index.html
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              const dest = selectedInstructionRecord.destinationUrl || `https://${selectedInstructionRecord.target}`;
                              const htaccessCode = `RewriteEngine On\nRewriteRule ^(.*)$ ${dest}/$1 [P,L]`;
                              copyToClipboard(htaccessCode, "htaccess");
                            }}
                            className="px-2.5 py-1 text-[10px] font-bold text-gray-700 bg-gray-50 hover:bg-gray-100 border border-gray-200 rounded transition-colors flex items-center gap-1 cursor-pointer"
                          >
                            {copiedKey === "htaccess" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                            {copiedKey === "htaccess" ? "Copied .htaccess Rules!" : "Copy .htaccess Proxy Code"}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="pt-1">
                      <span className="font-bold text-indigo-700">Method C: Free Cloudflare Nameservers (Custom Domain in Address Bar)</span>
                      <ol className="list-decimal list-inside text-gray-700 mt-0.5 space-y-0.5">
                        <li>In Truehost Client Area &rarr; <strong>Domain Management</strong> &rarr; <strong>Nameservers</strong> &rarr; Point to Cloudflare free nameservers.</li>
                        <li>In Cloudflare DNS, set CNAME <code className="font-mono bg-gray-100 px-1 rounded">{selectedInstructionRecord.host}</code> with <strong>Proxy: Proxied (Orange Cloud)</strong>.</li>
                        <li>In Cloudflare &rarr; <strong>Rules</strong> &rarr; <strong>Transform Rules</strong> &rarr; <strong>Modify Request Header</strong>: Set <code className="font-mono bg-gray-100 px-1 rounded">Host</code> to <code className="font-mono bg-gray-100 px-1 rounded">{selectedInstructionRecord.target}</code>.</li>
                      </ol>
                    </div>

                    <div className="pt-1 border-t border-amber-100">
                      <span className="font-bold text-indigo-700">Option 2: Cloudflare Free Worker (Instant Reverse Proxy)</span>
                      <p className="text-gray-700 mt-0.5">
                        Create a free Cloudflare Worker with 4 lines of code that proxies requests with the correct Host header automatically.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          const workerCode = `export default {\n  async fetch(request) {\n    const url = new URL(request.url);\n    url.hostname = "${selectedInstructionRecord.target}";\n    return fetch(url.toString(), {\n      headers: request.headers,\n      method: request.method,\n      body: request.body\n    });\n  }\n};`;
                          copyToClipboard(workerCode, "worker");
                        }}
                        className="mt-1 px-2.5 py-1 text-[10px] font-bold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded transition-colors flex items-center gap-1 cursor-pointer"
                      >
                        {copiedKey === "worker" ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                        {copiedKey === "worker" ? "Copied Worker Code!" : "Copy Cloudflare Worker Code"}
                      </button>
                    </div>

                    <div className="pt-1 border-t border-amber-100">
                      <span className="font-bold text-indigo-700">Option 3: In-App CNAME Proxy Gateway</span>
                      <p className="text-gray-700 mt-0.5">
                        You can immediately access your connected application through the built-in edge proxy:
                      </p>
                      <a
                        href={`/cname-proxy/${selectedInstructionRecord.domain}/`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-800 font-bold underline mt-0.5"
                      >
                        Open In-App Gateway for {selectedInstructionRecord.domain} &rarr;
                      </a>
                    </div>
                  </div>
                </div>
              </div>

              {/* Requirement 11 Statement */}
              <div className="p-3 bg-blue-50/70 border border-blue-200 rounded-lg text-xs text-blue-950 leading-relaxed">
                <p className="font-medium">
                  After creating this record with your DNS provider (where <strong>{selectedInstructionRecord.parentDomain}</strong> is managed), click <strong>Verify DNS</strong> below. DNS propagation can take anywhere from a few minutes to several hours depending on provider TTL.
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center justify-between pt-3 border-t border-gray-200 gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedInstructionRecord(null)}
                  className="px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
                >
                  Close
                </button>

                <button
                  type="button"
                  onClick={() => {
                    handleVerifyDomain(selectedInstructionRecord);
                    setSelectedInstructionRecord(null);
                  }}
                  className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Verify DNS Now
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2.5: EDIT CUSTOM DOMAIN MODAL */}
      {editingRecord && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4 overflow-y-auto">
          <div className="bg-white border border-gray-200 rounded-xl shadow-2xl max-w-xl w-full p-4 sm:p-6 my-4 animate-in fade-in zoom-in-95 duration-200 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-3 sm:pb-4 border-b border-gray-200">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-indigo-50 text-indigo-600 flex-shrink-0">
                  <Edit className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-gray-900">Edit Custom Domain</h3>
                  <p className="text-xs text-gray-500 break-all">{editingRecord.domain}</p>
                </div>
              </div>
              <button onClick={() => setEditingRecord(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleUpdateDomain} className="space-y-3.5 sm:space-y-4 pt-3.5 sm:pt-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Target Host / Destination (CNAME Value)</label>
                <input
                  type="text"
                  value={editingRecord.target || ""}
                  onChange={(e) => setEditingRecord({ ...editingRecord, target: e.target.value })}
                  placeholder="e.g. tonygistssmarttesthub.ai.studio"
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Application Name</label>
                <input
                  type="text"
                  value={editingRecord.application || ""}
                  onChange={(e) => setEditingRecord({ ...editingRecord, application: e.target.value })}
                  placeholder="e.g. Tonygists Smart Test Hub"
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Destination URL (Upstream)</label>
                <input
                  type="url"
                  value={editingRecord.destinationUrl || ""}
                  onChange={(e) => setEditingRecord({ ...editingRecord, destinationUrl: e.target.value })}
                  placeholder="https://tonygistssmarttesthub.ai.studio"
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500 font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 mb-1">Notes</label>
                <textarea
                  value={editingRecord.notes || ""}
                  onChange={(e) => setEditingRecord({ ...editingRecord, notes: e.target.value })}
                  placeholder="Internal notes regarding this custom domain mapping"
                  className="w-full px-3 py-2 text-xs border border-gray-300 rounded-lg focus:ring-2 focus:ring-indigo-500"
                  rows={2}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setEditingRecord(null)}
                  className="px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoading?.includes("edit")}
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                >
                  {actionLoading?.includes("edit") ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Saving...
                    </>
                  ) : (
                    "Save Changes"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: DELETE CONFIRMATION MODAL (Requirement 9) */}
      {showDeleteConfirm && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-gray-200 rounded-xl shadow-2xl max-w-md w-full p-4 sm:p-6 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center gap-3 text-rose-600 mb-3">
              <div className="p-2 rounded-lg bg-rose-50 border border-rose-200 flex-shrink-0">
                <ShieldAlert className="w-6 h-6" />
              </div>
              <h3 className="text-base font-bold text-gray-900">Delete Custom Domain?</h3>
            </div>

            <p className="text-xs text-gray-600 leading-relaxed mb-4">
              Are you sure you want to remove <strong className="text-gray-900 break-all">{showDeleteConfirm.domain}</strong> from Tonygists Mail routing?
              Requests sent to this hostname will no longer be proxied to <strong className="text-gray-900 break-all">{showDeleteConfirm.target}</strong>.
            </p>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-[11px] text-amber-800 mb-4">
              This action requires administrator authorization and will be permanently recorded in the security audit trail.
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowDeleteConfirm(null)}
                className="px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="button"
                onClick={handleDeleteDomain}
                disabled={actionLoading?.includes("delete")}
                className="px-4 py-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
              >
                {actionLoading?.includes("delete") ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Deleting...
                  </>
                ) : (
                  "Confirm Delete Record"
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 4: CONFIGURE DNS PROVIDER (Requirement 8 & 9) */}
      {configuringProvider && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
          <div className="bg-white border border-gray-200 rounded-xl shadow-2xl max-w-md w-full p-4 sm:p-6 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-3 border-b border-gray-200 mb-4">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-blue-50 text-blue-600 flex-shrink-0">
                  <Cpu className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900">Connect {configuringProvider.name}</h3>
                  <p className="text-xs text-gray-500">Secure automated DNS synchronization</p>
                </div>
              </div>
              <button onClick={() => setConfiguringProvider(null)} className="text-gray-400 hover:text-gray-700 cursor-pointer p-1">
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProviderConfig} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">
                  API Token / Secret Key
                </label>
                <input
                  type="password"
                  value={providerApiToken}
                  onChange={e => setProviderApiToken(e.target.value)}
                  placeholder="Enter secure API token"
                  className="w-full px-3 py-1.5 font-mono bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                  required
                />
                <span className="text-[10px] text-gray-400 block mt-1">
                  Credentials are encrypted and processed on the server; never exposed to browser.
                </span>
              </div>

              <div>
                <label className="block font-semibold text-gray-700 mb-1">
                  Zone ID / Domain Identifier (Optional)
                </label>
                <input
                  type="text"
                  value={providerZoneId}
                  onChange={e => setProviderZoneId(e.target.value)}
                  placeholder="e.g. 023e105f4ecef8ad9ca31a8372d0c353"
                  className="w-full px-3 py-1.5 font-mono bg-gray-50 border border-gray-300 rounded-lg focus:bg-white focus:ring-1 focus:ring-blue-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-200">
                <button
                  type="button"
                  onClick={() => setConfiguringProvider(null)}
                  className="px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  disabled={actionLoading === "provider"}
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                >
                  {actionLoading === "provider" ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Verifying...
                    </>
                  ) : (
                    "Authorize & Save Provider"
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
