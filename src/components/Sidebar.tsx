import React, { useState, useMemo } from "react";
import { Folder, Label, Mailbox, isSystemFolder } from "../types";
import { dbService } from "../dbService";
import { 
  Inbox, 
  FileText, 
  Send, 
  Trash, 
  Archive, 
  AlertTriangle, 
  FolderPlus, 
  Tag, 
  Plus, 
  ChevronDown, 
  ChevronRight, 
  Trash2, 
  Mail, 
  Calendar, 
  CheckSquare, 
  Users, 
  FileCode2, 
  BookOpen,
  FolderDot,
  Settings,
  Globe,
  Check,
  X
} from "lucide-react";

interface SidebarProps {
  mailboxes: Mailbox[];
  activeMailbox: Mailbox | null;
  setActiveMailbox: (mailbox: Mailbox) => void;
  unreadCount: number;
  currentFolder: string;
  setCurrentFolder: (folderId: string) => void;
  customFolders: Folder[];
  customLabels: Label[];
  onOpenCompose: () => void;
  onOpenAdmin: () => void;
  onOpenSettings: () => void;
  onOpenCustomDomainPortal?: () => void;
  activeLabels: string[];
  toggleLabelFilter: (labelName: string) => void;
  userPlan: "Free" | "Professional" | "Enterprise";
  userStorageLimit: number;
  subscriptionStatus?: string;
  subscriptionExpiresAt?: number | null;
  totalEmailsCount: number;
  onTriggerUpgrade: () => void;
  currentUserEmail: string;
}

