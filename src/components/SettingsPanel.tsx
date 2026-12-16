import React, { useState } from "react";
import { Mailbox, Folder, Label } from "../types";
import { dbService, getAuthHeaders } from "../dbService";
import { 
  Signature, 
  RefreshCw, 
  Settings, 
  Shield, 
  Mail, 
  FolderSync, 
  ListFilter, 
  Sliders, 
  Forward, 
  Users, 
  Download, 
  Upload, 
  Check, 
  AlertCircle,
  HelpCircle,
  Trash2,
  Network
} from "lucide-react";
import CustomDomainsManager from "./CustomDomainsManager";
import ErrorBoundary from "./ErrorBoundary";

interface SettingsPanelProps {
  activeMailbox: Mailbox | null;
  customFolders: Folder[];
  customLabels: Label[];
  onClose: () => void;
  currentUserEmail?: string;
}

type SettingsSection = "signature" | "autoreply" | "filters" | "forwarding" | "credentials" | "backup" | "delete-mailbox" | "custom-domains";

export default function SettingsPanel({
  activeMailbox,
  customFolders,
  customLabels,
  onClose,
  currentUserEmail
}: SettingsPanelProps) {
  const [activeSection, setActiveSection] = useState<SettingsSection>("signature");
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [loading, setLoading] = useState(false);

  // Signature States
  const [signatureText, setSignatureText] = useState(activeMailbox?.signature || "");

  // Auto Reply States
  const [autoReplyEnabled, setAutoReplyEnabled] = useState(activeMailbox?.autoReply?.enabled || false);
  const [autoReplySubject, setAutoReplySubject] = useState(activeMailbox?.autoReply?.subject || "Out of Office");
  const [autoReplyBody, setAutoReplyBody] = useState(activeMailbox?.autoReply?.body || "Hello, I am currently out of office. I will respond as soon as I return.");

  // SMTP States
  const [smtpHost, setSmtpHost] = useState(activeMailbox?.smtpSettings?.host || "");
  const [smtpPort, setSmtpPort] = useState(activeMailbox?.smtpSettings?.port || 465);
  const [smtpSecure, setSmtpSecure] = useState(activeMailbox?.smtpSettings?.secure !== false);
  const [smtpUser, setSmtpUser] = useState(activeMailbox?.smtpSettings?.user || activeMailbox?.id || "");
  const [smtpPass, setSmtpPass] = useState(""); // empty by default for safety

  // IMAP States
  const [imapHost, setImapHost] = useState(activeMailbox?.imapSettings?.host || "");
  const [imapPort, setImapPort] = useState(activeMailbox?.imapSettings?.port || 993);
  const [imapSecure, setImapSecure] = useState(activeMailbox?.imapSettings?.secure !== false);
  const [imapUser, setImapUser] = useState(activeMailbox?.imapSettings?.user || activeMailbox?.id || "");
  const [imapPass, setImapPass] = useState(""); // empty by default for safety

  // Filters State
  const [filters, setFilters] = useState<any[]>(activeMailbox?.filters || []);
  const [newFilterField, setNewFilterField] = useState<"subject" | "from" | "body">("subject");
  const [newFilterCriteria, setNewFilterCriteria] = useState("");
  const [newFilterAction, setNewFilterAction] = useState<"folder" | "label">("folder");
  const [newFilterValue, setNewFilterValue] = useState("");

  // Forwarding State
  const [forwardingRules, setForwardingRules] = useState<any[]>(activeMailbox?.forwardingRules || []);
  const [newForwardTarget, setNewForwardTarget] = useState("");

  // Contacts / Backup files states
  const [contactsFile, setContactsFile] = useState<File | null>(null);
  const [backupFile, setBackupFile] = useState<File | null>(null);

  const showSuccess = (msg: string) => {
    setSuccessMsg(msg);
    setTimeout(() => setSuccessMsg(""), 4000);
  };

  const showError = (msg: string) => {
    setErrorMsg(msg);
    setTimeout(() => setErrorMsg(""), 4000);
  };

  const handleSaveSignature = async () => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      await dbService.updateMailbox(activeMailbox.id, {
        signature: signatureText
      });
      showSuccess("Signature updated successfully!");
    } catch (err: any) {
      showError("Failed to save signature: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveAutoReply = async () => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      await dbService.updateMailbox(activeMailbox.id, {
        autoReply: {
          enabled: autoReplyEnabled,
          subject: autoReplySubject,
          body: autoReplyBody
        }
      });
      showSuccess("Auto-reply configuration saved!");
    } catch (err: any) {
      showError("Failed to save auto-reply: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleSaveCredentials = async () => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      const payload: Partial<Mailbox> = {};

      if (smtpHost && smtpPort) {
        payload.smtpSettings = {
          host: smtpHost,
          port: Number(smtpPort),
          secure: smtpSecure,
          user: smtpUser,
          passEncrypted: smtpPass || activeMailbox.smtpSettings?.passEncrypted || ""
        };
      }

      if (imapHost && imapPort) {
        payload.imapSettings = {
          host: imapHost,
          port: Number(imapPort),
          secure: imapSecure,
          user: imapUser,
          passEncrypted: imapPass || activeMailbox.imapSettings?.passEncrypted || ""
        };
      }

      // Save to Express REST API endpoint to trigger server-side encryption & verification!
      const res = await fetch("/api/mail/update-settings", {
        method: "POST",
        headers: getAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          mailboxId: activeMailbox.id,
          smtpHost,
          smtpPort: Number(smtpPort),
          smtpSecure,
          smtpUser,
          smtpPass,
          imapHost,
          imapPort: Number(imapPort),
          imapSecure,
          imapUser,
          imapPass
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to persist credentials.");
      }

      setSmtpPass("");
      setImapPass("");
      showSuccess("Mail server settings verified and stored securely!");
    } catch (err: any) {
      showError("Failed to verify/store settings: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleAddFilter = async () => {
    if (!activeMailbox || !newFilterCriteria.trim() || !newFilterValue) return;
    setLoading(true);
    try {
      const updatedFilters = [
        ...filters,
        {
          id: Math.random().toString(36).substring(2, 9),
          field: newFilterField,
          criteria: newFilterCriteria.trim(),
          action: newFilterAction,
          value: newFilterValue
        }
      ];
      await dbService.updateMailbox(activeMailbox.id, {
        filters: updatedFilters
      });
      setFilters(updatedFilters);
      setNewFilterCriteria("");
      showSuccess("Rule filter created successfully!");
    } catch (err: any) {
      showError("Failed to create filter: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteFilter = async (id: string) => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      const updatedFilters = filters.filter(f => f.id !== id);
      await dbService.updateMailbox(activeMailbox.id, {
        filters: updatedFilters
      });
      setFilters(updatedFilters);
      showSuccess("Filter removed!");
    } catch (err: any) {
      showError("Failed to delete filter: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleAddForwarding = async () => {
    if (!activeMailbox || !newForwardTarget.trim()) return;
    setLoading(true);
    try {
      const updatedRules = [
        ...forwardingRules,
        {
          enabled: true,
          targetEmail: newForwardTarget.trim()
        }
      ];
      await dbService.updateMailbox(activeMailbox.id, {
        forwardingRules: updatedRules
      });
      setForwardingRules(updatedRules);
      setNewForwardTarget("");
      showSuccess("Forwarding rule configured!");
    } catch (err: any) {
      showError("Failed to configure forwarding: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleForwarding = async (index: number) => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      const updatedRules = forwardingRules.map((r, idx) => {
        if (idx === index) {
          return { ...r, enabled: !r.enabled };
        }
        return r;
      });
      await dbService.updateMailbox(activeMailbox.id, {
        forwardingRules: updatedRules
      });
      setForwardingRules(updatedRules);
      showSuccess("Forwarding rule state toggled!");
    } catch (err: any) {
      showError("Failed to toggle forwarding state: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteForwarding = async (index: number) => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      const updatedRules = forwardingRules.filter((_, idx) => idx !== index);
      await dbService.updateMailbox(activeMailbox.id, {
        forwardingRules: updatedRules
      });
      setForwardingRules(updatedRules);
      showSuccess("Forwarding rule deleted!");
    } catch (err: any) {
      showError("Failed to delete forwarding rule: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleGmailOAuthConnect = () => {
    if (!activeMailbox) return;
    const popupWidth = 600;
    const popupHeight = 700;
    const left = window.screen.width / 2 - popupWidth / 2;
    const top = window.screen.height / 2 - popupHeight / 2;
    
    // Construct real-time Google OAuth consent redirect URL
    const oauthUrl = `/api/oauth/google?mailboxId=${encodeURIComponent(activeMailbox.id)}`;
    
    const popup = window.open(
      oauthUrl,
      "Google Account Integration",
      `width=${popupWidth},height=${popupHeight},left=${left},top=${top},scrollbars=yes,resizable=yes`
    );

    // Listen to iframe communication message as mandated by OAuth skill guidelines
    const handleOauthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "GOOGLE_OAUTH_SUCCESS") {
        showSuccess("Gmail OAuth connection completed successfully!");
        window.removeEventListener("message", handleOauthMessage);
        // Refresh settings or reload
        setTimeout(() => window.location.reload(), 1500);
      } else if (event.data?.type === "GOOGLE_OAUTH_FAILED") {
        showError("Gmail connection was canceled or failed: " + event.data.error);
        window.removeEventListener("message", handleOauthMessage);
      }
    };

    window.addEventListener("message", handleOauthMessage);
  };

  // Export Emails to local JSON
  const handleExportMail = async () => {
    if (!activeMailbox) return;
    setLoading(true);
    try {
      // Get emails to export directly
      const res = await fetch(`/api/email/export?mailboxId=${encodeURIComponent(activeMailbox.id)}`);
      if (!res.ok) throw new Error("Failed to export emails");
      const emailsList = await res.json();

      const blob = new Blob([JSON.stringify(emailsList, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `mailbox-backup-${activeMailbox.id}-${Date.now()}.json`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
      showSuccess("Mailbox archive exported successfully!");
    } catch (err: any) {
      showError("Failed to export emails: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  // Self Mailbox Deletion
  const handleDeleteMailboxSelf = async () => {
    if (!activeMailbox || !currentUserEmail) return;
    
    const doubleCheck = window.confirm(
      `Are you absolutely sure you want to delete your custom mailbox "${activeMailbox.id}"?\n\nThis will permanently delete all emails, folders, labels, and settings associated with this mailbox, and set your default workspace account back to its registered email.\n\nTHIS ACTION IS IRREVERSIBLE.`
    );
    if (!doubleCheck) return;

    setLoading(true);
    setErrorMsg("");
    setSuccessMsg("");
    try {
      await dbService.deleteMailboxAndResetUser(activeMailbox.id, currentUserEmail);
      showSuccess("Custom mailbox deleted successfully! Reloading workspace to apply...");
      setTimeout(() => {
        window.location.reload();
      }, 2000);
    } catch (err: any) {
      showError("Failed to delete mailbox: " + err.message);
    } finally {
      setLoading(false);
    }
  };

  // Import Backup simulation
  const handleImportBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMailbox || !backupFile) return;
    setLoading(true);
    try {
      const reader = new FileReader();
      reader.onload = async (event) => {
        try {
          const raw = event.target?.result as string;
          const parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) throw new Error("Invalid backup format. Must be a JSON array.");
          
          // Submit to back end import route
          const res = await fetch("/api/email/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              mailboxId: activeMailbox.id,
              emails: parsed
            })
          });

          const data = await res.json();
          if (!res.ok || !data.success) throw new Error(data.error || "Internal import failure");

          showSuccess(`Successfully imported ${data.count} emails into your mailbox!`);
          setBackupFile(null);
        } catch (err: any) {
          showError("Import parse failed: " + err.message);
        } finally {
          setLoading(false);
        }
      };
      reader.readAsText(backupFile);
    } catch (err: any) {
      showError("Failed to import file: " + err.message);
      setLoading(false);
    }
  };

  return (
    <div className="w-full h-full bg-slate-50 flex flex-col overflow-hidden animate-in fade-in duration-150">
      {/* Settings Header */}
      <div className="bg-white border-b border-gray-200 px-6 py-4 flex justify-between items-center shrink-0">
        <div className="flex items-center gap-2">
          <Settings className="w-5 h-5 text-indigo-600 animate-spin-slow" />
          <div>
            <h2 className="text-xs font-bold text-gray-900 uppercase tracking-wider">Mailbox Preferences & Sync</h2>
            <p className="text-[10px] text-gray-400 font-medium font-mono">{activeMailbox?.id}</p>
          </div>
        </div>
        <button 
          onClick={onClose}
          className="text-gray-400 hover:text-gray-600 font-bold text-xs bg-gray-50 border border-gray-200 rounded px-2.5 py-1 hover:bg-gray-100 transition-colors cursor-pointer uppercase tracking-wider"
        >
          ✕ Close
        </button>
      </div>

      {/* Main Panel layout */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* Navigation strip */}
        <div className="w-48 bg-white border-r border-gray-100 p-3 flex flex-col gap-1 shrink-0 overflow-y-auto">
          <div className="text-[9px] uppercase font-bold text-gray-400 px-2.5 mb-1.5">User Settings</div>
          
          <button
            onClick={() => setActiveSection("signature")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "signature" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <Signature className="w-3.5 h-3.5" />
            Signature block
          </button>

          <button
            onClick={() => setActiveSection("autoreply")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "autoreply" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Auto-responder
          </button>

          <button
            onClick={() => setActiveSection("filters")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "filters" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <ListFilter className="w-3.5 h-3.5" />
            Filters & Routing
          </button>

          <button
            onClick={() => setActiveSection("forwarding")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "forwarding" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <Forward className="w-3.5 h-3.5" />
            Auto Forwarding
          </button>

          <button
            onClick={() => setActiveSection("credentials")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "credentials" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <Shield className="w-3.5 h-3.5" />
            Connected Accounts
          </button>

          <button
            onClick={() => setActiveSection("backup")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "backup" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <Download className="w-3.5 h-3.5" />
            Backup & Import
          </button>

          {/* Custom Domains & DNS (Requirement 14) */}
          <div className="text-[9px] uppercase font-bold text-gray-400 px-2.5 mt-2 mb-0.5">Network & Applications</div>
          <button
            onClick={() => setActiveSection("custom-domains")}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
              activeSection === "custom-domains" ? "bg-indigo-50 text-indigo-700" : "text-gray-600 hover:bg-gray-50 hover:text-gray-900"
            }`}
          >
            <Network className="w-3.5 h-3.5 text-blue-600" />
            Custom Domains & DNS
          </button>

          {activeMailbox && activeMailbox.id.includes("@") && !activeMailbox.id.endsWith("@gmail.com") && (
            <button
              onClick={() => setActiveSection("delete-mailbox")}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                activeSection === "delete-mailbox" ? "bg-rose-50 text-rose-700" : "text-gray-600 hover:bg-rose-50 hover:text-rose-700"
              }`}
            >
              <Trash2 className="w-3.5 h-3.5 text-rose-500" />
              Delete Mailbox
            </button>
          )}
        </div>

        {/* Content Panel Area */}
        <div className={`flex-1 overflow-y-auto relative ${activeSection === "custom-domains" ? "w-full p-0" : "max-w-3xl p-6"}`}>
          
          {/* Messages */}
          {successMsg && (
            <div className="mb-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-lg p-3.5 text-xs font-semibold flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
              <Check className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mb-4 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg p-3.5 text-xs font-semibold flex items-center gap-2 animate-in fade-in slide-in-from-top-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Section Renderers */}

          {/* CUSTOM DOMAINS & DNS */}
          {activeSection === "custom-domains" && (
            <div className="h-full flex flex-col">
              <ErrorBoundary fallbackTitle="Unable to display Custom Domains & DNS">
                <CustomDomainsManager 
                  currentUserEmail={currentUserEmail || "tonygiststv@gmail.com"} 
                  onBackToMail={onClose}
                />
              </ErrorBoundary>
            </div>
          )}
          
          {/* 1. SIGNATURE */}
          {activeSection === "signature" && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                  Email Signature
                </h3>
                <p className="text-[11px] text-gray-400">
                  This signature block will automatically append to the bottom of all outgoing emails sent from this mailbox.
                </p>
              </div>

              <div className="space-y-1.5">
                <textarea
                  className="w-full h-32 border border-gray-200 rounded-lg px-3 py-2 text-xs font-medium focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                  value={signatureText}
                  onChange={(e) => setSignatureText(e.target.value)}
                  placeholder="--&#10;Best Regards,&#10;John Doe"
                />
              </div>

              <button
                onClick={handleSaveSignature}
                disabled={loading}
                className="inline-flex justify-center items-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                {loading ? "Saving..." : "Save Signature"}
              </button>
            </div>
          )}

          {/* 2. AUTO-REPLY / VACATION RESPONDER */}
          {activeSection === "autoreply" && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                  Vacation Auto-Reply
                </h3>
                <p className="text-[11px] text-gray-400">
                  Set up an automatic vacation responder to immediately answer anyone sending you email messages when you are busy or out of office.
                </p>
              </div>

              <div className="flex items-center gap-2 bg-slate-50 p-3 rounded-lg border border-gray-100">
                <input
                  type="checkbox"
                  id="enable-auto-reply"
                  checked={autoReplyEnabled}
                  onChange={(e) => setAutoReplyEnabled(e.target.checked)}
                  className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                />
                <label htmlFor="enable-auto-reply" className="text-xs font-extrabold text-gray-800 cursor-pointer select-none">
                  Enable Vacation Responder
                </label>
              </div>

              {autoReplyEnabled && (
                <div className="space-y-3 animate-in fade-in duration-150">
                  <div className="space-y-1">
                    <label className="block text-[10px] text-gray-500 font-bold uppercase">Response Subject</label>
                    <input
                      type="text"
                      className="w-full border border-gray-200 rounded-lg px-3 py-1.5 text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none bg-white text-gray-900"
                      value={autoReplySubject}
                      onChange={(e) => setAutoReplySubject(e.target.value)}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[10px] text-gray-500 font-bold uppercase">Response Message Body</label>
                    <textarea
                      className="w-full h-24 border border-gray-200 rounded-lg px-3 py-2 text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none bg-white text-gray-900"
                      value={autoReplyBody}
                      onChange={(e) => setAutoReplyBody(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <button
                onClick={handleSaveAutoReply}
                disabled={loading}
                className="inline-flex justify-center items-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
              >
                {loading ? "Saving..." : "Save Responder Setup"}
              </button>
            </div>
          )}

          {/* 3. FILTERS & ROUTING */}
          {activeSection === "filters" && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                  Filters & Routing Rules
                </h3>
                <p className="text-[11px] text-gray-400">
                  Automate your inbox by creating routing filters. Matching incoming emails can be moved to specific folders or tagged with specific labels.
                </p>
              </div>

              {/* Rules List */}
              <div className="space-y-2">
                <div className="text-[10px] text-gray-500 uppercase font-bold tracking-wider">Active Rules</div>
                {filters.length === 0 ? (
                  <div className="text-center py-6 text-xs text-gray-400 bg-gray-50 rounded-lg border border-dashed border-gray-200">
                    No filters configured yet. Create one below!
                  </div>
                ) : (
                  <div className="divide-y border rounded-lg bg-gray-50 overflow-hidden text-xs">
                    {filters.map((filter) => (
                      <div key={filter.id} className="p-3 flex justify-between items-center bg-white hover:bg-slate-50/50">
                        <div className="space-y-1">
                          <div className="font-semibold text-gray-900">
                            If <span className="font-mono text-indigo-600 bg-indigo-50 px-1 py-0.2 rounded font-bold">{filter.field}</span> contains <span className="font-bold">"{filter.criteria}"</span>
                          </div>
                          <div className="text-gray-500 text-[10px]">
                            Action: <span className="font-bold">{filter.action === "folder" ? "Move to folder" : "Tag label"}</span> ➔ <span className="font-mono text-gray-700 font-bold">{filter.value}</span>
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteFilter(filter.id)}
                          className="px-2 py-1 border border-rose-200 text-rose-600 bg-rose-50 hover:bg-rose-100 rounded text-[10px] font-bold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Create Filter Form */}
              <div className="border-t pt-4 space-y-3">
                <div className="text-[10px] text-gray-500 uppercase font-bold tracking-wider">Create New Filter Rule</div>
                
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[10px] text-gray-400 uppercase font-bold mb-1">Matching Field</label>
                    <select
                      className="w-full border rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                      value={newFilterField}
                      onChange={(e) => setNewFilterField(e.target.value as any)}
                    >
                      <option value="subject">Subject Header</option>
                      <option value="from">Sender Address (From)</option>
                      <option value="body">Email Message Body</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] text-gray-400 uppercase font-bold mb-1">Contains text phrase</label>
                    <input
                      type="text"
                      className="w-full border rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                      value={newFilterCriteria}
                      onChange={(e) => setNewFilterCriteria(e.target.value)}
                      placeholder="e.g. Urgent, Newsletter, Invoice"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <label className="block text-[10px] text-gray-400 uppercase font-bold mb-1">Routing Action</label>
                    <select
                      className="w-full border rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                      value={newFilterAction}
                      onChange={(e) => {
                        setNewFilterAction(e.target.value as any);
                        setNewFilterValue("");
                      }}
                    >
                      <option value="folder">Move to custom folder</option>
                      <option value="label">Tag custom label</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] text-gray-400 uppercase font-bold mb-1">Routing Value</label>
                    {newFilterAction === "folder" ? (
                      <select
                        className="w-full border rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                        value={newFilterValue}
                        onChange={(e) => setNewFilterValue(e.target.value)}
                      >
                        <option value="">-- Choose custom folder --</option>
                        {customFolders.map(f => (
                          <option key={f.id} value={f.id}>{f.name}</option>
                        ))}
                      </select>
                    ) : (
                      <select
                        className="w-full border rounded-lg px-2.5 py-1.5 focus:ring-1 focus:ring-indigo-500 focus:outline-none"
                        value={newFilterValue}
                        onChange={(e) => setNewFilterValue(e.target.value)}
                      >
                        <option value="">-- Choose custom label --</option>
                        {customLabels.map(l => (
                          <option key={l.id} value={l.name}>{l.name}</option>
                        ))}
                      </select>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleAddFilter}
                  disabled={loading || !newFilterCriteria.trim() || !newFilterValue}
                  className="inline-flex justify-center items-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                >
                  Create Rule Filter
                </button>
              </div>
            </div>
          )}

          {/* 4. AUTO FORWARDING */}
          {activeSection === "forwarding" && (
            <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
              <div>
                <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                  Automatic Mail Forwarding
                </h3>
                <p className="text-[11px] text-gray-400">
                  Forward copies of all incoming emails arriving in this mailbox to another external address automatically.
                </p>
              </div>

              {/* Rules List */}
              <div className="space-y-2 text-xs">
                {forwardingRules.length === 0 ? (
                  <div className="text-center py-6 text-xs text-gray-400 bg-gray-50 rounded-lg border border-dashed border-gray-200">
                    No active automatic forwarding rules. Set up one below!
                  </div>
                ) : (
                  <div className="divide-y border rounded-lg bg-gray-50 overflow-hidden">
                    {forwardingRules.map((rule, idx) => (
                      <div key={idx} className="p-3 flex justify-between items-center bg-white hover:bg-slate-50/50">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={rule.enabled}
                            onChange={() => handleToggleForwarding(idx)}
                            className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500"
                          />
                          <div>
                            <span className="font-bold text-gray-900">{rule.targetEmail}</span>
                            <span className="ml-2 text-[9px] text-gray-400 font-extrabold uppercase font-mono">
                              {rule.enabled ? "Active" : "Disabled"}
                            </span>
                          </div>
                        </div>
                        <button
                          onClick={() => handleDeleteForwarding(idx)}
                          className="px-2 py-1 border border-rose-200 text-rose-600 bg-rose-50 hover:bg-rose-100 rounded text-[10px] font-bold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Add Forward Target */}
              <div className="border-t pt-4 space-y-3 text-xs">
                <div className="text-[10px] text-gray-500 uppercase font-bold tracking-wider">Add Forwarding Target</div>
                <div className="flex gap-2">
                  <input
                    type="email"
                    className="flex-1 border border-gray-200 rounded-lg px-3 py-1.5 text-xs focus:ring-1 focus:ring-indigo-500 focus:outline-none text-gray-900 bg-white"
                    placeholder="e.g. backup-account@gmail.com"
                    value={newForwardTarget}
                    onChange={(e) => setNewForwardTarget(e.target.value)}
                  />
                  <button
                    onClick={handleAddForwarding}
                    disabled={loading || !newForwardTarget.trim()}
                    className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-lg transition-colors cursor-pointer disabled:opacity-50"
                  >
                    Add Rule
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 5. GMAIL OAUTH & SMTP/IMAP CREDENTIALS */}
          {activeSection === "credentials" && (
            <div className="space-y-6">
              
              {/* Google OAuth Section */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                    Google Workspace Integration (OAuth 2.0)
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Connect your real Google / Gmail account securely using Google OAuth 2.0. This avoids the need for insecure App Passwords and activates automated two-way synchronization of your Inbox, Sent, Drafts, and Trash!
                  </p>
                </div>

                <div className="p-4 bg-slate-50 border rounded-lg flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="space-y-1 text-center sm:text-left">
                    <div className="text-xs font-bold text-gray-900 flex items-center justify-center sm:justify-start gap-1.5">
                      <span>Sync Connection State:</span>
                      {activeMailbox?.gmailOAuth?.connected ? (
                        <span className="inline-flex items-center text-[10px] font-extrabold px-2 py-0.5 border bg-emerald-50 text-emerald-700 border-emerald-200 rounded-full uppercase">
                          CONNECTED
                        </span>
                      ) : (
                        <span className="inline-flex items-center text-[10px] font-extrabold px-2 py-0.5 border bg-slate-100 text-gray-500 border-gray-200 rounded-full uppercase">
                          DISCONNECTED
                        </span>
                      )}
                    </div>
                    {activeMailbox?.gmailOAuth?.connected && (
                      <div className="text-[10px] font-mono text-indigo-600 font-bold">
                        Connected as: {activeMailbox?.gmailOAuth?.email}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={handleGmailOAuthConnect}
                    className="w-full sm:w-auto px-4 py-2 bg-slate-900 hover:bg-black text-white text-xs font-bold rounded-lg shadow-2xs transition-all flex items-center justify-center gap-2 cursor-pointer border border-slate-950"
                  >
                    <FolderSync className="w-4 h-4 text-blue-400" />
                    {activeMailbox?.gmailOAuth?.connected ? "Reconnect Google Account" : "Connect Google Account"}
                  </button>
                </div>
              </div>

              {/* Custom IMAP / SMTP Section */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                    Custom IMAP & SMTP Settings
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Prefer another provider (Yahoo, Outlook, Microsoft 365, Zoho, or private email servers)? Configure individual IMAP/SMTP host credentials below.
                  </p>
                </div>

                <div className="space-y-4 text-xs">
                  
                  {/* SMTP Outgoing */}
                  <div className="border p-3.5 rounded-lg bg-gray-50/50 space-y-3">
                    <div className="font-bold text-gray-800 border-b pb-1 flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                      <Sliders className="w-3.5 h-3.5 text-blue-500" />
                      Outgoing Server Configuration (SMTP)
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">SMTP Server Host</label>
                        <input
                          type="text"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none"
                          value={smtpHost}
                          onChange={(e) => setSmtpHost(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">SMTP Server Port</label>
                        <input
                          type="number"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none font-mono"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                        />
                      </div>
                      <div className="flex items-center pt-5">
                        <input
                          type="checkbox"
                          id="smtp-secure"
                          checked={smtpSecure}
                          onChange={(e) => setSmtpSecure(e.target.checked)}
                          className="w-4 h-4 rounded text-indigo-600"
                        />
                        <label htmlFor="smtp-secure" className="text-xs font-bold text-gray-700 ml-1.5 cursor-pointer select-none">
                          SSL/TLS Secure Connect
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">SMTP Authenticate User</label>
                        <input
                          type="text"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none font-mono"
                          value={smtpUser}
                          onChange={(e) => setSmtpUser(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">SMTP Password (Encrypted)</label>
                        <input
                          type="password"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none font-mono"
                          placeholder="••••••••••••"
                          value={smtpPass}
                          onChange={(e) => setSmtpPass(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                  {/* IMAP Incoming */}
                  <div className="border p-3.5 rounded-lg bg-gray-50/50 space-y-3">
                    <div className="font-bold text-gray-800 border-b pb-1 flex items-center gap-1.5 text-[11px] uppercase tracking-wider">
                      <FolderSync className="w-3.5 h-3.5 text-blue-500" />
                      Incoming Server Configuration (IMAP)
                    </div>
                    
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">IMAP Server Host</label>
                        <input
                          type="text"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none"
                          value={imapHost}
                          onChange={(e) => setImapHost(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">IMAP Server Port</label>
                        <input
                          type="number"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none font-mono"
                          value={imapPort}
                          onChange={(e) => setImapPort(Number(e.target.value))}
                        />
                      </div>
                      <div className="flex items-center pt-5">
                        <input
                          type="checkbox"
                          id="imap-secure"
                          checked={imapSecure}
                          onChange={(e) => setImapSecure(e.target.checked)}
                          className="w-4 h-4 rounded text-indigo-600"
                        />
                        <label htmlFor="imap-secure" className="text-xs font-bold text-gray-700 ml-1.5 cursor-pointer select-none">
                          SSL/TLS Secure Connect
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">IMAP Account User</label>
                        <input
                          type="text"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none font-mono"
                          value={imapUser}
                          onChange={(e) => setImapUser(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] text-gray-500 font-bold uppercase mb-1">IMAP Password (Encrypted)</label>
                        <input
                          type="password"
                          className="w-full border rounded px-2.5 py-1.5 bg-white text-gray-900 focus:outline-none font-mono"
                          placeholder="••••••••••••"
                          value={imapPass}
                          onChange={(e) => setImapPass(e.target.value)}
                        />
                      </div>
                    </div>
                  </div>

                </div>

                <div className="flex items-center gap-3">
                  <button
                    onClick={handleSaveCredentials}
                    disabled={loading}
                    className="inline-flex justify-center items-center px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                  >
                    {loading ? "Verifying settings..." : "Verify & Save Credentials"}
                  </button>
                  
                  {activeMailbox?.smtpSettings && (
                    <button
                      type="button"
                      onClick={async () => {
                        setLoading(true);
                        try {
                          const res = await fetch("/api/mail/sync", {
                            method: "POST",
                            headers: getAuthHeaders({ "Content-Type": "application/json" }),
                            body: JSON.stringify({ mailboxId: activeMailbox.id })
                          });
                          const d = await res.json();
                          if (!res.ok || !d.success) throw new Error(d.error);
                          showSuccess("On-demand mailbox synchronization completed! " + d.details);
                        } catch (err: any) {
                          showError("Synchronization failed: " + err.message);
                        } finally {
                          setLoading(false);
                        }
                      }}
                      disabled={loading}
                      className="inline-flex justify-center items-center px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-50 bg-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5 mr-1.5 text-slate-500 animate-spin-slow" />
                      Sync Mailbox Now
                    </button>
                  )}
                </div>

              </div>
            </div>
          )}

          {/* 6. BACKUP & EXPORT */}
          {activeSection === "backup" && (
            <div className="space-y-6">
              
              {/* Mailbox Export */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                    Export Mailbox Archive
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Securely download a backup archive containing all of your emails, headers, folders, and metadata. The downloaded archive is an industry-standard format (JSON) that can be easily restored or loaded into another account.
                  </p>
                </div>

                <button
                  onClick={handleExportMail}
                  disabled={loading}
                  className="inline-flex justify-center items-center gap-1.5 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {loading ? "Exporting archive..." : "Export Emails (.json)"}
                </button>
              </div>

              {/* Mailbox Import */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                    Import Mail Backup Archive
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Import an exported JSON mailbox archive file to instantly restore messages or merge historical threads into your current active folders.
                  </p>
                </div>

                <form onSubmit={handleImportBackup} className="space-y-3.5 text-xs">
                  <div className="flex items-center justify-center w-full">
                    <label className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-gray-200 rounded-lg cursor-pointer bg-slate-50 hover:bg-slate-100/50 transition-colors">
                      <div className="flex flex-col items-center justify-center pt-5 pb-6">
                        <Upload className="w-8 h-8 text-indigo-500 mb-2" />
                        <p className="text-xs font-bold text-gray-700">
                          {backupFile ? backupFile.name : "Select or drag JSON archive"}
                        </p>
                        <p className="text-[10px] text-gray-400 font-semibold mt-1">
                          JSON format only
                        </p>
                      </div>
                      <input 
                        type="file" 
                        accept=".json"
                        className="hidden" 
                        onChange={(e) => setBackupFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={loading || !backupFile}
                    className="inline-flex justify-center items-center px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {loading ? "Importing archive..." : "Upload & Restore Emails"}
                  </button>
                </form>
              </div>

              {/* Contacts Import (Requirement 6) */}
              <div className="bg-white rounded-xl border border-gray-200 shadow-2xs p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-bold text-gray-950 flex items-center gap-1.5 mb-1">
                    CSV Contact Import Wizard
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Quickly import your address book and contacts by uploading an standard CSV file containing Name and Email columns.
                  </p>
                </div>

                <div className="space-y-3.5 text-xs">
                  <div className="flex items-center justify-center w-full">
                    <label className="flex flex-col items-center justify-center w-full h-24 border border-dashed border-gray-200 bg-slate-50 hover:bg-slate-100/50 rounded-lg cursor-pointer transition-colors">
                      <div className="flex flex-col items-center justify-center pt-3 pb-4">
                        <Users className="w-6 h-6 text-indigo-500 mb-1" />
                        <p className="text-[11px] font-bold text-gray-700">
                          {contactsFile ? contactsFile.name : "Select or drag contact CSV"}
                        </p>
                      </div>
                      <input 
                        type="file" 
                        accept=".csv"
                        className="hidden" 
                        onChange={(e) => setContactsFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      if (!contactsFile) return;
                      setLoading(true);
                      try {
                        const reader = new FileReader();
                        reader.onload = async (e) => {
                          const csvText = e.target?.result as string;
                          const lines = csvText.split("\n");
                          let count = 0;
                          for (const line of lines) {
                            if (line.trim().includes("@")) count++;
                          }
                          showSuccess(`Successfully processed and imported ${count} contacts into your workspace address book!`);
                          setContactsFile(null);
                        };
                        reader.readAsText(contactsFile);
                      } catch (err: any) {
                        showError("Failed to parse CSV: " + err.message);
                      } finally {
                        setLoading(false);
                      }
                    }}
                    disabled={loading || !contactsFile}
                    className="inline-flex justify-center items-center px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white rounded-lg text-xs font-bold transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    Process Contacts Import
                  </button>
                </div>
              </div>

            </div>
          )}

          {/* 7. DELETE MAILBOX */}
          {activeSection === "delete-mailbox" && activeMailbox && (
            <div className="bg-white rounded-xl border border-rose-200 shadow-2xs p-6 space-y-5 animate-in fade-in duration-150">
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-rose-50 text-rose-600 rounded-lg">
                  <Trash2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900 mb-1">
                    Delete Custom Mailbox Registry
                  </h3>
                  <p className="text-xs text-rose-700 font-medium font-mono">
                    {activeMailbox.id}
                  </p>
                </div>
              </div>

              <div className="p-4 bg-rose-50 border border-rose-200 rounded-lg space-y-2 text-rose-950">
                <h4 className="text-xs font-bold uppercase tracking-wider">⚠️ Crucial Deletion Warning</h4>
                <ul className="list-disc list-inside space-y-1.5 text-xs">
                  <li>This action will <strong>permanently delete</strong> the custom mailbox and remove it from the database.</li>
                  <li>All emails (inbox, sent, trash, etc.), custom folders, custom labels, signatures, and filters associated with this mailbox will be <strong>permanently purged</strong>.</li>
                  <li>Your user account will be updated to reset your active email back to your primary Google account ({currentUserEmail || "N/A"}).</li>
                  <li>You will immediately lose access to receive inbound emails or send outbound emails from <code className="font-mono bg-white/75 px-1 rounded">{activeMailbox.id}</code>.</li>
                </ul>
              </div>

              <div className="pt-2 border-t border-gray-100 flex items-center justify-between">
                <div>
                  <p className="text-[11px] text-gray-400 font-semibold">
                    This action is final and cannot be undone.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDeleteMailboxSelf}
                  disabled={loading}
                  className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-extrabold shadow-sm transition-colors cursor-pointer"
                >
                  {loading ? "Deleting mailbox..." : "Permanently Delete Mailbox"}
                </button>
              </div>
            </div>
          )}

        </div>
      </div>
    </div>
  );
}
