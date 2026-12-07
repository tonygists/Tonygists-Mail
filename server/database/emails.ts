import { sqlite } from "./database.js";

export interface DbEmail {
  id: string;
  from_addr: string;
  from_name: string;
  to_addr: string;
  subject: string;
  body: string;
  timestamp: number;
  read: number;
  starred: number;
  flagged: number;
  folder: string;
  labels?: string;
  owner_id?: string;
  mailbox_id?: string;
  attachments?: string;
  raw_headers?: string;
  message_id?: string;
  resend_message_id?: string;
  deleted?: number;
  trashed_at?: number;
  updated_at?: number;
}

export function formatEmail(row: DbEmail | undefined) {
  if (!row) return null;
  let parsedLabels: string[] = [];
  try {
    if (row.labels) parsedLabels = JSON.parse(row.labels);
  } catch (e) {}

  let parsedAttachments: any[] = [];
  try {
    if (row.attachments) parsedAttachments = JSON.parse(row.attachments);
  } catch (e) {}

  return {
    id: row.id,
    from: row.from_addr,
    fromName: row.from_name,
    to: row.to_addr,
    subject: row.subject,
    body: row.body,
    timestamp: row.timestamp,
    read: row.read === 1,
    starred: row.starred === 1,
    flagged: row.flagged === 1,
    folder: row.folder || "inbox",
    labels: parsedLabels,
    ownerId: row.owner_id || row.mailbox_id,
    mailboxId: row.mailbox_id || row.owner_id,
    attachments: parsedAttachments,
    messageId: row.message_id || "",
    resendMessageId: row.resend_message_id || "",
    deleted: row.deleted === 1,
    trashedAt: row.trashed_at || null,
    updatedAt: row.updated_at || null
  };
}

