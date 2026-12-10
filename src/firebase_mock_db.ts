export interface LocalAuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
}

type AuthCallback = (user: LocalAuthUser | null) => void;
const authListeners: Set<AuthCallback> = new Set();

export const auth = {
  get currentUser(): LocalAuthUser | null {
    try {
      if (typeof window === "undefined" || !window.localStorage) return null;
      const stored = localStorage.getItem("tg_mail_user");
      if (stored) {
        const u = JSON.parse(stored);
        return {
          uid: u.id || u.email,
          email: u.email,
          displayName: u.name || u.fullName || u.email?.split("@")[0]
        };
      }
    } catch (e) {}
    return null;
  },
  onAuthStateChanged(callback: AuthCallback) {
    authListeners.add(callback);
    callback(this.currentUser);
    return () => {
      authListeners.delete(callback);
    };
  }
};

export function onAuthStateChanged(arg1: any, arg2?: AuthCallback) {
  const callback = typeof arg1 === "function" ? arg1 : arg2;
  if (!callback) return () => {};
  authListeners.add(callback);
  callback(auth.currentUser);
  return () => {
    authListeners.delete(callback);
  };
}

export async function signOut(authInstance?: any) {
  try {
    const token = typeof window !== "undefined" ? localStorage.getItem("tg_session_token") : null;
    await fetch("/api/auth/logout", {
      method: "POST",
      headers: token ? { "Authorization": `Bearer ${token}` } : {}
    });
  } catch (e) {
    console.warn("Sign out API call error:", e);
  }
  if (typeof window !== "undefined") {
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
  }
  authListeners.forEach(cb => cb(null));
}

// Custom client-side adapter for database (Works everywhere: Cloudflare Workers, Pages, Local Dev)
export const db = { type: "db" };

export function collection(dbRef: any, collectionName: string) {
  return { type: "collection", path: collectionName };
}

function generateLocalId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

export function doc(dbOrCol: any, collectionOrId?: string, id?: string) {
  let colName = "";
  let docId = "";
  if (dbOrCol && dbOrCol.type === "collection") {
    colName = dbOrCol.path;
    docId = (collectionOrId && collectionOrId.trim()) ? collectionOrId.trim() : generateLocalId();
  } else {
    colName = collectionOrId || "";
    docId = (id && id.trim()) ? id.trim() : generateLocalId();
  }
  return { type: "doc", colName, id: docId };
}

export function query(collectionRef: any, ...constraints: any[]) {
  return {
    type: "query",
    colName: collectionRef.path,
    constraints: constraints.filter(Boolean)
  };
}

export function where(field: string, op: string, val: any) {
  return { type: "where", field, op, val };
}

export function orderBy(field: string, dir: "asc" | "desc" = "asc") {
  return { type: "orderBy", field, dir };
}

export function limit(n: number) {
  return { type: "limit", limitValue: n };
}

export function startAfter(val: any) {
  return { type: "startAfter", val };
}

export function setLogLevel(level: string) {
  // No-op
}

