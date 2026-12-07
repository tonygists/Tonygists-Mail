import fs from "fs";
import path from "path";

// Configuration for persistent database path
export const DB_PATH = process.env.TONYGISTS_DB_PATH || path.join(process.cwd(), "tonygists_db.json");

// In-memory representation of our database collections
let dbState: Record<string, Record<string, any>> = {};
let isLoaded = false;

// Safe load helper
export function loadDb() {
  if (isLoaded) return;
  try {
    if (fs.existsSync(DB_PATH)) {
      const raw = fs.readFileSync(DB_PATH, "utf-8");
      dbState = JSON.parse(raw);
      console.log(`[LocalDB Engine] Loaded database state from: ${DB_PATH}`);
      if (dbState["emails"] && dbState["emails"][""]) {
        const badDoc = dbState["emails"][""];
        delete dbState["emails"][""];
        const fixedId = (badDoc.id && String(badDoc.id).trim()) ? badDoc.id : generateId();
        dbState["emails"][fixedId] = { ...badDoc, id: fixedId };
        saveDb();
      }
      if (!dbState["deleted_emails"]) {
        dbState["deleted_emails"] = {};
      }
    } else {
      console.log(`[LocalDB Engine] Database file not found. Creating a new one...`);
      dbState = {};
      seedInitialLocalData();
      saveDb();
    }
  } catch (err) {
    console.error("[LocalDB Engine] Error loading database:", err);
    dbState = {};
  }
  isLoaded = true;
}

// Safe save helper
export function saveDb() {
  try {
    fs.writeFileSync(DB_PATH, JSON.stringify(dbState, null, 2), "utf-8");
  } catch (err) {
    console.error("[LocalDB Engine] Error saving database:", err);
  }
}

// Generates a unique, sortable, high-entropy ID
export function generateId() {
  return Date.now().toString(36) + Math.random().toString(36).substring(2, 9);
}