export function saveEmail(email: any): any {
  const id = email.id || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  const now = email.timestamp || Date.now();

  const insert = sqlite.prepare(`
    INSERT OR REPLACE INTO emails (
      id, from_addr, from_name, to_addr, subject, body, timestamp,
      read, starred, flagged, folder, labels, owner_id, mailbox_id,
      attachments, raw_headers, message_id, resend_message_id,
      deleted, trashed_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    id,
    email.from || email.from_addr || "unknown",
    email.fromName || email.from_name || "",
    email.to || email.to_addr || "",
    email.subject || "(No Subject)",
    email.body || "",
    now,
    email.read ? 1 : 0,
    email.starred ? 1 : 0,
    email.flagged ? 1 : 0,
    email.folder || "inbox",
    JSON.stringify(email.labels || []),
    email.ownerId || email.mailboxId || "",
    email.mailboxId || email.ownerId || "",
    JSON.stringify(email.attachments || []),
    email.raw_headers || "",
    email.messageId || email.message_id || "",
    email.resendMessageId || email.resend_message_id || "",
    email.deleted ? 1 : 0,
    email.trashedAt || email.trashed_at || null,
    email.updatedAt || Date.now()
  );

  return getEmailById(id);
}

export function getEmailById(id: string) {
  const row = sqlite.prepare("SELECT * FROM emails WHERE id = ? OR message_id = ? OR resend_message_id = ?").get(id, id, id) as unknown as DbEmail | undefined;
  return formatEmail(row);
}

export function getEmailsByFolder(folder: string, mailboxId?: string, limit: number = 50, offset: number = 0) {
  if (!mailboxId || !mailboxId.trim()) {
    return [];
  }
  const cleanFolder = folder.trim().toLowerCase();
  const cleanMb = mailboxId.trim().toLowerCase();
  const isTrash = cleanFolder === "trash";

  // Use a precise query targeting mailbox/owner directly
  let query = "SELECT * FROM emails WHERE (LOWER(mailbox_id) = ? OR LOWER(owner_id) = ?)";
  const params: any[] = [cleanMb, cleanMb];

  if (isTrash) {
    query += " AND (folder = 'trash' OR deleted = 1 OR trashed_at IS NOT NULL)";
  } else if (cleanFolder === "starred") {
    query += " AND starred = 1 AND folder != 'trash' AND deleted = 0 AND trashed_at IS NULL";
  } else if (cleanFolder === "flagged") {
    query += " AND flagged = 1 AND folder != 'trash' AND deleted = 0 AND trashed_at IS NULL";
  } else {
    query += " AND folder = ? AND deleted = 0 AND trashed_at IS NULL";
    params.push(cleanFolder);
  }

  query += " ORDER BY timestamp DESC LIMIT ? OFFSET ?";
  params.push(limit, offset);

  return sqlite.prepare(query).all(...params).map(row => formatEmail(row as unknown as DbEmail)).filter(Boolean);
}

export function getAllEmailsForMailboxAliases(mailboxIds: string[]) {
  const cleanList = Array.from(new Set(mailboxIds.map(m => String(m || "").trim().toLowerCase()).filter(Boolean)));
  if (cleanList.length === 0) return [];
  const placeholders = cleanList.map(() => "?").join(", ");
  const query = `SELECT * FROM emails WHERE (LOWER(mailbox_id) IN (${placeholders}) OR LOWER(owner_id) IN (${placeholders})) ORDER BY timestamp DESC`;
  return sqlite.prepare(query).all(...cleanList, ...cleanList).map(row => formatEmail(row as unknown as DbEmail)).filter(Boolean);
}

export function updateEmailFolder(id: string, folder: string, isDeleted: boolean = false, trashedAt?: number | null) {
  const cleanFolder = folder.trim().toLowerCase();
  const delVal = isDeleted || cleanFolder === "trash" ? 1 : 0;
  const trashTime = delVal === 1 ? (trashedAt || Date.now()) : null;
  const now = Date.now();

  sqlite.prepare(`
    UPDATE emails 
    SET folder = ?, deleted = ?, trashed_at = ?, updated_at = ?
    WHERE id = ? OR message_id = ? OR resend_message_id = ?
  `).run(cleanFolder, delVal, trashTime, now, id, id, id);

  return getEmailById(id);
}

export function updateEmail(id: string, updates: any) {
  const fields: string[] = [];
  const values: any[] = [];

  const map: Record<string, string> = {
    read: "read",
    starred: "starred",
    flagged: "flagged",
    folder: "folder",
    subject: "subject",
    body: "body",
    deleted: "deleted",
    trashedAt: "trashed_at",
    trashed_at: "trashed_at",
    updatedAt: "updated_at",
    updated_at: "updated_at"
  };

  for (const [k, v] of Object.entries(updates)) {
    const col = map[k];
    if (col && v !== undefined) {
      fields.push(`${col} = ?`);
      if (col === "read" || col === "starred" || col === "flagged" || col === "deleted") {
        values.push(v ? 1 : 0);
      } else {
        values.push(v);
      }
    }
  }

  if (updates.labels !== undefined) {
    fields.push("labels = ?");
    values.push(JSON.stringify(updates.labels));
  }

  if (fields.length === 0) return getEmailById(id);

  if (updates.updatedAt === undefined && updates.updated_at === undefined) {
    fields.push("updated_at = ?");
    values.push(Date.now());
  }

  values.push(id, id, id);
  sqlite.prepare(`UPDATE emails SET ${fields.join(", ")} WHERE id = ? OR message_id = ? OR resend_message_id = ?`).run(...values);
  return getEmailById(id);
}

export function deleteEmail(id: string): boolean {
  sqlite.prepare("DELETE FROM emails WHERE id = ? OR message_id = ? OR resend_message_id = ?").run(id, id, id);
  return true;
}

// --- Tombstone operations in SQLite ---
export function markEmailDeletedSqlite(tombstone: {
  id: string;
  messageId?: string;
  resendMessageId?: string;
  resendEmailId?: string;
  mailboxId?: string;
  ownerId?: string;
  subject?: string;
  deletedAt?: number;
}) {
  const insert = sqlite.prepare(`
    INSERT OR REPLACE INTO deleted_emails (
      id, message_id, resend_message_id, resend_email_id, mailbox_id, owner_id, subject, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insert.run(
    tombstone.id,
    tombstone.messageId || "",
    tombstone.resendMessageId || "",
    tombstone.resendEmailId || "",
    tombstone.mailboxId || "",
    tombstone.ownerId || "",
    tombstone.subject || "",
    tombstone.deletedAt || Date.now()
  );
  return true;
}

export function isEmailDeletedSqlite(idOrMsgId: string, mailboxId?: string): boolean {
  if (!idOrMsgId) return false;
  const needle = idOrMsgId.trim().toLowerCase();

  let query = `
    SELECT 1 FROM deleted_emails 
    WHERE LOWER(id) = ? 
       OR LOWER(message_id) = ? 
       OR LOWER(resend_message_id) = ? 
       OR LOWER(resend_email_id) = ?
  `;
  const params: any[] = [needle, needle, needle, needle];

  if (mailboxId) {
    query += " AND (mailbox_id IS NULL OR mailbox_id = '' OR LOWER(mailbox_id) = ?)";
    params.push(mailboxId.trim().toLowerCase());
  }

  const row = sqlite.prepare(query).get(...params);
  return !!row;
}

export function unmarkEmailDeletedSqlite(idOrMsgId: string): boolean {
  if (!idOrMsgId) return false;
  const needle = idOrMsgId.trim().toLowerCase();
  sqlite.prepare(`
    DELETE FROM deleted_emails 
    WHERE LOWER(id) = ? 
       OR LOWER(message_id) = ? 
       OR LOWER(resend_message_id) = ? 
       OR LOWER(resend_email_id) = ?
  `).run(needle, needle, needle, needle);
  return true;
}

export function countEmails(folder?: string, mailboxId?: string): number {
  if (!mailboxId || !mailboxId.trim()) return 0;
  const cleanMb = mailboxId.trim().toLowerCase();
  let query = "SELECT COUNT(*) as count FROM emails WHERE (LOWER(owner_id) = ? OR LOWER(mailbox_id) = ?)";
  const params: any[] = [cleanMb, cleanMb];
  if (folder) {
    if (folder.trim().toLowerCase() === "trash") {
      query += " AND (folder = 'trash' OR deleted = 1 OR trashed_at IS NOT NULL)";
    } else {
      query += " AND folder = ? AND deleted = 0 AND trashed_at IS NULL";
      params.push(folder.trim().toLowerCase());
    }
  } else {
    query += " AND deleted = 0 AND trashed_at IS NULL";
  }
  const row = sqlite.prepare(query).get(...params) as { count: number };
  return row?.count || 0;
}

export function getTrashEmails(mailboxId?: string): DbEmail[] {
  if (!mailboxId || !mailboxId.trim()) return [];
  const cleanMb = mailboxId.trim().toLowerCase();
  const query = "SELECT * FROM emails WHERE (LOWER(owner_id) = ? OR LOWER(mailbox_id) = ?) AND (folder = 'trash' OR deleted = 1 OR trashed_at IS NOT NULL) ORDER BY timestamp DESC";
  return sqlite.prepare(query).all(cleanMb, cleanMb) as unknown as DbEmail[];
}

export function emptyTrashEmails(mailboxId?: string): { count: number; deletedIds: string[] } {
  const rows = getTrashEmails(mailboxId);
  const deletedIds: string[] = [];
  for (const row of rows) {
    deletedIds.push(row.id);
    markEmailDeletedSqlite({
      id: row.id,
      messageId: row.message_id || "",
      resendMessageId: row.resend_message_id || "",
      mailboxId: row.mailbox_id || row.owner_id || mailboxId || "",
      ownerId: row.owner_id || mailboxId || "",
      subject: row.subject || "Empty Trash",
      deletedAt: Date.now()
    });
    deleteEmail(row.id);
  }
  return { count: deletedIds.length, deletedIds };
}