// Default Seed Data to ensure all pages and content load even before server sync
function getInitialSeedForCollection(colName: string): any[] {
  if (colName === "domains") {
    return [
      {
        id: "tonygistsmail.name.ng",
        name: "tonygistsmail.name.ng",
        verified: true,
        mxConfigured: true,
        spfConfigured: true,
        dkimConfigured: true,
        dmarcConfigured: true,
        createdAt: Date.now()
      },
      {
        id: "tonygists.name.ng",
        name: "tonygists.name.ng",
        verified: true,
        mxConfigured: true,
        spfConfigured: true,
        dkimConfigured: true,
        dmarcConfigured: true,
        createdAt: Date.now() - 100000
      }
    ];
  }

  if (colName === "mailboxes") {
    return [
      {
        id: "tonygiststv@tonygistsmail.name.ng",
        name: "Tony Gists Super Admin",
        domain: "tonygistsmail.name.ng",
        ownerId: "tonygiststv@gmail.com",
        avatarColor: "#007eff",
        createdAt: Date.now(),
        signature: "Tony Gists | Administrator\nTonygists Media & Tech Hub"
      },
      {
        id: "support@tonygistsmail.name.ng",
        name: "Customer Support",
        domain: "tonygistsmail.name.ng",
        ownerId: "tonygiststv@gmail.com",
        avatarColor: "#10b981",
        createdAt: Date.now() - 50000
      },
      {
        id: "info@tonygists.name.ng",
        name: "General Inquiries",
        domain: "tonygists.name.ng",
        ownerId: "tonygiststv@gmail.com",
        avatarColor: "#6366f1",
        createdAt: Date.now() - 80000
      }
    ];
  }

  if (colName === "folders") {
    return [
      { id: "inbox", name: "Inbox", color: "#3b82f6", createdAt: Date.now() },
      { id: "sent", name: "Sent", color: "#10b981", createdAt: Date.now() },
      { id: "drafts", name: "Drafts", color: "#f59e0b", createdAt: Date.now() },
      { id: "trash", name: "Trash", color: "#ef4444", createdAt: Date.now() },
      { id: "spam", name: "Spam", color: "#8b5cf6", createdAt: Date.now() },
      { id: "archive", name: "Archive", color: "#64748b", createdAt: Date.now() }
    ];
  }

  if (colName === "labels") {
    return [
      { id: "important", name: "Important", color: "#ef4444" },
      { id: "work", name: "Work", color: "#3b82f6" },
      { id: "personal", name: "Personal", color: "#10b981" },
      { id: "billing", name: "Billing", color: "#f59e0b" }
    ];
  }

  if (colName === "emails") {
    return [];
  }

  return [];
}

// Client-Side Offline / Static Cache Store
function getClientStore(colName: string): Record<string, any> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const raw = localStorage.getItem(`tg_store_${colName}`);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (colName === "emails" && parsed && typeof parsed === "object" && parsed["welcome-email-tg"]) {
        delete parsed["welcome-email-tg"];
        localStorage.setItem(`tg_store_${colName}`, JSON.stringify(parsed));
      }
      return parsed;
    }
  } catch (e) {}

  const initial = getInitialSeedForCollection(colName);
  const map: Record<string, any> = {};
  initial.forEach(item => {
    map[item.id] = item;
  });
  try {
    localStorage.setItem(`tg_store_${colName}`, JSON.stringify(map));
  } catch (e) {}
  return map;
}

function saveClientStore(colName: string, map: Record<string, any>) {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    localStorage.setItem(`tg_store_${colName}`, JSON.stringify(map));
  } catch (e) {}
}

function getRpcAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (typeof window === "undefined" || !window.localStorage) return headers;

  const isExpiredToken = (t: string): boolean => {
    if (!t || t === "null" || t === "undefined" || t.startsWith("cf-token-")) return true;
    if (t.startsWith("cf-v1.") || t.split(".").length === 3) {
      try {
        const jsonStr = atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"));
        const payload = JSON.parse(jsonStr);
        const rawExp = Number(payload?.exp || 0);
        if (rawExp > 0 && (rawExp > 1e12 ? rawExp : rawExp * 1000) <= Date.now()) return true;
      } catch (e) {}
    }
    return false;
  };

  let token = localStorage.getItem("tg_session_token");
  if (!token || isExpiredToken(token)) {
    token = null;
  }
  let userEmail = "";
  try {
    const rawUser = localStorage.getItem("tg_mail_user");
    if (rawUser) {
      const u = JSON.parse(rawUser);
      userEmail = String(u.email || u.id || u.mailboxId || "").trim().toLowerCase();
      if (!token) {
        const candidate = String(u.sessionToken || u.token || "").trim();
        if (candidate && !isExpiredToken(candidate)) {
          token = candidate;
        }
      }
    }
  } catch (e) {}

  if (!userEmail) {
    try {
      const rawMb = localStorage.getItem("tg_active_mailbox");
      if (rawMb) {
        const mb = JSON.parse(rawMb);
        userEmail = String(mb.ownerId || mb.id || "").trim().toLowerCase();
      }
    } catch (e) {}
  }

  const effectiveToken = token || userEmail || null;
  if (effectiveToken) {
    headers["Authorization"] = `Bearer ${effectiveToken}`;
    headers["x-session-token"] = effectiveToken;
  }
  if (userEmail) {
    headers["x-user-email"] = userEmail;
  }
  return headers;
}

function getLocalTombstoneSet(): Set<string> {
  if (typeof window === "undefined" || !window.localStorage) return new Set();
  try {
    const raw = localStorage.getItem("tg_mail_deleted_tombstones");
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map((s: any) => String(s || "").trim().toLowerCase()).filter(Boolean));
    }
  } catch (e) {}
  return new Set();
}