// Seed helper to populate initial default records so the mail system functions immediately
function seedInitialLocalData() {
  console.log("[LocalDB Engine] Seeding initial Tonygists Mail data...");
  
  // 1. Domains
  dbState["domains"] = {
    "tonygistsmail.name.ng": {
      id: "tonygistsmail.name.ng",
      verified: true,
      mxConfigured: true,
      spfConfigured: true,
      dkimConfigured: true,
      createdAt: Date.now()
    },
    "tonygists.name.ng": {
      id: "tonygists.name.ng",
      verified: true,
      mxConfigured: true,
      spfConfigured: true,
      dkimConfigured: true,
      createdAt: Date.now() - 5000
    }
  };

  // 2. Mailboxes
  dbState["mailboxes"] = {
    "tonygists@tonygists.name.ng": {
      id: "tonygists@tonygists.name.ng",
      name: "Tony Gists",
      domain: "tonygists.name.ng",
      avatarColor: "#007eff",
      createdAt: 1789634766856,
      ownerId: "tonygiststv@gmail.com"
    },
    "tonygists@tonygistsmail.name.ng": {
      id: "tonygists@tonygistsmail.name.ng",
      name: "Tony Gists",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#007eff",
      createdAt: 1789634766876,
      ownerId: "tonygiststv@gmail.com"
    },
    "tony@tonygistsmail.name.ng": {
      id: "tony@tonygistsmail.name.ng",
      name: "Tony Gists",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#007eff",
      createdAt: 1789634766897,
      ownerId: "tonygiststv@gmail.com"
    },
    "tony@tonygists.name.ng": {
      id: "tony@tonygists.name.ng",
      name: "Tony Gists",
      domain: "tonygists.name.ng",
      avatarColor: "#05b383",
      createdAt: 1789634766833,
      ownerId: "tonygiststv@gmail.com"
    },
    "tonygiststv@tonygistsmail.name.ng": {
      id: "tonygiststv@tonygistsmail.name.ng",
      name: "Tony Gists",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#007eff",
      createdAt: 1789634766814,
      ownerId: "tonygiststv@gmail.com"
    },
    "tonygiststv@gmail.com": {
      id: "tonygiststv@gmail.com",
      name: "Tony GISTS Tv",
      domain: "gmail.com",
      avatarColor: "#05b383",
      createdAt: 1782466547213,
      ownerId: "tonygiststv@gmail.com"
    },
    "tonygists@gmail.com": {
      id: "tonygists@gmail.com",
      name: "Tony Gists",
      domain: "gmail.com",
      avatarColor: "#e84e4e",
      createdAt: 1782635520566,
      ownerId: "tonygists@gmail.com"
    },
    "tonygists2@gmail.com": {
      id: "tonygists2@gmail.com",
      name: "TONY",
      domain: "gmail.com",
      avatarColor: "#05b383",
      createdAt: 1786535020022,
      ownerId: "tonygists2@gmail.com"
    },
    "adedapoabdazeez@gmail.com": {
      id: "adedapoabdazeez@gmail.com",
      name: "Adedapo Abd Azeez",
      domain: "gmail.com",
      avatarColor: "#ffa800",
      createdAt: 1785491989695,
      ownerId: "adedapoabdazeez@gmail.com"
    },
    "adedapoabdazeez@tonygistsmail.name.ng": {
      id: "adedapoabdazeez@tonygistsmail.name.ng",
      name: "Adedapo Abd Azeez",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#ffa800",
      createdAt: 1785491989286,
      ownerId: "adedapoabdazeez@gmail.com"
    },
    "edemjoy497@gmail.com": {
      id: "edemjoy497@gmail.com",
      name: "Joy Edem",
      domain: "gmail.com",
      avatarColor: "#14b8a6",
      createdAt: 1782561833003,
      ownerId: "edemjoy497@gmail.com"
    },
    "edemjoy497@tonygistsmail.name.ng": {
      id: "edemjoy497@tonygistsmail.name.ng",
      name: "Joy Edem",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#e84e4e",
      createdAt: 1782561828033,
      ownerId: "edemjoy497@gmail.com"
    },
    "keithkabayo1@gmail.com": {
      id: "keithkabayo1@gmail.com",
      name: "purity",
      domain: "gmail.com",
      avatarColor: "#a855f7",
      createdAt: 1787319238895,
      ownerId: "keithkabayo1@gmail.com"
    },
    "purity@tonygistsmail.name.ng": {
      id: "purity@tonygistsmail.name.ng",
      name: "purity",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#a855f7",
      createdAt: 1787319238542,
      ownerId: "keithkabayo1@gmail.com"
    },
    "nandera@tonygistsmail.name.ng": {
      id: "nandera@tonygistsmail.name.ng",
      name: "Nandera Ann",
      domain: "tonygistsmail.name.ng",
      avatarColor: "#8b5cf6",
      createdAt: 1792858388708,
      ownerId: "nandera@tonygistsmail.name.ng"
    }
  };

  // 3. User Accounts (All verified user profiles)
  dbState["users"] = {
    "tonygiststv@gmail.com": {
      id: "tonygiststv@gmail.com",
      email: "tonygiststv@gmail.com",
      phone: "+2348030000001",
      name: "Tony Gists",
      fullName: "Tony Gists",
      username: "tonygiststv",
      mailboxId: "tony@tonygists.name.ng",
      plan: "Enterprise",
      storageLimit: 50 * 1024 * 1024 * 1024, // 50GB
      createdAt: Date.now(),
      role: "super_admin",
      status: "active",
      emailVerified: true
    },
    "tonygists@gmail.com": {
      id: "tonygists@gmail.com",
      email: "tonygists@gmail.com",
      name: "Tony Gists",
      fullName: "Tony Gists",
      username: "tonygists",
      mailboxId: "tonygists@gmail.com",
      plan: "Enterprise",
      storageLimit: 50 * 1024 * 1024 * 1024,
      createdAt: Date.now(),
      role: "super_admin",
      status: "active",
      emailVerified: true
    },
    "tonygists2@gmail.com": {
      id: "tonygists2@gmail.com",
      email: "tonygists2@gmail.com",
      name: "TONY",
      fullName: "TONY",
      username: "tonygists2",
      mailboxId: "tonygists2@gmail.com",
      plan: "Enterprise",
      storageLimit: 50 * 1024 * 1024 * 1024,
      createdAt: Date.now(),
      role: "super_admin",
      status: "active",
      emailVerified: true
    },
    "adedapoabdazeez@gmail.com": {
      id: "adedapoabdazeez@gmail.com",
      email: "adedapoabdazeez@gmail.com",
      name: "Adedapo Abd Azeez",
      fullName: "Adedapo Abd Azeez",
      username: "adedapoabdazeez",
      mailboxId: "adedapoabdazeez@gmail.com",
      plan: "Free",
      storageLimit: 4 * 1024 * 1024 * 1024,
      createdAt: Date.now(),
      role: "user",
      status: "active",
      emailVerified: true
    },
    "edemjoy497@gmail.com": {
      id: "edemjoy497@gmail.com",
      email: "edemjoy497@gmail.com",
      name: "Joy Edem",
      fullName: "Joy Edem",
      username: "edemjoy497",
      mailboxId: "edemjoy497@gmail.com",
      plan: "Free",
      storageLimit: 4 * 1024 * 1024 * 1024,
      createdAt: Date.now(),
      role: "user",
      status: "active",
      emailVerified: true
    },
    "keithkabayo1@gmail.com": {
      id: "keithkabayo1@gmail.com",
      email: "keithkabayo1@gmail.com",
      name: "purity",
      fullName: "purity",
      username: "keithkabayo1",
      mailboxId: "keithkabayo1@gmail.com",
      plan: "Free",
      storageLimit: 4 * 1024 * 1024 * 1024,
      createdAt: Date.now(),
      role: "user",
      status: "active",
      emailVerified: true
    },
    "tonygiststv@tonygistsmail.name.ng": {
      id: "tonygiststv@tonygistsmail.name.ng",
      email: "tonygiststv@tonygistsmail.name.ng",
      name: "Tony GISTS Tv",
      fullName: "Tony GISTS Tv",
      username: "tonygiststv",
      mailboxId: "tonygiststv@tonygistsmail.name.ng",
      plan: "Free",
      storageLimit: 4 * 1024 * 1024 * 1024,
      createdAt: Date.now(),
      role: "user",
      status: "active",
      emailVerified: true
    },
    "nandera@tonygistsmail.name.ng": {
      id: "nandera@tonygistsmail.name.ng",
      email: "nandera@tonygistsmail.name.ng",
      name: "Nandera Ann",
      fullName: "Nandera Ann",
      username: "nandera",
      mailboxId: "nandera@tonygistsmail.name.ng",
      plan: "Free",
      storageLimit: 4 * 1024 * 1024 * 1024,
      createdAt: 1792858388708,
      role: "user",
      status: "active",
      emailVerified: true
    }
  };

  // 4. Folders
  dbState["folders"] = {};
  const defaultMailboxes = ["tonygists@tonygists.name.ng", "tonygists@tonygistsmail.name.ng", "tony@tonygistsmail.name.ng", "tony@tonygists.name.ng"];
  for (const mbId of defaultMailboxes) {
    const fWorkId = `${mbId.toLowerCase()}__work`;
    dbState["folders"][fWorkId] = { id: fWorkId, name: "Work", ownerId: mbId, createdAt: Date.now() };
    const fPersonalId = `${mbId.toLowerCase()}__personal`;
    dbState["folders"][fPersonalId] = { id: fPersonalId, name: "Personal", ownerId: mbId, createdAt: Date.now() };
  }

  // 5. Labels
  dbState["labels"] = {
    "label-urgent": { id: "label-urgent", name: "Urgent", color: "bg-red-500", ownerId: "tonygists@tonygists.name.ng" },
    "label-important": { id: "label-important", name: "Important", color: "bg-amber-500", ownerId: "tonygists@tonygists.name.ng" },
    "label-feedback": { id: "label-feedback", name: "Feedback", color: "bg-emerald-500", ownerId: "tonygists@tonygists.name.ng" }
  };

  // 6. Aliases
  dbState["aliases"] = {
    "support@tonygists.name.ng": { id: "support@tonygists.name.ng", targetMailboxId: "tonygists@tonygists.name.ng", createdAt: Date.now() },
    "info@tonygists.name.ng": { id: "info@tonygists.name.ng", targetMailboxId: "tonygists@tonygists.name.ng", createdAt: Date.now() }
  };

  // 7. Mailing Lists
  dbState["mailingLists"] = {
    "team@tonygists.name.ng": {
      id: "team@tonygists.name.ng",
      name: "Tonygists Mail Core Team",
      members: ["tonygists@tonygists.name.ng", "tony@tonygists.name.ng", "tony@tonygistsmail.name.ng"],
      createdAt: Date.now()
    }
  };

  // 8. Welcome Emails
  dbState["emails"] = {
    "welcome-1": {
      id: "welcome-1",
      from: "support@tonygists.name.ng",
      fromName: "Tonygists Mail Support",
      to: "tonygists@tonygists.name.ng",
      subject: "Welcome to your new Tonygists Mail Workspace!",
      body: `<p>Hello Tony, Welcome to your persistent Tonygists Mail Workspace powered by Local Database!</p>`,
      timestamp: Date.now() - 3600000 * 2,
      read: false,
      starred: true,
      flagged: false,
      folder: "inbox",
      labels: ["Urgent"],
      ownerId: "tonygists@tonygists.name.ng",
      mailboxId: "tonygists@tonygists.name.ng"
    },
    "welcome-2": {
      id: "welcome-2",
      from: "admin@tonygists.name.ng",
      fromName: "Tonygists Mail Administrator",
      to: "tonygists@tonygists.name.ng",
      subject: "Custom Domain & Workspace Active",
      body: `<p>Hi Tony, your custom domain setup is fully verified and active. Cloud Firestore has been successfully removed!</p>`,
      timestamp: Date.now() - 3600000,
      read: false,
      starred: false,
      flagged: true,
      folder: "inbox",
      labels: ["Important"],
      ownerId: "tonygists@tonygists.name.ng",
      mailboxId: "tonygists@tonygists.name.ng"
    }
  };

  // 9. Activities
  dbState["activities"] = {
    "init-act": {
      id: "init-act",
      userEmail: "system@tonygists.name.ng",
      action: "Workspace Initialized",
      details: "Database migrated from Cloud Firestore to persistent local database.",
      timestamp: Date.now()
    }
  };

  // Create empty arrays/maps for other expected tables
  dbState["deleted_mailboxes"] = {};
  dbState["mailboxSettings"] = {};
  dbState["provision_logs"] = {};
  dbState["custom_domain_requests"] = {};
  dbState["custom_domain_audit_logs"] = {};
  dbState["custom_domains"] = {};
  dbState["audit_logs"] = {};
  dbState["admin_notifications"] = {};
  dbState["webhook_logs"] = {};
  dbState["inbound_webhook_logs"] = {};
}

