import { sqlite } from "./database.js";
import { executeSetDoc, executeDeleteDoc } from "../../src/lib/localDbEngine.js";

export function getMailboxById(id: string) {
  const row = sqlite.prepare("SELECT * FROM mailboxes WHERE id = ?").get(id) as any;
  if (!row) return null;
  return {
    ...row,
    createdAt: row.created_at,
    ownerId: row.owner_id,
    avatarColor: row.avatar_color,
    autoReply: row.auto_reply ? JSON.parse(row.auto_reply) : undefined,
    filters: row.filters ? JSON.parse(row.filters) : undefined,
    smtpSettings: row.smtp_settings ? JSON.parse(row.smtp_settings) : undefined,
    imapSettings: row.imap_settings ? JSON.parse(row.imap_settings) : undefined
  };
}

export function getMailboxesByOwner(ownerId: string) {
  const rows = sqlite.prepare("SELECT * FROM mailboxes WHERE owner_id = ? OR id = ?").all(ownerId, ownerId) as any[];
  return rows.map(row => ({
    ...row,
    createdAt: row.created_at,
    ownerId: row.owner_id,
    avatarColor: row.avatar_color,
    autoReply: row.auto_reply ? JSON.parse(row.auto_reply) : undefined,
    filters: row.filters ? JSON.parse(row.filters) : undefined,
    smtpSettings: row.smtp_settings ? JSON.parse(row.smtp_settings) : undefined,
    imapSettings: row.imap_settings ? JSON.parse(row.imap_settings) : undefined
  }));
}

export function getAllMailboxes() {
  const rows = sqlite.prepare("SELECT * FROM mailboxes ORDER BY created_at ASC").all() as any[];
  return rows.map(row => ({
    ...row,
    createdAt: row.created_at,
    ownerId: row.owner_id,
    avatarColor: row.avatar_color,
    autoReply: row.auto_reply ? JSON.parse(row.auto_reply) : undefined,
    filters: row.filters ? JSON.parse(row.filters) : undefined,
    smtpSettings: row.smtp_settings ? JSON.parse(row.smtp_settings) : undefined,
    imapSettings: row.imap_settings ? JSON.parse(row.imap_settings) : undefined
  }));
}

export function saveMailbox(mailbox: any) {
  const insert = sqlite.prepare(`
    INSERT OR REPLACE INTO mailboxes (
      id, name, domain, avatar_color, created_at, owner_id,
      signature, auto_reply, filters, smtp_settings, imap_settings
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insert.run(
    mailbox.id,
    mailbox.name || "Mailbox",
    mailbox.domain || mailbox.id.split("@")[1] || "tonygistsmail.name.ng",
    mailbox.avatarColor || "#007eff",
    mailbox.createdAt || Date.now(),
    mailbox.ownerId || mailbox.id,
    mailbox.signature || "",
    mailbox.autoReply ? JSON.stringify(mailbox.autoReply) : null,
    mailbox.filters ? JSON.stringify(mailbox.filters) : null,
    mailbox.smtpSettings ? JSON.stringify(mailbox.smtpSettings) : null,
    mailbox.imapSettings ? JSON.stringify(mailbox.imapSettings) : null
  );

  // Synchronize with localDbEngine
  try {
    executeSetDoc("mailboxes", mailbox.id, {
      id: mailbox.id,
      name: mailbox.name || mailbox.id.split("@")[0],
      domain: mailbox.domain || (mailbox.id.includes("@") ? mailbox.id.split("@")[1] : "tonygistsmail.name.ng"),
      avatarColor: mailbox.avatarColor || "#007eff",
      createdAt: mailbox.createdAt || Date.now(),
      ownerId: mailbox.ownerId || mailbox.id,
      ...(mailbox.signature !== undefined ? { signature: mailbox.signature } : {}),
      ...(mailbox.autoReply !== undefined ? { autoReply: mailbox.autoReply } : {}),
      ...(mailbox.filters !== undefined ? { filters: mailbox.filters } : {}),
      ...(mailbox.smtpSettings !== undefined ? { smtpSettings: mailbox.smtpSettings } : {}),
      ...(mailbox.imapSettings !== undefined ? { imapSettings: mailbox.imapSettings } : {})
    }, { merge: true });
  } catch (syncErr) {
    console.warn("[MAILBOX SYNC] Error triggering localDbEngine mailbox set:", syncErr);
  }

  return getMailboxById(mailbox.id);
}

export function deleteMailbox(id: string): boolean {
  sqlite.prepare("DELETE FROM mailboxes WHERE id = ?").run(id);

  // Synchronize deletion with localDbEngine
  try {
    executeDeleteDoc("mailboxes", id);
  } catch (syncErr) {
    console.warn("[MAILBOX SYNC] Error triggering localDbEngine mailbox delete:", syncErr);
  }

  return true;
}

export function getFolders(mailboxId?: string) {
  let query = "SELECT * FROM folders";
  const params: any[] = [];
  if (mailboxId) {
    query += " WHERE mailbox_id = ? OR owner_id = ?";
    params.push(mailboxId, mailboxId);
  }
  const rows = sqlite.prepare(query).all(...params) as any[];
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    mailboxId: r.mailbox_id,
    ownerId: r.owner_id,
    color: r.color,
    createdAt: r.created_at
  }));
}

export function saveFolder(folder: any) {
  const insert = sqlite.prepare(`
    INSERT OR REPLACE INTO folders (id, name, mailbox_id, owner_id, color, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insert.run(
    folder.id,
    folder.name,
    folder.mailboxId || folder.ownerId || "",
    folder.ownerId || folder.mailboxId || "",
    folder.color || "",
    folder.createdAt || Date.now()
  );
}

export function deleteFolder(id: string): boolean {
  sqlite.prepare("DELETE FROM folders WHERE id = ?").run(id);
  return true;
}

export function getLabels(ownerId?: string) {
  let query = "SELECT * FROM labels";
  const params: any[] = [];
  if (ownerId) {
    query += " WHERE owner_id = ?";
    params.push(ownerId);
  }
  const rows = sqlite.prepare(query).all(...params) as any[];
  return rows.map(r => ({
    id: r.id,
    name: r.name,
    color: r.color,
    ownerId: r.owner_id
  }));
}

export function saveLabel(label: any) {
  sqlite.prepare(`
    INSERT OR REPLACE INTO labels (id, name, color, owner_id)
    VALUES (?, ?, ?, ?)
  `).run(label.id, label.name, label.color || "#3b82f6", label.ownerId || "");
}

export function deleteLabel(id: string): boolean {
  sqlite.prepare("DELETE FROM labels WHERE id = ?").run(id);
  return true;
}