function updateMatchingStoreRecords(store: Record<string, any>, id: string, data: Record<string, any>) {
  const target = String(id || "").trim().toLowerCase();
  if (!target) return;
  const scopeMb = String(data?.mailboxId || data?.ownerId || "").trim().toLowerCase();
  const matchesMb = (item: any) => {
    if (!scopeMb) return true;
    const itemMb = String(item?.mailboxId || item?.ownerId || "").trim().toLowerCase();
    return !itemMb || itemMb === scopeMb;
  };

  let matchedExact = false;
  if (store[id] && matchesMb(store[id])) {
    store[id] = { ...store[id], ...data };
    matchedExact = true;
  }

  Object.keys(store).forEach((k) => {
    const item = store[k];
    if (!item || !matchesMb(item)) return;
    const keyLower = k.trim().toLowerCase();
    const itemId = String(item.id || k).trim().toLowerCase();
    if (keyLower === target || itemId === target) {
      store[k] = { ...item, ...data };
      matchedExact = true;
    }
  });

  if (!matchedExact) {
    Object.keys(store).forEach((k) => {
      const item = store[k];
      if (!item || !matchesMb(item)) return;
      const mid = String(item.messageId || "").trim().toLowerCase();
      const rid = String(item.resendMessageId || "").trim().toLowerCase();
      if ((mid && mid === target) || (rid && rid === target)) {
        store[k] = { ...item, ...data };
      }
    });
  }
}

function deleteMatchingStoreRecords(store: Record<string, any>, id: string) {
  const target = String(id || "").trim().toLowerCase();
  if (!target) return;
  delete store[id];
  Object.keys(store).forEach((k) => {
    const item = store[k];
    if (!item) return;
    const itemId = String(item.id || k).trim().toLowerCase();
    const mid = String(item.messageId || "").trim().toLowerCase();
    const rid = String(item.resendMessageId || "").trim().toLowerCase();
    if (k.trim().toLowerCase() === target || itemId === target || mid === target || rid === target) {
      delete store[k];
    }
  });
}

