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

// Custom client-side adapter for local database (Zero Firestore)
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

// Global helper to call our RPC backend endpoint
async function executeDbRpc(action: string, payload: any) {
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
    if (!response.ok) {
      const errText = await response.text();
      throw new Error(errText || `HTTP ${response.status}`);
    }
    return await response.json();
  } catch (error) {
    console.error(`[LocalDB RPC Error] action=${action}:`, error);
    throw error;
  }
}

// Emulates firestore getDoc
export async function getDoc(docRef: any) {
  const res = await executeDbRpc("getDoc", { colName: docRef.colName, id: docRef.id });
  return {
    id: docRef.id,
    exists: () => res.exists,
    data: () => res.data
  };
}

// Emulates firestore getDocs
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

// Emulates firestore setDoc
export async function setDoc(docRef: any, data: any, options: any = {}) {
  return await executeDbRpc("setDoc", { colName: docRef.colName, id: docRef.id, data, options });
}

// Emulates firestore addDoc
export async function addDoc(colRef: any, data: any) {
  const res = await executeDbRpc("addDoc", { colName: colRef.path, data });
  return { id: res.id };
}

// Emulates firestore updateDoc
export async function updateDoc(docRef: any, data: any) {
  return await executeDbRpc("updateDoc", { colName: docRef.colName, id: docRef.id, data });
}

// Emulates firestore deleteDoc
export async function deleteDoc(docRef: any) {
  return await executeDbRpc("deleteDoc", { colName: docRef.colName, id: docRef.id });
}

// Emulates firestore onSnapshot
export function onSnapshot(queryOrCol: any, onNext: (snapshot: any) => void, onError?: (error: any) => void) {
  getDocs(queryOrCol)
    .then(onNext)
    .catch(err => {
      console.error("[LocalDB onSnapshot] fetch error:", err);
      if (onError) onError(err);
    });
  return () => {};
}

// Emulates firestore writeBatch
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
