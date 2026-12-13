import { 
  db, 
  collection, 
  doc, 
  setDoc, 
  addDoc, 
  updateDoc, 
  deleteDoc, 
  getDocs, 
  query, 
  where, 
  orderBy, 
  onSnapshot,
  getDoc,
  writeBatch,
  limit,
  startAfter,
  auth
} from "./firebase";
import { Domain, Mailbox, Email, Folder, Label, Alias, MailingList, UserAccount, Activity, CustomDomainRequest, CustomDomainAuditLog, AuditLog, AdminNotification, SYSTEM_FOLDER_IDS, SYSTEM_FOLDER_NAMES, isSystemFolder, getCanonicalFolderId } from "./types";
import { safeParseJson } from "./lib/safeFetch";
import { callGeminiApi } from "./lib/geminiClient";

// Firebase Collections
const DOMAINS_COL = "domains";
const MAILBOXES_COL = "mailboxes";
const EMAILS_COL = "emails";
const FOLDERS_COL = "folders";
const LABELS_COL = "labels";
const ALIASES_COL = "aliases";
const MAILING_LISTS_COL = "mailingLists";
const USERS_COL = "users";
const ACTIVITIES_COL = "activities";
const DOMAIN_REQUESTS_COL = "custom_domain_requests";
const DOMAIN_AUDIT_LOGS_COL = "custom_domain_audit_logs";

// Firestore Read Stats Logging
export const readStats = {
  total: 0,
  collections: {} as Record<string, number>
};

export function logRead(collectionOrContext: string, count: number = 1) {
  readStats.total += count;
  readStats.collections[collectionOrContext] = (readStats.collections[collectionOrContext] || 0) + count;
  console.log(`[FIRESTORE READ] Context/Collection: ${collectionOrContext}, Count: ${count}, Total Reads: ${readStats.total}`, readStats.collections);
}

// Memory Cache Helpers
const cacheMap = new Map<string, { data: any; expiry: number }>();
const emailCursors = new Map<string, any>();

export function getCached<T>(key: string): T | null {
  const cached = cacheMap.get(key);
  if (cached && cached.expiry > Date.now()) {
    return cached.data as T;
  }
  return null;
}

function cleanTokenVal(val: string | null | undefined): string | null {
  if (!val) return null;
  const trimmed = String(val).trim();
  if (!trimmed || trimmed === "null" || trimmed === "undefined") return null;
  return trimmed;
}

function isTokenExpiredClientSide(token: string | null): boolean {
  if (!token) return true;
  if (token.startsWith("cf-token-")) return true;
  if (token.startsWith("cf-v1.") || token.split(".").length === 3) {
    try {
      const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
      const jsonStr = typeof atob === "function" ? atob(b64) : "";
      if (jsonStr) {
        const payload = JSON.parse(jsonStr);
        const rawExp = Number(payload?.exp || 0);
        if (rawExp > 0) {
          const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
          if (expMs <= Date.now()) return true;
        }
      }
    } catch (e) {}
  }
  return false;
}

export function getAuthHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
  let token = typeof window !== "undefined" ? cleanTokenVal(localStorage.getItem("tg_session_token")) : null;
  if (token && isTokenExpiredClientSide(token)) {
    token = null;
  }

  let userEmail = "";
  try {
    const rawUser = typeof window !== "undefined" ? localStorage.getItem("tg_mail_user") : null;
    if (rawUser) {
      const u = JSON.parse(rawUser);
      userEmail = String(u.email || u.id || u.mailboxId || "").trim().toLowerCase();
      if (!token) {
        const candidate = cleanTokenVal(u.sessionToken || u.token);
        if (candidate && !isTokenExpiredClientSide(candidate)) {
          token = candidate;
        } else {
          token = userEmail || null;
        }
      }
    }
  } catch (e) {}

  if (!userEmail && auth?.currentUser?.email) {
    userEmail = auth.currentUser.email.trim().toLowerCase();
  }

  if (!userEmail && typeof window !== "undefined") {
    try {
      const rawMb = localStorage.getItem("tg_active_mailbox");
      if (rawMb) {
        const mb = JSON.parse(rawMb);
        userEmail = String(mb.ownerId || mb.id || "").trim().toLowerCase();
      }
    } catch (e) {}
  }

  const effectiveToken = token || userEmail || null;

  return {
    ...(effectiveToken ? { "Authorization": `Bearer ${effectiveToken}` } : {}),
    ...(userEmail ? { "x-user-email": userEmail } : {}),
    ...(effectiveToken ? { "x-session-token": effectiveToken } : {}),
    ...extraHeaders
  };
}

let sessionRefreshInFlight: Promise<boolean> | null = null;

export async function ensureFreshServerSession(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (sessionRefreshInFlight) return sessionRefreshInFlight;

  sessionRefreshInFlight = (async () => {
    try {
      // 1. If Firebase Auth has an active user, mint a fresh edge/server session via /api/auth/google/verify
      const fbUser = auth?.currentUser;
      if (fbUser && fbUser.email) {
        const idToken = await fbUser.getIdToken().catch(() => "");
        const verifyRes = await fetch("/api/auth/google/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({
            idToken,
            email: fbUser.email,
            name: fbUser.displayName || fbUser.email.split("@")[0]
          })
        });
        if (verifyRes.ok) {
          const data = await safeParseJson(verifyRes);
          if (data?.token) {
            localStorage.setItem("tg_session_token", data.token);
            if (data.user) localStorage.setItem("tg_mail_user", JSON.stringify(data.user));
            return true;
          }
        }
      }

      // 2. Otherwise verify session via /api/auth/me (clearing stale/rejected token if needed for password accounts)
      const headers = getAuthHeaders();
      const userEmail = headers["x-user-email"] || "";
      if (userEmail) {
        let meRes = await fetch("/api/auth/me", { headers, credentials: "include" });
        let rejectedPreviousToken = false;

        if (meRes.status === 401) {
          rejectedPreviousToken = true;
          localStorage.removeItem("tg_session_token");
          meRes = await fetch("/api/auth/me", {
            headers: {
              "Authorization": `Bearer ${userEmail}`,
              "x-user-email": userEmail,
              "x-session-token": userEmail
            },
            credentials: "include"
          });
        }

        if (meRes.ok) {
          const meData = await safeParseJson(meRes);
          if (meData?.authenticated && meData.user) {
            localStorage.setItem("tg_mail_user", JSON.stringify(meData.user));
            const nextToken =
              cleanTokenVal(meData.token) ||
              cleanTokenVal(meData.user.sessionToken || meData.user.token) ||
              userEmail;
            const currentStored = cleanTokenVal(localStorage.getItem("tg_session_token"));
            if (rejectedPreviousToken || !currentStored || isTokenExpiredClientSide(currentStored) || currentStored.startsWith("cf-session-")) {
              localStorage.setItem("tg_session_token", nextToken);
            }
            return true;
          }
        }
      }
    } catch (e) {
      console.warn("[AUTH REFRESH] Silent session refresh failed:", e);
    } finally {
      sessionRefreshInFlight = null;
    }
    return false;
  })();

  return sessionRefreshInFlight;
}

async function fetchWithAuthRetry(url: string, init: RequestInit = {}, extraHeaders: Record<string, string> = {}): Promise<Response> {
  let res = await fetch(url, {
    ...init,
    credentials: "include",
    headers: getAuthHeaders(extraHeaders)
  });

  if (res.status === 401) {
    const refreshed = await ensureFreshServerSession();
    if (refreshed) {
      res = await fetch(url, {
        ...init,
        credentials: "include",
        headers: getAuthHeaders(extraHeaders)
      });
    }
  }

  return res;
}

export function setCached(key: string, data: any, ttlMs: number = 3600000) {
  cacheMap.set(key, { data, expiry: Date.now() + ttlMs });
}

// Global Quota Error tracking state
export let quotaExceededError = false;
let quotaListeners: ((err: boolean) => void)[] = [];

export function onQuotaError(listener: (err: boolean) => void) {
  quotaListeners.push(listener);
  return () => {
    quotaListeners = quotaListeners.filter(l => l !== listener);
  };
}

export function triggerQuotaExceededError() {
  quotaExceededError = true;
  quotaListeners.forEach(l => l(true));
}

// Global Subscription Registration for Manual Refresh support
interface RegisteredSubscription {
  id: string;
  query: any;
  cacheKey: string;
  transformDoc: (doc: any) => any;
  onUpdate: (data: any[]) => void;
  context: string;
  sortFn?: (a: any, b: any) => number;
  onSnapshotSuccess?: (snapshot: any) => void;
  fallbackQuery?: any;
  currentData?: any[];
  realtime?: boolean;
  unsubSnapshot?: () => void;
  mutateInnerCached?: (deletedIds: string[], updatesMap?: Record<string, any>, addedItems?: any[]) => void;
  refreshApiFn?: () => Promise<void>;
}

let activeSubscriptions: RegisteredSubscription[] = [];

export const TOMBSTONES_STORAGE_KEY = "tg_mail_deleted_tombstones";
export const TRASH_STORAGE_KEY = "tg_mail_trashed_ids";

export function getClientTombstones(): Set<string> {
  if (typeof window === "undefined" || !window.localStorage) return new Set();
  try {
    const raw = localStorage.getItem(TOMBSTONES_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(s => String(s).trim().toLowerCase()));
    }
  } catch (e) {}
  return new Set();
}

export function addClientTombstone(ids: string | string[]) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const current = getClientTombstones();
    const toAdd = Array.isArray(ids) ? ids : [ids];
    toAdd.forEach(id => { if (id) current.add(String(id).trim().toLowerCase()); });
    localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(Array.from(current)));
  } catch (e) {}
}

export function removeClientTombstone(ids: string | string[]) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const current = getClientTombstones();
    const toRemove = Array.isArray(ids) ? ids : [ids];
    toRemove.forEach(id => { if (id) current.delete(String(id).trim().toLowerCase()); });
    localStorage.setItem(TOMBSTONES_STORAGE_KEY, JSON.stringify(Array.from(current)));
  } catch (e) {}
}

export function getClientTrashedIds(): Set<string> {
  if (typeof window === "undefined" || !window.localStorage) return new Set();
  try {
    const raw = localStorage.getItem(TRASH_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(s => String(s).trim().toLowerCase()));
    }
  } catch (e) {}
  return new Set();
}

export function addClientTrashed(ids: string | string[]) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const current = getClientTrashedIds();
    const toAdd = Array.isArray(ids) ? ids : [ids];
    toAdd.forEach(id => { if (id) current.add(String(id).trim().toLowerCase()); });
    localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(Array.from(current)));
  } catch (e) {}
}

export function removeClientTrashed(ids: string | string[]) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const current = getClientTrashedIds();
    const toRemove = Array.isArray(ids) ? ids : [ids];
    toRemove.forEach(id => { if (id) current.delete(String(id).trim().toLowerCase()); });
    localStorage.setItem(TRASH_STORAGE_KEY, JSON.stringify(Array.from(current)));
  } catch (e) {}
}

export function purgeLocalCachesForEmails(ids: string[], targetFolder?: string) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const targetSet = new Set(ids.map(id => String(id).trim().toLowerCase()));
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith("tg_mail_emails") || key === "tg_mail_emails")) {
        try {
          const raw = localStorage.getItem(key);
          if (raw) {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr)) {
              let changed = false;
              const updated = arr.map(e => {
                if (!e) return null;
                const eid = String(e.id || "").trim().toLowerCase();
                const mid = String(e.messageId || "").trim().toLowerCase();
                const rid = String(e.resendMessageId || "").trim().toLowerCase();
                if (targetSet.has(eid) || (mid && targetSet.has(mid)) || (rid && targetSet.has(rid))) {
                  changed = true;
                  if (targetFolder) {
                    return {
                      ...e,
                      folder: targetFolder,
                      deleted: targetFolder === "trash",
                      trashedAt: targetFolder === "trash" ? (e.trashedAt || Date.now()) : null
                    };
                  }
                  return null;
                }
                return e;
              }).filter(Boolean);
              if (changed) {
                localStorage.setItem(key, JSON.stringify(updated));
              }
            }
          }
        } catch (e) {}
      }
    }
  } catch (e) {}
}

interface UserEmailMutationRecord {
  patch: Record<string, any>;
  updatedAt: number;
  inFlight: boolean;
  completedAt: number | null;
  mailboxId?: string;
}

const recentUserEmailMutations = new Map<string, UserEmailMutationRecord>();

function makeScopedMutationKey(rawId: string, mailboxId?: string): string {
  const key = String(rawId || "").trim().toLowerCase();
  if (!key) return "";
  const mb = String(mailboxId || "").trim().toLowerCase();
  return mb ? `mb:${mb}:${key}` : key;
}

function collectEmailAliasIds(ids: string[], mailboxId?: string): string[] {
  const result = new Set<string>();
  const cleanMb = String(mailboxId || "").trim().toLowerCase();
  const addId = (val: any) => {
    const clean = String(val || "").trim();
    if (clean) result.add(clean);
  };
  ids.forEach(addId);
  const seedLower = new Set(ids.map(id => String(id || "").trim().toLowerCase()).filter(Boolean));
  activeSubscriptions.forEach(sub => {
    if (!sub.context.startsWith("subscribeEmails") || !Array.isArray(sub.currentData)) return;
    sub.currentData.forEach((e: any) => {
      if (!e) return;
      if (cleanMb) {
        const eMb = String(e.mailboxId || e.ownerId || "").trim().toLowerCase();
        if (eMb && eMb !== cleanMb) return;
      }
      const eid = String(e.id || "").trim().toLowerCase();
      const mid = String(e.messageId || "").trim().toLowerCase();
      const rid = String(e.resendMessageId || "").trim().toLowerCase();
      if (seedLower.has(eid) || (mid && seedLower.has(mid)) || (rid && seedLower.has(rid))) {
        addId(e.id);
        addId(e.messageId);
        addId(e.resendMessageId);
      }
    });
  });
  return Array.from(result);
}

function getCurrentEmailSnapshot(id: string, mailboxId?: string): any | null {
  const needle = String(id || "").trim().toLowerCase();
  const cleanMb = String(mailboxId || "").trim().toLowerCase();
  if (!needle) return null;
  for (const sub of activeSubscriptions) {
    if (!sub.context.startsWith("subscribeEmails") || !Array.isArray(sub.currentData)) continue;
    const found = sub.currentData.find((e: any) => {
      if (!e) return false;
      if (cleanMb) {
        const eMb = String(e.mailboxId || e.ownerId || "").trim().toLowerCase();
        if (eMb && eMb !== cleanMb) return false;
      }
      return (
        String(e.id || "").trim().toLowerCase() === needle ||
        String(e.messageId || "").trim().toLowerCase() === needle ||
        String(e.resendMessageId || "").trim().toLowerCase() === needle
      );
    });
    if (found) return found;
  }
  return null;
}

function recordUserEmailMutation(ids: string[], patch: Record<string, any>, inFlight: boolean, mailboxId?: string) {
  const now = Date.now();
  const cleanMb = String(mailboxId || "").trim().toLowerCase() || undefined;
  const aliasIds = collectEmailAliasIds(ids, cleanMb);
  for (const rawId of aliasIds) {
    const key = makeScopedMutationKey(rawId, cleanMb);
    if (!key) continue;
    const prev = recentUserEmailMutations.get(key);
    recentUserEmailMutations.set(key, {
      patch: { ...(prev?.patch || {}), ...patch },
      updatedAt: now,
      inFlight,
      completedAt: inFlight ? null : now,
      mailboxId: cleanMb
    });
  }
}

function completeUserEmailMutation(ids: string[], completedAt: number = Date.now(), mailboxId?: string) {
  const cleanMb = String(mailboxId || "").trim().toLowerCase() || undefined;
  const aliasIds = collectEmailAliasIds(ids, cleanMb);
  for (const rawId of aliasIds) {
    const key = makeScopedMutationKey(rawId, cleanMb);
    const rec = key ? recentUserEmailMutations.get(key) : undefined;
    if (rec) {
      rec.inFlight = false;
      rec.completedAt = completedAt;
    }
  }
}

function clearUserEmailMutation(ids: string[], mailboxId?: string) {
  const cleanMb = String(mailboxId || "").trim().toLowerCase() || undefined;
  const aliasIds = collectEmailAliasIds(ids, cleanMb);
  for (const rawId of aliasIds) {
    const key = makeScopedMutationKey(rawId, cleanMb);
    if (key) recentUserEmailMutations.delete(key);
  }
}

function findProtectedUserMutation(item: any): UserEmailMutationRecord | null {
  if (!item) return null;
  const itemMb = String(item.mailboxId || item.ownerId || "").trim().toLowerCase();
  const candidates = [item.id, item.messageId, item.resendMessageId];
  let latest: UserEmailMutationRecord | null = null;
  for (const c of candidates) {
    const cleanC = String(c || "").trim().toLowerCase();
    if (!cleanC) continue;
    const scopedRec = itemMb ? recentUserEmailMutations.get(`mb:${itemMb}:${cleanC}`) : undefined;
    const rec = scopedRec || recentUserEmailMutations.get(cleanC);
    if (rec) {
      if (rec.mailboxId && itemMb && rec.mailboxId !== itemMb) continue;
      if (!latest || rec.updatedAt >= latest.updatedAt) {
        latest = rec;
      }
    }
  }
  return latest;
}

function applyProtectedUserMutation(item: any, fetchStartedAt: number): any {
  const rec = findProtectedUserMutation(item);
  if (!rec) return item;
  const now = Date.now();
  const remoteUpdatedAt = Number(item?.updatedAt || 0);
  const shouldProtect =
    rec.inFlight ||
    (rec.completedAt !== null && fetchStartedAt <= rec.completedAt + 3000) ||
    fetchStartedAt <= rec.updatedAt + 3000 ||
    (now - rec.updatedAt < 12000 && remoteUpdatedAt <= rec.updatedAt);
  if (!shouldProtect) return item;
  return {
    ...item,
    ...rec.patch,
    _userStatusTimestamp: rec.updatedAt
  };
}

function findUpdateMatch(updatesMap: Record<string, any> | undefined, e: any, scopeMailboxId?: string): any {
  if (!updatesMap || !e) return undefined;
  const effectiveMb = String(scopeMailboxId || e.mailboxId || e.ownerId || "").trim().toLowerCase();
  const matchesEntryScope = (patchVal: any): boolean => {
    const pMb = String(patchVal?.mailboxId || patchVal?.ownerId || "").trim().toLowerCase();
    if (pMb && effectiveMb && pMb !== effectiveMb) return false;
    return true;
  };

  if (e.id && updatesMap[e.id] && matchesEntryScope(updatesMap[e.id])) return updatesMap[e.id];
  const eid = String(e.id || "").trim().toLowerCase();
  for (const [k, v] of Object.entries(updatesMap)) {
    if (k.trim().toLowerCase() === eid && matchesEntryScope(v)) {
      return v;
    }
  }

  const mid = String(e.messageId || "").trim().toLowerCase();
  const rid = String(e.resendMessageId || "").trim().toLowerCase();
  if (e.messageId && updatesMap[e.messageId] && matchesEntryScope(updatesMap[e.messageId])) {
    const v = updatesMap[e.messageId];
    if (!scopeMailboxId || String(e.mailboxId || e.ownerId || "").trim().toLowerCase() === effectiveMb) return v;
  }
  if (e.resendMessageId && updatesMap[e.resendMessageId] && matchesEntryScope(updatesMap[e.resendMessageId])) {
    const v = updatesMap[e.resendMessageId];
    if (!scopeMailboxId || String(e.mailboxId || e.ownerId || "").trim().toLowerCase() === effectiveMb) return v;
  }
  for (const [k, v] of Object.entries(updatesMap)) {
    if (!matchesEntryScope(v)) continue;
    const lk = k.trim().toLowerCase();
    if ((mid && lk === mid) || (rid && lk === rid)) {
      return v;
    }
  }
  return undefined;
}