// Helper to call backend RPC endpoint with automatic client cache fallback
async function executeDbRpc(action: string, payload: any): Promise<any> {
  const colName = payload?.colName || payload?.path || "";

  try {
    const response = await fetch("/api/local-db", {
      method: "POST",
      headers: getRpcAuthHeaders(),
      body: JSON.stringify({ action, ...payload })
    });

    if (response.ok) {
      const data = await response.json();
      // On success, sync local fallback store cleanly with fresh remote data
      if (colName) {
        const store = getClientStore(colName);
        if (action === "getDocs" && Array.isArray(data.docs)) {
          const tombstones = colName === "emails" ? getLocalTombstoneSet() : new Set<string>();
          if (colName === "emails" && tombstones.size > 0) {
            Object.keys(store).forEach((k) => {
              const item = store[k];
              if (!item) return;
              const eid = String(item.id || k).trim().toLowerCase();
              const mid = String(item.messageId || "").trim().toLowerCase();
              const rid = String(item.resendMessageId || "").trim().toLowerCase();
              if (tombstones.has(eid) || (mid && tombstones.has(mid)) || (rid && tombstones.has(rid))) {
                delete store[k];
              }
            });
          }
          data.docs.forEach((d: any) => {
            if (!d || !d.id) return;
            if (colName === "emails") {
              const existing = store[d.id];
              const localTs = Number(existing?._userStatusTimestamp || existing?.updatedAt || 0);
              const remoteTs = Number(d.updatedAt || 0);
              if (existing && localTs > remoteTs && (Date.now() - localTs) < 15000) {
                store[d.id] = {
                  ...d,
                  read: existing.read !== undefined ? existing.read : d.read,
                  isRead: existing.isRead !== undefined ? existing.isRead : (existing.read ?? d.read),
                  starred: existing.starred !== undefined ? existing.starred : d.starred,
                  flagged: existing.flagged !== undefined ? existing.flagged : d.flagged,
                  folder: existing.folder || d.folder,
                  labels: existing.labels || d.labels,
                  updatedAt: Math.max(localTs, remoteTs),
                  _userStatusTimestamp: existing._userStatusTimestamp
                };
                return;
              }
            }
            store[d.id] = d;
          });
          saveClientStore(colName, store);
        } else if (action === "updateDoc" && payload.id) {
          const tsNow = Date.now();
          const patchData = colName === "emails" ? { ...(payload.data || {}), _userStatusTimestamp: tsNow } : (payload.data || {});
          updateMatchingStoreRecords(store, payload.id, patchData);
          saveClientStore(colName, store);
        } else if (action === "setDoc" && payload.id) {
          store[payload.id] = { ...(store[payload.id] || {}), ...(payload.data || {}), id: payload.id };
          saveClientStore(colName, store);
        } else if (action === "deleteDoc" && payload.id) {
          deleteMatchingStoreRecords(store, payload.id);
          saveClientStore(colName, store);
        } else if (action === "commitBatch" && Array.isArray(payload.operations)) {
          const tsNow = Date.now();
          for (const op of payload.operations) {
            const opStore = getClientStore(op.colName);
            if (op.action === "setDoc") {
              opStore[op.id] = { ...(opStore[op.id] || {}), ...op.data, id: op.id };
            } else if (op.action === "updateDoc") {
              const patchData = op.colName === "emails" ? { ...(op.data || {}), _userStatusTimestamp: tsNow } : (op.data || {});
              updateMatchingStoreRecords(opStore, op.id, patchData);
            } else if (op.action === "deleteDoc") {
              deleteMatchingStoreRecords(opStore, op.id);
            }
            saveClientStore(op.colName, opStore);
          }
        }
      }
      return data;
    }
  } catch (error) {
    // Network or static deployment without backend reachable - proceed to client store fallback
    console.warn(`[LocalDB RPC Notice] Running locally for action=${action}, col=${colName}`);
  }

  // Graceful client-side fallback
  const store = getClientStore(colName);

  if (action === "getDoc") {
    const docData = store[payload.id];
    return { exists: Boolean(docData), data: docData || null };
  }

  if (action === "getDocs") {
    let items = Object.values(store);
    if (colName === "emails") {
      const tombstones = getLocalTombstoneSet();
      items = items.filter((it: any) => {
        if (!it) return false;
        const eid = String(it.id || "").trim().toLowerCase();
        const mid = String(it.messageId || "").trim().toLowerCase();
        const rid = String(it.resendMessageId || "").trim().toLowerCase();
        return !tombstones.has(eid) && (!mid || !tombstones.has(mid)) && (!rid || !tombstones.has(rid));
      });
    }
    // Apply constraints if present
    let limitVal: number | null = null;
    if (Array.isArray(payload.constraints)) {
      for (const c of payload.constraints) {
        if (c.type === "where" && c.field) {
          const normalizeVal = (v: any) => typeof v === "string" ? v.trim().toLowerCase() : v;
          if (c.op === "==") {
            const target = normalizeVal(c.val);
            items = items.filter((it: any) => normalizeVal(it?.[c.field]) === target);
          } else if (c.op === "!=") {
            const target = normalizeVal(c.val);
            items = items.filter((it: any) => normalizeVal(it?.[c.field]) !== target);
          } else if (c.op === "in" && Array.isArray(c.val)) {
            const allowed = c.val.map(normalizeVal);
            items = items.filter((it: any) => allowed.includes(normalizeVal(it?.[c.field])));
          } else if (c.op === "array-contains") {
            const target = normalizeVal(c.val);
            items = items.filter((it: any) => Array.isArray(it?.[c.field]) && it[c.field].some((el: any) => normalizeVal(el) === target));
          }
        } else if (c.type === "orderBy" && c.field) {
          const dir = c.dir === "desc" ? -1 : 1;
          items.sort((a: any, b: any) => {
            const av = a?.[c.field] ?? 0;
            const bv = b?.[c.field] ?? 0;
            if (av < bv) return -1 * dir;
            if (av > bv) return 1 * dir;
            return 0;
          });
        } else if (c.type === "limit" && typeof c.limitValue === "number") {
          limitVal = c.limitValue;
        }
      }
    }
    if (limitVal !== null && limitVal >= 0) {
      items = items.slice(0, limitVal);
    }
    return { docs: items };
  }

  if (action === "setDoc") {
    store[payload.id] = { ...(store[payload.id] || {}), ...payload.data, id: payload.id };
    saveClientStore(colName, store);
    return { success: true, id: payload.id };
  }

  if (action === "addDoc") {
    const newId = generateLocalId();
    store[newId] = { ...payload.data, id: newId };
    saveClientStore(colName, store);
    return { success: true, id: newId };
  }

  if (action === "updateDoc") {
    updateMatchingStoreRecords(store, payload.id, payload.data || {});
    saveClientStore(colName, store);
    return { success: true };
  }

  if (action === "deleteDoc") {
    deleteMatchingStoreRecords(store, payload.id);
    saveClientStore(colName, store);
    return { success: true };
  }

  if (action === "commitBatch") {
    if (Array.isArray(payload.operations)) {
      for (const op of payload.operations) {
        const opStore = getClientStore(op.colName);
        if (op.action === "setDoc") {
          opStore[op.id] = { ...(opStore[op.id] || {}), ...op.data, id: op.id };
        } else if (op.action === "updateDoc") {
          updateMatchingStoreRecords(opStore, op.id, op.data || {});
        } else if (op.action === "deleteDoc") {
          deleteMatchingStoreRecords(opStore, op.id);
        }
        saveClientStore(op.colName, opStore);
      }
    }
    return { success: true };
  }

  return { success: true };
}