// Emulates firestore getDoc
export function executeGetDoc(colName: string, id: string) {
  loadDb();
  const collection = dbState[colName] || {};
  const doc = collection[id];
  return {
    exists: !!doc,
    id,
    data: () => doc || null
  };
}

// Emulates firestore getDocs with filtering, sorting and limiting
export function executeGetDocs(colName: string, constraints: any[] = []) {
  loadDb();
  const collection = dbState[colName] || {};
  let docs = Object.values(collection);

  // Filter
  for (const c of constraints) {
    if (c.type === "where") {
      const { field, op, val } = c;
      docs = docs.filter(doc => {
        if (!doc) return false;
        const docVal = doc[field];

        // Normalizing matching types/case-sensitivity if necessary
        const normDocVal = typeof docVal === "string" ? docVal.toLowerCase().trim() : docVal;
        const normVal = typeof val === "string" ? val.toLowerCase().trim() : val;

        if (op === "==") return normDocVal === normVal;
        if (op === "!=") return normDocVal !== normVal;
        if (op === ">") return docVal > val;
        if (op === "<") return docVal < val;
        if (op === ">=") return docVal >= val;
        if (op === "<=") return docVal <= val;
        if (op === "array-contains") {
          return Array.isArray(docVal) && docVal.some((d: any) => (typeof d === "string" ? d.toLowerCase().trim() : d) === normVal);
        }
        if (op === "in") {
          if (!Array.isArray(val)) return false;
          const normArr = val.map((v: any) => typeof v === "string" ? v.toLowerCase().trim() : v);
          return normArr.includes(normDocVal);
        }
        if (op === "array-contains-any") {
          if (!Array.isArray(docVal) || !Array.isArray(val)) return false;
          const normArr = val.map((v: any) => typeof v === "string" ? v.toLowerCase().trim() : v);
          return docVal.some((d: any) => normArr.includes(typeof d === "string" ? d.toLowerCase().trim() : d));
        }
        return true;
      });
    }
  }

  // Sort
  for (const c of constraints) {
    if (c.type === "orderBy") {
      const { field, dir } = c;
      docs.sort((a, b) => {
        const aVal = a[field] !== undefined ? a[field] : "";
        const bVal = b[field] !== undefined ? b[field] : "";
        if (aVal < bVal) return dir === "asc" ? -1 : 1;
        if (aVal > bVal) return dir === "asc" ? 1 : -1;
        return 0;
      });
    }
  }

  // Limit
  for (const c of constraints) {
    if (c.type === "limit") {
      docs = docs.slice(0, c.limitValue);
    }
  }

  return docs.map(doc => ({
    ...(doc || {}),
    id: doc?.id || "",
    exists: true,
    data: () => doc || {}
  }));
}

