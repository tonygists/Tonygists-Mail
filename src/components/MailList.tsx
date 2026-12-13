import React, { useState, useEffect, useMemo } from "react";
import { Email, Folder, Label } from "../types";
import { 
  Search, 
  Trash2, 
  Mail, 
  MailOpen, 
  Star, 
  Flag, 
  FolderSymlink, 
  Tag, 
  ChevronDown, 
  Clock, 
  ArrowUpDown, 
  Filter,
  CheckSquare,
  Square,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Archive,
  Inbox,
  AlertTriangle,
  Plus,
  Minus
} from "lucide-react";

const getSnippet = (body: string): string => {
  if (!body) return "This email has no message content.";
  // Only process first 2000 characters to avoid regex bottleneck on large bodies
  const safeBody = body.length > 2000 ? body.substring(0, 2000) : body;
  const trimmed = safeBody.trim();
  if (trimmed.includes("[Email Content Payload]") || trimmed.includes("[Raw Message Content / Source]") || trimmed.startsWith("{")) {
    return "This email has no message content.";
  }
  const clean = safeBody.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return clean.substring(0, 100) + (clean.length > 100 ? "..." : "");
};

type BulkActionResult = Promise<{ succeededIds?: string[]; failedIds?: any[] } | void> | void;

interface MailListProps {
  emails: Email[];
  customFolders: Folder[];
  customLabels: Label[];
  selectedEmailId: string | null;
  onSelectEmail: (email: Email) => void;
  onUpdateReadStatus: (id: string, read: boolean) => void;
  onToggleStar: (id: string, starred: boolean) => void;
  onToggleFlag: (id: string, flagged: boolean) => void;
  onMoveToFolder: (id: string, folder: string) => void;
  onDeleteEmail: (id: string) => void;
  onUpdateLabels: (id: string, labels: string[]) => void;
  onRestoreEmail?: (id: string) => void;
  onBulkRestoreEmails?: (ids: string[]) => BulkActionResult;
  onBulkDeleteEmails?: (ids: string[]) => BulkActionResult;
  onBulkMoveToFolder?: (ids: string[], folder: string) => BulkActionResult;
  onBulkUpdateReadStatus?: (ids: string[], read: boolean) => BulkActionResult;
  onBulkToggleStar?: (ids: string[], starred: boolean) => BulkActionResult;
  onBulkToggleFlag?: (ids: string[], flagged: boolean) => BulkActionResult;
  onBulkUpdateLabels?: (
    ids: string[],
    options: { labels?: string[]; addLabels?: string[]; removeLabels?: string[] }
  ) => BulkActionResult;
  onEmptyTrash?: () => void;
  currentFolderName: string;
  page?: number;
  onPrevPage?: () => void;
  onNextPage?: () => void;
  hasMore?: boolean;
  onManualRefresh?: () => void;
  isRefreshing?: boolean;
  restoringIds?: string[];
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  filterType?: "all" | "unread" | "starred" | "flagged";
  onFilterChange?: (filter: "all" | "unread" | "starred" | "flagged") => void;
  searchQuery?: string;
  onSearchChange?: (query: string) => void;
  sortOrder?: "desc" | "asc";
  onSortOrderChange?: (sort: "desc" | "asc") => void;
}

