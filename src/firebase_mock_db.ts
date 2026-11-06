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
    localStorage.removeItem("tg_session_token");
    localStorage.removeItem("tg_mail_user");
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
    return [
      {
        id: "welcome-email-tg",
        from: "welcome@tonygistsmail.name.ng",
        fromName: "Tonygists Mail Engine",
        to: "tonygiststv@tonygistsmail.name.ng",
        subject: "Welcome to Tonygists Mail — Cloudflare & Resend Active",
        body: "<div><h2>Welcome to Tonygists Mail!</h2><p>Your enterprise private email suite is now active and powered by Cloudflare edge network and Resend infrastructure.</p><ul><li>Cloudflare Workers & Pages Edge Delivery</li><li>Cloudflare R2 Object Storage for Attachments</li><li>Resend Inbound Webhook Receiving & Outbound SMTP Delivery</li></ul><p>Enjoy secure, lightning-fast private cloud email.</p></div>",
        html: "<div><h2>Welcome to Tonygists Mail!</h2><p>Your enterprise private email suite is now active and powered by Cloudflare edge network and Resend infrastructure.</p><ul><li>Cloudflare Workers & Pages Edge Delivery</li><li>Cloudflare R2 Object Storage for Attachments</li><li>Resend Inbound Webhook Receiving & Outbound SMTP Delivery</li></ul><p>Enjoy secure, lightning-fast private cloud email.</p></div>",
        folder: "inbox",
        read: false,
        starred: true,
        mailboxId: "tonygiststv@tonygistsmail.name.ng",
        ownerId: "tonygiststv@gmail.com",
        timestamp: Date.now()
      }
    ];
  }

  return [];
}

// Client-Side Offline / Static Cache Store
function getClientStore(colName: string): Record<string, any> {
  if (typeof window === "undefined" || !window.localStorage) return {};
  try {
    const raw = localStorage.getItem(`tg_store_${colName}`);
    if (raw) return JSON.parse(raw);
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

// Helper to call backend RPC endpoint with automatic client cache fallback
async function executeDbRpc(action: string, payload: any): Promise<any> {
  const colName = payload?.colName || payload?.path || "";

  try {
    const token = typeof window !== "undefined" ? localStorage.getItem("tg_session_token") : null;
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) {
      headers["Authorization"] = `Bearer ${token}`;
    }

    const response = await fetch("/api/local-db", {
      method: "POST",
      headers,
      body: JSON.stringify({ action, ...payload })
    });

    if (response.ok) {
      const data = await response.json();
      // On success, update local store with fresh remote data
      if (action === "getDocs" && Array.isArray(data.docs) && colName) {
        const store = getClientStore(colName);
        data.docs.forEach((d: any) => {
          if (d && d.id) store[d.id] = d;
        });
        saveClientStore(colName, store);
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
    // Apply constraints if present
    if (Array.isArray(payload.constraints)) {
      for (const c of payload.constraints) {
        if (c.type === "where" && c.field && c.op === "==") {
          items = items.filter((it: any) => it[c.field] === c.val);
        }
      }
    }
    return { docs: items };
  }

  if (action === "setDoc") {
    store[payload.id] = { ...payload.data, id: payload.id };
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
    if (store[payload.id]) {
      store[payload.id] = { ...store[payload.id], ...payload.data };
      saveClientStore(colName, store);
    }
    return { success: true };
  }

  if (action === "deleteDoc") {
    delete store[payload.id];
    saveClientStore(colName, store);
    return { success: true };
  }

  if (action === "commitBatch") {
    if (Array.isArray(payload.operations)) {
      for (const op of payload.operations) {
        const opStore = getClientStore(op.colName);
        if (op.action === "setDoc") {
          opStore[op.id] = { ...op.data, id: op.id };
        } else if (op.action === "updateDoc" && opStore[op.id]) {
          opStore[op.id] = { ...opStore[op.id], ...op.data };
        } else if (op.action === "deleteDoc") {
          delete opStore[op.id];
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