// Emulates firestore setDoc
export function executeSetDoc(colName: string, id: string, data: any, options: any = {}) {
  loadDb();
  if (!dbState[colName]) {
    dbState[colName] = {};
  }
  const existing = dbState[colName][id] || {};
  if (options.merge) {
    dbState[colName][id] = { ...existing, ...data, id };
  } else {
    dbState[colName][id] = { ...data, id };
  }
  saveDb();
  return { id };
}

// Emulates firestore addDoc
export function executeAddDoc(colName: string, data: any) {
  loadDb();
  if (!dbState[colName]) {
    dbState[colName] = {};
  }
  const id = generateId();
  dbState[colName][id] = { ...data, id };
  saveDb();
  return { id };
}

// Emulates firestore updateDoc
export function executeUpdateDoc(colName: string, id: string, data: any, scopeMailboxId?: string) {
  loadDb();
  if (!dbState[colName]) return false;

  const lowerId = String(id || "").toLowerCase().trim();
  const effectiveMb = String(scopeMailboxId || data?.mailboxId || data?.ownerId || "").toLowerCase().trim();
  const matchesScope = (v: any) => {
    if (!effectiveMb || colName !== "emails") return true;
    const vMb = String(v?.mailboxId || v?.ownerId || "").toLowerCase().trim();
    return !vMb || vMb === effectiveMb;
  };

  const matchedKeys = new Set<string>();

  if (dbState[colName][id] && matchesScope(dbState[colName][id])) {
    matchedKeys.add(id);
  }

  for (const [k, v] of Object.entries(dbState[colName])) {
    if (!v) continue;
    if (!matchesScope(v)) continue;
    if (
      k.toLowerCase().trim() === lowerId ||
      (v.id && String(v.id).toLowerCase().trim() === lowerId)
    ) {
      matchedKeys.add(k);
    }
  }

  // Fallback match by messageId / resendMessageId / resendEmailId ONLY if no direct ID match existed
  // Wait: if no direct match existed and colName === "emails", require effectiveMb if multiple rows could share messageId
  if (matchedKeys.size === 0 && lowerId) {
    for (const [k, v] of Object.entries(dbState[colName])) {
      if (!v) continue;
      if (!matchesScope(v)) continue;
      if (
        (v.messageId && String(v.messageId).toLowerCase().trim() === lowerId) ||
        (v.resendMessageId && String(v.resendMessageId).toLowerCase().trim() === lowerId) ||
        (v.resendEmailId && String(v.resendEmailId).toLowerCase().trim() === lowerId)
      ) {
        matchedKeys.add(k);
        if (colName === "emails" && !effectiveMb) {
          break;
        }
      }
    }
  }

  if (matchedKeys.size > 0) {
    for (const targetKey of matchedKeys) {
      if (dbState[colName][targetKey]) {
        dbState[colName][targetKey] = { ...dbState[colName][targetKey], ...data };
      }
    }
    saveDb();
    return true;
  }
  return false;
}