// Emulates getDoc
export async function getDoc(docRef: any) {
  const res = await executeDbRpc("getDoc", { colName: docRef.colName, id: docRef.id });
  return {
    id: docRef.id,
    exists: () => res.exists,
    data: () => res.data
  };
}

// Emulates getDocs
export async function getDocs(queryOrCol: any) {
  const colName = queryOrCol.type === "query" ? queryOrCol.colName : queryOrCol.path;
  const constraints = queryOrCol.type === "query" ? queryOrCol.constraints : [];
  
  const res = await executeDbRpc("getDocs", { colName, constraints });
  const docs = (res.docs || []).map((item: any) => ({
    id: item.id,
    exists: () => true,
    data: () => item
  }));
  
  return {
    docs,
    size: docs.length,
    empty: docs.length === 0,
    forEach: (cb: (doc: any) => void) => docs.forEach(cb)
  };
}

// Emulates setDoc
export async function setDoc(docRef: any, data: any, options: any = {}) {
  return await executeDbRpc("setDoc", { colName: docRef.colName, id: docRef.id, data, options });
}

// Emulates addDoc
export async function addDoc(colRef: any, data: any) {
  const res = await executeDbRpc("addDoc", { colName: colRef.path, data });
  return { id: res.id };
}

// Emulates updateDoc
export async function updateDoc(docRef: any, data: any) {
  return await executeDbRpc("updateDoc", { colName: docRef.colName, id: docRef.id, data });
}

// Emulates deleteDoc
export async function deleteDoc(docRef: any) {
  return await executeDbRpc("deleteDoc", { colName: docRef.colName, id: docRef.id });
}

// Emulates onSnapshot
export function onSnapshot(queryOrCol: any, onNext: (snapshot: any) => void, onError?: (error: any) => void) {
  getDocs(queryOrCol)
    .then(onNext)
    .catch(err => {
      console.warn("[LocalDB onSnapshot] fallback:", err);
      // Return initial seed so caller never hangs
      const colName = queryOrCol.type === "query" ? queryOrCol.colName : queryOrCol.path;
      const initial = getInitialSeedForCollection(colName).map(item => ({
        id: item.id,
        exists: () => true,
        data: () => item
      }));
      onNext({
        docs: initial,
        size: initial.length,
        empty: initial.length === 0,
        forEach: (cb: (doc: any) => void) => initial.forEach(cb)
      });
    });
  return () => {};
}

// Emulates writeBatch
export function writeBatch(dbRef: any) {
  const operations: any[] = [];
  return {
    set: (docRef: any, data: any, options?: any) => {
      operations.push({ action: "setDoc", colName: docRef.colName, id: docRef.id, data, options });
    },
    update: (docRef: any, data: any) => {
      operations.push({ action: "updateDoc", colName: docRef.colName, id: docRef.id, data });
    },
    delete: (docRef: any) => {
      operations.push({ action: "deleteDoc", colName: docRef.colName, id: docRef.id });
    },
    commit: async () => {
      return await executeDbRpc("commitBatch", { operations });
    }
  };
}