export default function Sidebar({
  mailboxes,
  activeMailbox,
  setActiveMailbox,
  unreadCount,
  currentFolder,
  setCurrentFolder,
  customFolders,
  customLabels,
  onOpenCompose,
  onOpenAdmin,
  onOpenSettings,
  onOpenCustomDomainPortal,
  activeLabels,
  toggleLabelFilter,
  userPlan,
  userStorageLimit,
  subscriptionStatus,
  subscriptionExpiresAt,
  totalEmailsCount,
  onTriggerUpgrade,
  currentUserEmail
}: SidebarProps) {
  // Collapsible sections
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [labelsExpanded, setLabelsExpanded] = useState(true);

  // New Folder / Label creation states & inline confirmation states
  const [showFolderInput, setShowFolderInput] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [showLabelInput, setShowLabelInput] = useState(false);
  const [newLabelName, setNewLabelName] = useState("");
  const [newLabelColor, setNewLabelColor] = useState("bg-red-500");
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [confirmDeleteFolderId, setConfirmDeleteFolderId] = useState<string | null>(null);
  const [confirmDeleteLabelId, setConfirmDeleteLabelId] = useState<string | null>(null);

  const colors = [
    { value: "bg-red-500", label: "Red" },
    { value: "bg-amber-500", label: "Amber" },
    { value: "bg-emerald-500", label: "Green" },
    { value: "bg-blue-500", label: "Blue" },
    { value: "bg-purple-500", label: "Purple" },
    { value: "bg-pink-500", label: "Pink" }
  ];

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMailbox || !newFolderName.trim()) return;
    setSidebarError(null);
    const clean = newFolderName.trim();
    if (isSystemFolder(clean)) {
      setSidebarError(`"${clean}" is a reserved system folder name.`);
      return;
    }
    try {
      await dbService.addCustomFolder(clean, activeMailbox.id);
      setNewFolderName("");
      setShowFolderInput(false);
    } catch (err: any) {
      setSidebarError(err?.message || "Failed to create folder");
    }
  };

  const handleCreateLabel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeMailbox || !newLabelName.trim()) return;
    setSidebarError(null);
    try {
      await dbService.addCustomLabel(newLabelName, newLabelColor, activeMailbox.id);
      setNewLabelName("");
      setShowLabelInput(false);
    } catch (err: any) {
      setSidebarError(err?.message || "Failed to create label");
    }
  };

  const handleConfirmDeleteFolder = async (folderId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSidebarError(null);
    try {
      await dbService.deleteCustomFolder(folderId, activeMailbox?.id);
      setConfirmDeleteFolderId(null);
      if (currentFolder === folderId) {
        setCurrentFolder("inbox");
      }
    } catch (err: any) {
      setSidebarError(err?.message || "Failed to delete folder");
    }
  };

  const handleConfirmDeleteLabel = async (labelId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSidebarError(null);
    try {
      await dbService.deleteCustomLabel(labelId);
      setConfirmDeleteLabelId(null);
    } catch (err: any) {
      setSidebarError(err?.message || "Failed to delete label");
    }
  };

  // Memoize valid custom folders (strictly non-system, unique by normalized name)
  const validCustomFolders = useMemo(() => {
    const seen = new Set<string>();
    const list: Folder[] = [];
    for (const f of customFolders) {
      if (!f || !f.name) continue;
      if (isSystemFolder(f.name) || isSystemFolder(f.id)) continue;
      const norm = f.name.trim().toLowerCase();
      if (!seen.has(norm)) {
        seen.add(norm);
        list.push(f);
      }
    }
    return list;
  }, [customFolders]);

  // Default system folders definition
  const systemFolders = [
    { id: "inbox", label: "Inbox", icon: Inbox, badge: unreadCount },
    { id: "drafts", label: "Drafts", icon: FileText },
    { id: "sent", label: "Sent", icon: Send },
    { id: "archive", label: "Archive", icon: Archive },
    { id: "spam", label: "Spam", icon: AlertTriangle },
    { id: "trash", label: "Trash", icon: Trash }
  ];

  return (
    <div id="zoho-sidebar" className="w-full h-full bg-white text-gray-700 flex flex-row select-none">
      {/* 1. Left Extreme Utility Strip (Zoho Ecosystem panel) - Custom Navy Dark background as requested */}
      <div className="w-14 lg:w-16 bg-[#2c3e50] flex flex-col items-center py-4 justify-between flex-shrink-0 text-gray-300">
        <div className="flex flex-col gap-5 items-center w-full">
          {/* Main Logo Container */}
          <div className="flex flex-col items-center gap-1">
            <div className="grid grid-cols-2 gap-0.5 w-8 h-8 p-1.5 bg-blue-600 rounded">
              <div className="bg-white rounded-xs opacity-90"></div>
              <div className="bg-white rounded-xs opacity-60"></div>
              <div className="bg-white rounded-xs opacity-60"></div>
              <div className="bg-white rounded-xs opacity-30"></div>
            </div>
            <span className="text-[9px] font-bold tracking-tight text-blue-200 leading-none">Tonygists</span>
          </div>

          <hr className="w-8 border-gray-600/30" />

          {/* Apps panel */}
          <div className="flex flex-col gap-3 items-center w-full">
            <button className="p-2 bg-blue-500/25 text-blue-300 rounded-lg cursor-pointer" title="Mail">
              <Mail className="w-5 h-5" />
            </button>
            <button 
              onClick={onOpenSettings}
              className="p-2 text-gray-400 hover:bg-white/5 hover:text-white rounded-lg transition-colors cursor-pointer animate-pulse-slow" 
              title="Mailbox Preferences & Sync"
            >
              <Settings className="w-5 h-5" />
            </button>
            <button className="p-2 text-gray-400 hover:bg-white/5 hover:text-white rounded-lg transition-colors cursor-pointer" title="Calendar (Simulated)">
              <Calendar className="w-5 h-5" />
            </button>
            <button className="p-2 text-gray-400 hover:bg-white/5 hover:text-white rounded-lg transition-colors cursor-pointer" title="Tasks (Simulated)">
              <CheckSquare className="w-5 h-5" />
            </button>
            <button className="p-2 text-gray-400 hover:bg-white/5 hover:text-white rounded-lg transition-colors cursor-pointer" title="Contacts (Simulated)">
              <Users className="w-5 h-5" />
            </button>
            <button className="p-2 text-gray-400 hover:bg-white/5 hover:text-white rounded-lg transition-colors cursor-pointer" title="Notes (Simulated)">
              <BookOpen className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Console indicator */}
        <button 
          onClick={onOpenAdmin}
          className="p-2 text-emerald-400 hover:bg-white/5 rounded-lg transition-colors group" 
          title="Admin Control Panel"
        >
          <FileCode2 className="w-5 h-5 group-hover:scale-105 transition-transform" />
        </button>
      </div>

      {/* 2. Main Mail Navigation Hierarchy */}
      <div className="flex-1 min-w-0 flex flex-col justify-between pt-4 overflow-hidden bg-white text-gray-700">
        {/* Navigation lists */}
        <div className="space-y-4 flex-1 min-h-0 overflow-y-auto px-3 pb-3">
          
          {/* Active Profile Switcher */}
          <div className="bg-gray-50 p-2.5 rounded-md border border-gray-200 space-y-1.5">
            <label className="block text-[9px] uppercase font-bold text-gray-400 tracking-wider">Active Mailbox</label>
            {["tonygiststv@gmail.com", "tonygists@gmail.com", "tonygists2@gmail.com", "tonygiststv@tonygistsmail.name.ng"].includes(currentUserEmail.trim().toLowerCase()) || 
            ["tonygiststv@tonygistsmail.name.ng", "tony@tonygists.name.ng", "tonygists@tonygists.name.ng", "tonygists@tonygistsmail.name.ng", "tony@tonygistsmail.name.ng"].includes(activeMailbox?.id?.toLowerCase()) ||
            mailboxes.length > 1 ? (
              <select
                value={activeMailbox?.id || ""}
                onChange={(e) => {
                  const selected = mailboxes.find(m => m.id === e.target.value);
                  if (selected) setActiveMailbox(selected);
                }}
                className="w-full bg-white text-gray-700 text-xs py-1 px-2 rounded border border-gray-300 outline-none focus:border-blue-500 cursor-pointer"
              >
                {mailboxes.map(m => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.id})
                  </option>
                ))}
              </select>
            ) : (
              <div className="w-full bg-white text-gray-700 text-xs py-1.5 px-2 rounded border border-gray-200 font-semibold truncate">
                {activeMailbox?.name || "My Mailbox"}
                <div className="text-[10px] text-gray-400 font-normal truncate mt-0.5">{activeMailbox?.id}</div>
              </div>
            )}
          </div>

          {/* New Mail Compose Trigger */}
          <button
            onClick={onOpenCompose}
            className="w-full py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-semibold text-sm rounded-md shadow-2xs transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> New Mail
          </button>

          {/* Custom Domain Request Module Trigger */}
          {onOpenCustomDomainPortal && (
            <button
              onClick={onOpenCustomDomainPortal}
              className="w-full py-1.5 bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 text-white font-bold text-xs rounded-md shadow-2xs transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 animate-pulse" /> Custom Domains & Services
            </button>
          )}

          {sidebarError && (
            <div className="px-2.5 py-2 bg-red-50 border border-red-200 rounded text-[11px] text-red-700 flex items-center justify-between gap-1.5">
              <span className="leading-snug">{sidebarError}</span>
              <button
                type="button"
                onClick={() => setSidebarError(null)}
                className="text-red-500 hover:text-red-700 cursor-pointer flex-shrink-0"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* System Folders list */}
          <div className="space-y-0.5">
            {systemFolders.map((folder) => {
              const IconComp = folder.icon;
              const isSelected = currentFolder === folder.id;
              return (
                <button
                  key={folder.id}
                  onClick={() => {
                    setCurrentFolder(folder.id);
                  }}
                  className={`w-full flex items-center gap-2.5 px-3 py-1.5 rounded-md text-sm transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-blue-50 text-blue-700 font-semibold"
                      : "hover:bg-gray-100 text-gray-600 hover:text-gray-950"
                  }`}
                >
                  <IconComp className={`w-4 h-4 ${isSelected ? "text-blue-600" : "text-gray-400"}`} />
                  <span>{folder.label}</span>
                  {folder.badge !== undefined && folder.badge > 0 && (
                    <span className="ml-auto text-[10px] bg-blue-200 text-blue-800 px-1.5 rounded-full font-bold">
                      {folder.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Custom Folders section */}
          <div className="space-y-0.5 pt-2 border-t border-gray-100">
            <div className="flex items-center justify-between text-[10px] font-bold text-gray-400 px-3 uppercase tracking-wider mb-1">
              <button 
                type="button"
                onClick={() => setFoldersExpanded(!foldersExpanded)}
                className="flex items-center gap-1 hover:text-gray-600"
              >
                {foldersExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <span>Folders</span>
              </button>
              <button 
                type="button"
                onClick={() => setShowFolderInput(!showFolderInput)} 
                className="hover:text-blue-600 text-gray-400"
                title="Create Folder"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {showFolderInput && (
              <form onSubmit={handleCreateFolder} className="mt-1 px-3">
                <input
                  type="text"
                  required
                  autoFocus
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="New folder..."
                  className="w-full bg-white text-gray-800 text-xs py-1 px-2 border border-gray-300 rounded outline-none focus:border-blue-500"
                />
              </form>
            )}

            {foldersExpanded && (
              <div className="space-y-0.5 pl-1">
                {validCustomFolders.length === 0 ? (
                  <span className="block text-xs text-gray-400 px-3 py-1">No custom folders.</span>
                ) : (
                  validCustomFolders.map((folder) => {
                    const isSelected = currentFolder === folder.id;
                    return (
                      <div
                        key={folder.id}
                        onClick={() => setCurrentFolder(folder.id)}
                        className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition-colors cursor-pointer group ${
                          isSelected ? "bg-blue-50 text-blue-700 font-semibold" : "hover:bg-gray-100 text-gray-600 hover:text-gray-950"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <FolderDot className="w-3.5 h-3.5 text-blue-500 flex-shrink-0" />
                          <span className="truncate">{folder.name}</span>
                        </div>
                        {confirmDeleteFolderId === folder.id ? (
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => handleConfirmDeleteFolder(folder.id, e)}
                              className="p-0.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                              title="Confirm delete folder"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteFolderId(null);
                              }}
                              className="p-0.5 text-gray-400 hover:bg-gray-200 rounded cursor-pointer"
                              title="Cancel"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteFolderId(folder.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 transition-opacity p-0.5 cursor-pointer"
                            title="Delete folder"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

          {/* Custom Labels section */}
          <div className="space-y-0.5 pt-2 border-t border-gray-100">
            <div className="flex items-center justify-between text-[10px] font-bold text-gray-400 px-3 uppercase tracking-wider mb-1">
              <button 
                type="button"
                onClick={() => setLabelsExpanded(!labelsExpanded)}
                className="flex items-center gap-1 hover:text-gray-600"
              >
                {labelsExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <span>Labels</span>
              </button>
              <button 
                type="button"
                onClick={() => setShowLabelInput(!showLabelInput)} 
                className="hover:text-blue-600 text-gray-400"
                title="Create Label"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {showLabelInput && (
              <form onSubmit={handleCreateLabel} className="mt-1 px-3 space-y-1.5">
                <input
                  type="text"
                  required
                  autoFocus
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  placeholder="Label tag..."
                  className="w-full bg-white text-gray-800 text-xs py-1 px-2 border border-gray-300 rounded outline-none focus:border-blue-500"
                />
                <div className="flex items-center gap-1 justify-between">
                  <div className="flex gap-1">
                    {colors.map((c) => (
                      <button
                        key={c.value}
                        type="button"
                        onClick={() => setNewLabelColor(c.value)}
                        className={`w-3 h-3 rounded-full ${c.value} ${
                          newLabelColor === c.value ? "ring-2 ring-blue-500 ring-offset-1" : ""
                        }`}
                        title={c.label}
                      />
                    ))}
                  </div>
                  <button type="submit" className="px-2 py-0.5 bg-blue-600 text-white rounded text-[9px] font-bold hover:bg-blue-700">Add</button>
                </div>
              </form>
            )}

            {labelsExpanded && (
              <div className="space-y-0.5 pl-1">
                {customLabels.length === 0 ? (
                  <span className="block text-xs text-gray-400 px-3 py-1">No labels.</span>
                ) : (
                  customLabels.map((label) => {
                    const isSelected = activeLabels.includes(label.name);
                    return (
                      <div
                        key={label.id}
                        onClick={() => toggleLabelFilter(label.name)}
                        className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition-colors cursor-pointer group ${
                          isSelected ? "bg-blue-50 text-blue-700 font-semibold" : "hover:bg-gray-100 text-gray-600 hover:text-gray-950"
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={`w-2 h-2 rounded-full flex-shrink-0 ${label.color}`} />
                          <span className={`truncate ${isSelected ? "font-bold text-blue-700" : ""}`}>{label.name}</span>
                        </div>
                        {confirmDeleteLabelId === label.id ? (
                          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              onClick={(e) => handleConfirmDeleteLabel(label.id, e)}
                              className="p-0.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                              title="Confirm delete label"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmDeleteLabelId(null);
                              }}
                              className="p-0.5 text-gray-400 hover:bg-gray-200 rounded cursor-pointer"
                              title="Cancel"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteLabelId(label.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 text-gray-400 hover:text-red-500 transition-opacity p-0.5 cursor-pointer"
                            title="Delete label"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>

        </div>

        {/* Disk Space Meter & Upgrade Options */}
        <div className="p-3 border-t border-gray-100 bg-white space-y-2 flex-shrink-0">
          <div className="flex items-center justify-between text-[10px] font-bold text-gray-500 px-1">
            <span className="uppercase text-[9px] font-extrabold tracking-wider bg-blue-50 text-blue-700 px-1.5 py-0.5 rounded border border-blue-200">
              {userPlan} Space
            </span>
            <button
              onClick={onTriggerUpgrade}
              className="text-blue-600 hover:text-blue-800 font-extrabold hover:underline cursor-pointer flex items-center gap-0.5"
            >
              {subscriptionStatus === "expiring_soon" || subscriptionStatus === "expired"
                ? "[Renew]"
                : userPlan === "Free"
                ? "[Upgrade]"
                : "[Manage]"}
            </button>
          </div>

          <div className="flex items-center space-x-2 text-[10px] text-gray-500 px-1">
            <div className="w-full bg-gray-200 h-1.5 rounded-full overflow-hidden">
              <div 
                className="bg-blue-600 h-1.5 rounded-full transition-all duration-500"
                style={{ 
                  width: `${Math.min(
                    100, 
                    Math.max(4, ((148 * 1024 * 1024 + totalEmailsCount * 8 * 1024 * 1024) / userStorageLimit) * 100)
                  )}%` 
                }}
              />
            </div>
            <span className="shrink-0 font-bold text-gray-700 font-mono">
              {((148 * 1024 * 1024 + totalEmailsCount * 8 * 1024 * 1024) / (1024 * 1024 * 1024)).toFixed(2)} GB / {(userStorageLimit / (1024 * 1024 * 1024)).toFixed(0)} GB
            </span>
          </div>

          {subscriptionExpiresAt && (userPlan !== "Free" || subscriptionStatus === "expired") && (
            <div
              className={`text-center text-[9px] font-semibold px-1 ${
                subscriptionStatus === "expired"
                  ? "text-red-600"
                  : subscriptionStatus === "expiring_soon"
                  ? "text-amber-600"
                  : "text-gray-500"
              }`}
            >
              {subscriptionStatus === "expired"
                ? `Plan expired ${new Date(subscriptionExpiresAt).toLocaleDateString()}`
                : `Renews manually · Exp ${new Date(subscriptionExpiresAt).toLocaleDateString()}`}
            </div>
          )}

          <div className="text-center text-[10px] text-gray-400 font-bold tracking-tight">
            Tonygists Mail Workplace
          </div>
        </div>
      </div>
    </div>
  );
}