export default function MailList({
  emails,
  customFolders,
  customLabels,
  selectedEmailId,
  onSelectEmail,
  onUpdateReadStatus,
  onToggleStar,
  onToggleFlag,
  onMoveToFolder,
  onDeleteEmail,
  onUpdateLabels,
  onRestoreEmail,
  onBulkRestoreEmails,
  onBulkDeleteEmails,
  onBulkMoveToFolder,
  onBulkUpdateReadStatus,
  onBulkToggleStar,
  onBulkToggleFlag,
  onBulkUpdateLabels,
  onEmptyTrash,
  currentFolderName,
  page = 1,
  onPrevPage,
  onNextPage,
  hasMore = false,
  onManualRefresh,
  isRefreshing = false,
  restoringIds = [],
  isLoading = false,
  error = null,
  onRetry,
  filterType: controlledFilterType,
  onFilterChange,
  searchQuery: controlledSearchQuery,
  onSearchChange,
  sortOrder: controlledSortOrder,
  onSortOrderChange
}: MailListProps) {
  const [internalSearchQuery, setInternalSearchQuery] = useState("");
  const [internalFilterType, setInternalFilterType] = useState<"all" | "unread" | "starred" | "flagged">("all");
  const [internalSortOrder, setInternalSortOrder] = useState<"desc" | "asc">("desc");

  const searchQuery = controlledSearchQuery !== undefined ? controlledSearchQuery : internalSearchQuery;
  const setSearchQuery = (nextQuery: string) => {
    if (onSearchChange) {
      onSearchChange(nextQuery);
    } else {
      setInternalSearchQuery(nextQuery);
    }
  };

  const filterType = controlledFilterType !== undefined ? controlledFilterType : internalFilterType;
  const setFilterType = (nextFilter: "all" | "unread" | "starred" | "flagged") => {
    if (onFilterChange) {
      onFilterChange(nextFilter);
    } else {
      setInternalFilterType(nextFilter);
    }
  };

  const sortOrder = controlledSortOrder !== undefined ? controlledSortOrder : internalSortOrder;
  const setSortOrder = (nextSort: "desc" | "asc") => {
    if (onSortOrderChange) {
      onSortOrderChange(nextSort);
    } else {
      setInternalSortOrder(nextSort);
    }
  };

  // Selection state & in-flight lock
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);

  // Dropdowns state
  const [showFolderDropdown, setShowFolderDropdown] = useState(false);
  const [showLabelDropdown, setShowLabelDropdown] = useState(false);

  // Filter & Search logic
  const filteredEmails = useMemo(() => {
    return emails
      .filter((email) => {
        if (!email) return false;
        // 1. Sorter/Filter type
        const isReadStatus = Boolean(email.read ?? (email as any).isRead);
        if (filterType === "unread" && isReadStatus) return false;
        if (filterType === "starred" && !email.starred) return false;
        if (filterType === "flagged" && !email.flagged) return false;

        // 2. Search query
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          if ((email as any)._matchedQuery && String((email as any)._matchedQuery).toLowerCase() === q) {
            return true;
          }
          const subjectMatch = (email.subject || "").toLowerCase().includes(q);
          const htmlMatch = ((email as any).html || "").toLowerCase().includes(q);
          const htmlBodyMatch = ((email as any).htmlBody || "").toLowerCase().includes(q);
          const textBodyMatch = ((email as any).textBody || "").toLowerCase().includes(q);
          const bodyMatch = (email.body || "").toLowerCase().includes(q) || htmlMatch || htmlBodyMatch || textBodyMatch;
          const senderMatch = (email.fromName || "").toLowerCase().includes(q) || (email.from || "").toLowerCase().includes(q);
          const recipientMatch = (email.to || "").toLowerCase().includes(q);
          return subjectMatch || bodyMatch || senderMatch || recipientMatch;
        }
        return true;
      })
      .sort((a, b) => {
        return sortOrder === "desc" ? (b.timestamp || 0) - (a.timestamp || 0) : (a.timestamp || 0) - (b.timestamp || 0);
      });
  }, [emails, filterType, searchQuery, sortOrder]);

  // Clear selection when folder changes
  useEffect(() => {
    setSelectedIds([]);
    setShowFolderDropdown(false);
    setShowLabelDropdown(false);
  }, [currentFolderName]);

  // Prune selection when filters or underlying emails change so hidden/stale IDs never trigger actions
  const visibleIdsSignature = filteredEmails.map(e => e.id).join("|");
  useEffect(() => {
    const visibleSet = new Set(filteredEmails.map(e => e.id));
    setSelectedIds(prev => {
      const next = prev.filter(id => visibleSet.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [visibleIdsSignature]);

  const reconcileSelectionAfterBulk = (targetIds: string[], res: any) => {
    if (res && Array.isArray(res.succeededIds)) {
      const succeededSet = new Set<string>(res.succeededIds);
      setSelectedIds(prev => prev.filter(id => !succeededSet.has(id)));
    } else {
      const targetSet = new Set<string>(targetIds);
      setSelectedIds(prev => prev.filter(id => !targetSet.has(id)));
    }
  };

  // Selection handlers
  const handleSelectAll = () => {
    if (filteredEmails.length === 0) return;
    if (selectedIds.length === filteredEmails.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredEmails.map(e => e.id));
    }
  };

  const handleToggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (selectedIds.includes(id)) {
      setSelectedIds(selectedIds.filter(item => item !== id));
    } else {
      setSelectedIds([...selectedIds, id]);
    }
  };

  // Bulk operations (locked via bulkBusy, strictly reconciled against server confirmation)
  const handleBulkDelete = async () => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setBulkBusy(true);
    try {
      if (onBulkDeleteEmails) {
        const res = await onBulkDeleteEmails(targetIds);
        reconcileSelectionAfterBulk(targetIds, res);
      } else {
        for (const id of targetIds) {
          await Promise.resolve(onDeleteEmail(id));
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkMarkRead = async (read: boolean) => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setBulkBusy(true);
    try {
      if (onBulkUpdateReadStatus) {
        const res = await onBulkUpdateReadStatus(targetIds, read);
        reconcileSelectionAfterBulk(targetIds, res);
      } else {
        for (const id of targetIds) {
          await Promise.resolve(onUpdateReadStatus(id, read));
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkStar = async (starred: boolean) => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setBulkBusy(true);
    try {
      if (onBulkToggleStar) {
        const res = await onBulkToggleStar(targetIds, starred);
        reconcileSelectionAfterBulk(targetIds, res);
      } else {
        for (const id of targetIds) {
          await Promise.resolve(onToggleStar(id, starred));
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkFlag = async (flagged: boolean) => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setBulkBusy(true);
    try {
      if (onBulkToggleFlag) {
        const res = await onBulkToggleFlag(targetIds, flagged);
        reconcileSelectionAfterBulk(targetIds, res);
      } else {
        for (const id of targetIds) {
          await Promise.resolve(onToggleFlag(id, flagged));
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkRestore = async () => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setBulkBusy(true);
    try {
      if (onBulkRestoreEmails) {
        const res = await onBulkRestoreEmails(targetIds);
        reconcileSelectionAfterBulk(targetIds, res);
      } else if (onRestoreEmail) {
        for (const id of targetIds) {
          await Promise.resolve(onRestoreEmail(id));
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkMoveFolder = async (folderId: string) => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setShowFolderDropdown(false);
    setBulkBusy(true);
    try {
      if (onBulkMoveToFolder) {
        const res = await onBulkMoveToFolder(targetIds, folderId);
        reconcileSelectionAfterBulk(targetIds, res);
      } else {
        for (const id of targetIds) {
          await Promise.resolve(onMoveToFolder(id, folderId));
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const handleBulkApplyLabel = async (labelName: string, mode: "add" | "remove") => {
    if (bulkBusy || selectedIds.length === 0) return;
    const targetIds = [...selectedIds];
    setShowLabelDropdown(false);
    setBulkBusy(true);
    try {
      if (onBulkUpdateLabels) {
        const res = await onBulkUpdateLabels(
          targetIds,
          mode === "add" ? { addLabels: [labelName] } : { removeLabels: [labelName] }
        );
        reconcileSelectionAfterBulk(targetIds, res);
      } else {
        for (const id of targetIds) {
          const email = emails.find(e => e.id === id);
          if (email) {
            const current = email.labels || [];
            const next = mode === "add"
              ? (current.includes(labelName) ? current : [...current, labelName])
              : current.filter(l => l !== labelName);
            await Promise.resolve(onUpdateLabels(id, next));
          }
        }
        setSelectedIds([]);
      }
    } finally {
      setBulkBusy(false);
    }
  };

  const formatEmailDate = (timestamp: any) => {
    let dateObj: Date | null = null;
    if (typeof timestamp === "number" && !isNaN(timestamp)) {
      dateObj = new Date(timestamp);
    } else if (typeof timestamp === "string" && timestamp.trim()) {
      const parsed = Date.parse(timestamp);
      if (!isNaN(parsed)) {
        dateObj = new Date(parsed);
      }
    }
    
    if (!dateObj || isNaN(dateObj.getTime())) {
      dateObj = new Date();
    }
    
    const today = new Date();
    if (dateObj.toDateString() === today.toDateString()) {
      return dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    
    const yesterday = new Date(today);
    yesterday.setDate(today.getDate() - 1);
    if (dateObj.toDateString() === yesterday.toDateString()) {
      return "Yesterday";
    }

    return dateObj.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  return (
    <div id="mail-list-panel" className="w-full min-w-0 bg-white flex flex-col h-full select-text">
      
      {/* 1. List Search & Sorter panel */}
      <div className="p-3 border-b border-gray-100 space-y-2 flex-shrink-0 bg-white">
        <div className="relative">
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search emails in ${currentFolderName}...`}
            className="w-full pl-8 pr-3 py-1 bg-gray-100 border-none rounded-md text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white"
          />
          <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1.5" />
        </div>

        <div className="flex items-center justify-between text-xs text-gray-500">
          <div className="flex items-center gap-0.5 font-medium bg-gray-100 p-0.5 rounded-md">
            {(["all", "unread", "starred", "flagged"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setFilterType(t)}
                className={`px-1.5 py-0.5 rounded-xs capitalize transition-all text-[10px] ${
                  filterType === t 
                    ? "bg-white text-gray-900 shadow-2xs font-semibold" 
                    : "hover:text-gray-800"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {onManualRefresh && (
              <button
                onClick={onManualRefresh}
                disabled={isRefreshing}
                className={`p-1 hover:bg-gray-100 rounded text-gray-600 transition-colors cursor-pointer ${
                  isRefreshing ? "animate-spin text-blue-600" : ""
                }`}
                title="Refresh Emails"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              onClick={() => setSortOrder(sortOrder === "desc" ? "asc" : "desc")}
              className="p-1 hover:bg-gray-100 rounded text-gray-600 transition-colors"
              title={sortOrder === "desc" ? "Sorted: Newest First (click for Oldest First)" : "Sorted: Oldest First (click for Newest First)"}
            >
              <ArrowUpDown className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Empty Trash banner if viewing Trash folder */}
      {currentFolderName.toLowerCase().includes("trash") && emails.length > 0 && (
        <div className="bg-amber-50 border-b border-amber-200 px-3 py-2 flex items-center justify-between flex-shrink-0">
          <div className="text-xs text-amber-800 font-medium flex items-center gap-1.5">
            <Trash2 className="w-3.5 h-3.5 text-amber-600" />
            <span>Trash items are automatically cleaned up or can be emptied permanently.</span>
          </div>
          {onEmptyTrash && (
            <button
              type="button"
              onClick={onEmptyTrash}
              className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-bold text-[10px] uppercase rounded transition-colors shadow-2xs cursor-pointer flex-shrink-0"
            >
              Empty Trash Now
            </button>
          )}
        </div>
      )}

      {/* 2. Bulk/Multi-select Actions Toolbar (Visible when items selected) */}
      <div className="bg-gray-50/90 px-2.5 py-1.5 border-b border-gray-100 flex items-center justify-between gap-1 flex-shrink-0 min-h-[38px]">
        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button 
            type="button"
            onClick={handleSelectAll}
            disabled={bulkBusy || filteredEmails.length === 0}
            className="text-gray-500 hover:text-gray-800 cursor-pointer disabled:opacity-40"
            title={selectedIds.length === filteredEmails.length && filteredEmails.length > 0 ? "Deselect All" : "Select All"}
          >
            {selectedIds.length === filteredEmails.length && filteredEmails.length > 0 ? (
              <CheckSquare className="w-4 h-4 text-blue-600" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>
          
          {selectedIds.length > 0 && (
            <span className="text-[11px] font-semibold text-blue-700 whitespace-nowrap">{selectedIds.length} Selected</span>
          )}
        </div>

        {selectedIds.length > 0 && (
          <div className="flex items-center flex-wrap justify-end gap-0.5">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkMarkRead(true)}
              className="p-1 hover:bg-gray-200 text-gray-600 hover:text-gray-800 rounded cursor-pointer disabled:opacity-40"
              title="Mark Read"
            >
              <MailOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkMarkRead(false)}
              className="p-1 hover:bg-gray-200 text-gray-600 hover:text-gray-800 rounded cursor-pointer disabled:opacity-40"
              title="Mark Unread"
            >
              <Mail className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkStar(true)}
              className="p-1 hover:bg-gray-200 text-amber-500 hover:text-amber-600 rounded cursor-pointer disabled:opacity-40"
              title="Star Selected"
            >
              <Star className="w-3.5 h-3.5 fill-amber-500" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkStar(false)}
              className="p-1 hover:bg-gray-200 text-gray-500 hover:text-gray-700 rounded cursor-pointer disabled:opacity-40"
              title="Unstar Selected"
            >
              <Star className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkFlag(true)}
              className="p-1 hover:bg-gray-200 text-indigo-600 hover:text-indigo-700 rounded cursor-pointer disabled:opacity-40"
              title="Flag Selected"
            >
              <Flag className="w-3.5 h-3.5 fill-indigo-600" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkFlag(false)}
              className="p-1 hover:bg-gray-200 text-gray-500 hover:text-gray-700 rounded cursor-pointer disabled:opacity-40"
              title="Unflag Selected"
            >
              <Flag className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkMoveFolder("archive")}
              className="p-1 hover:bg-gray-200 text-gray-600 hover:text-gray-900 rounded cursor-pointer disabled:opacity-40"
              title="Archive Selected"
            >
              <Archive className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkMoveFolder("inbox")}
              className="p-1 hover:bg-gray-200 text-gray-600 hover:text-blue-700 rounded cursor-pointer disabled:opacity-40"
              title="Move Selected to Inbox"
            >
              <Inbox className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => handleBulkMoveFolder("spam")}
              className="p-1 hover:bg-gray-200 text-gray-600 hover:text-amber-600 rounded cursor-pointer disabled:opacity-40"
              title="Mark Selected as Spam"
            >
              <AlertTriangle className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={handleBulkDelete}
              className="p-1 hover:bg-gray-200 text-gray-600 hover:text-red-600 rounded cursor-pointer disabled:opacity-40"
              title="Delete Selected"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>

            {(currentFolderName.toLowerCase().includes("trash") || selectedIds.some(id => {
              const e = emails.find(m => m.id === id);
              return e?.folder === "trash" || (e as any)?.deleted;
            })) && (
              <button
                type="button"
                disabled={bulkBusy || selectedIds.some(id => restoringIds.includes(id))}
                onClick={handleBulkRestore}
                className="p-1 hover:bg-gray-200 text-blue-600 hover:text-blue-800 rounded cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                title="Restore Selected from Trash"
              >
                <RotateCcw className={bulkBusy ? "w-3.5 h-3.5 animate-spin" : "w-3.5 h-3.5"} />
              </button>
            )}
            
            {/* Move to folder */}
            <div className="relative">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setShowFolderDropdown(!showFolderDropdown);
                  setShowLabelDropdown(false);
                }}
                className="p-1 hover:bg-gray-200 text-gray-600 hover:text-gray-800 rounded cursor-pointer disabled:opacity-40"
                title="Move to folder"
              >
                <FolderSymlink className="w-3.5 h-3.5" />
              </button>
              {showFolderDropdown && (
                <div className="absolute right-0 top-6 mt-1 w-44 bg-white border border-gray-200 shadow-lg rounded-md py-1 z-30">
                  <div className="text-[9px] uppercase font-bold text-gray-400 px-3 py-0.5 border-b border-gray-100">Move to:</div>
                  {(["inbox", "archive", "spam", "trash"] as const).map(folder => (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => handleBulkMoveFolder(folder)}
                      className="w-full text-left px-3 py-1 text-xs text-gray-700 hover:bg-gray-100 capitalize cursor-pointer"
                    >
                      {folder}
                    </button>
                  ))}
                  {customFolders.map(folder => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => handleBulkMoveFolder(folder.id)}
                      className="w-full text-left px-3 py-1 text-xs text-gray-700 hover:bg-gray-100 cursor-pointer"
                    >
                      {folder.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Apply or Remove Labels */}
            <div className="relative">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setShowLabelDropdown(!showLabelDropdown);
                  setShowFolderDropdown(false);
                }}
                className="p-1 hover:bg-gray-200 text-gray-600 hover:text-gray-800 rounded cursor-pointer disabled:opacity-40"
                title="Add or Remove Labels"
              >
                <Tag className="w-3.5 h-3.5" />
              </button>
              {showLabelDropdown && (
                <div className="absolute right-0 top-6 mt-1 w-52 bg-white border border-gray-200 shadow-lg rounded-md py-1 z-30">
                  <div className="text-[9px] uppercase font-bold text-gray-400 px-3 py-1 border-b border-gray-100">Add / Remove Labels:</div>
                  {customLabels.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-gray-400">No labels available.</div>
                  ) : (
                    customLabels.map(label => (
                      <div
                        key={label.id}
                        className="px-2.5 py-1 text-xs text-gray-700 hover:bg-gray-50 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className={`w-2 h-2 rounded-full flex-shrink-0 ${label.color}`} />
                          <span className="truncate">{label.name}</span>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                          <button
                            type="button"
                            onClick={() => handleBulkApplyLabel(label.name, "add")}
                            className="p-1 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded cursor-pointer"
                            title={`Add label "${label.name}"`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleBulkApplyLabel(label.name, "remove")}
                            className="p-1 bg-red-50 hover:bg-red-100 text-red-700 rounded cursor-pointer"
                            title={`Remove label "${label.name}"`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. Scrollable list of email items */}
      <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
        {error && !isLoading && (
          <div className="p-3 bg-red-50 border-b border-red-200 flex items-center justify-between gap-2 text-xs text-red-700">
            <span className="truncate font-medium">{error}</span>
            <button
              onClick={onRetry || onManualRefresh}
              className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white font-bold text-[10px] uppercase rounded flex items-center gap-1 flex-shrink-0 cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              Retry
            </button>
          </div>
        )}
        {isLoading && filteredEmails.length === 0 ? (
          <div className="divide-y divide-gray-100 animate-pulse">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="p-3 flex flex-col gap-2 bg-white">
                <div className="flex items-center justify-between">
                  <div className="h-3 bg-gray-200 rounded w-1/3" />
                  <div className="h-2.5 bg-gray-200 rounded w-12" />
                </div>
                <div className="h-3.5 bg-gray-200 rounded w-3/4" />
                <div className="h-3 bg-gray-100 rounded w-full" />
              </div>
            ))}
          </div>
        ) : filteredEmails.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-48 text-gray-400 p-6 text-center gap-2">
            <Mail className="w-8 h-8 stroke-1 text-gray-300" />
            <span className="text-xs">{error ? "Could not load emails." : "No emails found in this folder."}</span>
            {error && (onRetry || onManualRefresh) && (
              <button
                onClick={onRetry || onManualRefresh}
                className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-md flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry
              </button>
            )}
          </div>
        ) : (
          filteredEmails.map((email) => {
            const isSelected = selectedEmailId === email.id;
            const isChecked = selectedIds.includes(email.id);
            const isEmailRead = Boolean(email.read ?? (email as any).isRead);

            return (
              <div
                key={email.id}
                onClick={() => onSelectEmail(email)}
                className={`p-3 transition-all relative flex flex-col gap-1 cursor-pointer group border-l-4 ${
                  isSelected 
                    ? "bg-blue-50/50 border-l-blue-500 border-b border-gray-100" 
                    : "border-l-transparent hover:bg-gray-50 border-b border-gray-100"
                } ${!isEmailRead ? "bg-blue-50/15" : "bg-white"}`}
              >
                
                {/* Meta details & Checkbox */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 overflow-hidden">
                    <button
                      onClick={(e) => handleToggleSelect(email.id, e)}
                      className={`text-gray-300 hover:text-gray-600 focus:opacity-100 transition-opacity cursor-pointer ${isChecked ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`}
                    >
                      {isChecked ? (
                        <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <span className={`text-xs truncate ${!isEmailRead ? "font-bold text-gray-900" : "font-medium text-gray-700"}`}>
                      {email.fromName || email.from}
                    </span>
                  </div>

                  <span className="text-[10px] text-gray-400 flex-shrink-0 font-medium">
                    {formatEmailDate(email.timestamp)}
                  </span>
                </div>

                {/* Email Subject line */}
                <h4 className={`text-xs truncate ${!isEmailRead ? "font-semibold text-blue-700" : "text-gray-800"}`}>
                  {email.subject}
                </h4>

                {/* Body Snippet (without HTML tags) */}
                <p className="text-[11px] text-gray-500 line-clamp-2 leading-normal mt-0.5">
                  {getSnippet(email.body)}
                </p>

                {/* Labels applied and hover quick-actions */}
                <div className="flex items-center justify-between mt-1 min-h-[16px]">
                  {/* Applied labels tags */}
                  <div className="flex flex-wrap gap-1">
                    {email.labels && email.labels.map((lbl) => {
                      const matchLabel = customLabels.find(cl => cl.name === lbl);
                      return (
                        <span 
                          key={lbl} 
                          className={`text-[9px] font-semibold px-1.5 py-0.5 rounded-sm text-white ${matchLabel?.color || "bg-indigo-500"}`}
                        >
                          {lbl}
                        </span>
                      );
                    })}
                  </div>

                  {/* Quick Zoho Hover Actions */}
                  <div className="flex items-center gap-1 bg-white group-hover:opacity-100 opacity-0 transition-opacity absolute right-3 bottom-2 px-1 rounded shadow-sm border border-gray-200">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleStar(email.id, !email.starred);
                      }}
                      className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-amber-500 cursor-pointer"
                      title={email.starred ? "Unstar" : "Star"}
                    >
                      <Star className={`w-3.5 h-3.5 ${email.starred ? "fill-amber-500 text-amber-500" : ""}`} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFlag(email.id, !email.flagged);
                      }}
                      className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-indigo-600 cursor-pointer"
                      title={email.flagged ? "Clear Flag" : "Flag"}
                    >
                      <Flag className={`w-3.5 h-3.5 ${email.flagged ? "fill-indigo-600 text-indigo-600" : ""}`} />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onUpdateReadStatus(email.id, !isEmailRead);
                      }}
                      className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-gray-700 cursor-pointer"
                      title={isEmailRead ? "Mark Unread" : "Mark Read"}
                    >
                      {isEmailRead ? <Mail className="w-3.5 h-3.5" /> : <MailOpen className="w-3.5 h-3.5" />}
                    </button>
                    {email.folder !== "archive" && email.folder !== "trash" && !(email as any).deleted && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveToFolder(email.id, "archive");
                        }}
                        className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-gray-700 cursor-pointer"
                        title="Archive"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {email.folder === "spam" && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onMoveToFolder(email.id, "inbox");
                        }}
                        className="p-1 hover:bg-gray-100 rounded text-emerald-600 hover:text-emerald-700 cursor-pointer"
                        title="Not Spam (Move to Inbox)"
                      >
                        <Inbox className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteEmail(email.id);
                      }}
                      className="p-1 hover:bg-gray-100 rounded text-gray-400 hover:text-red-600 cursor-pointer"
                      title={email.folder === "trash" ? "Delete Permanently" : "Delete"}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    {(email.folder === "trash" || (email as any).deleted) && onRestoreEmail && (
                      <button
                        disabled={bulkBusy || restoringIds.includes(email.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRestoreEmail(email.id);
                        }}
                        className="p-1 hover:bg-gray-100 rounded text-blue-600 hover:text-blue-800 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                        title={restoringIds.includes(email.id) ? "Restoring..." : "Restore from Trash"}
                      >
                        <RotateCcw className={restoringIds.includes(email.id) ? "w-3.5 h-3.5 animate-spin" : "w-3.5 h-3.5"} />
                      </button>
                    )}
                  </div>
                </div>

              </div>
            );
          })
        )}
      </div>

      {/* Dynamic Pagination Controls */}
      {hasMore && (
        <div className="p-3 bg-gray-50 border-t border-gray-100 flex justify-center flex-shrink-0 select-none">
          <button
            onClick={onNextPage}
            disabled={isLoading}
            className="w-full py-2 bg-blue-50 hover:bg-blue-100 disabled:opacity-60 text-blue-700 font-bold text-xs rounded border border-blue-100 transition-colors text-center cursor-pointer flex items-center justify-center gap-1.5 uppercase tracking-wider"
          >
            <span>{isLoading ? "Loading more messages..." : "Load more messages"}</span>
          </button>
        </div>
      )}

    </div>
  );
}