function syncUpdatesToClientEmailStore(updatesMap?: Record<string, any>, scopeMailboxId?: string) {
  if (!updatesMap || typeof window === "undefined" || !window.localStorage) return;
  try {
    const raw = localStorage.getItem("tg_store_emails");
    if (!raw) return;
    const store = JSON.parse(raw);
    if (!store || typeof store !== "object") return;
    const cleanScope = String(scopeMailboxId || "").trim().toLowerCase();
    let changed = false;
    Object.keys(store).forEach((k) => {
      const item = store[k];
      if (cleanScope && item) {
        const itemMb = String(item.mailboxId || item.ownerId || "").trim().toLowerCase();
        if (itemMb && itemMb !== cleanScope) return;
      }
      const match = findUpdateMatch(updatesMap, item || { id: k }, cleanScope || undefined);
      if (match) {
        store[k] = { ...item, ...match };
        changed = true;
      }
    });
    if (changed) {
      localStorage.setItem("tg_store_emails", JSON.stringify(store));
    }
  } catch (e) {}
}

export function mutateLocalEmails(
  deletedIds: string[] = [],
  updatesMap?: Record<string, any>,
  addedItems?: any[],
  syncToServer: boolean = false,
  scopeMailboxId?: string
) {
  const cleanScope = String(scopeMailboxId || "").trim().toLowerCase();
  if (syncToServer && typeof window !== "undefined") {
    fetch("/api/mail/mutate", {
      method: "POST",
      headers: getAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ deletedIds, updatesMap, addedItems })
    }).catch(err => console.warn("Failed to sync local mutation with server:", err));
  }

  if (updatesMap) {
    syncUpdatesToClientEmailStore(updatesMap, cleanScope || undefined);
  }

  const delSet = new Set(deletedIds.map(d => String(d).trim().toLowerCase()));

  activeSubscriptions.forEach(sub => {
    if (sub.context.startsWith("subscribeEmails")) {
      if (cleanScope && sub.cacheKey && !sub.cacheKey.toLowerCase().includes(`_${cleanScope}_`)) {
        return;
      }
      if (sub.mutateInnerCached) {
        sub.mutateInnerCached(deletedIds, updatesMap, addedItems);
      } else if (sub.currentData) {
        let newData = [...sub.currentData];
        if (deletedIds.length > 0) {
          newData = newData.filter(e => {
            if (!e) return false;
            const eid = String(e.id || "").trim().toLowerCase();
            const mid = String(e.messageId || "").trim().toLowerCase();
            const rid = String(e.resendMessageId || "").trim().toLowerCase();
            return !delSet.has(eid) && (!mid || !delSet.has(mid)) && (!rid || !delSet.has(rid));
          });
        }
        if (updatesMap) {
          newData = newData.map(e => {
            if (!e) return e;
            const match = findUpdateMatch(updatesMap, e, cleanScope || undefined);
            return match ? { ...e, ...match } : e;
          });
        }
        if (addedItems && addedItems.length > 0) {
          newData = [...addedItems, ...newData];
        }
        if (sub.sortFn) newData.sort(sub.sortFn);
        sub.currentData = newData;
        setCached(`${sub.context}_${sub.cacheKey}`, newData, 3600000);
        if (typeof window !== "undefined" && window.localStorage) {
          try {
            localStorage.setItem(sub.cacheKey, JSON.stringify(newData));
          } catch (e) {}
        }
        sub.onUpdate(newData);
      }
    }
  });
}

export async function triggerManualRefresh() {
  console.log("[MANUAL REFRESH] Clearing caches and triggering fresh fetches for all active components...");
  cacheMap.clear();
  emailCursors.clear();
  quotaExceededError = false;
  quotaListeners.forEach(l => l(false));

  const promises = activeSubscriptions.map(async (sub) => {
    try {
      if (sub.refreshApiFn) {
        await sub.refreshApiFn();
        return;
      }
      let snapshot;
      try {
        snapshot = await getDocs(sub.query);
      } catch (err: any) {
        if (sub.fallbackQuery && (err?.code === "failed-precondition" || err?.message?.includes("requires an index"))) {
          snapshot = await getDocs(sub.fallbackQuery);
        } else {
          throw err;
        }
      }
      logRead(`${sub.context}_manual_refresh`, snapshot.size || 1);
      if (sub.onSnapshotSuccess) sub.onSnapshotSuccess(snapshot);

      const items: any[] = [];
      snapshot.forEach((doc: any) => {
        items.push(sub.transformDoc(doc));
      });
      if (sub.sortFn) {
        items.sort(sub.sortFn);
      }
      if (typeof window !== "undefined" && window.localStorage) {
        localStorage.setItem(sub.cacheKey, JSON.stringify(items));
      }
      setCached(`${sub.context}_${sub.cacheKey}`, items, 3600000);
      sub.onUpdate(items);
    } catch (error: any) {
      console.warn(`[Refresh Error in ${sub.context}]:`, error);
      if (error?.code === "resource-exhausted" || error?.message?.includes("RESOURCE_EXHAUSTED") || error?.message?.includes("quota")) {
        triggerQuotaExceededError();
      }
    }
  });

  await Promise.all(promises);
}

const getLogoUrl = () => {
  if (typeof window !== "undefined") {
    return `${window.location.origin}/logo.jpg`;
  }
  return "https://www.tonygistsmail.name.ng/logo.jpg";
};

// Self-healing Firestore Error handler
export function handleFirestoreError(context: string, error: any) {
  console.warn(`[Firestore Error in ${context}]:`, error);
  if (error?.code === "resource-exhausted" || error?.message?.includes("RESOURCE_EXHAUSTED") || error?.message?.includes("quota")) {
    triggerQuotaExceededError();
  }
}

// Local cache synchronization helpers for robust offline/quota-exceeded recovery
export function updateLocalCollection<T extends { id?: string; email?: string; mailboxId?: string; timestamp?: number }>(
  cacheKey: string,
  itemId: string,
  updates: Partial<T> | null, // null means delete
  newItem?: T
) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const cachedStr = localStorage.getItem(cacheKey);
    let cached: any[] = [];
    if (cachedStr) {
      try { cached = JSON.parse(cachedStr); } catch (e) {}
    }

    if (updates === null) {
      // Delete
      cached = cached.filter(item => {
        const id = item.id || item.email || item.mailboxId;
        return id !== itemId;
      });
    } else if (newItem) {
      // Add or replace
      const idx = cached.findIndex(item => {
        const id = item.id || item.email || item.mailboxId;
        return id === itemId;
      });
      if (idx !== -1) {
        cached[idx] = { ...cached[idx], ...updates, ...newItem };
      } else {
        cached.unshift({ ...newItem, ...updates });
      }
    } else {
      // Update existing
      cached = cached.map(item => {
        const id = item.id || item.email || item.mailboxId;
        if (id === itemId) {
          return { ...item, ...updates };
        }
        return item;
      });
    }

    localStorage.setItem(cacheKey, JSON.stringify(cached));

    // Instantly notify any active subscribers of this local cache mutation
    activeSubscriptions.forEach(sub => {
      if (sub.cacheKey === cacheKey) {
        let sorted = [...cached];
        if (sub.sortFn) {
          sorted.sort(sub.sortFn);
        }
        sub.currentData = sorted;
        sub.onUpdate(sorted);
      }
    });
  } catch (err) {
    console.error("Failed to update local storage cache:", err);
  }
}

export function safeSubscribe<T>(
  queryOrCollection: any,
  cacheKey: string,
  transformDoc: (doc: any) => T,
  onUpdate: (data: T[]) => void,
  context: string,
  sortFn?: (a: T, b: T) => number,
  onSnapshotSuccess?: (snapshot: any) => void,
  fallbackQuery?: any,
  realtime: boolean = false
) {
  let isUnsubscribed = false;
  const subId = `${context}_${cacheKey}_${Math.random().toString(36).substr(2, 9)}`;
  const sub: RegisteredSubscription = {
    id: subId,
    query: queryOrCollection,
    cacheKey,
    transformDoc,
    onUpdate: onUpdate as (data: any[]) => void,
    context,
    sortFn: sortFn as (a: any, b: any) => number,
    onSnapshotSuccess,
    fallbackQuery,
    realtime
  };
  activeSubscriptions.push(sub);

  const emitUpdate = (items: T[]) => {
    if (isUnsubscribed) return;
    sub.currentData = items;
    onUpdate(items);
  };

  const managesOwnCache = context.startsWith("subscribeEmails");

  const triggerLocalFallback = () => {
    if (typeof window === "undefined" || !window.localStorage) return;
    const cached = localStorage.getItem(cacheKey);
    if (cached) {
      try {
        let parsed = JSON.parse(cached);
        if (sortFn) {
          parsed.sort(sortFn);
        }
        emitUpdate(parsed);
      } catch (e) {
        emitUpdate([]);
      }
    } else {
      emitUpdate([]);
    }
  };

  const runQuery = async () => {
    try {
      const memCacheKey = `${context}_${cacheKey}`;
      
      // Load initial cached data from localStorage for instant rendering (unless caller already manages its own cacheKey)
      if (!managesOwnCache && typeof window !== "undefined" && window.localStorage) {
        const localCached = localStorage.getItem(cacheKey);
        if (localCached) {
          try {
            const parsed = JSON.parse(localCached);
            if (sortFn) parsed.sort(sortFn);
            emitUpdate(parsed);
          } catch (e) {}
        }
      }

      if (realtime) {
        const unsub = onSnapshot(
          queryOrCollection,
          (snapshot: any) => {
            logRead(context, snapshot.size || 1);
            if (onSnapshotSuccess) onSnapshotSuccess(snapshot);
            const items: T[] = [];
            snapshot.forEach((doc: any) => {
              items.push(transformDoc(doc));
            });
            if (sortFn) items.sort(sortFn);
            if (!managesOwnCache && typeof window !== "undefined" && window.localStorage) {
              try { localStorage.setItem(cacheKey, JSON.stringify(items)); } catch (e) {}
            }
            setCached(memCacheKey, items, 30000);
            emitUpdate(items);
          },
          async (err: any) => {
            console.warn(`[Firestore Realtime Error in ${context} - falling back to getDocs/cache]:`, err);
            if (fallbackQuery) {
              try {
                const snap2 = await getDocs(fallbackQuery);
                const items2: T[] = [];
                snap2.forEach((doc: any) => items2.push(transformDoc(doc)));
                if (sortFn) items2.sort(sortFn);
                emitUpdate(items2);
                return;
              } catch (e2) {}
            }
            triggerLocalFallback();
          }
        );
        sub.unsubSnapshot = unsub;
        return;
      }

      // Fetch fresh data from Firestore
      let snapshot;
      try {
        snapshot = await getDocs(queryOrCollection);
      } catch (err: any) {
        if (fallbackQuery) {
          try {
            snapshot = await getDocs(fallbackQuery);
          } catch (fbErr) {
            throw err;
          }
        } else {
          throw err;
        }
      }
      logRead(context, snapshot.size || 1);
      if (onSnapshotSuccess) onSnapshotSuccess(snapshot);

      const items: T[] = [];
      snapshot.forEach((doc: any) => {
        items.push(transformDoc(doc));
      });
      if (sortFn) {
        items.sort(sortFn);
      }
      if (!managesOwnCache && typeof window !== "undefined" && window.localStorage) {
        try {
          localStorage.setItem(cacheKey, JSON.stringify(items));
        } catch (e) {}
      }
      setCached(memCacheKey, items, 30000);
      emitUpdate(items);
    } catch (error: any) {
      console.warn(`[Firestore Fetch Error in ${context} - falling back to cache]:`, error);
      if (error?.code === "resource-exhausted" || error?.message?.includes("RESOURCE_EXHAUSTED") || error?.message?.includes("quota")) {
        triggerQuotaExceededError();
      }
      triggerLocalFallback();
    }
  };

  runQuery();

  return () => {
    isUnsubscribed = true;
    if (sub.unsubSnapshot) sub.unsubSnapshot();
    activeSubscriptions = activeSubscriptions.filter(s => s.id !== subId);
  };
}