// Emulates firestore deleteDoc
export function executeDeleteDoc(colName: string, id: string) {
  loadDb();
  if (!dbState[colName]) return false;

  const lowerId = String(id || "").toLowerCase().trim();
  const matchedKeys = new Set<string>();

  if (dbState[colName][id]) {
    matchedKeys.add(id);
  }

  for (const [k, v] of Object.entries(dbState[colName])) {
    if (!v) continue;
    if (
      k.toLowerCase().trim() === lowerId ||
      (v.id && String(v.id).toLowerCase().trim() === lowerId)
    ) {
      matchedKeys.add(k);
    }
  }

  if (matchedKeys.size === 0 && lowerId) {
    for (const [k, v] of Object.entries(dbState[colName])) {
      if (!v) continue;
      if (
        (v.messageId && String(v.messageId).toLowerCase().trim() === lowerId) ||
        (v.resendMessageId && String(v.resendMessageId).toLowerCase().trim() === lowerId) ||
        (v.resendEmailId && String(v.resendEmailId).toLowerCase().trim() === lowerId)
      ) {
        matchedKeys.add(k);
      }
    }
  }

  if (matchedKeys.size > 0) {
    for (const targetKey of matchedKeys) {
      delete dbState[colName][targetKey];
    }
    saveDb();
    return true;
  }
  return false;
}

