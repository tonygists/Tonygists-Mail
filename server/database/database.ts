import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";

// Support DATABASE_URL, TONYGISTS_DB_PATH, or local SQLite file
function resolveDbPath(): string {
  if (process.env.TONYGISTS_DB_PATH) {
    return process.env.TONYGISTS_DB_PATH;
  }
  if (process.env.DATABASE_URL) {
    const raw = process.env.DATABASE_URL.trim();
    if (raw.startsWith("sqlite://")) {
      return raw.replace("sqlite://", "");
    }
    if (raw.startsWith("sqlite:")) {
      return raw.replace("sqlite:", "");
    }
    if (!raw.includes("://")) {
      return raw;
    }
  }
  return path.join(process.cwd(), "tonygists_mail.sqlite");
}

const dbPath = resolveDbPath();
console.log(`[SQLITE DATABASE] Initializing persistent server database at: ${dbPath}`);

function repairSqliteIfMalformed(targetPath: string) {
  if (!targetPath || targetPath === ":memory:" || !fs.existsSync(targetPath)) {
    return;
  }

  let needsRepair = false;
  let probe: DatabaseSync | null = null;
  try {
    probe = new DatabaseSync(targetPath);
    try {
      probe.exec("PRAGMA busy_timeout = 5000;");
    } catch {}
    const rows = probe.prepare("PRAGMA integrity_check;").all() as Array<{ integrity_check?: string }>;
    const ok = rows.length === 1 && rows[0]?.integrity_check === "ok";
    if (!ok) {
      needsRepair = true;
      console.warn("[SQLITE RECOVERY] Integrity check failed:", rows.slice(0, 5));
    }
  } catch (err: any) {
    needsRepair = true;
    console.warn("[SQLITE RECOVERY] Integrity probe threw error:", err?.message || err);
  }

  if (!needsRepair) {
    try {
      probe?.close();
    } catch {}
    return;
  }

  const tempPath = `${targetPath}.repaired.tmp`;
  if (fs.existsSync(tempPath)) {
    try {
      fs.unlinkSync(tempPath);
    } catch {}
  }

  let dst: DatabaseSync | null = null;
  try {
    if (!probe) {
      probe = new DatabaseSync(targetPath);
    }
    dst = new DatabaseSync(tempPath);
    dst.exec("PRAGMA journal_mode = DELETE;");
    dst.exec("PRAGMA synchronous = NORMAL;");

    const masterRows = probe
      .prepare(
        `SELECT type, name, sql FROM sqlite_master
         WHERE sql IS NOT NULL
         ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END`
      )
      .all() as Array<{ type: string; name: string; sql: string }>;

    for (const item of masterRows) {
      if (item.type === "table" && !item.name.startsWith("sqlite_")) {
        dst.exec(item.sql);
      }
    }

    const tableNames = masterRows
      .filter((r) => r.type === "table" && !r.name.startsWith("sqlite_"))
      .map((r) => r.name);

    const recoveredEmailIds = new Set<string>();

    for (const table of tableNames) {
      const escapedTable = `"${table.replace(/"/g, '""')}"`;
      try {
        const rows = probe.prepare(`SELECT * FROM ${escapedTable}`).all() as Array<Record<string, any>>;
        if (rows.length > 0) {
          const cols = Object.keys(rows[0]);
          const colList = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
          const placeholders = cols.map(() => "?").join(", ");
          const stmt = dst.prepare(`INSERT OR IGNORE INTO ${escapedTable} (${colList}) VALUES (${placeholders})`);
          dst.exec("BEGIN IMMEDIATE;");
          try {
            for (const row of rows) {
              if (table === "emails" && String(row.id || "").startsWith("e2e_mail_")) continue;
              stmt.run(...cols.map((c) => row[c] ?? null));
              if (table === "emails" && row.id) recoveredEmailIds.add(String(row.id));
            }
            dst.exec("COMMIT;");
          } catch (txErr) {
            try {
              dst.exec("ROLLBACK;");
            } catch {}
            throw txErr;
          }
        }
        console.log(`[SQLITE RECOVERY] Copied table ${table}: ${rows.length} rows`);
      } catch (tableErr: any) {
        console.warn(`[SQLITE RECOVERY] Full scan failed for ${table}, attempting row-by-row id recovery:`, tableErr?.message || tableErr);
        try {
          const idRows = probe.prepare(`SELECT id FROM ${escapedTable}`).all() as Array<{ id: string }>;
          let recovered = 0;
          let failed = 0;
          let stmtCache: any = null;
          let colsCache: string[] = [];

          dst.exec("BEGIN IMMEDIATE;");
          try {
            for (const r of idRows) {
              const rowId = String(r?.id || "");
              if (!rowId) continue;
              if (table === "emails" && rowId.startsWith("e2e_mail_")) continue;
              try {
                const row = probe.prepare(`SELECT * FROM ${escapedTable} WHERE id = ?`).get(rowId) as Record<string, any> | undefined;
                if (row) {
                  if (!stmtCache) {
                    colsCache = Object.keys(row);
                    const colList = colsCache.map((c) => `"${c.replace(/"/g, '""')}"`).join(", ");
                    const placeholders = colsCache.map(() => "?").join(", ");
                    stmtCache = dst.prepare(`INSERT OR IGNORE INTO ${escapedTable} (${colList}) VALUES (${placeholders})`);
                  }
                  stmtCache.run(...colsCache.map((c) => row[c] ?? null));
                  recovered++;
                  if (table === "emails") recoveredEmailIds.add(rowId);
                }
              } catch {
                failed++;
              }
            }
            dst.exec("COMMIT;");
          } catch (txErr) {
            try {
              dst.exec("ROLLBACK;");
            } catch {}
            throw txErr;
          }
          console.log(`[SQLITE RECOVERY] Row-by-row recovery for ${table}: ${recovered} recovered, ${failed} unreadable in SQLite`);
        } catch (fallbackErr: any) {
          console.error(`[SQLITE RECOVERY] Could not recover ${table} via id index:`, fallbackErr?.message || fallbackErr);
        }
      }
    }

    // Backfill any corrupted/missing emails from tonygists_db.json
    const jsonDbPath = path.join(process.cwd(), "tonygists_db.json");
    if (tableNames.includes("emails") && fs.existsSync(jsonDbPath)) {
      try {
        const jsonData = JSON.parse(fs.readFileSync(jsonDbPath, "utf8"));
        const jsonEmails = jsonData?.emails && typeof jsonData.emails === "object" ? Object.entries(jsonData.emails) : [];
        if (jsonEmails.length > 0) {
          const insertMissing = dst.prepare(`
            INSERT OR IGNORE INTO emails (
              id, from_addr, from_name, to_addr, subject, body, timestamp,
              read, starred, flagged, folder, previous_folder, labels,
              owner_id, mailbox_id, attachments, raw_headers, message_id,
              resend_message_id, deleted, trashed_at, updated_at, status,
              in_reply_to, references_header, thread_id, cc_addrs, bcc_addrs,
              reply_to, sent_via
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          let restoredFromJson = 0;
          dst.exec("BEGIN IMMEDIATE;");
          try {
            for (const [k, rawEm] of jsonEmails as Array<[string, any]>) {
              const emId = String(rawEm?.id || k || "").trim();
              if (!emId || recoveredEmailIds.has(emId)) continue;
              const toStrOrNull = (val: any): string | null => {
                if (val === undefined || val === null) return null;
                if (Array.isArray(val)) return val.map((v) => String(v ?? "")).filter(Boolean).join(", ");
                if (typeof val === "object") return JSON.stringify(val);
                return String(val);
              };
              insertMissing.run(
                emId,
                toStrOrNull(rawEm?.from) || "unknown",
                toStrOrNull(rawEm?.fromName) || "",
                toStrOrNull(rawEm?.to) || "",
                toStrOrNull(rawEm?.subject) || "(No Subject)",
                toStrOrNull(rawEm?.body) || "",
                Number(rawEm?.timestamp) || Date.now(),
                rawEm?.read || rawEm?.isRead ? 1 : 0,
                rawEm?.starred ? 1 : 0,
                rawEm?.flagged ? 1 : 0,
                String(rawEm?.folder || "inbox").trim().toLowerCase(),
                rawEm?.previousFolder ? String(rawEm.previousFolder) : null,
                JSON.stringify(Array.isArray(rawEm?.labels) ? rawEm.labels : []),
                toStrOrNull(rawEm?.ownerId || rawEm?.mailboxId) || "",
                toStrOrNull(rawEm?.mailboxId || rawEm?.ownerId) || "",
                JSON.stringify(Array.isArray(rawEm?.attachments) ? rawEm.attachments : []),
                toStrOrNull(rawEm?.rawHeaders),
                toStrOrNull(rawEm?.messageId),
                toStrOrNull(rawEm?.resendMessageId),
                rawEm?.deleted ? 1 : 0,
                rawEm?.trashedAt ? Number(rawEm.trashedAt) : null,
                rawEm?.updatedAt ? Number(rawEm.updatedAt) : Number(rawEm?.timestamp) || Date.now(),
                toStrOrNull(rawEm?.status),
                toStrOrNull(rawEm?.inReplyTo),
                Array.isArray(rawEm?.references) ? JSON.stringify(rawEm.references) : toStrOrNull(rawEm?.references),
                toStrOrNull(rawEm?.threadId),
                Array.isArray(rawEm?.cc) ? JSON.stringify(rawEm.cc) : toStrOrNull(rawEm?.cc),
                Array.isArray(rawEm?.bcc) ? JSON.stringify(rawEm.bcc) : toStrOrNull(rawEm.bcc),
                toStrOrNull(rawEm?.replyTo),
                toStrOrNull(rawEm?.sentVia)
              );
              restoredFromJson++;
            }
            dst.exec("COMMIT;");
          } catch (txErr) {
            try {
              dst.exec("ROLLBACK;");
            } catch {}
            throw txErr;
          }
          if (restoredFromJson > 0) {
            console.log(`[SQLITE RECOVERY] Restored ${restoredFromJson} corrupted/missing emails from tonygists_db.json`);
          }
        }
      } catch (jsonErr: any) {
        console.warn("[SQLITE RECOVERY] JSON backfill notice:", jsonErr?.message || jsonErr);
      }
    }

    for (const item of masterRows) {
      if (item.type === "index" && !item.name.startsWith("sqlite_autoindex_")) {
        try {
          dst.exec(item.sql);
        } catch {}
      }
    }

    const check = dst.prepare("PRAGMA integrity_check;").all() as Array<{ integrity_check?: string }>;
    const repairedOk = check.length === 1 && check[0]?.integrity_check === "ok";
    if (!repairedOk) {
      throw new Error(`Repaired database failed integrity check: ${JSON.stringify(check)}`);
    }

    dst.close();
    dst = null;
    probe.close();
    probe = null;

    const backupCorruptPath = `${targetPath}.corrupt.${Date.now()}.bak`;
    try {
      fs.renameSync(targetPath, backupCorruptPath);
    } catch {
      fs.copyFileSync(targetPath, backupCorruptPath);
    }
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(`${targetPath}${suffix}`)) {
        try {
          fs.unlinkSync(`${targetPath}${suffix}`);
        } catch {}
      }
    }
    fs.renameSync(tempPath, targetPath);
    console.log(`[SQLITE RECOVERY] Successfully repaired SQLite database! Backup kept at ${backupCorruptPath}`);
  } catch (repairErr: any) {
    console.error("[SQLITE RECOVERY] Automatic recovery failed:", repairErr?.message || repairErr);
    try {
      dst?.close();
    } catch {}
    try {
      probe?.close();
    } catch {}
    if (fs.existsSync(tempPath)) {
      try {
        fs.unlinkSync(tempPath);
      } catch {}
    }

    // Quarantine unrecoverable corrupt/truncated database so the server can
    // cleanly rebuild from tonygists_db.json instead of crash-looping on boot.
    try {
      const backupCorruptPath = `${targetPath}.corrupt.${Date.now()}.bak`;
      try {
        fs.renameSync(targetPath, backupCorruptPath);
      } catch {
        fs.copyFileSync(targetPath, backupCorruptPath);
        fs.unlinkSync(targetPath);
      }
      for (const suffix of ["-wal", "-shm"]) {
        if (fs.existsSync(`${targetPath}${suffix}`)) {
          try {
            fs.unlinkSync(`${targetPath}${suffix}`);
          } catch {}
        }
      }
      console.warn(`[SQLITE RECOVERY] Quarantined unrecoverable database to ${backupCorruptPath}; rebuilding fresh SQLite database from JSON backup.`);
    } catch (quarantineErr: any) {
      console.error("[SQLITE RECOVERY] Failed to quarantine corrupt database:", quarantineErr?.message || quarantineErr);
    }
  }
}

repairSqliteIfMalformed(dbPath);

export const sqlite = new DatabaseSync(dbPath);

// Use single-file DELETE journal mode with FULL sync + busy timeout so container
// snapshots/restarts cannot leave a truncated database or orphaned WAL sidecar.
try {
  sqlite.exec("PRAGMA journal_mode = DELETE;");
  sqlite.exec("PRAGMA synchronous = FULL;");
  sqlite.exec("PRAGMA busy_timeout = 5000;");
} catch (e) {
  // Pragma failure is non-fatal
}

// Initialize tables
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT,
    full_name TEXT,
    name TEXT,
    phone TEXT,
    mailbox_id TEXT,
    plan TEXT DEFAULT 'free',
    storage_limit INTEGER DEFAULT 4294967296,
    storage_used INTEGER DEFAULT 0,
    role TEXT DEFAULT 'user',
    status TEXT DEFAULT 'active',
    disabled INTEGER DEFAULT 0,
    email_verified INTEGER DEFAULT 1,
    last_login INTEGER,
    created_at INTEGER,
    updated_at INTEGER,
    profile_data TEXT
  );

  CREATE TABLE IF NOT EXISTS mailboxes (
    id TEXT PRIMARY KEY,
    name TEXT,
    domain TEXT,
    avatar_color TEXT,
    created_at INTEGER,
    owner_id TEXT,
    signature TEXT,
    auto_reply TEXT,
    filters TEXT,
    smtp_settings TEXT,
    imap_settings TEXT
  );

  CREATE TABLE IF NOT EXISTS emails (
    id TEXT PRIMARY KEY,
    from_addr TEXT,
    from_name TEXT,
    to_addr TEXT,
    subject TEXT,
    body TEXT,
    timestamp INTEGER,
    read INTEGER DEFAULT 0,
    starred INTEGER DEFAULT 0,
    flagged INTEGER DEFAULT 0,
    folder TEXT DEFAULT 'inbox',
    labels TEXT,
    owner_id TEXT,
    mailbox_id TEXT,
    attachments TEXT,
    raw_headers TEXT,
    message_id TEXT,
    resend_message_id TEXT,
    deleted INTEGER DEFAULT 0,
    trashed_at INTEGER,
    updated_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_emails_owner ON emails(owner_id);
  CREATE INDEX IF NOT EXISTS idx_emails_mailbox ON emails(mailbox_id);
  CREATE INDEX IF NOT EXISTS idx_emails_folder ON emails(folder);
  CREATE INDEX IF NOT EXISTS idx_emails_timestamp ON emails(timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_emails_mb_folder_ts ON emails(mailbox_id, folder, timestamp DESC);
  CREATE INDEX IF NOT EXISTS idx_emails_owner_folder_ts ON emails(owner_id, folder, timestamp DESC);

  CREATE TABLE IF NOT EXISTS deleted_emails (
    id TEXT PRIMARY KEY,
    message_id TEXT,
    resend_message_id TEXT,
    resend_email_id TEXT,
    mailbox_id TEXT,
    owner_id TEXT,
    subject TEXT,
    deleted_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_deleted_emails_msg ON deleted_emails(message_id);
  CREATE INDEX IF NOT EXISTS idx_deleted_emails_resend ON deleted_emails(resend_message_id);
  CREATE INDEX IF NOT EXISTS idx_deleted_emails_mb ON deleted_emails(mailbox_id);

  CREATE TABLE IF NOT EXISTS domains (
    id TEXT PRIMARY KEY,
    verified INTEGER DEFAULT 1,
    mx_configured INTEGER DEFAULT 1,
    spf_configured INTEGER DEFAULT 1,
    dkim_configured INTEGER DEFAULT 1,
    dmarc_configured INTEGER DEFAULT 1,
    created_at INTEGER,
    provider TEXT,
    dkim_selector TEXT,
    dkim_private_key TEXT,
    dkim_public_key TEXT,
    dkim_status TEXT
  );

  CREATE TABLE IF NOT EXISTS folders (
    id TEXT PRIMARY KEY,
    name TEXT,
    mailbox_id TEXT,
    owner_id TEXT,
    color TEXT,
    created_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS labels (
    id TEXT PRIMARY KEY,
    name TEXT,
    color TEXT,
    owner_id TEXT
  );

  CREATE TABLE IF NOT EXISTS aliases (
    id TEXT PRIMARY KEY,
    target_mailbox_id TEXT,
    domain TEXT,
    created_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS mailing_lists (
    id TEXT PRIMARY KEY,
    name TEXT,
    domain TEXT,
    members TEXT,
    created_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id TEXT PRIMARY KEY,
    owner_email TEXT NOT NULL,
    name TEXT NOT NULL,
    email TEXT NOT NULL,
    phone TEXT,
    company TEXT,
    notes TEXT,
    created_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_contacts_owner ON contacts(owner_email);

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    admin_name TEXT,
    admin_email TEXT,
    admin_uid TEXT,
    action_performed TEXT,
    target_user TEXT,
    timestamp INTEGER,
    device TEXT,
    ip_address TEXT,
    details TEXT
  );

  CREATE TABLE IF NOT EXISTS admin_notifications (
    id TEXT PRIMARY KEY,
    title TEXT,
    message TEXT,
    type TEXT,
    timestamp INTEGER,
    read INTEGER DEFAULT 0,
    target_email TEXT
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    user_email TEXT,
    action TEXT,
    details TEXT,
    timestamp INTEGER
  );

  CREATE TABLE IF NOT EXISTS custom_domain_requests (
    id TEXT PRIMARY KEY,
    data TEXT,
    created_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS custom_domain_audit_logs (
    id TEXT PRIMARY KEY,
    data TEXT,
    created_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    user_email TEXT,
    created_at INTEGER,
    expires_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_user_email ON sessions(user_email);

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT
  );

  CREATE TABLE IF NOT EXISTS delivery_logs (
    id TEXT PRIMARY KEY,
    message_id TEXT,
    resend_message_id TEXT,
    direction TEXT DEFAULT 'outbound',
    provider TEXT,
    sender TEXT,
    recipient TEXT,
    subject TEXT,
    status TEXT DEFAULT 'queued',
    submission_time INTEGER,
    last_event_time INTEGER,
    provider_response TEXT,
    failure_reason TEXT,
    error_code TEXT,
    retry_count INTEGER DEFAULT 0,
    next_retry_at INTEGER,
    saved_to_inbox INTEGER DEFAULT 0,
    r2_references TEXT,
    payload_json TEXT,
    updated_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_delivery_logs_resend ON delivery_logs(resend_message_id);
  CREATE INDEX IF NOT EXISTS idx_delivery_logs_msg ON delivery_logs(message_id);
  CREATE INDEX IF NOT EXISTS idx_delivery_logs_status ON delivery_logs(status);
  CREATE INDEX IF NOT EXISTS idx_delivery_logs_time ON delivery_logs(submission_time DESC);

  CREATE TABLE IF NOT EXISTS inbound_webhook_logs (
    id TEXT PRIMARY KEY,
    status TEXT,
    sender TEXT,
    recipient TEXT,
    subject TEXT,
    message_id TEXT,
    resend_message_id TEXT,
    error_message TEXT,
    details TEXT,
    timestamp INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_inbound_logs_time ON inbound_webhook_logs(timestamp DESC);

  CREATE TABLE IF NOT EXISTS payment_transactions (
    id TEXT PRIMARY KEY,
    reference TEXT UNIQUE NOT NULL,
    user_email TEXT NOT NULL,
    user_name TEXT,
    plan TEXT NOT NULL,
    amount_kobo INTEGER NOT NULL,
    amount_ngn INTEGER NOT NULL,
    currency TEXT DEFAULT 'NGN',
    storage_gb INTEGER NOT NULL,
    status TEXT DEFAULT 'pending',
    paystack_status TEXT,
    authorization_url TEXT,
    access_code TEXT,
    channel TEXT,
    gateway_response TEXT,
    paid_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    verified_at INTEGER,
    subscription_started_at INTEGER,
    subscription_expires_at INTEGER,
    webhook_received_at INTEGER,
    raw_metadata TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_payment_tx_ref ON payment_transactions(reference);
  CREATE INDEX IF NOT EXISTS idx_payment_tx_email ON payment_transactions(user_email);
  CREATE INDEX IF NOT EXISTS idx_payment_tx_status ON payment_transactions(status);
  CREATE INDEX IF NOT EXISTS idx_payment_tx_created ON payment_transactions(created_at DESC);
`);

// Safe column migrations for existing SQLite databases
const emailColumns = [
  "ALTER TABLE emails ADD COLUMN message_id TEXT;",
  "ALTER TABLE emails ADD COLUMN resend_message_id TEXT;",
  "ALTER TABLE emails ADD COLUMN deleted INTEGER DEFAULT 0;",
  "ALTER TABLE emails ADD COLUMN trashed_at INTEGER;",
  "ALTER TABLE emails ADD COLUMN updated_at INTEGER;",
  "ALTER TABLE emails ADD COLUMN status TEXT;",
  "ALTER TABLE emails ADD COLUMN provider_response TEXT;",
  "ALTER TABLE emails ADD COLUMN failure_reason TEXT;",
  "ALTER TABLE emails ADD COLUMN in_reply_to TEXT;",
  "ALTER TABLE emails ADD COLUMN references_header TEXT;",
  "ALTER TABLE emails ADD COLUMN thread_id TEXT;",
  "ALTER TABLE emails ADD COLUMN cc_addrs TEXT;",
  "ALTER TABLE emails ADD COLUMN bcc_addrs TEXT;",
  "ALTER TABLE emails ADD COLUMN reply_to TEXT;",
  "ALTER TABLE emails ADD COLUMN retry_count INTEGER DEFAULT 0;",
  "ALTER TABLE emails ADD COLUMN sent_via TEXT;",
  "ALTER TABLE emails ADD COLUMN previous_folder TEXT;"
];
for (const alter of emailColumns) {
  try {
    sqlite.exec(alter);
  } catch (e) {
    // Column already exists
  }
}

const userColumns = [
  "ALTER TABLE users ADD COLUMN reset_token TEXT;",
  "ALTER TABLE users ADD COLUMN reset_expires INTEGER;",
  "ALTER TABLE users ADD COLUMN subscription_status TEXT DEFAULT 'free';",
  "ALTER TABLE users ADD COLUMN subscription_started_at INTEGER;",
  "ALTER TABLE users ADD COLUMN subscription_expires_at INTEGER;",
  "ALTER TABLE users ADD COLUMN next_renewal_at INTEGER;",
  "ALTER TABLE users ADD COLUMN billing_cycle TEXT DEFAULT 'one_time_monthly';",
  "ALTER TABLE users ADD COLUMN last_payment_reference TEXT;",
  "ALTER TABLE users ADD COLUMN last_payment_amount INTEGER;",
  "ALTER TABLE users ADD COLUMN last_payment_date INTEGER;"
];
for (const alter of userColumns) {
  try {
    sqlite.exec(alter);
  } catch (e) {
    // Column already exists
  }
}

try {
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_emails_msg_id ON emails(message_id);");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_emails_resend_id ON emails(resend_message_id);");
  sqlite.exec("CREATE INDEX IF NOT EXISTS idx_emails_thread_id ON emails(thread_id);");
} catch (e) {
  // Safe ignore
}

// Seed or migrate from existing tonygists_db.json if available and users table is empty
export function seedInitialDataIfNeeded() {
  const countRow = sqlite.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };
  if (countRow && countRow.count > 0) {
    return; // Already initialized
  }

  console.log("[SQLITE DATABASE] Seeding database with initial users and records...");

  const jsonDbPath = path.join(process.cwd(), "tonygists_db.json");
  if (fs.existsSync(jsonDbPath)) {
    try {
      const raw = fs.readFileSync(jsonDbPath, "utf8");
      const data = JSON.parse(raw);

      // Seed users
      if (data.users && typeof data.users === "object") {
        const insertUser = sqlite.prepare(`
          INSERT OR REPLACE INTO users (
            id, email, password_hash, full_name, name, phone, mailbox_id,
            plan, storage_limit, storage_used, role, status, disabled,
            email_verified, last_login, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        for (const [id, u] of Object.entries(data.users) as [string, any][]) {
          const email = (u.email || id).toLowerCase();
          const isSuperAdmin = email === "tonygiststv@gmail.com" || email === "tonygiststv@tonygistsmail.name.ng";
          insertUser.run(
            u.id || email,
            email,
            u.passwordHash || u.password_hash || null,
            u.fullName || u.name || "User",
            u.name || u.fullName || "User",
            u.phone || "+2348030000001",
            u.mailboxId || (isSuperAdmin ? "tonygists@tonygists.name.ng" : `${email.split("@")[0]}@tonygistsmail.name.ng`),
            u.plan || (isSuperAdmin ? "Enterprise" : "free"),
            typeof u.storageLimit === "number" ? u.storageLimit : (isSuperAdmin ? 50 * 1024 * 1024 * 1024 : 4 * 1024 * 1024 * 1024),
            u.storageUsed || 0,
            u.role || (isSuperAdmin ? "super_admin" : "user"),
            u.status || "active",
            u.disabled ? 1 : 0,
            u.emailVerified !== false ? 1 : 0,
            u.lastLogin || Date.now(),
            u.createdAt || Date.now()
          );
        }
      }

      // Seed domains (support both data.domains and data.custom_domains)
      const domainEntries: Array<[string, any]> = [
        ...(data.domains && typeof data.domains === "object" ? Object.entries(data.domains) : []),
        ...(data.custom_domains && typeof data.custom_domains === "object" ? Object.entries(data.custom_domains) : [])
      ];
      if (domainEntries.length > 0) {
        const insertDomain = sqlite.prepare(`
          INSERT OR REPLACE INTO domains (id, verified, mx_configured, spf_configured, dkim_configured, dmarc_configured, created_at, provider)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const [id, d] of domainEntries) {
          insertDomain.run(
            d.id || id,
            d.verified ? 1 : 0,
            d.mxConfigured ? 1 : 0,
            d.spfConfigured ? 1 : 0,
            d.dkimConfigured ? 1 : 0,
            d.dmarcConfigured ? 1 : 0,
            d.createdAt || Date.now(),
            d.provider || "resend"
          );
        }
      }

      // Seed mailboxes
      if (data.mailboxes && typeof data.mailboxes === "object") {
        const insertMb = sqlite.prepare(`
          INSERT OR REPLACE INTO mailboxes (id, name, domain, avatar_color, created_at, owner_id, signature, auto_reply, filters, smtp_settings, imap_settings)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const [id, m] of Object.entries(data.mailboxes) as [string, any][]) {
          insertMb.run(
            m.id || id,
            m.name || "Mailbox",
            m.domain || "tonygists.name.ng",
            m.avatarColor || "#007eff",
            m.createdAt || Date.now(),
            m.ownerId || m.id,
            m.signature ?? null,
            m.autoReply ? JSON.stringify(m.autoReply) : null,
            m.filters ? JSON.stringify(m.filters) : null,
            m.smtpSettings ? JSON.stringify(m.smtpSettings) : null,
            m.imapSettings ? JSON.stringify(m.imapSettings) : null
          );
        }
      }

      // Seed emails preserving all rich metadata fields
      const toStrOrNull = (val: any): string | null => {
        if (val === undefined || val === null) return null;
        if (Array.isArray(val)) return val.map((v) => String(v ?? "")).filter(Boolean).join(", ");
        if (typeof val === "object") return JSON.stringify(val);
        return String(val);
      };
      if (data.emails && typeof data.emails === "object") {
        const insertEmail = sqlite.prepare(`
          INSERT OR REPLACE INTO emails (
            id, from_addr, from_name, to_addr, subject, body, timestamp,
            read, starred, flagged, folder, previous_folder, labels,
            owner_id, mailbox_id, attachments, raw_headers, message_id,
            resend_message_id, deleted, trashed_at, updated_at, status,
            in_reply_to, references_header, thread_id, cc_addrs, bcc_addrs,
            reply_to, sent_via
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        sqlite.exec("BEGIN IMMEDIATE;");
        try {
          for (const [id, em] of Object.entries(data.emails) as [string, any][]) {
            const emId = String(em?.id || id || "").trim();
            if (!emId) continue;
            insertEmail.run(
              emId,
              toStrOrNull(em?.from) || "system@tonygistsmail.name.ng",
              toStrOrNull(em?.fromName) || "",
              toStrOrNull(em?.to) || "",
              toStrOrNull(em?.subject) || "",
              toStrOrNull(em?.body) || "",
              Number(em?.timestamp) || Date.now(),
              em?.read || em?.isRead ? 1 : 0,
              em?.starred ? 1 : 0,
              em?.flagged ? 1 : 0,
              String(em?.folder || "inbox").trim().toLowerCase(),
              em?.previousFolder ? String(em.previousFolder) : null,
              JSON.stringify(Array.isArray(em?.labels) ? em.labels : []),
              toStrOrNull(em?.ownerId || em?.mailboxId) || "",
              toStrOrNull(em?.mailboxId || em?.ownerId) || "",
              JSON.stringify(Array.isArray(em?.attachments) ? em.attachments : []),
              toStrOrNull(em?.rawHeaders),
              toStrOrNull(em?.messageId),
              toStrOrNull(em?.resendMessageId),
              em?.deleted ? 1 : 0,
              em?.trashedAt ? Number(em.trashedAt) : null,
              em?.updatedAt ? Number(em.updatedAt) : Number(em?.timestamp) || Date.now(),
              toStrOrNull(em?.status),
              toStrOrNull(em?.inReplyTo),
              Array.isArray(em?.references) ? JSON.stringify(em.references) : toStrOrNull(em?.references),
              toStrOrNull(em?.threadId),
              Array.isArray(em?.cc) ? JSON.stringify(em.cc) : toStrOrNull(em?.cc),
              Array.isArray(em?.bcc) ? JSON.stringify(em.bcc) : toStrOrNull(em?.bcc),
              toStrOrNull(em?.replyTo),
              toStrOrNull(em?.sentVia)
            );
          }
          sqlite.exec("COMMIT;");
        } catch (emailSeedErr) {
          try {
            sqlite.exec("ROLLBACK;");
          } catch {}
          throw emailSeedErr;
        }
      }

      // Seed delivery logs if present
      if (data.delivery_logs && typeof data.delivery_logs === "object") {
        const insertLog = sqlite.prepare(`
          INSERT OR IGNORE INTO delivery_logs (
            id, message_id, resend_message_id, direction, provider, sender,
            recipient, subject, status, submission_time, last_event_time,
            provider_response, failure_reason, error_code, retry_count,
            next_retry_at, saved_to_inbox, r2_references, payload_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        const entries = Array.isArray(data.delivery_logs)
          ? data.delivery_logs.map((item: any, idx: number) => [item?.id || `log_${idx}`, item])
          : Object.entries(data.delivery_logs);
        for (const [id, log] of entries as Array<[string, any]>) {
          if (!log || typeof log !== "object") continue;
          insertLog.run(
            String(log.id || id),
            toStrOrNull(log.messageId || log.message_id),
            toStrOrNull(log.resendMessageId || log.resend_message_id),
            toStrOrNull(log.direction) || "outbound",
            toStrOrNull(log.provider),
            toStrOrNull(log.sender || log.from),
            toStrOrNull(log.recipient || log.to),
            toStrOrNull(log.subject),
            toStrOrNull(log.status) || "queued",
            Number(log.submissionTime || log.submission_time || log.timestamp) || Date.now(),
            Number(log.lastEventTime || log.last_event_time || log.updatedAt) || Date.now(),
            toStrOrNull(log.providerResponse || log.provider_response),
            toStrOrNull(log.failureReason || log.failure_reason),
            toStrOrNull(log.errorCode || log.error_code),
            Number(log.retryCount || log.retry_count) || 0,
            log.nextRetryAt ? Number(log.nextRetryAt) : null,
            log.savedToInbox ? 1 : 0,
            toStrOrNull(log.r2References || log.r2_references),
            typeof log.payload === "string" ? log.payload : log.payload ? JSON.stringify(log.payload) : null,
            Number(log.updatedAt || log.updated_at || log.timestamp) || Date.now()
          );
        }
      }

      console.log("[SQLITE DATABASE] Seeded successfully from existing database records.");
      return;
    } catch (err) {
      console.warn("[SQLITE DATABASE] Error migrating JSON records, will apply standard defaults:", err);
    }
  }

  // Ensure all standard default user accounts exist
  const insertUser = sqlite.prepare(`
    INSERT OR REPLACE INTO users (
      id, email, password_hash, full_name, name, phone, mailbox_id,
      plan, storage_limit, storage_used, role, status, disabled,
      email_verified, last_login, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const defaultUsers = [
    { email: "tonygiststv@gmail.com", name: "Tony Gists", role: "super_admin", plan: "Enterprise", mb: "tonygists@tonygists.name.ng" },
    { email: "tonygists@gmail.com", name: "Tony Gists", role: "super_admin", plan: "Enterprise", mb: "tonygists@tonygistsmail.name.ng" },
    { email: "tonygists2@gmail.com", name: "TONY", role: "super_admin", plan: "Enterprise", mb: "tony@tonygists.name.ng" },
    { email: "adedapoabdazeez@gmail.com", name: "Adedapo Abd Azeez", role: "user", plan: "Free", mb: "adedapoabdazeez@tonygistsmail.name.ng" },
    { email: "edemjoy497@gmail.com", name: "Joy Edem", role: "user", plan: "Free", mb: "edemjoy497@tonygistsmail.name.ng" },
    { email: "keithkabayo1@gmail.com", name: "purity", role: "user", plan: "Free", mb: "purity@tonygistsmail.name.ng" },
    { email: "tonygiststv@tonygistsmail.name.ng", name: "Tony GISTS Tv", role: "user", plan: "Free", mb: "tonygiststv@tonygistsmail.name.ng" }
  ];

  for (const u of defaultUsers) {
    insertUser.run(
      u.email,
      u.email,
      null,
      u.name,
      u.name,
      u.email === "tonygiststv@gmail.com" ? "+2348030000001" : "",
      u.mb,
      u.plan,
      u.role === "super_admin" ? 50 * 1024 * 1024 * 1024 : 4 * 1024 * 1024 * 1024,
      0,
      u.role,
      "active",
      0,
      1,
      Date.now(),
      Date.now()
    );
  }

  // Default domains
  const insertDomain = sqlite.prepare(`
    INSERT OR REPLACE INTO domains (id, verified, mx_configured, spf_configured, dkim_configured, dmarc_configured, created_at, provider)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertDomain.run("tonygists.name.ng", 1, 1, 1, 1, 1, Date.now(), "resend");
  insertDomain.run("tonygistsmail.name.ng", 1, 1, 1, 1, 1, Date.now(), "resend");

  // Default mailboxes
  const insertMb = sqlite.prepare(`
    INSERT OR REPLACE INTO mailboxes (id, name, domain, avatar_color, created_at, owner_id)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertMb.run("tonygists@tonygists.name.ng", "Tony Gists", "tonygists.name.ng", "#007eff", Date.now(), "tonygists@tonygists.name.ng");
  insertMb.run("tonygists@tonygistsmail.name.ng", "Tony Gists", "tonygistsmail.name.ng", "#007eff", Date.now(), "tonygists@tonygistsmail.name.ng");

  console.log("[SQLITE DATABASE] Standard baseline records created.");
}

// Automatically seed on import
seedInitialDataIfNeeded();

export function initDatabase() {
  return sqlite;
}