export const dbService = {
  normalizeUser(user: any): UserAccount {
    if (!user) return user;
    const cleanEmail = (user.email || "").trim().toLowerCase();
    const isSuperAdmin = cleanEmail === "tonygiststv@gmail.com" || 
                         cleanEmail === "tonygiststv@tonygistsmail.name.ng" || 
                         (user.mailboxId && user.mailboxId.toLowerCase().trim() === "tonygiststv@tonygistsmail.name.ng");
    const plan = (user.plan === "free" || user.plan === "Free") ? "Free" : user.plan;
    let storageLimit = user.storageLimit;
    if (storageLimit === "4GB") {
      storageLimit = 4 * 1024 * 1024 * 1024;
    } else if (typeof storageLimit === "string" && storageLimit.endsWith("GB")) {
      const gb = parseInt(storageLimit);
      if (!isNaN(gb)) {
        storageLimit = gb * 1024 * 1024 * 1024;
      }
    }
    const emailPrefix = cleanEmail.split("@")[0] || "user";
    return {
      ...user,
      email: cleanEmail,
      name: user.name || user.fullName || emailPrefix,
      fullName: user.fullName || user.name || emailPrefix,
      username: user.username || emailPrefix,
      phone: user.phone || "",
      mailboxId: user.mailboxId || cleanEmail,
      plan: isSuperAdmin ? "Enterprise" : plan,
      storageLimit: isSuperAdmin ? 50 * 1024 * 1024 * 1024 : (typeof storageLimit === "number" ? storageLimit : 4 * 1024 * 1024 * 1024),
      createdAt: user.createdAt || Date.now(),
      status: user.status || (user.disabled ? "suspended" : "active"),
      role: isSuperAdmin ? "super_admin" : (user.role || "user"),
      emailVerified: typeof user.emailVerified === "boolean" ? user.emailVerified : true,
      lastLogin: user.lastLogin || user.createdAt || Date.now(),
      uid: user.uid || cleanEmail,
      avatar: user.avatar || user.photoURL || "",
      storageUsed: typeof user.storageUsed === "number" ? user.storageUsed : 0
    };
  },

  async isMailboxIdAvailable(mailboxId: string, currentUserEmail?: string): Promise<boolean> {
    const cleanMailboxId = mailboxId.trim().toLowerCase();
    const cleanUserEmail = currentUserEmail ? currentUserEmail.trim().toLowerCase() : "";

    const adminEmails = [
      "tonygiststv@gmail.com",
      "tonygists@gmail.com",
      "tonygists2@gmail.com",
      "tonygiststv@tonygistsmail.name.ng"
    ];
    const isUserAdmin = adminEmails.includes(cleanUserEmail);
    
    // Check direct database first (as the single authoritative source of truth)
    try {
      const mbRef = doc(db, MAILBOXES_COL, cleanMailboxId);
      const mbSnap = await getDoc(mbRef);
      logRead("isMailboxIdAvailable-mb", 1);
      if (mbSnap.exists()) {
        const mbData = mbSnap.data();
        const ownerId = mbData?.ownerId ? String(mbData.ownerId).trim().toLowerCase() : "";
        const isOwnerAdmin = adminEmails.includes(ownerId);

        if (cleanUserEmail && (ownerId === cleanUserEmail || (isOwnerAdmin && isUserAdmin))) {
          // If owned by the current user or same admin family, they are allowed to claim/use it!
        } else {
          return false;
        }
      }

      // Check in users collection for matching mailboxId or customEmail
      const usersSnap1 = await getDocs(query(collection(db, USERS_COL), where("mailboxId", "==", cleanMailboxId), limit(1)));
      logRead("isMailboxIdAvailable-users1", usersSnap1.size || 1);
      if (!usersSnap1.empty) {
        const matchingUser = usersSnap1.docs[0].id.toLowerCase();
        const isMatchingUserAdmin = adminEmails.includes(matchingUser);

        if (cleanUserEmail && (matchingUser === cleanUserEmail || (isMatchingUserAdmin && isUserAdmin))) {
          // Belongs to the current user themselves or same admin family
        } else {
          return false;
        }
      }

      const usersSnap2 = await getDocs(query(collection(db, USERS_COL), where("customEmail", "==", cleanMailboxId), limit(1)));
      logRead("isMailboxIdAvailable-users2", usersSnap2.size || 1);
      if (!usersSnap2.empty) {
        const matchingUser = usersSnap2.docs[0].id.toLowerCase();
        const isMatchingUserAdmin = adminEmails.includes(matchingUser);

        if (cleanUserEmail && (matchingUser === cleanUserEmail || (isMatchingUserAdmin && isUserAdmin))) {
          // Belongs to the current user themselves or same admin family
        } else {
          return false;
        }
      }

      // Available according to the database
      return true;
    } catch (err) {
      console.warn("Error checking live mailbox availability, using offline cache fallback:", err);
    }

    // Fallback to local caches ONLY when offline or on database read failures
    if (typeof window !== "undefined" && window.localStorage) {
      const cachedMbs = localStorage.getItem("tg_mail_mailboxes");
      if (cachedMbs) {
        try {
          const mbs = JSON.parse(cachedMbs) as Mailbox[];
          if (Array.isArray(mbs)) {
            const exists = mbs.some(m => {
              const matchesId = m.id && m.id.toLowerCase() === cleanMailboxId;
              const matchesOwner = m.ownerId && m.ownerId.toLowerCase() === cleanUserEmail;
              const isOwnerAdmin = m.ownerId && adminEmails.includes(m.ownerId.toLowerCase());
              return matchesId && !(matchesOwner || (isOwnerAdmin && isUserAdmin));
            });
            if (exists) return false;
          }
        } catch (e) {}
      }
      const cachedUsers = localStorage.getItem("tg_mail_users");
      if (cachedUsers) {
        try {
          const users = JSON.parse(cachedUsers) as UserAccount[];
          if (Array.isArray(users)) {
            const exists = users.some(u => {
              const matchesMailbox = (u.mailboxId && u.mailboxId.toLowerCase() === cleanMailboxId) ||
                                    (u.customEmail && u.customEmail.toLowerCase() === cleanMailboxId);
              const isSelf = u.email && u.email.toLowerCase() === cleanUserEmail;
              const isMatchingUserAdmin = u.email && adminEmails.includes(u.email.toLowerCase());
              return matchesMailbox && !(isSelf || (isMatchingUserAdmin && isUserAdmin));
            });
            if (exists) return false;
          }
        } catch (e) {}
      }
    }
    
    return true;
  },

  // --- Seed Initial Data ---
  async seedInitialDataIfEmpty(currentUserEmail?: string) {
    // Always seed local storage cache first to ensure 100% reliable local/offline fallback!
    if (typeof window !== "undefined" && window.localStorage) {
      const isSeeded = localStorage.getItem("tg_mail_seeded");
      if (!isSeeded) {
        try {
          const defaultDomain: Domain = {
            id: "tonygistsmail.name.ng",
            verified: true,
            mxConfigured: true,
            spfConfigured: true,
            dkimConfigured: true,
            createdAt: Date.now()
          };
          const legacyDomain: Domain = {
            id: "tonygists.name.ng",
            verified: true,
            mxConfigured: true,
            spfConfigured: true,
            dkimConfigured: true,
            createdAt: Date.now() - 5000
          };
          localStorage.setItem("tg_mail_domains", JSON.stringify([defaultDomain, legacyDomain]));

          const defaultMailbox: Mailbox = {
            id: "tonygists@tonygists.name.ng",
            name: "Tony Gists",
            domain: "tonygists.name.ng",
            avatarColor: "#007eff",
            createdAt: Date.now()
          };
          const secondaryMailbox: Mailbox = {
            id: "tonygists@tonygistsmail.name.ng",
            name: "Tony Gists",
            domain: "tonygistsmail.name.ng",
            avatarColor: "#007eff",
            createdAt: Date.now()
          };
          const tonyMailbox1: Mailbox = {
            id: "tony@tonygistsmail.name.ng",
            name: "Tony Gists",
            domain: "tonygistsmail.name.ng",
            avatarColor: "#007eff", // Zoho Blue
            createdAt: Date.now()
          };
          const tonyMailbox2: Mailbox = {
            id: "tony@tonygists.name.ng",
            name: "Tony Gists",
            domain: "tonygists.name.ng",
            avatarColor: "#05b383",
            createdAt: Date.now()
          };
          localStorage.setItem("tg_mail_mailboxes", JSON.stringify([defaultMailbox, secondaryMailbox, tonyMailbox1, tonyMailbox2]));

          const superAdminUser: UserAccount = {
            email: "tonygiststv@gmail.com",
            phone: "+2348030000001",
            name: "Tony Gists",
            mailboxId: "tony@tonygists.name.ng",
            plan: "Enterprise",
            storageLimit: 50 * 1024 * 1024 * 1024, // 50GB
            createdAt: Date.now()
          };
          localStorage.setItem("tg_mail_users", JSON.stringify([superAdminUser]));
          localStorage.setItem(`tg_mail_user_tonygiststv@gmail.com`, JSON.stringify(superAdminUser));

          const customFolders: Folder[] = [
            { id: `${defaultMailbox.id}__work`, name: "Work", ownerId: defaultMailbox.id, createdAt: Date.now() },
            { id: `${defaultMailbox.id}__personal`, name: "Personal", ownerId: defaultMailbox.id, createdAt: Date.now() },
            { id: `${secondaryMailbox.id}__work`, name: "Work", ownerId: secondaryMailbox.id, createdAt: Date.now() },
            { id: `${secondaryMailbox.id}__personal`, name: "Personal", ownerId: secondaryMailbox.id, createdAt: Date.now() }
          ];
          localStorage.setItem("tg_mail_folders", JSON.stringify(customFolders));

          const customLabels = [
            { id: "urgent", name: "Urgent", color: "bg-red-500", ownerId: defaultMailbox.id },
            { id: "important", name: "Important", color: "bg-amber-500", ownerId: defaultMailbox.id },
            { id: "feedback", name: "Feedback", color: "bg-emerald-500", ownerId: defaultMailbox.id }
          ];
          localStorage.setItem("tg_mail_labels", JSON.stringify(customLabels));

          const defaultAlias: Alias = {
            id: "support@tonygists.name.ng",
            targetMailboxId: "tony@tonygists.name.ng",
            createdAt: Date.now()
          };
          const infoAlias: Alias = {
            id: "info@tonygists.name.ng",
            targetMailboxId: "tony@tonygists.name.ng",
            createdAt: Date.now()
          };
          localStorage.setItem("tg_mail_aliases", JSON.stringify([defaultAlias, infoAlias]));

          const defaultMailingList: MailingList = {
            id: "team@tonygists.name.ng",
            name: "Tonygists Mail Core Team",
            members: ["tony@tonygists.name.ng", "tony@tonygistsmail.name.ng"],
            createdAt: Date.now()
          };
          localStorage.setItem("tg_mail_mailingLists", JSON.stringify([defaultMailingList]));

          const initialActivity: Activity = {
            id: "init-act",
            userEmail: "system@tonygists.name.ng",
            action: "Workspace Initialized",
            details: "Workspace metadata initialized.",
            timestamp: Date.now()
          };
          localStorage.setItem("tg_mail_activities", JSON.stringify([initialActivity]));

          localStorage.setItem("tg_mail_seeded", "true");
        } catch (err) {
          console.warn("Failed to seed local storage fallback cache:", err);
        }
      }
    }

    try {
      // Run self-healing to update legacy emails to have mailboxId = ownerId for query compliance
      // ONLY run if the user is a super admin and not already completed to avoid slow scans and access-denied warnings
      const isSuperAdmin = currentUserEmail && (
        currentUserEmail.trim().toLowerCase() === "tonygiststv@gmail.com" || 
        currentUserEmail.trim().toLowerCase() === "tonygists@gmail.com" ||
        currentUserEmail.trim().toLowerCase() === "tonygists2@gmail.com"
      );
      
      const alreadyHealed = typeof window !== "undefined" && localStorage.getItem("tg_mail_self_heal_v2");
      
      if (isSuperAdmin && !alreadyHealed) {
        try {
          const emailsSnap = await getDocs(query(collection(db, EMAILS_COL), limit(30)));
          logRead("self-heal-emails", emailsSnap.size);
          const batch = writeBatch(db);
          let count = 0;
          emailsSnap.forEach((docSnap) => {
            const data = docSnap.data();
            if (!data.mailboxId && data.ownerId) {
              batch.update(docSnap.ref, { mailboxId: data.ownerId });
              count++;
            }
          });
          if (count > 0) {
            await batch.commit();
            console.log(`[SELF-HEAL] Successfully migrated ${count} legacy emails with mailboxId.`);
          }
          if (typeof window !== "undefined") {
            localStorage.setItem("tg_mail_self_heal_v2", "true");
          }
        } catch (err) {
          console.warn("[SELF-HEAL] Error migrating legacy emails:", err);
        }
      }

      if (typeof window !== "undefined" && localStorage.getItem("tg_mail_firestore_seeded") === "true") {
        return;
      }

      const domainsSnap = await getDocs(query(collection(db, DOMAINS_COL), limit(1)));
      logRead("seed-domains-check", domainsSnap.size || 1);
      if (typeof window !== "undefined") {
        localStorage.setItem("tg_mail_firestore_seeded", "true");
      }
      if (domainsSnap.empty) {
        // 1. Seed Domain "tonygistsmail.name.ng"
        const defaultDomain: Domain = {
          id: "tonygistsmail.name.ng",
          verified: true,
          mxConfigured: true,
          spfConfigured: true,
          dkimConfigured: true,
          createdAt: Date.now()
        };
        await setDoc(doc(db, DOMAINS_COL, defaultDomain.id), defaultDomain);

        // Seed Domain "tonygists.name.ng" as secondary
        const legacyDomain: Domain = {
          id: "tonygists.name.ng",
          verified: true,
          mxConfigured: true,
          spfConfigured: true,
          dkimConfigured: true,
          createdAt: Date.now() - 5000
        };
        await setDoc(doc(db, DOMAINS_COL, legacyDomain.id), legacyDomain);

        // 2. Seed Default Mailboxes
        const defaultMailboxes: Mailbox[] = [
          { id: "tonygists@tonygists.name.ng", name: "Tony Gists", domain: "tonygists.name.ng", avatarColor: "#007eff", createdAt: Date.now() },
          { id: "tonygists@tonygistsmail.name.ng", name: "Tony Gists", domain: "tonygistsmail.name.ng", avatarColor: "#007eff", createdAt: Date.now() },
          { id: "tony@tonygistsmail.name.ng", name: "Tony Gists", domain: "tonygistsmail.name.ng", avatarColor: "#007eff", createdAt: Date.now() },
          { id: "tony@tonygists.name.ng", name: "Tony Gists", domain: "tonygists.name.ng", avatarColor: "#05b383", createdAt: Date.now() }
        ];
        for (const mb of defaultMailboxes) {
          await setDoc(doc(db, MAILBOXES_COL, mb.id), mb);
        }

        // Seed Super Admin Account in users collection
        const superAdminUser: UserAccount = {
          email: "tonygiststv@gmail.com",
          phone: "+2348030000001",
          name: "Tony Gists",
          mailboxId: "tonygists@tonygists.name.ng",
          plan: "Enterprise",
          storageLimit: 50 * 1024 * 1024 * 1024, // 50GB
          createdAt: Date.now()
        };
        await setDoc(doc(db, USERS_COL, "tonygiststv@gmail.com"), superAdminUser);

        // 3. Seed Default Custom Folders (Work, Personal) with deterministic IDs
        const initialCustomFolders = ["Work", "Personal"];
        for (const mb of defaultMailboxes) {
          for (const folderName of initialCustomFolders) {
            const folderSlug = folderName.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
            const deterministicId = `${mb.id.toLowerCase()}__${folderSlug}`;
            await setDoc(doc(db, FOLDERS_COL, deterministicId), {
              id: deterministicId,
              name: folderName,
              ownerId: mb.id,
              createdAt: Date.now()
            }, { merge: true });
          }
        }

        // 4. Seed Default Labels
        const customLabels = [
          { name: "Urgent", color: "bg-red-500" },
          { name: "Important", color: "bg-amber-500" },
          { name: "Feedback", color: "bg-emerald-500" }
        ];
        for (const label of customLabels) {
          await addDoc(collection(db, LABELS_COL), {
            ...label,
            ownerId: defaultMailboxes[0].id
          });
        }

        // Seed some default aliases & mailing lists
        const defaultAlias: Alias = {
          id: "support@tonygists.name.ng",
          targetMailboxId: "tonygists@tonygists.name.ng",
          createdAt: Date.now()
        };
        await setDoc(doc(db, ALIASES_COL, defaultAlias.id), defaultAlias);

        const infoAlias: Alias = {
          id: "info@tonygists.name.ng",
          targetMailboxId: "tonygists@tonygists.name.ng",
          createdAt: Date.now()
        };
        await setDoc(doc(db, ALIASES_COL, infoAlias.id), infoAlias);

        const defaultMailingList: MailingList = {
          id: "team@tonygists.name.ng",
          name: "Tonygists Mail Core Team",
          members: ["tonygists@tonygists.name.ng", "tony@tonygists.name.ng", "tony@tonygistsmail.name.ng"],
          createdAt: Date.now()
        };
        await setDoc(doc(db, MAILING_LISTS_COL, defaultMailingList.id), defaultMailingList);

        await this.addActivity("system@tonygists.name.ng", "Workspace Initialized", "Database seeded with default domains, custom mailbox, and folders.");
      }
    } catch (error) {
      console.warn("[Firestore Quota/Error in seedInitialDataIfEmpty - swallowed for offline/cache fallback support]:", error);
    }
  },

  // --- Domains Service ---
  subscribeDomains(onUpdate: (domains: Domain[]) => void, domainId?: string, isSuperAdmin?: boolean) {
    let q;
    if (!isSuperAdmin && domainId) {
      q = query(collection(db, DOMAINS_COL), where("id", "==", domainId), limit(1));
    } else {
      q = query(collection(db, DOMAINS_COL), orderBy("createdAt", "desc"), limit(50));
    }
    return safeSubscribe(
      q,
      "tg_mail_domains",
      (doc) => ({ id: doc.id, ...doc.data() } as Domain),
      onUpdate,
      "subscribeDomains",
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    );
  },

  async addDomain(domainName: string): Promise<Domain> {
    const cleanName = domainName.trim().toLowerCase();
    if (!cleanName) throw new Error("Domain name cannot be empty");
    
    if (!cleanName.includes(".") || cleanName.length < 4) {
      throw new Error("Invalid domain structure. Use formats like company.com or tonygists.name.ng");
    }

    const newDomain: Domain = {
      id: cleanName,
      verified: false,
      mxConfigured: false,
      spfConfigured: false,
      dkimConfigured: false,
      createdAt: Date.now()
    };

    try {
      await setDoc(doc(db, DOMAINS_COL, cleanName), newDomain);
    } catch (e) {
      console.warn("Firestore write error in addDomain, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_domains", cleanName, {}, newDomain);
    await this.addActivity("Admin", "Added Domain", `Registered domain ${cleanName} in system.`);
    return newDomain;
  },

  async updateDomainVerification(domainId: string, updates: Partial<Domain>) {
    try {
      await updateDoc(doc(db, DOMAINS_COL, domainId), updates);
    } catch (e) {
      console.warn("Firestore write error in updateDomainVerification, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_domains", domainId, updates);
    await this.addActivity("Admin", "Verified Domain Record", `Updated verification record for domain ${domainId}.`);
  },

  async deleteDomain(domainId: string) {
    try {
      await deleteDoc(doc(db, DOMAINS_COL, domainId));
    } catch (e) {
      console.warn("Firestore write error in deleteDomain, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_domains", domainId, null);
    await this.addActivity("Admin", "Deleted Domain", `Deleted domain ${domainId} from workspace.`);
  },

  // --- Mailboxes Service ---
  subscribeMailboxes(onUpdate: (mailboxes: Mailbox[]) => void, userEmailOrMailboxId?: string, isSuperAdmin?: boolean) {
    const cleanId = (userEmailOrMailboxId || "").trim().toLowerCase();
    const isSuper = Boolean(isSuperAdmin || 
      cleanId === "tonygiststv@gmail.com" || 
      cleanId === "tonygists@gmail.com" || 
      cleanId === "tonygists2@gmail.com" || 
      cleanId === "tonygiststv@tonygistsmail.name.ng");

    const q = query(collection(db, MAILBOXES_COL), orderBy("createdAt", "desc"), limit(100));
    const fallbackQ = query(collection(db, MAILBOXES_COL), limit(100));

    return safeSubscribe(
      q,
      isSuper ? "tg_mail_mailboxes" : `tg_mail_mailboxes_${cleanId}`,
      (doc) => doc.data() as Mailbox,
      (allMbs) => {
        if (isSuper) {
          onUpdate(allMbs);
        } else {
          const userMbs = allMbs.filter(m => {
            if (!m) return false;
            const mId = (m.id || "").trim().toLowerCase();
            const oId = (m.ownerId || "").trim().toLowerCase();
            return mId === cleanId || oId === cleanId;
          });
          onUpdate(userMbs);
        }
      },
      "subscribeMailboxes",
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
      undefined,
      fallbackQ
    );
  },

  async addMailbox(username: string, domain: string, fullName: string, ownerId?: string): Promise<Mailbox> {
    const cleanUsername = username.trim().toLowerCase();
    const cleanFullName = fullName.trim();
    if (!cleanUsername || !cleanFullName) {
      throw new Error("Username and Full Name are required");
    }

    const emailAddress = `${cleanUsername}@${domain}`;
    
    // Attempt backend creation first
    try {
      await fetch("/api/admin/create-mailbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: cleanUsername, domain, fullName: cleanFullName, ownerId })
      });
    } catch (e) {}

    // Check if mailbox already exists to avoid duplication
    const docRef = doc(db, MAILBOXES_COL, emailAddress);
    const mbSnap = await getDoc(docRef);
    if (mbSnap.exists()) {
      return mbSnap.data() as Mailbox;
    }

    const colors = ["#007eff", "#05b383", "#ffa800", "#e84e4e", "#a855f7", "#ec4899", "#14b8a6"];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];

    const newMailbox: Mailbox & { ownerId?: string } = {
      id: emailAddress,
      name: cleanFullName,
      domain,
      avatarColor: randomColor,
      createdAt: Date.now(),
      ownerId: ownerId || emailAddress
    };

    await setDoc(doc(db, MAILBOXES_COL, emailAddress), newMailbox);

    // Create a seed welcome email for the newly provisioned mailbox!
    const welcomeEmail: Email = {
      id: `${Date.now()}-welcome`,
      from: "no-reply@tonygistsmail.name.ng",
      fromName: "TonyGists Mail",
      to: emailAddress,
      subject: `Your custom domain mailbox ${emailAddress} is active!`,
      body: `<div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; min-height: 100%;">
            <div style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.05), 0 8px 10px -6px rgba(0,0,0,0.05); border: 1px solid #e2e8f0; border-top: 5px solid #10b981;">
              
              <!-- Header Section -->
              <div style="padding: 24px 32px; background-color: #0f172a; text-align: left; border-bottom: 1px solid #e2e8f0;">
                <table style="border-collapse: collapse; border: none; width: 100%;">
                  <tr>
                    <td style="width: 48px; padding: 0; vertical-align: middle;">
                      <img src="${getLogoUrl()}" style="width: 44px; height: 44px; border-radius: 10px; object-fit: cover; display: block; border: 1.5px solid rgba(255, 255, 255, 0.15);" alt="TonyGists Logo" />
                    </td>
                    <td style="padding: 0 0 0 12px; vertical-align: middle;">
                      <div style="font-size: 16px; font-weight: 800; color: #ffffff; letter-spacing: -0.3px; line-height: 1.2;">TonyGists Mail</div>
                      <div style="font-size: 10px; font-weight: 700; color: #10b981; text-transform: uppercase; letter-spacing: 1px; margin-top: 1px;">Mailbox Provisioner</div>
                    </td>
                  </tr>
                </table>
              </div>

              <!-- Main Content Section -->
              <div style="padding: 32px;">
                <h2 style="margin-top: 0; margin-bottom: 12px; font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: -0.4px;">Hello ${cleanFullName},</h2>
                <p style="margin-top: 0; margin-bottom: 20px; font-size: 14px; color: #475569; line-height: 1.6;">Congratulations! Your personal custom mailbox has been successfully configured and is fully ready to send and receive professional messages under your custom domain:</p>
                
                <!-- Information Card -->
                <div style="background-color: #f8fafc; border-radius: 12px; padding: 20px; border: 1px solid #f1f5f9; margin-bottom: 24px;">
                  <table style="border-collapse: collapse; width: 100%; font-size: 13px;">
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; width: 140px; vertical-align: top;">Mailbox Address:</td>
                      <td style="padding: 6px 0; font-family: monospace; font-weight: bold; color: #10b981; word-break: break-all;">${emailAddress}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Routing Status:</td>
                      <td style="padding: 6px 0; color: #10b981; font-weight: bold; font-size: 11px; text-transform: uppercase;">Ready & Active</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Capacity Limit:</td>
                      <td style="padding: 6px 0; color: #0f172a; font-weight: 600;">4.00 GB</td>
                    </tr>
                  </table>
                </div>

                <div style="margin-bottom: 24px; font-size: 14px; color: #475569; line-height: 1.6;">
                  <p style="margin: 0 0 12px 0;">You can verify this in the primary interface by clicking your email profile on the upper-right corner and selecting this address to write from, receive messages, or manage folders.</p>
                </div>

                <!-- Footer Sign-off -->
                <div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 13px; color: #64748b; line-height: 1.5;">
                  Best regards,<br>
                  <strong style="color: #0f172a;">The Tonygists Mail Workplace Team</strong>
                </div>
              </div>

              <!-- Extra Bottom Card Footer -->
              <div style="background-color: #f8fafc; padding: 16px 32px; border-top: 1px solid #f1f5f9; text-align: center; font-size: 11px; color: #94a3b8;">
                &copy; 2026 TonyGists Mail Workplace. All rights reserved.
              </div>
            </div>
          </div>`,
      timestamp: Date.now(),
      read: false,
      starred: false,
      flagged: false,
      folder: "inbox",
      labels: [],
      ownerId: emailAddress,
      mailboxId: emailAddress
    };

    try {
      await setDoc(doc(db, EMAILS_COL, welcomeEmail.id), welcomeEmail);
    } catch (e) {
      console.warn("Firestore write error in addMailbox (welcomeEmail), continuing with cache:", e);
    }

    try {
      await setDoc(doc(db, MAILBOXES_COL, emailAddress), newMailbox);
      // Remove from deleted_mailboxes so it's no longer skipped by auto-repair
      try {
        await deleteDoc(doc(db, "deleted_mailboxes", emailAddress));
      } catch (de) {}
    } catch (e) {
      console.warn("Firestore write error in addMailbox (mailbox), continuing with cache:", e);
    }

    updateLocalCollection("tg_mail_mailboxes", emailAddress, {}, newMailbox);
    updateLocalCollection("tg_mail_emails", welcomeEmail.id, {}, welcomeEmail);

    await this.addActivity(emailAddress, "Provisioned Mailbox", `Successfully provisioned custom email mailbox ${emailAddress}.`);
    return newMailbox;
  },

  // --- Aliases Service ---
  subscribeAliases(onUpdate: (aliases: Alias[]) => void) {
    return safeSubscribe(
      collection(db, ALIASES_COL),
      "tg_mail_aliases",
      (doc) => doc.data() as Alias,
      onUpdate,
      "subscribeAliases"
    );
  },

  async addAlias(aliasEmail: string, targetMailboxId: string) {
    const cleanAlias = aliasEmail.trim().toLowerCase();
    if (!cleanAlias.includes("@")) throw new Error("Invalid email format for alias");

    const newAlias: Alias = {
      id: cleanAlias,
      targetMailboxId,
      createdAt: Date.now()
    };
    try {
      await setDoc(doc(db, ALIASES_COL, cleanAlias), newAlias);
    } catch (e) {
      console.warn("Firestore write error in addAlias, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_aliases", cleanAlias, {}, newAlias);
    await this.addActivity(targetMailboxId, "Created Alias", `Mapped alias address ${cleanAlias} to mailbox ${targetMailboxId}.`);
  },

  async deleteAlias(aliasId: string) {
    try {
      await deleteDoc(doc(db, ALIASES_COL, aliasId));
    } catch (e) {
      console.warn("Firestore write error in deleteAlias, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_aliases", aliasId, null);
    await this.addActivity("Admin", "Deleted Alias", `Deleted email alias ${aliasId}.`);
  },

  // --- Group Mailing Lists Service ---
  subscribeMailingLists(onUpdate: (lists: MailingList[]) => void) {
    return safeSubscribe(
      collection(db, MAILING_LISTS_COL),
      "tg_mail_mailingLists",
      (doc) => doc.data() as MailingList,
      onUpdate,
      "subscribeMailingLists"
    );
  },

  async addMailingList(listEmail: string, name: string, members: string[]) {
    const cleanListEmail = listEmail.trim().toLowerCase();
    if (!cleanListEmail.includes("@")) throw new Error("Invalid email format for mailing list");
    if (members.length === 0) throw new Error("Group list must have at least 1 member mailbox");

    const newList: MailingList = {
      id: cleanListEmail,
      name,
      members,
      createdAt: Date.now()
    };
    try {
      await setDoc(doc(db, MAILING_LISTS_COL, cleanListEmail), newList);
    } catch (e) {
      console.warn("Firestore write error in addMailingList, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_mailingLists", cleanListEmail, {}, newList);
    await this.addActivity("Admin", "Created Mailing List", `Created group mailing list ${cleanListEmail} with ${members.length} members.`);
  },

  async deleteMailingList(listId: string) {
    try {
      await deleteDoc(doc(db, MAILING_LISTS_COL, listId));
    } catch (e) {
      console.warn("Firestore write error in deleteMailingList, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_mailingLists", listId, null);
    await this.addActivity("Admin", "Deleted Mailing List", `Removed group mailing list ${listId}.`);
  },

  // --- User Accounts Service ---
  async getAdminUsers(requesterEmail?: string): Promise<UserAccount[]> {
    try {
      let email = requesterEmail;
      if (!email && typeof window !== "undefined" && window.localStorage) {
        try {
          const storedUser = localStorage.getItem("tg_mail_user");
          if (storedUser) {
            const u = JSON.parse(storedUser);
            email = u.email || u.googleEmail || u.customEmail || u.mailboxId;
          }
          if (!email) {
            email = localStorage.getItem("tg_session_token") || "tonygiststv@gmail.com";
          }
        } catch (e) {}
      }

      if (!email) {
        email = "tonygiststv@gmail.com";
      }

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${email}`,
        "x-user-email": email
      };

      const res = await fetch(`/api/admin/users?userEmail=${encodeURIComponent(email)}`, { headers });
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) {
        return [];
      }
      const data = await safeParseJson(res);
      if (res.ok && data.success && Array.isArray(data.users)) {
        return data.users.map((u: any) => this.normalizeUser(u));
      }
      return [];
    } catch (err) {
      console.warn("Failed to fetch admin users from server, falling back to local database:", err);
      return [];
    }
  },

  subscribeUsers(onUpdate: (users: UserAccount[]) => void, userEmail?: string, isSuperAdmin?: boolean, page: number = 1, pageSize: number = 100) {
    // 1. Fetch complete Firebase Auth users list from protected server endpoint
    this.getAdminUsers(userEmail).then(users => {
      if (users && users.length > 0) {
        onUpdate(users);
      }
    }).catch(err => console.warn("Failed to load admin users via API:", err));

    // 2. Local fallback subscription
    let q;
    if (!isSuperAdmin && userEmail) {
      q = query(collection(db, USERS_COL), where("email", "==", userEmail), limit(1));
    } else {
      q = query(collection(db, USERS_COL), limit(Math.max(100, page * pageSize)));
    }
    return safeSubscribe(
      q,
      `tg_mail_users_p${page}_s${pageSize}`,
      (doc) => this.normalizeUser(doc.data() as UserAccount),
      (localUsers) => {
        this.getAdminUsers(userEmail).then(apiUsers => {
          if (apiUsers && apiUsers.length > 0) {
            onUpdate(apiUsers);
          } else if (localUsers && localUsers.length > 0) {
            onUpdate(localUsers);
          }
        }).catch(() => {
          if (localUsers && localUsers.length > 0) {
            onUpdate(localUsers);
          }
        });
      },
      "subscribeUsers"
    );
  },

  subscribeAuditLogs(onUpdate: (logs: AuditLog[]) => void) {
    const q = query(collection(db, "audit_logs"), limit(200));
    return safeSubscribe(
      q,
      "tg_mail_audit_logs",
      (docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          adminName: data.adminName || "Admin",
          adminEmail: data.adminEmail || "",
          adminUid: data.adminUid || "",
          actionPerformed: data.actionPerformed || "",
          targetUser: data.targetUser || "",
          timestamp: data.timestamp || Date.now(),
          device: data.device || "",
          ipAddress: data.ipAddress || "",
          details: data.details || ""
        } as AuditLog;
      },
      (logs) => {
        onUpdate(logs.sort((a, b) => b.timestamp - a.timestamp));
      },
      "subscribeAuditLogs"
    );
  },

  async addAuditLog(entry: Omit<AuditLog, "id">) {
    try {
      const logData = { ...entry, timestamp: entry.timestamp || Date.now() };
      await addDoc(collection(db, "audit_logs"), logData);
    } catch (e) {
      console.error("Failed to write audit log:", e);
    }
  },

  subscribeAdminNotifications(onUpdate: (notes: AdminNotification[]) => void) {
    const q = query(collection(db, "admin_notifications"), limit(100));
    return safeSubscribe(
      q,
      "tg_mail_admin_notifications",
      (docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          title: data.title || "Notification",
          message: data.message || "",
          type: data.type || "registration",
          timestamp: data.timestamp || Date.now(),
          read: !!data.read,
          targetEmail: data.targetEmail || ""
        } as AdminNotification;
      },
      (notes) => {
        onUpdate(notes.sort((a, b) => b.timestamp - a.timestamp));
      },
      "subscribeAdminNotifications"
    );
  },

  async addAdminNotification(note: Omit<AdminNotification, "id">) {
    try {
      const noteData = { ...note, timestamp: note.timestamp || Date.now(), read: false };
      await addDoc(collection(db, "admin_notifications"), noteData);
    } catch (e) {
      console.error("Failed to write admin notification:", e);
    }
  },

  // --- System Notifications Service ---
  async sendSystemNotification(
    mailboxId: string,
    name: string,
    email: string,
    type: "login" | "signup"
  ) {
    try {
      const emailIdPrefix = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      const isLogin = type === "login";
      const from = "no-reply@tonygistsmail.name.ng";
      const fromName = "TonyGists Mail";
      const subject = isLogin 
        ? "Security Notification: Successful Sign-In detected"
        : "Welcome to your Tonygists Mail Workplace!";
      
      const timeStr = new Date().toLocaleString("en-US", { timeZone: "Africa/Lagos" }) + " (WAT)";
      
      const body = isLogin 
        ? `<div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; min-height: 100%;">
            <div style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.05), 0 8px 10px -6px rgba(0,0,0,0.05); border: 1px solid #e2e8f0; border-top: 5px solid #ef4444;">
              
              <!-- Header Section -->
              <div style="padding: 24px 32px; background-color: #0f172a; text-align: left; border-bottom: 1px solid #e2e8f0;">
                <table style="border-collapse: collapse; border: none; width: 100%;">
                  <tr>
                    <td style="width: 48px; padding: 0; vertical-align: middle;">
                      <img src="${getLogoUrl()}" style="width: 44px; height: 44px; border-radius: 10px; object-fit: cover; display: block; border: 1.5px solid rgba(255, 255, 255, 0.15);" alt="TonyGists Logo" />
                    </td>
                    <td style="padding: 0 0 0 12px; vertical-align: middle;">
                      <div style="font-size: 16px; font-weight: 800; color: #ffffff; letter-spacing: -0.3px; line-height: 1.2;">TonyGists Mail</div>
                      <div style="font-size: 10px; font-weight: 700; color: #94a3b8; text-transform: uppercase; letter-spacing: 1px; margin-top: 1px;">Security Center</div>
                    </td>
                  </tr>
                </table>
              </div>

              <!-- Main Content Section -->
              <div style="padding: 32px;">
                <h2 style="margin-top: 0; margin-bottom: 12px; font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: -0.4px;">Hello ${name},</h2>
                <p style="margin-top: 0; margin-bottom: 20px; font-size: 14px; color: #475569; line-height: 1.6;">This is an automated security notification from Tonygists Mail. We detected a successful sign-in into your Workplace account:</p>
                
                <!-- Information Card -->
                <div style="background-color: #f8fafc; border-radius: 12px; padding: 20px; border: 1px solid #f1f5f9; margin-bottom: 24px;">
                  <table style="border-collapse: collapse; width: 100%; font-size: 13px;">
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; width: 130px; vertical-align: top;">Account Email:</td>
                      <td style="padding: 6px 0; font-family: monospace; color: #0f172a; font-weight: 600; word-break: break-all;">${email}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Workspace Mailbox:</td>
                      <td style="padding: 6px 0; font-family: monospace; font-weight: bold; color: #3b82f6; word-break: break-all;">${mailboxId}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Time (Africa/Lagos):</td>
                      <td style="padding: 6px 0; color: #334155; font-weight: 500;">${timeStr}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Device / Access:</td>
                      <td style="padding: 6px 0; color: #10b981; font-weight: bold; font-size: 11px; text-transform: uppercase; letter-spacing: 0.5px;">Authorized Workspace Access</td>
                    </tr>
                  </table>
                </div>

                <div style="padding: 14px 16px; background-color: #fef2f2; border-left: 4px solid #ef4444; border-radius: 6px; font-size: 13px; color: #991b1b; line-height: 1.5; margin-bottom: 24px;">
                  If this login was you, no action is needed. If you did not authorize this access, please contact the workspace super admin at <a href="mailto:tonygiststv@gmail.com" style="color: #ef4444; font-weight: bold; text-decoration: underline;">tonygiststv@gmail.com</a> immediately to secure your mailbox.
                </div>

                <!-- Footer Sign-off -->
                <div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 13px; color: #64748b; line-height: 1.5;">
                  Warm regards,<br>
                  <strong style="color: #0f172a;">The Tonygists Mail Security Team</strong>
                </div>
              </div>

              <!-- Extra Bottom Card Footer -->
              <div style="background-color: #f8fafc; padding: 16px 32px; border-top: 1px solid #f1f5f9; text-align: center; font-size: 11px; color: #94a3b8;">
                &copy; 2026 TonyGists Mail Workplace. All rights reserved.
              </div>
            </div>
          </div>`
        : `<div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; min-height: 100%;">
            <div style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.05), 0 8px 10px -6px rgba(0,0,0,0.05); border: 1px solid #e2e8f0; border-top: 5px solid #f59e0b;">
              
              <!-- Header Section -->
              <div style="padding: 24px 32px; background-color: #0f172a; text-align: left; border-bottom: 1px solid #e2e8f0;">
                <table style="border-collapse: collapse; border: none; width: 100%;">
                  <tr>
                    <td style="width: 48px; padding: 0; vertical-align: middle;">
                      <img src="${getLogoUrl()}" style="width: 44px; height: 44px; border-radius: 10px; object-fit: cover; display: block; border: 1.5px solid rgba(255, 255, 255, 0.15);" alt="TonyGists Logo" />
                    </td>
                    <td style="padding: 0 0 0 12px; vertical-align: middle;">
                      <div style="font-size: 16px; font-weight: 800; color: #ffffff; letter-spacing: -0.3px; line-height: 1.2;">TonyGists Mail</div>
                      <div style="font-size: 10px; font-weight: 700; color: #f59e0b; text-transform: uppercase; letter-spacing: 1px; margin-top: 1px;">Workplace Onboarding</div>
                    </td>
                  </tr>
                </table>
              </div>

              <!-- Main Content Section -->
              <div style="padding: 32px;">
                <h2 style="margin-top: 0; margin-bottom: 12px; font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: -0.4px;">Hello ${name},</h2>
                <p style="margin-top: 0; margin-bottom: 20px; font-size: 14px; color: #475569; line-height: 1.6;">Welcome to <strong>Tonygists Mail Workplace</strong>! Your professional suite and personal workspace are now active and ready. Here are your registration and workspace details:</p>
                
                <!-- Information Card -->
                <div style="background-color: #f8fafc; border-radius: 12px; padding: 20px; border: 1px solid #f1f5f9; margin-bottom: 24px;">
                  <table style="border-collapse: collapse; width: 100%; font-size: 13px;">
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; width: 140px; vertical-align: top;">Account Email:</td>
                      <td style="padding: 6px 0; font-family: monospace; color: #0f172a; font-weight: 600; word-break: break-all;">${email}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Workplace Mailbox:</td>
                      <td style="padding: 6px 0; font-family: monospace; font-weight: bold; color: #f59e0b; word-break: break-all;">${mailboxId}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Storage Capacity:</td>
                      <td style="padding: 6px 0; color: #10b981; font-weight: bold; font-size: 12px;">4.00 GB Limit (Free Tier)</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Registration Time:</td>
                      <td style="padding: 6px 0; color: #334155; font-weight: 500;">${timeStr}</td>
                    </tr>
                  </table>
                </div>

                <div style="margin-bottom: 24px; font-size: 14px; color: #475569; line-height: 1.6;">
                  <p style="margin: 0 0 12px 0;">You can instantly compose emails, add custom domain routes, verify DNS, and customize your settings.</p>
                  <p style="margin: 0;">For storage upgrades or manual plan changes, please reach out to the workspace super admin (<a href="mailto:tonygiststv@gmail.com" style="color: #f59e0b; font-weight: bold; text-decoration: underline;">tonygiststv@gmail.com</a>) or use the Paystack portal inside the app.</p>
                </div>

                <!-- Footer Sign-off -->
                <div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 13px; color: #64748b; line-height: 1.5;">
                  Best regards,<br>
                  <strong style="color: #0f172a;">The Tonygists Mail Workplace Onboarding Team</strong>
                </div>
              </div>

              <!-- Extra Bottom Card Footer -->
              <div style="background-color: #f8fafc; padding: 16px 32px; border-top: 1px solid #f1f5f9; text-align: center; font-size: 11px; color: #94a3b8;">
                &copy; 2026 TonyGists Mail Workplace. All rights reserved.
              </div>
            </div>
          </div>`;

      // 1. Deliver inside the workspace for their custom workspace mailbox (visible under Workspace Mailbox)
      const emailId1 = `${emailIdPrefix}-mb`;
      const notificationEmail1: Email = {
        id: emailId1,
        from,
        fromName,
        to: email, // Set to their registration email (e.g. tonygiststv@gmail.com)
        subject,
        body,
        timestamp: Date.now(),
        read: false,
        starred: false,
        flagged: false,
        folder: "inbox",
        labels: [],
        ownerId: mailboxId
      };
      await setDoc(doc(db, EMAILS_COL, emailId1), notificationEmail1);

      // 2. Deliver inside the workspace for their registration Gmail mailbox (visible under Gmail address mailbox)
      const emailId2 = `${emailIdPrefix}-gm`;
      const notificationEmail2: Email = {
        id: emailId2,
        from,
        fromName,
        to: email, // Set to their registration email (e.g. tonygiststv@gmail.com)
        subject,
        body,
        timestamp: Date.now(),
        read: false,
        starred: false,
        flagged: false,
        folder: "inbox",
        labels: [],
        ownerId: email // Owned by the Gmail address itself!
      };
      await setDoc(doc(db, EMAILS_COL, emailId2), notificationEmail2);

      // 3. Try real external email delivery if Resend API is configured
      try {
        await fetch("/api/mail/send-external", {
          method: "POST",
          headers: getAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({
            fromEmail: from,
            fromName,
            toEmail: email,
            subject,
            body
          })
        });
      } catch (err) {
        console.warn("External physical email delivery skipped or failed:", err);
      }

      console.log(`Delivered system ${type} notification to ${mailboxId} and ${email}`);
    } catch (err) {
      console.error("Failed to send system notification email:", err);
    }
  },

  async logUserInOrSignUp(
    email: string, 
    phone: string, 
    name: string, 
    customPrefix?: string, 
    customDomain?: string
  ): Promise<UserAccount> {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();
    const cleanName = name.trim();
    const isSuperAdmin = cleanEmail === "tonygiststv@gmail.com" || 
                         cleanEmail === "tonygiststv@tonygistsmail.name.ng";

    const userRef = doc(db, USERS_COL, cleanEmail);
    const userSnap = await getDoc(userRef);

    if (userSnap.exists()) {
      // User already exists, load details
      let existing = userSnap.data() as UserAccount;
      const limitNum = typeof existing.storageLimit === "number" ? existing.storageLimit : parseInt(String(existing.storageLimit)) || 0;
      if (isSuperAdmin && (existing.plan !== "Enterprise" || existing.role !== "super_admin" || limitNum < 50 * 1024 * 1024 * 1024)) {
        existing.plan = "Enterprise";
        existing.role = "super_admin";
        existing.storageLimit = 50 * 1024 * 1024 * 1024;
        await setDoc(userRef, existing);
      }
      await this.addActivity(cleanEmail, "Logged In", `${cleanName} successfully authenticated into Tonygists Mail.`);
      
      // Ensure a mailbox record exists for their login Gmail address too
      const emailParts = cleanEmail.split("@");
      if (emailParts.length === 2) {
        await this.addMailbox(emailParts[0], emailParts[1], cleanName, cleanEmail);
      }

      if (existing.mailboxId) {
        await this.sendSystemNotification(existing.mailboxId, cleanName, cleanEmail, "login");
      }
      return this.normalizeUser(existing);
    } else {
      // New user signup!
      // Setup initial mailbox
      const mailboxPrefix = (customPrefix?.trim() || cleanEmail.split("@")[0]).replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase();
      const mailboxDomain = customDomain?.trim().toLowerCase() || "tonygistsmail.name.ng";
      const mailboxId = `${mailboxPrefix}@${mailboxDomain}`;

      // Provision initial mailbox automatically
      await this.addMailbox(mailboxPrefix, mailboxDomain, cleanName, cleanEmail);

      // Provision a mailbox for their login Gmail address too
      const emailParts = cleanEmail.split("@");
      if (emailParts.length === 2) {
        await this.addMailbox(emailParts[0], emailParts[1], cleanName, cleanEmail);
      }

      const newUser: UserAccount = {
        email: cleanEmail,
        phone: cleanPhone,
        name: cleanName,
        mailboxId,
        plan: isSuperAdmin ? "Enterprise" : "free",
        storageLimit: isSuperAdmin ? 50 * 1024 * 1024 * 1024 : "4GB", // 50GB for superadmin, 4GB default
        createdAt: Date.now(),
        // Requirement 9 exact fields
        fullName: cleanName,
        googleEmail: cleanEmail,
        customEmail: mailboxId,
        domain: mailboxDomain,
        role: isSuperAdmin ? "super_admin" : "user"
      };

      await setDoc(userRef, newUser);
      await this.addActivity(cleanEmail, "Signed Up", `Registered new account ${cleanEmail} with default 4GB mail storage.`);
      await this.sendSystemNotification(mailboxId, cleanName, cleanEmail, "signup");
      return this.normalizeUser(newUser);
    }
  },

  async logUserIn(user: UserAccount): Promise<UserAccount> {
    try {
      await this.addActivity(user.email, "Logged In", `${user.name} successfully authenticated into Tonygists Mail.`);
      
      // Self-healing: Ensure a mailbox record exists for their login Gmail address too
      const emailParts = user.email.split("@");
      if (emailParts.length === 2) {
        await this.addMailbox(emailParts[0], emailParts[1], user.name, user.email);
      }
      
      if (user.mailboxId) {
        await this.sendSystemNotification(user.mailboxId, user.name, user.email, "login");
      }
    } catch (err) {
      console.error("Failed to log sign-in activity/notification:", err);
    }
    return this.normalizeUser(user);
  },

  getDb() {
    return db;
  },

  async saveUserAccount(user: UserAccount): Promise<void> {
    const cleanEmail = user.email.trim().toLowerCase();
    const userRef = doc(db, USERS_COL, cleanEmail);
    await setDoc(userRef, user);
  },

  async updateUserAccount(email: string, updates: Partial<UserAccount>): Promise<void> {
    const cleanEmail = email.trim().toLowerCase();
    const userRef = doc(db, USERS_COL, cleanEmail);
    await updateDoc(userRef, updates);
  },

  async getUserByEmail(email: string): Promise<UserAccount | null> {
    const cleanEmail = email.trim().toLowerCase();
    const cacheKey = `user_${cleanEmail}`;
    const cachedUser = getCached<UserAccount | null>(cacheKey);
    if (cachedUser !== null) {
      return cachedUser;
    }
    const userRef = doc(db, USERS_COL, cleanEmail);
    try {
      const snap = await getDoc(userRef);
      logRead("getUserByEmail-getDoc", 1);
      if (snap.exists()) {
        const user = this.normalizeUser(snap.data() as UserAccount);
        setCached(cacheKey, user, 15000); // cache for 15s
        return user;
      }
      const querySnap = await getDocs(query(collection(db, USERS_COL), where("email", "==", cleanEmail), limit(1)));
      logRead("getUserByEmail-query", querySnap.size || 1);
      if (!querySnap.empty) {
        const user = this.normalizeUser(querySnap.docs[0].data() as UserAccount);
        setCached(cacheKey, user, 15000);
        return user;
      }
      setCached(cacheKey, null, 15000);
      return null;
    } catch (error) {
      handleFirestoreError("getUserByEmail", error);
      throw error;
    }
  },

  async upgradeUserPlan(email: string, plan: "Professional" | "Enterprise", storageLimit: number) {
    const cleanEmail = email.trim().toLowerCase();
    const userRef = doc(db, USERS_COL, cleanEmail);
    await updateDoc(userRef, { plan, storageLimit });
    await this.addActivity(cleanEmail, "Upgraded Plan", `Successfully upgraded subscription to ${plan} (${storageLimit / (1024 * 1024 * 1024)}GB storage).`);
  },

  // --- Super Admin Management Operations ---
  async getPricingSettings() {
    try {
      const docSnap = await getDoc(doc(db, "pricing", "current"));
      if (docSnap.exists()) {
        return docSnap.data();
      }
    } catch (err) {
      console.error("Failed to fetch pricing settings:", err);
    }
    return {
      professionalPrice: 3500,
      professionalStorage: 10,
      enterprisePrice: 10000,
      enterpriseStorage: 50,
    };
  },

  async updatePricingSettings(settings: {
    professionalPrice: number;
    professionalStorage: number;
    enterprisePrice: number;
    enterpriseStorage: number;
  }) {
    await setDoc(doc(db, "pricing", "current"), settings);
    await this.addActivity("system@tonygistsmail.name.ng", "Updated Pricing", `Prices and storage caps updated: Prof ₦${settings.professionalPrice} (${settings.professionalStorage}GB), Ent ₦${settings.enterprisePrice} (${settings.enterpriseStorage}GB)`);
  },

  async updateUserAdmin(email: string, updates: Partial<UserAccount>) {
    const cleanEmail = email.trim().toLowerCase();
    const userRef = doc(db, USERS_COL, cleanEmail);
    await updateDoc(userRef, updates);
    await this.addActivity("system@tonygistsmail.name.ng", "Superadmin Modified User", `User details updated for ${cleanEmail}: ${JSON.stringify(updates)}`);
  },

  async deleteUserAdmin(email: string) {
    const cleanEmail = email.trim().toLowerCase();
    
    const response = await fetch("/api/admin/user/delete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ email: cleanEmail })
    });

    const resData = await response.json();
    if (!response.ok || !resData.success) {
      throw new Error(resData.error || resData.message || "Failed to delete user account on the server.");
    }

    this.invalidateClientCaches();
  },

  // --- Activity Tracking Service ---
  subscribeAllEmailsForAdmin(onUpdate: (emails: Email[]) => void, page: number = 1) {
    const q = query(collection(db, EMAILS_COL), limit(page * 20));
    return safeSubscribe(
      q,
      `tg_mail_emails_admin_p${page}`,
      (doc) => ({ id: doc.id, ...doc.data() } as Email),
      (emails) => {
        const sorted = [...emails].sort((a, b) => b.timestamp - a.timestamp);
        const startIndex = (page - 1) * 20;
        onUpdate(sorted.slice(startIndex, startIndex + 20));
      },
      "subscribeAllEmailsForAdmin"
    );
  },

  subscribeWebhookLogs(onUpdate: (logs: any[]) => void, page: number = 1) {
    const q = query(collection(db, "webhook_logs"), limit(page * 20));
    return safeSubscribe(
      q,
      `tg_mail_webhook_logs_p${page}`,
      (doc) => ({ id: doc.id, ...doc.data() }),
      (logs) => {
        const sorted = [...logs].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const startIndex = (page - 1) * 20;
        onUpdate(sorted.slice(startIndex, startIndex + 20));
      },
      "subscribeWebhookLogs"
    );
  },

  subscribeInboundWebhookLogs(onUpdate: (logs: any[]) => void, page: number = 1) {
    const q = query(collection(db, "inbound_webhook_logs"), limit(page * 20));
    return safeSubscribe(
      q,
      `tg_mail_inbound_webhook_logs_p${page}`,
      (doc) => ({ id: doc.id, ...doc.data() }),
      (logs) => {
        const sorted = [...logs].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const startIndex = (page - 1) * 20;
        onUpdate(sorted.slice(startIndex, startIndex + 20));
      },
      "subscribeInboundWebhookLogs"
    );
  },

  subscribeActivities(onUpdate: (activities: Activity[]) => void, page: number = 1) {
    const q = query(collection(db, ACTIVITIES_COL), limit(page * 20));
    return safeSubscribe(
      q,
      `tg_mail_activities_p${page}`,
      (doc) => ({ id: doc.id, ...doc.data() } as Activity),
      (activities) => {
        const sorted = [...activities].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        const startIndex = (page - 1) * 20;
        onUpdate(sorted.slice(startIndex, startIndex + 20));
      },
      "subscribeActivities"
    );
  },

  async addActivity(userEmail: string, action: string, details: string) {
    const newActivity: Omit<Activity, "id"> = {
      userEmail,
      action,
      details,
      timestamp: Date.now()
    };
    try {
      await addDoc(collection(db, ACTIVITIES_COL), newActivity);
    } catch (e) {
      console.warn("Firestore write error in addActivity, continuing with cache:", e);
    }
    // Also update local cache
    updateLocalCollection("tg_mail_activities", `${Date.now()}`, {}, { id: `${Date.now()}`, ...newActivity });
  },

  // --- Emails Service ---
  subscribeEmails(
    mailboxId: string,
    onUpdate: (emails: Email[]) => void,
    folderName: string = "inbox",
    limitCount: number = 20,
    realtime: boolean = false,
    callbacks?: {
      onLoadingChange?: (loading: boolean) => void;
      onError?: (error: string | null) => void;
      onHasMore?: (hasMore: boolean) => void;
    },
    options?: {
      filter?: "all" | "unread" | "starred" | "flagged";
      search?: string;
      sort?: "desc" | "asc";
      preserveDataOnInit?: boolean;
    }
  ) {
    let isUnsubscribed = false;
    const cleanMailboxId = mailboxId.trim().toLowerCase();
    const cleanFolder = folderName.trim().toLowerCase() || "inbox";
    const cleanFilter: "all" | "unread" | "starred" | "flagged" =
      options?.filter === "unread" || options?.filter === "starred" || options?.filter === "flagged"
        ? options.filter
        : "all";
    const cleanSearch = String(options?.search || "").trim();
    const cleanSearchLower = cleanSearch.toLowerCase();
    const cleanSort: "desc" | "asc" = options?.sort === "asc" ? "asc" : "desc";
    const preserveDataOnInit = Boolean(options?.preserveDataOnInit);

    const mailboxIdsToQuery = [cleanMailboxId];

    let q;
    let fallbackQ;
    if (cleanFolder === "starred") {
      q = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        where("starred", "==", true),
        orderBy("timestamp", "desc"),
        limit(limitCount)
      );
      fallbackQ = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        where("starred", "==", true),
        limit(limitCount)
      );
    } else if (cleanFolder === "flagged") {
      q = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        where("flagged", "==", true),
        orderBy("timestamp", "desc"),
        limit(limitCount)
      );
      fallbackQ = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        where("flagged", "==", true),
        limit(limitCount)
      );
    } else if (cleanFolder === "all") {
      q = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        orderBy("timestamp", "desc"),
        limit(limitCount)
      );
      fallbackQ = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        limit(limitCount)
      );
    } else {
      q = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        where("folder", "==", cleanFolder),
        orderBy("timestamp", "desc"),
        limit(limitCount)
      );
      fallbackQ = query(
        collection(db, EMAILS_COL),
        where("mailboxId", "in", mailboxIdsToQuery),
        where("folder", "==", cleanFolder),
        limit(limitCount)
      );
    }

    let latestApiEmails: Email[] = [];
    let latestFirestoreEmails: Email[] = [];
    let initialCachedEmails: Email[] = [];
    let hasFetchedApi = false;
    let apiFetchStartedAt = Date.now();
    let firestoreFetchStartedAt = Date.now();

    const cacheKey = cleanSearch
      ? `tg_mail_emails_${cleanMailboxId}_${cleanFolder}_${cleanFilter}_${cleanSort}_search`
      : `tg_mail_emails_${cleanMailboxId}_${cleanFolder}_${cleanFilter}_${cleanSort}`;

    const matchesLocalSearch = (item: any): boolean => {
      if (!cleanSearchLower) return true;
      const fields = [
        item?.subject,
        item?.body,
        item?.html,
        item?.htmlBody,
        item?.textBody,
        item?.fromName,
        item?.from,
        item?.to,
        Array.isArray(item?.cc) ? item.cc.join(" ") : item?.cc,
        Array.isArray(item?.bcc) ? item.bcc.join(" ") : item?.bcc
      ];
      return fields.some(f => String(f || "").toLowerCase().includes(cleanSearchLower));
    };

    const matchesFilterState = (item: any): boolean => {
      if (cleanFilter === "unread") {
        const readBool = Boolean(item.read === true || item.read === 1 || item.read === "1" || item.read === "true" || item.isRead === true);
        return !readBool;
      }
      if (cleanFilter === "starred") return Boolean(item.starred);
      if (cleanFilter === "flagged") return Boolean(item.flagged);
      return true;
    };

    if (!cleanSearch && typeof window !== "undefined" && window.localStorage) {
      try {
        const cached = localStorage.getItem(cacheKey);
        if (cached) {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            const tombstones = getClientTombstones();
            const trashedIds = getClientTrashedIds();
            initialCachedEmails = parsed
              .map((item: any) => applyProtectedUserMutation(item, 0))
              .filter((item: any) => {
                if (!item) return false;
                if (item.id === "welcome-email-tg" || item.id === "welcome-1" || item.id === "welcome-2") return false;
                const mbId = String(item.mailboxId || "").trim().toLowerCase();
                const ownerId = String(item.ownerId || "").trim().toLowerCase();
                const effectiveMb = mbId || ownerId;
                if (effectiveMb !== cleanMailboxId) return false;

                const eid = String(item.id || "").trim().toLowerCase();
                const mid = String(item.messageId || "").trim().toLowerCase();
                const rid = String(item.resendMessageId || "").trim().toLowerCase();
                if (tombstones.has(eid) || (mid && tombstones.has(mid)) || (rid && tombstones.has(rid))) return false;

                const f = String(item.folder || "inbox").trim().toLowerCase();
                const isTrashed = f === "trash" || item.deleted === true || !!item.trashedAt ||
                                  trashedIds.has(eid) || (mid && trashedIds.has(mid)) || (rid && trashedIds.has(rid));
                if (cleanFolder === "trash") {
                  if (!isTrashed) return false;
                } else {
                  if (isTrashed) return false;
                  if (cleanFolder === "starred" && !item.starred) return false;
                  if (cleanFolder === "flagged" && !item.flagged) return false;
                  if (cleanFolder !== "all" && cleanFolder !== "starred" && cleanFolder !== "flagged" && f !== cleanFolder) return false;
                }
                return matchesFilterState(item);
              });
            initialCachedEmails.sort((a, b) =>
              cleanSort === "asc" ? (a.timestamp || 0) - (b.timestamp || 0) : (b.timestamp || 0) - (a.timestamp || 0)
            );
          }
        }
      } catch (e) {}
    }

    const preserveRecentUserFields = (existing: any, merged: any, fetchStartedAt: number) => {
      const ts = Number((existing as any)?._userStatusTimestamp || 0);
      const mergedUpdatedAt = Number((merged as any)?.updatedAt || 0);
      const isRecentUserAction =
        ts > 0 &&
        (fetchStartedAt <= ts + 3000 || (Date.now() - ts < 15000 && mergedUpdatedAt <= ts));
      if (isRecentUserAction) {
        if ((existing as any).read !== undefined) {
          const rBool = Boolean((existing as any).read ?? (existing as any).isRead);
          merged.read = rBool;
          (merged as any).isRead = rBool;
        }
        if ((existing as any).starred !== undefined) merged.starred = (existing as any).starred;
        if ((existing as any).flagged !== undefined) merged.flagged = (existing as any).flagged;
        if ((existing as any).labels !== undefined) merged.labels = (existing as any).labels;
        (merged as any)._userStatusTimestamp = ts;
      }
      return merged;
    };

    const subId = `subscribeEmails_${cleanFolder}_${cacheKey}_${Math.random().toString(36).slice(2, 9)}`;
    const registeredSub: RegisteredSubscription = {
      id: subId,
      query: q,
      fallbackQuery: fallbackQ,
      cacheKey,
      transformDoc: (doc: any) => ({ id: doc.id, ...doc.data() } as Email),
      onUpdate: onUpdate as (data: any[]) => void,
      sortFn: (a: any, b: any) => (cleanSort === "asc" ? (a.timestamp || 0) - (b.timestamp || 0) : (b.timestamp || 0) - (a.timestamp || 0)),
      context: `subscribeEmails_${cleanFolder}`,
      realtime
    };
    activeSubscriptions.push(registeredSub);

    const notifyMerged = () => {
      const map = new Map<string, Email>();

      const getDedupeKey = (item: any): string => {
        if (!item) return "";
        const mb = String(item.mailboxId || item.ownerId || cleanMailboxId).trim().toLowerCase();
        const mid = String(item.messageId || "").trim().toLowerCase();
        const rid = String(item.resendMessageId || "").trim().toLowerCase();
        const id = String(item.id || "").trim().toLowerCase();
        if (rid) return `${mb}:${rid}`;
        if (mid) return `${mb}:${mid}`;
        if (id) return `${mb}:${id}`;
        return `${mb}:${item.timestamp || 0}-${(item.subject || "").trim().toLowerCase()}`;
      };

      const apiKeys = new Set(latestApiEmails.map(getDedupeKey).filter(Boolean));

      for (const item of initialCachedEmails) {
        if (!item) continue;
        const key = getDedupeKey(item);
        if (key) {
          if (hasFetchedApi && !apiKeys.has(key)) {
            continue;
          }
          map.set(key, applyProtectedUserMutation(item, 0));
        }
      }

      // Offline fallback entries only merged when REST API is unavailable
      if (!hasFetchedApi && latestFirestoreEmails.length > 0) {
        for (const rawItem of latestFirestoreEmails) {
          if (!rawItem) continue;
          const item = applyProtectedUserMutation(rawItem, firestoreFetchStartedAt);
          const key = getDedupeKey(item);
          if (key) {
            const existing = map.get(key);
            if (existing) {
              const merged = preserveRecentUserFields(existing, { ...existing, ...item }, firestoreFetchStartedAt);
              map.set(key, merged);
            } else {
              map.set(key, item);
            }
          }
        }
      }

      // Authoritative server API emails always win
      for (const rawItem of latestApiEmails) {
        if (!rawItem) continue;
        const item = applyProtectedUserMutation(rawItem, apiFetchStartedAt);
        const key = getDedupeKey(item);
        if (key) {
          const existing = map.get(key);
          if (existing) {
            const merged = preserveRecentUserFields(existing, { ...existing, ...item }, apiFetchStartedAt);
            if (existing.id && !existing.id.startsWith("mem-") && item.id && item.id.startsWith("mem-")) {
              map.set(key, { ...merged, id: existing.id });
            } else {
              map.set(key, merged);
            }
          } else {
            map.set(key, item);
          }
        }
      }

      const combined = Array.from(map.values()).map((e: any) => {
        const readBool = Boolean(e.read === true || e.read === 1 || e.read === "1" || e.read === "true" || e.isRead === true);
        return { ...e, read: readBool, isRead: readBool };
      });
      const tombstones = getClientTombstones();
      const trashedIds = getClientTrashedIds();

      const filtered = combined.filter(e => {
        if (!e) return false;
        const mbId = String(e.mailboxId || "").trim().toLowerCase();
        const ownerId = String(e.ownerId || "").trim().toLowerCase();
        const effectiveMb = mbId || ownerId;
        if (effectiveMb !== cleanMailboxId) {
          return false;
        }

        const eid = String(e.id || "").trim().toLowerCase();
        const mid = String(e.messageId || "").trim().toLowerCase();
        const rid = String(e.resendMessageId || "").trim().toLowerCase();

        if (tombstones.has(eid) || (mid && tombstones.has(mid)) || (rid && tombstones.has(rid))) {
          return false;
        }

        const f = (e.folder || "inbox").trim().toLowerCase();
        const isTrashedOrDeleted = f === "trash" || e.deleted === true || !!e.trashedAt ||
                                   trashedIds.has(eid) || (mid && trashedIds.has(mid)) || (rid && trashedIds.has(rid));
        
        if (cleanFolder === "trash") {
          if (!isTrashedOrDeleted) return false;
        } else {
          if (isTrashedOrDeleted) return false;
          if (cleanFolder === "starred" && e.starred !== true) return false;
          if (cleanFolder === "flagged" && e.flagged !== true) return false;
          if (cleanFolder !== "all" && cleanFolder !== "starred" && cleanFolder !== "flagged" && f !== cleanFolder) return false;
        }

        if (!matchesFilterState(e)) return false;

        if (cleanSearchLower) {
          const serverMatched = (e as any)._matchedQuery && String((e as any)._matchedQuery).toLowerCase() === cleanSearchLower;
          if (!serverMatched && !matchesLocalSearch(e)) return false;
        }

        return true;
      });

      filtered.sort((a, b) => (cleanSort === "asc" ? (a.timestamp || 0) - (b.timestamp || 0) : (b.timestamp || 0) - (a.timestamp || 0)));
      registeredSub.currentData = filtered;

      if (!cleanSearch && typeof window !== "undefined" && window.localStorage) {
        try {
          localStorage.setItem(cacheKey, JSON.stringify(filtered));
        } catch (e) {}
      }

      if (!isUnsubscribed) {
        onUpdate(filtered);
      }
    };

    // Instant paint from authoritative per-folder cache when available, or keep existing list during Load More
    callbacks?.onError?.(null);
    if (preserveDataOnInit) {
      if (initialCachedEmails.length >= limitCount) {
        registeredSub.currentData = initialCachedEmails;
        onUpdate(initialCachedEmails);
      }
      callbacks?.onLoadingChange?.(true);
    } else if (initialCachedEmails.length > 0) {
      registeredSub.currentData = initialCachedEmails;
      onUpdate(initialCachedEmails);
      callbacks?.onHasMore?.(false);
      callbacks?.onLoadingChange?.(false);
    } else {
      onUpdate([]);
      callbacks?.onHasMore?.(false);
      callbacks?.onLoadingChange?.(true);
    }

    const fetchOfflineFallback = async (reasonMsg: string) => {
      if (isUnsubscribed) return;
      firestoreFetchStartedAt = Date.now();
      try {
        let snapshot;
        try {
          snapshot = await getDocs(q);
        } catch (err: any) {
          if (fallbackQ) {
            snapshot = await getDocs(fallbackQ);
          } else {
            throw err;
          }
        }
        if (isUnsubscribed) return;
        const docs: Email[] = [];
        snapshot.forEach((d: any) => docs.push({ id: d.id, ...d.data() } as Email));
        if (docs.length > 0) {
          latestFirestoreEmails = docs;
          notifyMerged();
        }
        callbacks?.onError?.(initialCachedEmails.length > 0 || docs.length > 0 ? "Showing cached messages — tap Retry to sync." : reasonMsg);
      } catch {
        if (!isUnsubscribed) {
          callbacks?.onError?.(initialCachedEmails.length > 0 ? "Offline — showing cached messages." : reasonMsg);
        }
      } finally {
        if (!isUnsubscribed) {
          callbacks?.onLoadingChange?.(false);
        }
      }
    };

    const fetchFolderFromApi = async () => {
      if (typeof window === "undefined" || isUnsubscribed) return;
      apiFetchStartedAt = Date.now();
      callbacks?.onError?.(null);
      if (!hasFetchedApi && initialCachedEmails.length === 0) {
        callbacks?.onLoadingChange?.(true);
      }

      const params = new URLSearchParams({
        userEmail: cleanMailboxId,
        limit: String(limitCount),
        summary: "1",
        filter: cleanFilter,
        sort: cleanSort
      });
      if (cleanSearch) {
        params.set("q", cleanSearch);
      }

      try {
        const res = await fetchWithAuthRetry(
          `/api/mail/folder/${encodeURIComponent(cleanFolder)}?${params.toString()}`,
          { cache: "no-store" }
        );
        const data = await safeParseJson(res);
        if (isUnsubscribed) return;

        if (res.ok && data && data.success && Array.isArray(data.emails)) {
          latestApiEmails = cleanSearch
            ? data.emails.map((em: any) => ({ ...em, _matchedQuery: cleanSearchLower }))
            : data.emails;
          hasFetchedApi = true;
          const serverHasMore = typeof data.hasMore === "boolean" ? data.hasMore : data.emails.length >= limitCount;
          callbacks?.onHasMore?.(serverHasMore);
          callbacks?.onError?.(null);
          callbacks?.onLoadingChange?.(false);

          try {
            if (typeof window !== "undefined" && window.localStorage) {
              const rawStore = localStorage.getItem("tg_store_emails");
              const store = rawStore ? JSON.parse(rawStore) : {};
              if (store && typeof store === "object") {
                if (cleanFilter === "all" && !cleanSearch) {
                  const nowMs = Date.now();
                  for (const k of Object.keys(store)) {
                    const rec = store[k];
                    if (!rec) continue;
                    const rMb = String(rec.mailboxId || rec.ownerId || "").trim().toLowerCase();
                    const rFolder = String(rec.folder || "inbox").trim().toLowerCase();
                    const isTrashed = rFolder === "trash" || rec.deleted === true || Boolean(rec.trashedAt);
                    const matchesScope = rMb === cleanMailboxId && (
                      cleanFolder === "trash" ? isTrashed :
                      cleanFolder === "starred" ? (!isTrashed && rec.starred === true) :
                      cleanFolder === "flagged" ? (!isTrashed && rec.flagged === true) :
                      cleanFolder === "all" ? !isTrashed :
                      (!isTrashed && rFolder === cleanFolder)
                    );
                    const mutTs = Number(rec._userStatusTimestamp || 0);
                    if (matchesScope && (!mutTs || nowMs - mutTs > 15000)) {
                      delete store[k];
                    }
                  }
                }
                for (const em of data.emails) {
                  if (em && em.id) store[em.id] = em;
                }
                localStorage.setItem("tg_store_emails", JSON.stringify(store));
              }
            }
          } catch (e) {}

          notifyMerged();
          return;
        }

        if ((cleanFolder === "inbox" || cleanFolder === "sent") && res.status !== 401 && res.status !== 403 && res.status !== 404) {
          const fbRes = await fetchWithAuthRetry(
            `/api/mail/${cleanFolder === "sent" ? "sent" : "inbox"}?${params.toString()}`,
            { cache: "no-store" }
          );
          const fbData = await safeParseJson(fbRes);
          if (isUnsubscribed) return;
          if (fbRes.ok && fbData && fbData.success && Array.isArray(fbData.emails)) {
            latestApiEmails = cleanSearch
              ? fbData.emails.map((em: any) => ({ ...em, _matchedQuery: cleanSearchLower }))
              : fbData.emails;
            hasFetchedApi = true;
            callbacks?.onHasMore?.(typeof fbData.hasMore === "boolean" ? fbData.hasMore : fbData.emails.length >= limitCount);
            callbacks?.onError?.(null);
            callbacks?.onLoadingChange?.(false);
            notifyMerged();
            return;
          }
        }

        const errMessage = data?.message || data?.error || `Failed to load ${cleanFolder} (${res.status})`;
        if (res.status === 401 || res.status === 403 || res.status === 404) {
          callbacks?.onError?.(errMessage);
          callbacks?.onLoadingChange?.(false);
          return;
        }
        await fetchOfflineFallback(errMessage);
      } catch (err: any) {
        console.warn(`[SYNC ERROR] REST API sync failed for ${cleanFolder}:`, err);
        await fetchOfflineFallback(err?.message || "Unable to connect to mail server.");
      }
    };

    registeredSub.refreshApiFn = async () => {
      await fetchFolderFromApi();
    };
    registeredSub.mutateInnerCached = (deletedIds: string[], updatesMap?: Record<string, any>, addedItems?: any[]) => {
      const delSet = new Set(deletedIds.map(d => String(d).trim().toLowerCase()));
      const isTargetMatch = (e: any) => {
        if (!e) return false;
        const eid = String(e.id || "").trim().toLowerCase();
        const mid = String(e.messageId || "").trim().toLowerCase();
        const rid = String(e.resendMessageId || "").trim().toLowerCase();
        return delSet.has(eid) || (mid && delSet.has(mid)) || (rid && delSet.has(rid));
      };

      if (deletedIds.length > 0) {
        initialCachedEmails = initialCachedEmails.filter(e => !isTargetMatch(e));
        latestApiEmails = latestApiEmails.filter(e => !isTargetMatch(e));
        latestFirestoreEmails = latestFirestoreEmails.filter(e => !isTargetMatch(e));
      }
      if (updatesMap) {
        const applyUpdates = (e: any) => {
          if (!e) return e;
          const match = findUpdateMatch(updatesMap, e, cleanMailboxId);
          return match ? { ...e, ...match } : e;
        };
        initialCachedEmails = initialCachedEmails.map(applyUpdates);
        latestApiEmails = latestApiEmails.map(applyUpdates);
        latestFirestoreEmails = latestFirestoreEmails.map(applyUpdates);
      }
      if (addedItems && addedItems.length > 0) {
        initialCachedEmails = [...addedItems, ...initialCachedEmails];
        latestApiEmails = [...addedItems, ...latestApiEmails];
      }
      notifyMerged();
    };

    fetchFolderFromApi();

    return () => {
      isUnsubscribed = true;
      activeSubscriptions = activeSubscriptions.filter(s => s.id !== subId);
    };
  },

  async getInboxUnreadCount(mailboxId: string): Promise<number> {
    const cleanMailboxId = (mailboxId || "").trim().toLowerCase();
    if (!cleanMailboxId) return 0;
    try {
      const res = await fetchWithAuthRetry(`/api/mail/unread-count?userEmail=${encodeURIComponent(cleanMailboxId)}`, {
        cache: "no-store"
      });
      const data = await safeParseJson(res);
      if (res.ok && data?.success && typeof data.unreadCount === "number") {
        return data.unreadCount;
      }
    } catch (e) {}

    // Fallback: check stored local cache
    try {
      const raw =
        localStorage.getItem(`tg_mail_emails_${cleanMailboxId}_inbox_all_desc`) ||
        localStorage.getItem(`tg_mail_emails_${cleanMailboxId}_inbox_l20`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.filter((e: any) => e && (e.folder || "inbox").toLowerCase() === "inbox" && !e.deleted && !e.trashedAt && !Boolean(e.read ?? e.isRead)).length;
        }
      }
    } catch (e) {}
    return 0;
  },

  async sendEmail(
    fromEmail: string,
    fromName: string,
    toEmail: string,
    subject: string,
    body: string,
    isDraft: boolean = false,
    draftId?: string,
    attachments?: Email["attachments"],
    ccEmail?: string,
    bccEmail?: string,
    threadOptions?: {
      inReplyTo?: string;
      references?: string[];
      threadId?: string;
      replyTo?: string;
    }
  ) {
    const now = Date.now();
    const cleanSubject = subject.trim() || "(No Subject)";
    
    const ccList = ccEmail ? ccEmail.split(/[,\s;]+/).map(e => e.trim()).filter(Boolean) : [];
    const bccList = bccEmail ? bccEmail.split(/[,\s;]+/).map(e => e.trim()).filter(Boolean) : [];

    if (isDraft) {
      // 1. Save or Update Draft (Only the sender has access)
      const draftData: Omit<Email, "id"> & { mailboxId: string } = {
        from: fromEmail,
        fromName,
        to: toEmail,
        ...(ccList.length > 0 ? { cc: ccList } : {}),
        ...(bccList.length > 0 ? { bcc: bccList } : {}),
        subject: cleanSubject,
        body,
        timestamp: now,
        read: true,
        starred: false,
        flagged: false,
        folder: "drafts",
        labels: [],
        ownerId: fromEmail,
        mailboxId: fromEmail,
        attachments: attachments || [],
        ...(threadOptions?.inReplyTo ? { inReplyTo: threadOptions.inReplyTo } : {}),
        ...(threadOptions?.references ? { references: threadOptions.references } : {}),
        ...(threadOptions?.threadId ? { threadId: threadOptions.threadId } : {})
      };

      if (draftId) {
        await setDoc(doc(db, EMAILS_COL, draftId), draftData);
      } else {
        await addDoc(collection(db, EMAILS_COL), draftData);
      }
      return { success: true, status: "draft" };
    } else {
      let effectiveFrom = fromEmail.trim();
      const senderDomain = effectiveFrom.toLowerCase().split("@")[1] || "";
      const isHosted = senderDomain === "tonygistsmail.name.ng" || 
                       senderDomain === "tonygists.name.ng" || 
                       senderDomain.endsWith(".tonygists.name.ng") || 
                       senderDomain.endsWith(".tonygistsmail.name.ng");

      if (!isHosted) {
        let resolvedPrefix = effectiveFrom.split("@")[0] || "tony";
        try {
          const rawUser = localStorage.getItem("tg_mail_user");
          if (rawUser) {
            const u = JSON.parse(rawUser);
            if (u.mailboxId && (u.mailboxId.endsWith("@tonygistsmail.name.ng") || u.mailboxId.endsWith("@tonygists.name.ng"))) {
              effectiveFrom = u.mailboxId;
            } else if (u.email && u.email.includes("@")) {
              resolvedPrefix = u.email.split("@")[0];
              effectiveFrom = `${resolvedPrefix}@tonygistsmail.name.ng`;
            }
          }
        } catch (e) {}

        if (!effectiveFrom.endsWith("@tonygistsmail.name.ng") && !effectiveFrom.endsWith("@tonygists.name.ng")) {
          effectiveFrom = `${resolvedPrefix}@tonygistsmail.name.ng`;
        }
      }

      if (true) {
        // --- REAL OUTGOING OUTBOUND MAIL VIA SERVER API ---
        
        // Retrieve logged-in user email for logging/audit context
        let loggedInUserEmail = "";
        try {
          const savedUser = localStorage.getItem("tg_mail_user");
          if (savedUser) {
            const parsed = JSON.parse(savedUser);
            loggedInUserEmail = parsed.email || "";
          }
        } catch (e) {
          console.error("Error parsing logged-in user from localStorage:", e);
        }

        // Clear draft if sending from a draft
        if (draftId) {
          try {
            await deleteDoc(doc(db, EMAILS_COL, draftId));
          } catch (dbErr: any) {
            console.warn("[OUTBOUND] Failed to delete draft from Firestore, continuing with sending:", dbErr);
          }
        }

        let res: Response;
        let attempts = 0;
        while (true) {
          attempts++;
          try {
            res = await fetch("/api/email/send", {
              method: "POST",
              headers: getAuthHeaders({ 
                "Content-Type": "application/json",
                "x-user-email": loggedInUserEmail
              }),
              body: JSON.stringify({
                fromEmail: effectiveFrom,
                fromName,
                toEmail,
                ccEmail,
                bccEmail,
                subject: cleanSubject,
                body,
                attachments: attachments || [],
                loggedInUserEmail,
                ...(threadOptions?.inReplyTo ? { inReplyTo: threadOptions.inReplyTo } : {}),
                ...(threadOptions?.references ? { references: threadOptions.references } : {}),
                ...(threadOptions?.threadId ? { threadId: threadOptions.threadId } : {}),
                ...(threadOptions?.replyTo ? { replyTo: threadOptions.replyTo } : {})
              })
            });
            break;
          } catch (fetchErr: any) {
            if (attempts < 2) {
              await new Promise(r => setTimeout(r, 800));
              continue;
            }
            throw new Error("Network connection lost");
          }
        }

        if (res.status === 413) {
          throw new Error("Attachment exceeds the maximum allowed size.");
        }

        const result = await safeParseJson(res);
        if (!res.ok || !result || result.success === false) {
          if (res.status === 413 || result?.error === "PAYLOAD_TOO_LARGE") {
            throw new Error("Attachment exceeds the maximum allowed size.");
          }
          if (result?.error === "SMTP_UNAVAILABLE") {
            throw new Error("SMTP unavailable");
          }
          throw new Error(result?.message || result?.error || "Email failed to send");
        }
        return result;

      } else {
        // --- SIMULATED INBOUND MAIL FROM EXTERNAL SENDER ---
        
        // Parse individual recipients from comma-separated list
        const recipients = toEmail.split(",")
          .map(r => {
            let clean = r.trim().toLowerCase();
            if (clean.endsWith("@gmail")) {
              clean = clean + ".com";
            }
            return clean;
          })
          .filter(r => r.length > 0);

        if (recipients.length === 0) {
          throw new Error("No valid recipients found.");
        }

        if (draftId) {
          try {
            await deleteDoc(doc(db, EMAILS_COL, draftId));
          } catch (dbErr: any) {
            console.warn("[OUTBOUND] Failed to delete draft from Firestore in simulation, continuing:", dbErr);
          }
        }

        // For simulated inbound, save a copy in Simulated Sender's Sent folder
        const sentEmail: Omit<Email, "id"> & { mailboxId: string } = {
          from: fromEmail,
          fromName,
          to: toEmail,
          ...(ccList.length > 0 ? { cc: ccList } : {}),
          ...(bccList.length > 0 ? { bcc: bccList } : {}),
          subject: cleanSubject,
          body,
          timestamp: now,
          read: true,
          starred: false,
          flagged: false,
          folder: "sent",
          labels: [],
          ownerId: fromEmail,
          mailboxId: fromEmail,
          attachments: attachments || []
        };
        await addDoc(collection(db, EMAILS_COL), sentEmail);
        
        const recipientCount = recipients.length;
        const activityMsg = recipientCount > 1 
          ? `Dispatched bulk email to ${recipientCount} recipients: ${toEmail} (Subject: "${cleanSubject}").`
          : `Dispatched email to ${toEmail} (Subject: "${cleanSubject}").`;
        
        await this.addActivity(fromEmail, recipientCount > 1 ? "Sent Bulk Email" : "Sent Email", activityMsg);

        // Deliver helper
        const deliverToMailbox = async (mailboxId: string, finalTo: string) => {
          const inboxEmail: Omit<Email, "id"> & { mailboxId: string } = {
            from: fromEmail,
            fromName,
            to: finalTo,
            subject: cleanSubject,
            body,
            timestamp: now,
            read: false,
            starred: false,
            flagged: false,
            folder: "inbox",
            labels: [],
            ownerId: mailboxId,
            mailboxId: mailboxId,
            attachments: attachments || []
          };
          await addDoc(collection(db, EMAILS_COL), inboxEmail);
        };

        const deliveryPromises = recipients.map(async (cleanTo) => {
          try {
            // A. Check group mailing list
            const mailingListSnap = await getDocs(query(collection(db, MAILING_LISTS_COL), where("id", "==", cleanTo), limit(1)));
            logRead("sendEmail-mailingList", mailingListSnap.size || 1);
            if (!mailingListSnap.empty) {
              const listData = mailingListSnap.docs[0].data() as MailingList;
              const members = listData.members || [];
              for (const memberId of members) {
                await deliverToMailbox(memberId, cleanTo);
              }
              return;
            }

            // B. Check email alias
            const aliasSnap = await getDocs(query(collection(db, ALIASES_COL), where("id", "==", cleanTo), limit(1)));
            logRead("sendEmail-alias", aliasSnap.size || 1);
            if (!aliasSnap.empty) {
              const aliasData = aliasSnap.docs[0].data() as Alias;
              await deliverToMailbox(aliasData.targetMailboxId, cleanTo);
              return;
            }

            // C. Check direct mailbox existence
            const recipientSnap = await getDocs(query(collection(db, MAILBOXES_COL), where("id", "==", cleanTo), limit(1)));
            logRead("sendEmail-mailbox", recipientSnap.size || 1);
            if (!recipientSnap.empty) {
              await deliverToMailbox(cleanTo, cleanTo);
              return;
            }

            // D. Check if recipient's domain matches any registered custom domain
            const recipientDomain = cleanTo.split("@")[1] || "";
            const domainSnap = await getDocs(query(collection(db, DOMAINS_COL), where("id", "==", recipientDomain), limit(1)));
            logRead("sendEmail-domain", domainSnap.size || 1);
            const isOurCustomDomain = !domainSnap.empty || 
                                      recipientDomain === "tonygists.name.ng" ||
                                      recipientDomain === "tonygistsmail.name.ng" ||
                                      recipientDomain.endsWith(".tonygists.name.ng") ||
                                      recipientDomain.endsWith(".tonygistsmail.name.ng");

            if (isOurCustomDomain) {
              if (domainSnap.empty) {
                await this.addDomain(recipientDomain);
                await this.updateDomainVerification(recipientDomain, { 
                  verified: true, 
                  mxConfigured: true, 
                  spfConfigured: true, 
                  dkimConfigured: true 
                });
              }

              const prefix = cleanTo.split("@")[0] || "tony";
              let targetMbId = cleanTo;

              // Check if alternate domain or prefix exists first
              if (recipientDomain === "tonygists.name.ng") {
                const altMbSnap = await getDocs(query(collection(db, MAILBOXES_COL), where("id", "==", `${prefix}@tonygistsmail.name.ng`), limit(1)));
                if (!altMbSnap.empty) targetMbId = `${prefix}@tonygistsmail.name.ng`;
              } else if (recipientDomain === "tonygistsmail.name.ng") {
                const altMbSnap = await getDocs(query(collection(db, MAILBOXES_COL), where("id", "==", `${prefix}@tonygists.name.ng`), limit(1)));
                if (!altMbSnap.empty) targetMbId = `${prefix}@tonygists.name.ng`;
              }

              if (targetMbId === cleanTo) {
                const capitalizedName = prefix.charAt(0).toUpperCase() + prefix.slice(1);
                await this.addMailbox(prefix, recipientDomain, capitalizedName);
              }

              await deliverToMailbox(targetMbId, cleanTo);
              return;
            }

            // D2. Check if registered user
            const registeredUserSnap = await getDocs(query(collection(db, USERS_COL), where("email", "==", cleanTo), limit(1)));
            logRead("sendEmail-user", registeredUserSnap.size || 1);
            if (!registeredUserSnap.empty) {
              const userData = registeredUserSnap.docs[0].data() as UserAccount;
              const mbId = userData.mailboxId || cleanTo;
              await deliverToMailbox(mbId, cleanTo);
              await this.addActivity(fromEmail, "Delivered Internally", `Delivered email internally to user account ${cleanTo} (${mbId}).`);
              return;
            }

            // E. Truly external recipient - reject relay with 553/554
            throw new Error(`553 5.7.1 Relaying disallowed: Destination domain <${recipientDomain}> is outside the hosted domains.`);
          } catch (routeErr: any) {
            console.error(`Error routing delivery to ${cleanTo}:`, routeErr);
            if (recipients.length === 1) {
              throw routeErr;
            }
          }
        });

        await Promise.all(deliveryPromises);
      }
    }
  },

  // Simulates external customer reading our mail and writing back using Gemini!
  async triggerSimulatedReply(
    userEmail: string,
    userName: string,
    externalEmail: string,
    subject: string,
    body: string
  ) {
    // Deliver instantly without standard artificial networking delay
    setTimeout(async () => {
      try {
        const data = await callGeminiApi("/api/gemini/ai-reply", {
          sender: externalEmail,
          recipient: `${userName} <${userEmail}>`,
          subject,
          body
        });

        const replyText = data?.replyText || "Thanks for your email. I received it.";

        // Format reply into HTML
        const htmlBody = `<div>
          <p>${replyText.replace(/\n/g, "<br>")}</p>
          <br>
          <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 15px 0;">
          <p style="font-size: 11px; color: #71717a;">
            <strong>On ${new Date().toLocaleString()}, ${userName} &lt;${userEmail}&gt; wrote:</strong>
          </p>
          <blockquote style="margin: 0; padding-left: 10px; border-left: 2px solid #cbd5e1; color: #475569; font-size: 11px;">
            ${body}
          </blockquote>
        </div>`;

        // Check routing on incoming emails in case it goes to an alias or group
        const cleanUserEmail = userEmail.trim().toLowerCase();
        
        const saveIncomingToInbox = async (destMailboxId: string) => {
          const incomingEmail: Omit<Email, "id"> = {
            from: externalEmail,
            fromName: externalEmail.split("@")[0].replace(/[._-]/g, " ").replace(/\b\w/g, c => c.toUpperCase()),
            to: userEmail,
            subject: subject.startsWith("Re:") ? subject : `Re: ${subject}`,
            body: htmlBody,
            timestamp: Date.now(),
            read: false,
            starred: false,
            flagged: false,
            folder: "inbox",
            labels: [],
            ownerId: destMailboxId
          };
          await addDoc(collection(db, EMAILS_COL), incomingEmail);
        };

        // Check group lists for incoming
        const mailingListSnap = await getDocs(query(collection(db, MAILING_LISTS_COL), where("id", "==", cleanUserEmail), limit(1)));
        if (!mailingListSnap.empty) {
          const listData = mailingListSnap.docs[0].data() as MailingList;
          const members = listData.members || [];
          for (const memberId of members) {
            await saveIncomingToInbox(memberId);
          }
          await this.addActivity(externalEmail, "Incoming Group Delivery", `Incoming group email delivered to ${members.length} members of ${cleanUserEmail}.`);
          return;
        }

        // Check alias list for incoming
        const aliasSnap = await getDocs(query(collection(db, ALIASES_COL), where("id", "==", cleanUserEmail), limit(1)));
        if (!aliasSnap.empty) {
          const aliasData = aliasSnap.docs[0].data() as Alias;
          await saveIncomingToInbox(aliasData.targetMailboxId);
          await this.addActivity(externalEmail, "Incoming Alias Routed", `Incoming email to alias ${cleanUserEmail} routed to mailbox ${aliasData.targetMailboxId}.`);
          return;
        }

        // Standard direct delivery
        await saveIncomingToInbox(cleanUserEmail);
        await this.addActivity(externalEmail, "Received Email", `Incoming email received from external sender ${externalEmail}.`);
      } catch (err) {
        console.error("Failed to handle simulated email response:", err);
      }
    }, 50);
  },

  async updateEmailReadStatus(emailId: string, read: boolean, mailboxId?: string) {
    const cleanMb = String(mailboxId || "").trim().toLowerCase();
    const prevSnapshot = getCurrentEmailSnapshot(emailId, cleanMb || undefined);
    const effectiveMb = cleanMb || String(prevSnapshot?.mailboxId || prevSnapshot?.ownerId || "").trim().toLowerCase();
    const prevRead = prevSnapshot ? Boolean(prevSnapshot.read ?? prevSnapshot.isRead) : !read;
    const optimisticNow = Date.now();
    const optimisticUpdates: Record<string, any> = {
      [emailId]: {
        read,
        isRead: read,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: optimisticNow
      }
    };
    recordUserEmailMutation([emailId], { read, isRead: read }, true, effectiveMb || undefined);
    mutateLocalEmails([], optimisticUpdates, undefined, false, effectiveMb || undefined);

    const res = await fetchWithAuthRetry("/api/mail/read", {
      method: "POST",
      body: JSON.stringify({
        id: emailId,
        read,
        isRead: read,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      clearUserEmailMutation([emailId], effectiveMb || undefined);
      mutateLocalEmails([], {
        [emailId]: {
          read: prevRead,
          isRead: prevRead,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
          _userStatusTimestamp: Date.now()
        }
      }, undefined, false, effectiveMb || undefined);
      throw new Error(data?.message || data?.error || "Failed to update read status");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) && data.updatedIds.length > 0 ? data.updatedIds : [emailId];
    const now = Date.now();
    recordUserEmailMutation(updatedIds, { read, isRead: read }, false, effectiveMb || undefined);
    completeUserEmailMutation(updatedIds, now, effectiveMb || undefined);
    const updates: Record<string, any> = {};
    updatedIds.forEach(id => {
      updates[id] = {
        read,
        isRead: read,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: now
      };
    });
    mutateLocalEmails([], updates, undefined, false, effectiveMb || undefined);

    try {
      await updateDoc(doc(db, EMAILS_COL, emailId), {
        read,
        isRead: read,
        updatedAt: now,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      });
    } catch (dbErr: any) {
      console.warn("[QUOTA] Failed to update read status in Firestore:", dbErr);
    }

    return {
      updatedIds,
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial)
    };
  },

  async bulkUpdateEmailReadStatus(emailIds: string[], read: boolean, mailboxId?: string) {
    if (emailIds.length === 0) return { updatedIds: [], failedIds: [], partial: false };
    const cleanMb = String(mailboxId || "").trim().toLowerCase();
    const firstSnap = getCurrentEmailSnapshot(emailIds[0], cleanMb || undefined);
    const effectiveMb = cleanMb || String(firstSnap?.mailboxId || firstSnap?.ownerId || "").trim().toLowerCase();
    const optimisticNow = Date.now();
    const prevReads = new Map<string, boolean>();
    const optimisticUpdates: Record<string, any> = {};
    emailIds.forEach((id) => {
      const snap = getCurrentEmailSnapshot(id, effectiveMb || undefined);
      prevReads.set(id, snap ? Boolean(snap.read ?? snap.isRead) : !read);
      optimisticUpdates[id] = {
        read,
        isRead: read,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: optimisticNow
      };
    });
    recordUserEmailMutation(emailIds, { read, isRead: read }, true, effectiveMb || undefined);
    mutateLocalEmails([], optimisticUpdates, undefined, false, effectiveMb || undefined);

    const res = await fetchWithAuthRetry("/api/mail/read", {
      method: "POST",
      body: JSON.stringify({
        ids: emailIds,
        read,
        isRead: read,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      clearUserEmailMutation(emailIds, effectiveMb || undefined);
      const rollbackUpdates: Record<string, any> = {};
      emailIds.forEach((id) => {
        const pr = prevReads.get(id) ?? !read;
        rollbackUpdates[id] = {
          read: pr,
          isRead: pr,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
          _userStatusTimestamp: Date.now()
        };
      });
      mutateLocalEmails([], rollbackUpdates, undefined, false, effectiveMb || undefined);
      throw new Error(data?.message || data?.error || "Failed to update read status for selected emails");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) ? data.updatedIds : emailIds;
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(data?.failedIds) ? data.failedIds : [];
    const now = Date.now();
    if (failedIds.length > 0) {
      clearUserEmailMutation(failedIds.map(f => f.id), effectiveMb || undefined);
    }
    if (updatedIds.length > 0) {
      recordUserEmailMutation(updatedIds, { read, isRead: read }, false, effectiveMb || undefined);
      completeUserEmailMutation(updatedIds, now, effectiveMb || undefined);
    }
    const updates: Record<string, any> = {};
    updatedIds.forEach((id) => {
      updates[id] = {
        read,
        isRead: read,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: now
      };
    });
    if (updatedIds.length > 0) {
      mutateLocalEmails([], updates, undefined, false, effectiveMb || undefined);
      try {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < updatedIds.length; i += CHUNK_SIZE) {
          const chunk = updatedIds.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          chunk.forEach((id) => {
            batch.update(doc(db, EMAILS_COL, id), {
              read,
              isRead: read,
              updatedAt: now,
              ...(effectiveMb ? { mailboxId: effectiveMb } : {})
            });
          });
          await batch.commit();
        }
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk update read status in Firestore:", dbErr);
      }
    }

    return { updatedIds, failedIds, partial: failedIds.length > 0 };
  },

  async toggleEmailStarred(emailId: string, starred: boolean, mailboxId?: string) {
    const cleanMb = String(mailboxId || "").trim().toLowerCase();
    const prevSnapshot = getCurrentEmailSnapshot(emailId, cleanMb || undefined);
    const effectiveMb = cleanMb || String(prevSnapshot?.mailboxId || prevSnapshot?.ownerId || "").trim().toLowerCase();
    const prevStarred = prevSnapshot ? Boolean(prevSnapshot.starred) : !starred;
    const optimisticNow = Date.now();
    const optimisticUpdates: Record<string, any> = {
      [emailId]: {
        starred,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: optimisticNow
      }
    };
    recordUserEmailMutation([emailId], { starred }, true, effectiveMb || undefined);
    mutateLocalEmails([], optimisticUpdates, undefined, false, effectiveMb || undefined);

    const res = await fetchWithAuthRetry("/api/mail/star", {
      method: "POST",
      body: JSON.stringify({
        id: emailId,
        starred,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      clearUserEmailMutation([emailId], effectiveMb || undefined);
      mutateLocalEmails([], {
        [emailId]: {
          starred: prevStarred,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
          _userStatusTimestamp: Date.now()
        }
      }, undefined, false, effectiveMb || undefined);
      throw new Error(data?.message || data?.error || "Failed to update star status");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) && data.updatedIds.length > 0 ? data.updatedIds : [emailId];
    const now = Date.now();
    recordUserEmailMutation(updatedIds, { starred }, false, effectiveMb || undefined);
    completeUserEmailMutation(updatedIds, now, effectiveMb || undefined);
    const updates: Record<string, any> = {};
    updatedIds.forEach(id => {
      updates[id] = {
        starred,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: now
      };
    });
    mutateLocalEmails([], updates, undefined, false, effectiveMb || undefined);

    try {
      await updateDoc(doc(db, EMAILS_COL, emailId), {
        starred,
        updatedAt: now,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      });
    } catch (dbErr: any) {
      console.warn("[QUOTA] Failed to toggle starred in Firestore:", dbErr);
    }

    return {
      updatedIds,
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial)
    };
  },

  async bulkToggleEmailStarred(emailIds: string[], starred: boolean, mailboxId?: string) {
    if (emailIds.length === 0) return { updatedIds: [], failedIds: [], partial: false };
    const cleanMb = String(mailboxId || "").trim().toLowerCase();
    const firstSnap = getCurrentEmailSnapshot(emailIds[0], cleanMb || undefined);
    const effectiveMb = cleanMb || String(firstSnap?.mailboxId || firstSnap?.ownerId || "").trim().toLowerCase();
    const optimisticNow = Date.now();
    const prevStars = new Map<string, boolean>();
    const optimisticUpdates: Record<string, any> = {};
    emailIds.forEach((id) => {
      const snap = getCurrentEmailSnapshot(id, effectiveMb || undefined);
      prevStars.set(id, snap ? Boolean(snap.starred) : !starred);
      optimisticUpdates[id] = {
        starred,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: optimisticNow
      };
    });
    recordUserEmailMutation(emailIds, { starred }, true, effectiveMb || undefined);
    mutateLocalEmails([], optimisticUpdates, undefined, false, effectiveMb || undefined);

    const res = await fetchWithAuthRetry("/api/mail/star", {
      method: "POST",
      body: JSON.stringify({
        ids: emailIds,
        starred,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      clearUserEmailMutation(emailIds, effectiveMb || undefined);
      const rollbackUpdates: Record<string, any> = {};
      emailIds.forEach((id) => {
        rollbackUpdates[id] = {
          starred: prevStars.get(id) ?? !starred,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
          _userStatusTimestamp: Date.now()
        };
      });
      mutateLocalEmails([], rollbackUpdates, undefined, false, effectiveMb || undefined);
      throw new Error(data?.message || data?.error || "Failed to update star status for selected emails");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) ? data.updatedIds : emailIds;
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(data?.failedIds) ? data.failedIds : [];
    const now = Date.now();
    if (failedIds.length > 0) {
      clearUserEmailMutation(failedIds.map(f => f.id), effectiveMb || undefined);
    }
    if (updatedIds.length > 0) {
      recordUserEmailMutation(updatedIds, { starred }, false, effectiveMb || undefined);
      completeUserEmailMutation(updatedIds, now, effectiveMb || undefined);
    }
    const updates: Record<string, any> = {};
    updatedIds.forEach((id) => {
      updates[id] = {
        starred,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: now
      };
    });
    if (updatedIds.length > 0) {
      mutateLocalEmails([], updates, undefined, false, effectiveMb || undefined);
      try {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < updatedIds.length; i += CHUNK_SIZE) {
          const chunk = updatedIds.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          chunk.forEach((id) => batch.update(doc(db, EMAILS_COL, id), { starred, updatedAt: now }));
          await batch.commit();
        }
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk update star status in Firestore:", dbErr);
      }
    }

    return { updatedIds, failedIds, partial: failedIds.length > 0 };
  },

  async toggleEmailFlagged(emailId: string, flagged: boolean, mailboxId?: string) {
    const cleanMb = String(mailboxId || "").trim().toLowerCase();
    const prevSnapshot = getCurrentEmailSnapshot(emailId, cleanMb || undefined);
    const effectiveMb = cleanMb || String(prevSnapshot?.mailboxId || prevSnapshot?.ownerId || "").trim().toLowerCase();
    const prevFlagged = prevSnapshot ? Boolean(prevSnapshot.flagged) : !flagged;
    const optimisticNow = Date.now();
    const optimisticUpdates: Record<string, any> = {
      [emailId]: {
        flagged,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: optimisticNow
      }
    };
    recordUserEmailMutation([emailId], { flagged }, true, effectiveMb || undefined);
    mutateLocalEmails([], optimisticUpdates, undefined, false, effectiveMb || undefined);

    const res = await fetchWithAuthRetry("/api/mail/flag", {
      method: "POST",
      body: JSON.stringify({
        id: emailId,
        flagged,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      clearUserEmailMutation([emailId], effectiveMb || undefined);
      mutateLocalEmails([], {
        [emailId]: {
          flagged: prevFlagged,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
          _userStatusTimestamp: Date.now()
        }
      }, undefined, false, effectiveMb || undefined);
      throw new Error(data?.message || data?.error || "Failed to update flag status");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) && data.updatedIds.length > 0 ? data.updatedIds : [emailId];
    const now = Date.now();
    recordUserEmailMutation(updatedIds, { flagged }, false, effectiveMb || undefined);
    completeUserEmailMutation(updatedIds, now, effectiveMb || undefined);
    const updates: Record<string, any> = {};
    updatedIds.forEach(id => {
      updates[id] = {
        flagged,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: now
      };
    });
    mutateLocalEmails([], updates, undefined, false, effectiveMb || undefined);

    try {
      await updateDoc(doc(db, EMAILS_COL, emailId), {
        flagged,
        updatedAt: now,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      });
    } catch (dbErr: any) {
      console.warn("[QUOTA] Failed to toggle flagged in Firestore:", dbErr);
    }

    return {
      updatedIds,
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial)
    };
  },

  async bulkToggleEmailFlagged(emailIds: string[], flagged: boolean, mailboxId?: string) {
    if (emailIds.length === 0) return { updatedIds: [], failedIds: [], partial: false };
    const cleanMb = String(mailboxId || "").trim().toLowerCase();
    const firstSnap = getCurrentEmailSnapshot(emailIds[0], cleanMb || undefined);
    const effectiveMb = cleanMb || String(firstSnap?.mailboxId || firstSnap?.ownerId || "").trim().toLowerCase();
    const optimisticNow = Date.now();
    const prevFlags = new Map<string, boolean>();
    const optimisticUpdates: Record<string, any> = {};
    emailIds.forEach((id) => {
      const snap = getCurrentEmailSnapshot(id, effectiveMb || undefined);
      prevFlags.set(id, snap ? Boolean(snap.flagged) : !flagged);
      optimisticUpdates[id] = {
        flagged,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: optimisticNow
      };
    });
    recordUserEmailMutation(emailIds, { flagged }, true, effectiveMb || undefined);
    mutateLocalEmails([], optimisticUpdates, undefined, false, effectiveMb || undefined);

    const res = await fetchWithAuthRetry("/api/mail/flag", {
      method: "POST",
      body: JSON.stringify({
        ids: emailIds,
        flagged,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      clearUserEmailMutation(emailIds, effectiveMb || undefined);
      const rollbackUpdates: Record<string, any> = {};
      emailIds.forEach((id) => {
        rollbackUpdates[id] = {
          flagged: prevFlags.get(id) ?? !flagged,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
          _userStatusTimestamp: Date.now()
        };
      });
      mutateLocalEmails([], rollbackUpdates, undefined, false, effectiveMb || undefined);
      throw new Error(data?.message || data?.error || "Failed to update flag status for selected emails");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) ? data.updatedIds : emailIds;
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(data?.failedIds) ? data.failedIds : [];
    const now = Date.now();
    if (failedIds.length > 0) {
      clearUserEmailMutation(failedIds.map(f => f.id), effectiveMb || undefined);
    }
    if (updatedIds.length > 0) {
      recordUserEmailMutation(updatedIds, { flagged }, false, effectiveMb || undefined);
      completeUserEmailMutation(updatedIds, now, effectiveMb || undefined);
    }
    const updates: Record<string, any> = {};
    updatedIds.forEach((id) => {
      updates[id] = {
        flagged,
        ...(effectiveMb ? { mailboxId: effectiveMb } : {}),
        _userStatusTimestamp: now
      };
    });
    if (updatedIds.length > 0) {
      mutateLocalEmails([], updates, undefined, false, effectiveMb || undefined);
      try {
        const CHUNK_SIZE = 400;
        for (let i = 0; i < updatedIds.length; i += CHUNK_SIZE) {
          const chunk = updatedIds.slice(i, i + CHUNK_SIZE);
          const batch = writeBatch(db);
          chunk.forEach((id) => batch.update(doc(db, EMAILS_COL, id), { flagged, updatedAt: now }));
          await batch.commit();
        }
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk update flag status in Firestore:", dbErr);
      }
    }

    return { updatedIds, failedIds, partial: failedIds.length > 0 };
  },

  async moveEmailToFolder(emailId: string, folder: string, mailboxId?: string) {
    const canonicalFolder = getCanonicalFolderId(folder);
    const isTrash = canonicalFolder === "trash";
    
    const res = await fetchWithAuthRetry("/api/mail/move", {
      method: "POST",
      body: JSON.stringify({ id: emailId, folder: canonicalFolder, mailboxId })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || "Failed to move email on server");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) && data.updatedIds.length > 0 ? data.updatedIds : [emailId];
    if (isTrash) {
      addClientTrashed(updatedIds);
    } else {
      removeClientTrashed(updatedIds);
      removeClientTombstone(updatedIds);
    }
    purgeLocalCachesForEmails(updatedIds, canonicalFolder);

    const updates: Record<string, any> = {};
    updatedIds.forEach(id => {
      updates[id] = {
        folder: canonicalFolder,
        deleted: isTrash,
        trashedAt: isTrash ? Date.now() : null
      };
    });
    mutateLocalEmails([], updates);

    try {
      await updateDoc(doc(db, EMAILS_COL, emailId), {
        folder: canonicalFolder,
        deleted: isTrash,
        trashedAt: isTrash ? Date.now() : null
      });
    } catch (dbErr: any) {
      console.warn("[QUOTA] Firestore direct update note:", dbErr);
    }

    return {
      updatedIds,
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial),
      folder: canonicalFolder
    };
  },

  async deleteEmailPermanently(emailId: string, mailboxId?: string) {
    const res = await fetchWithAuthRetry("/api/mail/delete", {
      method: "POST",
      body: JSON.stringify({ id: emailId, mailboxId })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || "Failed to delete email permanently on server");
    }

    const deletedIds: string[] = Array.isArray(data?.deletedIds) && data.deletedIds.length > 0 ? data.deletedIds : [emailId];
    addClientTombstone(deletedIds);
    removeClientTrashed(deletedIds);
    purgeLocalCachesForEmails(deletedIds);
    mutateLocalEmails(deletedIds);

    try {
      await deleteDoc(doc(db, EMAILS_COL, emailId));
    } catch (dbErr: any) {
      console.warn("[QUOTA] Firestore direct delete note:", dbErr);
    }

    return {
      deletedIds,
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial)
    };
  },

  async bulkDeleteEmailsPermanently(emailIds: string[], mailboxId?: string) {
    if (emailIds.length === 0) return { deletedIds: [], failedIds: [], partial: false };
    
    const res = await fetchWithAuthRetry("/api/mail/delete", {
      method: "POST",
      body: JSON.stringify({ ids: emailIds, mailboxId })
    }, { "Content-Type": "application/json" });
    const result = await safeParseJson(res);
    if (!res.ok || result?.success === false) {
      throw new Error(result?.message || result?.error || "Failed to permanently delete emails on server");
    }

    const deletedIds: string[] = Array.isArray(result?.deletedIds) ? result.deletedIds : emailIds;
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(result?.failedIds) ? result.failedIds : [];
    if (deletedIds.length > 0) {
      addClientTombstone(deletedIds);
      removeClientTrashed(deletedIds);
      purgeLocalCachesForEmails(deletedIds);
      mutateLocalEmails(deletedIds);
      try {
        const batch = writeBatch(db);
        deletedIds.forEach((id) => batch.delete(doc(db, EMAILS_COL, id)));
        await batch.commit();
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk delete emails in Firestore:", dbErr);
      }
    }

    return { deletedIds, failedIds, partial: failedIds.length > 0 };
  },

  async bulkMoveEmailsToFolder(emailIds: string[], folder: string, mailboxId?: string) {
    if (emailIds.length === 0) return { updatedIds: [], failedIds: [], partial: false, folder };
    const canonicalFolder = getCanonicalFolderId(folder);
    const isTrash = canonicalFolder === "trash";

    const res = await fetchWithAuthRetry("/api/mail/move", {
      method: "POST",
      body: JSON.stringify({ ids: emailIds, folder: canonicalFolder, mailboxId })
    }, { "Content-Type": "application/json" });
    const result = await safeParseJson(res);
    if (!res.ok || result?.success === false) {
      throw new Error(result?.message || result?.error || "Failed to move emails on server");
    }

    const updatedIds: string[] = Array.isArray(result?.updatedIds) ? result.updatedIds : emailIds;
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(result?.failedIds) ? result.failedIds : [];

    if (updatedIds.length > 0) {
      if (isTrash) {
        addClientTrashed(updatedIds);
      } else {
        removeClientTrashed(updatedIds);
        removeClientTombstone(updatedIds);
      }
      purgeLocalCachesForEmails(updatedIds, canonicalFolder);

      const updates: Record<string, any> = {};
      updatedIds.forEach(id => {
        updates[id] = {
          folder: canonicalFolder,
          deleted: isTrash,
          trashedAt: isTrash ? Date.now() : null
        };
      });
      mutateLocalEmails([], updates);

      try {
        const batch = writeBatch(db);
        updatedIds.forEach((id) => {
          batch.update(doc(db, EMAILS_COL, id), {
            folder: canonicalFolder,
            deleted: isTrash,
            trashedAt: isTrash ? Date.now() : null
          });
        });
        await batch.commit();
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk move emails in Firestore:", dbErr);
      }
    }

    return { updatedIds, failedIds, partial: failedIds.length > 0, folder: canonicalFolder };
  },

  async restoreEmailFromTrash(emailId: string, mailboxId?: string, targetFolder?: string) {
    const existingSnap = getCurrentEmailSnapshot(emailId, mailboxId);
    const effectiveMb = String(mailboxId || existingSnap?.mailboxId || existingSnap?.ownerId || "").trim().toLowerCase() || undefined;

    const res = await fetchWithAuthRetry("/api/mail/restore", {
      method: "POST",
      body: JSON.stringify({
        id: emailId,
        ...(targetFolder ? { targetFolder } : {}),
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || "Failed to restore email on server");
    }

    const restoredFolder = data?.restoredItems?.[0]?.folder || data?.folder || targetFolder || "inbox";
    const now = Date.now();
    const restorePatch = {
      folder: restoredFolder,
      deleted: false,
      trashedAt: null,
      restoredAt: now,
      updatedAt: now,
      ...(effectiveMb ? { mailboxId: effectiveMb } : {})
    };

    recordUserEmailMutation([emailId], restorePatch, false, effectiveMb);
    removeClientTombstone(emailId);
    removeClientTrashed(emailId);
    purgeLocalCachesForEmails([emailId], restoredFolder);

    mutateLocalEmails([], {
      [emailId]: restorePatch
    }, undefined, false, effectiveMb);

    try {
      await updateDoc(doc(db, EMAILS_COL, emailId), restorePatch);
    } catch (dbErr: any) {
      console.warn("[QUOTA] Firestore direct update note:", dbErr);
    }

    return {
      restoredIds: Array.isArray(data?.restoredIds) ? data.restoredIds : [emailId],
      restoredItems: Array.isArray(data?.restoredItems) ? data.restoredItems : [{ id: emailId, folder: restoredFolder }],
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial),
      folder: restoredFolder
    };
  },

  async bulkRestoreEmailsFromTrash(emailIds: string[], mailboxId?: string, targetFolder?: string) {
    if (emailIds.length === 0) return { restoredIds: [], restoredItems: [], failedIds: [], partial: false };
    const firstSnap = getCurrentEmailSnapshot(emailIds[0], mailboxId);
    const effectiveMb = String(mailboxId || firstSnap?.mailboxId || firstSnap?.ownerId || "").trim().toLowerCase() || undefined;

    const res = await fetchWithAuthRetry("/api/mail/restore", {
      method: "POST",
      body: JSON.stringify({
        ids: emailIds,
        ...(targetFolder ? { targetFolder } : {}),
        ...(effectiveMb ? { mailboxId: effectiveMb } : {})
      })
    }, { "Content-Type": "application/json" });
    const result = await safeParseJson(res);
    if (!res.ok || result?.success === false) {
      throw new Error(result?.message || result?.error || "Failed to restore emails on server");
    }

    const restoredIds: string[] = Array.isArray(result?.restoredIds) ? result.restoredIds : emailIds;
    const restoredItems: Array<{ id: string; folder: string }> = Array.isArray(result?.restoredItems)
      ? result.restoredItems
      : restoredIds.map(id => ({ id, folder: targetFolder || "inbox" }));
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(result?.failedIds) ? result.failedIds : [];

    if (restoredIds.length > 0) {
      const now = Date.now();
      removeClientTombstone(restoredIds);
      removeClientTrashed(restoredIds);

      const updates: Record<string, any> = {};
      const byFolder = new Map<string, string[]>();
      restoredItems.forEach(item => {
        const dest = item.folder || targetFolder || "inbox";
        const patch = {
          folder: dest,
          deleted: false,
          trashedAt: null,
          restoredAt: now,
          updatedAt: now,
          ...(effectiveMb ? { mailboxId: effectiveMb } : {})
        };
        updates[item.id] = patch;
        recordUserEmailMutation([item.id], patch, false, effectiveMb);
        const arr = byFolder.get(dest) || [];
        arr.push(item.id);
        byFolder.set(dest, arr);
      });
      byFolder.forEach((idsInFolder, destFolder) => {
        purgeLocalCachesForEmails(idsInFolder, destFolder);
      });
      mutateLocalEmails([], updates, undefined, false, effectiveMb);

      try {
        const batch = writeBatch(db);
        restoredItems.forEach((item) => {
          batch.update(doc(db, EMAILS_COL, item.id), {
            folder: item.folder || targetFolder || "inbox",
            deleted: false,
            trashedAt: null,
            restoredAt: now,
            updatedAt: now,
            ...(effectiveMb ? { mailboxId: effectiveMb } : {})
          });
        });
        await batch.commit();
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk restore emails in Firestore:", dbErr);
      }
    }

    return { restoredIds, restoredItems, failedIds, partial: failedIds.length > 0 };
  },

  async emptyTrash(mailboxId?: string) {
    const res = await fetchWithAuthRetry("/api/mail/empty-trash", {
      method: "POST",
      body: JSON.stringify({ mailboxId })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || "Failed to empty trash on server");
    }
    const deletedIds: string[] = Array.isArray(data?.deletedIds) ? data.deletedIds : [];
    if (deletedIds.length > 0) {
      addClientTombstone(deletedIds);
      removeClientTrashed(deletedIds);
      purgeLocalCachesForEmails(deletedIds);
      mutateLocalEmails(deletedIds);
    }
    if (mailboxId && typeof window !== "undefined" && window.localStorage) {
      const cleanMb = mailboxId.trim().toLowerCase();
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith(`tg_mail_emails_${cleanMb}_trash_`)) {
          localStorage.setItem(k, JSON.stringify([]));
        }
      }
    }
    return data;
  },

  async updateEmailLabels(emailId: string, labels: string[]) {
    const res = await fetchWithAuthRetry("/api/mail/labels", {
      method: "POST",
      body: JSON.stringify({ id: emailId, labels })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || "Failed to update email labels");
    }

    const updatedLabels = Array.isArray(data?.updatedItems?.[0]?.labels) ? data.updatedItems[0].labels : labels;
    const now = Date.now();
    mutateLocalEmails([], { [emailId]: { labels: updatedLabels, _userStatusTimestamp: now } });
    try {
      await updateDoc(doc(db, EMAILS_COL, emailId), { labels: updatedLabels });
    } catch (dbErr: any) {
      console.warn("[QUOTA] Failed to update labels in Firestore:", dbErr);
    }

    return {
      updatedIds: Array.isArray(data?.updatedIds) ? data.updatedIds : [emailId],
      updatedItems: Array.isArray(data?.updatedItems) ? data.updatedItems : [{ id: emailId, labels: updatedLabels }],
      failedIds: Array.isArray(data?.failedIds) ? data.failedIds : [],
      partial: Boolean(data?.partial)
    };
  },

  async bulkUpdateEmailLabels(
    emailIds: string[],
    options: { labels?: string[]; addLabels?: string[]; removeLabels?: string[] }
  ) {
    if (emailIds.length === 0) return { updatedIds: [], updatedItems: [], failedIds: [], partial: false };
    const res = await fetchWithAuthRetry("/api/mail/labels", {
      method: "POST",
      body: JSON.stringify({ ids: emailIds, ...options })
    }, { "Content-Type": "application/json" });
    const data = await safeParseJson(res);
    if (!res.ok || data?.success === false) {
      throw new Error(data?.message || data?.error || "Failed to update labels for selected emails");
    }

    const updatedIds: string[] = Array.isArray(data?.updatedIds) ? data.updatedIds : [];
    const updatedItems: Array<{ id: string; labels: string[] }> = Array.isArray(data?.updatedItems) ? data.updatedItems : [];
    const failedIds: Array<{ id: string; reason: string }> = Array.isArray(data?.failedIds) ? data.failedIds : [];
    const now = Date.now();

    if (updatedItems.length > 0) {
      const updates: Record<string, any> = {};
      updatedItems.forEach(item => {
        updates[item.id] = { labels: item.labels, _userStatusTimestamp: now };
      });
      mutateLocalEmails([], updates);
      try {
        const batch = writeBatch(db);
        updatedItems.forEach(item => batch.update(doc(db, EMAILS_COL, item.id), { labels: item.labels }));
        await batch.commit();
      } catch (dbErr: any) {
        console.warn("[QUOTA] Failed to bulk update labels in Firestore:", dbErr);
      }
    }

    return { updatedIds, updatedItems, failedIds, partial: failedIds.length > 0 };
  },

  // --- Folders Service ---
  subscribeCustomFolders(mailboxId: string, onUpdate: (folders: Folder[]) => void) {
    const cleanMailboxId = (mailboxId || "").trim().toLowerCase();
    const q = query(collection(db, FOLDERS_COL), where("ownerId", "==", cleanMailboxId), limit(50));
    return safeSubscribe(
      q,
      `tg_mail_folders_${cleanMailboxId}`,
      (doc) => ({ id: doc.id, ...doc.data() } as Folder),
      (rawFolders) => {
        // Enforce strict deduplication and exclude system folders
        const seenNames = new Set<string>();
        const cleanList: Folder[] = [];
        for (const f of rawFolders) {
          if (!f || !f.name) continue;
          if (isSystemFolder(f.name) || isSystemFolder(f.id)) continue;
          const normName = f.name.trim().toLowerCase();
          if (!seenNames.has(normName)) {
            seenNames.add(normName);
            cleanList.push({
              id: f.id,
              name: f.name.trim(),
              ownerId: cleanMailboxId,
              createdAt: f.createdAt
            });
          }
        }
        onUpdate(cleanList);
      },
      "subscribeCustomFolders"
    );
  },

  async addCustomFolder(name: string, mailboxId: string): Promise<Folder> {
    const cleanName = name.trim();
    if (!cleanName) throw new Error("Folder name cannot be empty");
    if (isSystemFolder(cleanName)) {
      throw new Error(`"${cleanName}" is a reserved system folder name.`);
    }
    const cleanMailboxId = (mailboxId || "").trim().toLowerCase();
    const folderSlug = cleanName.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
    const deterministicId = `${cleanMailboxId}__${folderSlug}`;

    const newFolder: Folder = {
      id: deterministicId,
      name: cleanName,
      ownerId: cleanMailboxId,
      createdAt: Date.now()
    };

    try {
      await setDoc(doc(db, FOLDERS_COL, deterministicId), newFolder, { merge: true });
    } catch (e) {
      console.warn("Firestore write error in addCustomFolder, continuing with cache:", e);
    }

    updateLocalCollection(`tg_mail_folders_${cleanMailboxId}`, deterministicId, {}, newFolder);
    updateLocalCollection("tg_mail_folders", deterministicId, {}, newFolder);
    return newFolder;
  },

  async deleteCustomFolder(folderId: string, mailboxId?: string) {
    try {
      await deleteDoc(doc(db, FOLDERS_COL, folderId));
    } catch (e) {
      console.warn("Firestore write error in deleteCustomFolder, continuing with cache:", e);
    }
    if (mailboxId) {
      const cleanMailboxId = mailboxId.trim().toLowerCase();
      updateLocalCollection(`tg_mail_folders_${cleanMailboxId}`, folderId, null);
    }
    updateLocalCollection("tg_mail_folders", folderId, null);
  },

  async cleanupDuplicateFoldersAndMigrateEmails(_activeMailboxId?: string): Promise<{ migratedEmails: number; deletedDuplicateFolders: number }> {
    this.cleanLocalStorageFolders();
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem("tg_folder_cleanup_v2", "true");
      } catch (e) {}
    }
    return { migratedEmails: 0, deletedDuplicateFolders: 0 };
  },

  cleanLocalStorageFolders() {
    if (typeof window === "undefined" || !window.localStorage) return;
    try {
      const raw = localStorage.getItem("tg_mail_folders");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const seen = new Set<string>();
          const cleaned = parsed.filter((f: any) => {
            if (!f || !f.name) return false;
            if (isSystemFolder(f.name) || isSystemFolder(f.id)) return false;
            const norm = `${(f.ownerId || "").toLowerCase()}:::${f.name.toLowerCase()}`;
            if (seen.has(norm)) return false;
            seen.add(norm);
            return true;
          });
          localStorage.setItem("tg_mail_folders", JSON.stringify(cleaned));
        }
      }

      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith("tg_mail_folders_")) {
          const rawMb = localStorage.getItem(key);
          if (rawMb) {
            const parsed = JSON.parse(rawMb);
            if (Array.isArray(parsed)) {
              const seen = new Set<string>();
              const cleaned = parsed.filter((f: any) => {
                if (!f || !f.name) return false;
                if (isSystemFolder(f.name) || isSystemFolder(f.id)) return false;
                const norm = f.name.toLowerCase();
                if (seen.has(norm)) return false;
                seen.add(norm);
                return true;
              });
              localStorage.setItem(key, JSON.stringify(cleaned));
            }
          }
        }
      }
    } catch (e) {
      console.warn("Local storage folder cleaning error:", e);
    }
  },

  // --- Labels Service ---
  subscribeCustomLabels(mailboxId: string, onUpdate: (labels: Label[]) => void) {
    const q = query(collection(db, LABELS_COL), where("ownerId", "==", mailboxId), limit(50));
    return safeSubscribe(
      q,
      "tg_mail_labels",
      (doc) => ({ id: doc.id, ...doc.data() } as Label),
      onUpdate,
      "subscribeCustomLabels"
    );
  },

  async addCustomLabel(name: string, color: string, mailboxId: string) {
    const cleanName = name.trim();
    if (!cleanName) throw new Error("Label name cannot be empty");
    const id = `${Date.now()}`;
    const newLabel = { name: cleanName, color, ownerId: mailboxId };
    try {
      await addDoc(collection(db, LABELS_COL), newLabel);
    } catch (e) {
      console.warn("Firestore write error in addCustomLabel, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_labels", id, {}, { id, ...newLabel });
  },

  async deleteCustomLabel(labelId: string) {
    try {
      await deleteDoc(doc(db, LABELS_COL, labelId));
    } catch (e) {
      console.warn("Firestore write error in deleteCustomLabel, continuing with cache:", e);
    }
    updateLocalCollection("tg_mail_labels", labelId, null);
  },

  async deleteMailboxAdmin(mailboxId: string) {
    const cleanMailboxId = mailboxId.trim().toLowerCase();
    
    const response = await fetch("/api/admin/mailbox/delete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ mailboxId: cleanMailboxId })
    });

    const resData = await response.json();
    if (!response.ok || !resData.success) {
      throw new Error(resData.error || resData.message || "Failed to delete custom mailbox on the server.");
    }

    this.invalidateClientCaches();
  },

  async deleteMailboxAndResetUser(mailboxId: string, userEmail: string) {
    const cleanMailboxId = mailboxId.trim().toLowerCase();
    
    const response = await fetch("/api/user/mailbox/delete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ mailboxId: cleanMailboxId })
    });

    const resData = await response.json();
    if (!response.ok || !resData.success) {
      throw new Error(resData.error || resData.message || "Failed to delete custom mailbox on the server.");
    }

    this.invalidateClientCaches();
  },

  invalidateClientCaches() {
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith("tg_mail_")) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach(k => localStorage.removeItem(k));
        console.log("[CACHE INVALIDATION] Client-side localStorage caches wiped successfully.");
      } catch (e) {
        console.error("Error clearing client-side caches:", e);
      }
    }
  },

  async updateMailbox(mailboxId: string, updates: Partial<Mailbox>) {
    await updateDoc(doc(db, MAILBOXES_COL, mailboxId), updates);
  },

  subscribeCustomDomainRequests(callback: (requests: CustomDomainRequest[]) => void, userEmail?: string, isStaffAdmin?: boolean, page: number = 1) {
    let q;
    let fallbackQ;
    const cleanEmail = userEmail?.trim() || "";
    if (!isStaffAdmin && cleanEmail) {
      q = query(collection(db, DOMAIN_REQUESTS_COL), where("email", "==", cleanEmail), limit(page * 30));
      fallbackQ = query(collection(db, DOMAIN_REQUESTS_COL), limit(page * 30));
    } else {
      q = query(collection(db, DOMAIN_REQUESTS_COL), orderBy("createdAt", "desc"), limit(page * 30));
    }
    return safeSubscribe(
      q,
      `tg_mail_custom_domain_requests_${isStaffAdmin ? "admin" : cleanEmail}_p${page}`,
      (doc) => ({ id: doc.id, ...doc.data() } as CustomDomainRequest),
      (requests) => {
        let filtered = requests;
        if (!isStaffAdmin && cleanEmail) {
          filtered = requests.filter(r => r.email?.toLowerCase() === cleanEmail.toLowerCase() || r.userId?.toLowerCase() === cleanEmail.toLowerCase());
        }
        const sorted = [...filtered].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        callback(sorted);
      },
      "subscribeCustomDomainRequests",
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0),
      undefined,
      fallbackQ
    );
  },

  subscribeCustomDomainAuditLogs(callback: (logs: CustomDomainAuditLog[]) => void, page: number = 1) {
    const q = query(collection(db, DOMAIN_AUDIT_LOGS_COL), orderBy("timestamp", "desc"), limit(page * 30));
    return safeSubscribe(
      q,
      `tg_mail_custom_domain_audit_logs_p${page}`,
      (doc) => ({ id: doc.id, ...doc.data() } as CustomDomainAuditLog),
      (logs) => {
        const sorted = [...logs].sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
        callback(sorted);
      },
      "subscribeCustomDomainAuditLogs",
      (a, b) => (b.timestamp || 0) - (a.timestamp || 0)
    );
  },

  async addCustomDomainRequest(data: Omit<CustomDomainRequest, "id">) {
    const docRef = await addDoc(collection(db, DOMAIN_REQUESTS_COL), data);
    return docRef.id;
  },

  async updateCustomDomainRequest(id: string, updates: Partial<CustomDomainRequest>) {
    await updateDoc(doc(db, DOMAIN_REQUESTS_COL, id), {
      ...updates,
      updatedAt: Date.now()
    });
  },

  async deleteCustomDomainRequest(id: string) {
    await deleteDoc(doc(db, DOMAIN_REQUESTS_COL, id));
  },

  async addCustomDomainAuditLog(data: Omit<CustomDomainAuditLog, "id">) {
    try {
      await addDoc(collection(db, DOMAIN_AUDIT_LOGS_COL), data);
    } catch (e) {
      console.warn("Audit log error:", e);
    }
  }
};