// --- Tombstones for Deleted Emails (Prevents resurrecting deleted messages) ---
export function markEmailAsDeleted(emailOrTombstone: {
  id?: string;
  messageId?: string;
  resendMessageId?: string;
  resendEmailId?: string;
  mailboxId?: string;
  ownerId?: string;
  subject?: string;
  deletedAt?: number;
}) {
  loadDb();
  if (!dbState["deleted_emails"]) {
    dbState["deleted_emails"] = {};
  }

  const primaryKey = emailOrTombstone.id || emailOrTombstone.messageId || generateId();
  const tombstone = {
    id: primaryKey,
    messageId: emailOrTombstone.messageId || "",
    resendMessageId: emailOrTombstone.resendMessageId || "",
    resendEmailId: emailOrTombstone.resendEmailId || "",
    mailboxId: emailOrTombstone.mailboxId || "",
    ownerId: emailOrTombstone.ownerId || "",
    subject: emailOrTombstone.subject || "",
    deletedAt: emailOrTombstone.deletedAt || Date.now()
  };

  dbState["deleted_emails"][primaryKey] = tombstone;
  saveDb();
  return tombstone;
}

export function isEmailDeletedTombstone(idOrMsgId: string, mailboxId?: string): boolean {
  loadDb();
  if (!dbState["deleted_emails"]) return false;
  if (!idOrMsgId) return false;

  const needle = String(idOrMsgId).toLowerCase().trim();
  const cleanMailbox = mailboxId ? String(mailboxId).toLowerCase().trim() : "";

  for (const tombstone of Object.values(dbState["deleted_emails"])) {
    if (cleanMailbox && tombstone.mailboxId && String(tombstone.mailboxId).toLowerCase().trim() !== cleanMailbox) {
      continue;
    }
    if (
      (tombstone.id && String(tombstone.id).toLowerCase().trim() === needle) ||
      (tombstone.messageId && String(tombstone.messageId).toLowerCase().trim() === needle) ||
      (tombstone.resendMessageId && String(tombstone.resendMessageId).toLowerCase().trim() === needle) ||
      (tombstone.resendEmailId && String(tombstone.resendEmailId).toLowerCase().trim() === needle)
    ) {
      return true;
    }
  }
  return false;
}

export function unmarkEmailDeletedTombstone(idOrMsgId: string): boolean {
  loadDb();
  if (!dbState["deleted_emails"]) return false;
  const needle = String(idOrMsgId).toLowerCase().trim();

  let removed = false;
  for (const [key, tombstone] of Object.entries(dbState["deleted_emails"])) {
    if (
      key.toLowerCase().trim() === needle ||
      (tombstone.id && String(tombstone.id).toLowerCase().trim() === needle) ||
      (tombstone.messageId && String(tombstone.messageId).toLowerCase().trim() === needle) ||
      (tombstone.resendMessageId && String(tombstone.resendMessageId).toLowerCase().trim() === needle) ||
      (tombstone.resendEmailId && String(tombstone.resendEmailId).toLowerCase().trim() === needle)
    ) {
      delete dbState["deleted_emails"][key];
      removed = true;
    }
  }

  if (removed) saveDb();
  return removed;
}

// Emulates transactional updates
export async function executeTransaction(updateFunction: any) {
  const transactionObject = {
    get: async (docRef: any) => {
      const res = executeGetDoc(docRef.colName, docRef.id);
      return {
        exists: res.exists,
        id: docRef.id,
        data: () => res.data()
      };
    },
    set: (docRef: any, data: any, options?: any) => {
      executeSetDoc(docRef.colName, docRef.id, data, options);
    },
    update: (docRef: any, data: any) => {
      executeUpdateDoc(docRef.colName, docRef.id, data);
    },
    delete: (docRef: any) => {
      executeDeleteDoc(docRef.colName, docRef.id);
    }
  };
  return await updateFunction(transactionObject);
}
