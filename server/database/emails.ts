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
  status?: string;
  provider_response?: string;
  failure_reason?: string;
  in_reply_to?: string;
  references_header?: string;
  thread_id?: string;
  cc_addrs?: string;
  bcc_addrs?: string;
  reply_to?: string;
  retry_count?: number;
  sent_via?: string;
  previous_folder?: string;
}

export function formatEmail(row: DbEmail | undefined) {
  if (!row) return null;
  let parsedLabels: string[] = [];
  try {
    if (row.labels) parsedLabels = JSON.parse(row.labels);
  } catch (e) {}

  let parsedAttachments: any[] = [];
  try {
    if (row.attachments) {
      const raw = JSON.parse(row.attachments);
      if (Array.isArray(raw)) {
        parsedAttachments = raw.map((att: any) => {
          if (!att) return att;
          const key = att.r2Key || att.key || att.r2_key;
          if (!att.url && key) {
            return {
              ...att,
              r2Key: key,
              url: `/api/r2/download?key=${encodeURIComponent(key)}`
            };
          }
          return att;
        });
      }
    }
  } catch (e) {}

  let parsedReferences: string[] | undefined = undefined;
  if (row.references_header) {
    try {
      const parsed = JSON.parse(row.references_header);
      parsedReferences = Array.isArray(parsed) ? parsed : [String(parsed)];
    } catch (e) {
      parsedReferences = row.references_header.split(/\s+/).filter(Boolean);
    }
  }

  let parsedCc: string[] | undefined = undefined;
  if (row.cc_addrs) {
    try {
      parsedCc = JSON.parse(row.cc_addrs);
    } catch (e) {}
  }

  let parsedBcc: string[] | undefined = undefined;
  if (row.bcc_addrs) {
    try {
      parsedBcc = JSON.parse(row.bcc_addrs);
    } catch (e) {}
  }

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
    updatedAt: row.updated_at || null,
    status: row.status || undefined,
    deliveryStatus: row.status || undefined,
    providerResponse: row.provider_response || undefined,
    failureReason: row.failure_reason || undefined,
    inReplyTo: row.in_reply_to || undefined,
    references: parsedReferences,
    threadId: row.thread_id || undefined,
    cc: parsedCc,
    bcc: parsedBcc,
    replyTo: row.reply_to || undefined,
    retryCount: row.retry_count || 0,
    sentVia: row.sent_via || undefined,
    previousFolder: row.previous_folder || undefined
  };
}

export function saveEmail(email: any): any {
  const id = email.id || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  const now = email.timestamp || Date.now();

  const refsVal = Array.isArray(email.references)
    ? JSON.stringify(email.references)
    : typeof email.references === "string"
      ? email.references
      : null;

  const ccVal = Array.isArray(email.cc) ? JSON.stringify(email.cc) : null;
  const bccVal = Array.isArray(email.bcc) ? JSON.stringify(email.bcc) : null;

  const insert = sqlite.prepare(`
    INSERT OR REPLACE INTO emails (
      id, from_addr, from_name, to_addr, subject, body, timestamp,
      read, starred, flagged, folder, previous_folder, labels, owner_id, mailbox_id,
      attachments, raw_headers, message_id, resend_message_id,
      deleted, trashed_at, updated_at, status, provider_response,
      failure_reason, in_reply_to, references_header, thread_id,
      cc_addrs, bcc_addrs, reply_to, retry_count, sent_via
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const toStrOrNull = (val: any): string | null => {
    if (val === undefined || val === null) return null;
    if (Array.isArray(val)) return val.map(v => String(v ?? "")).filter(Boolean).join(", ");
    if (typeof val === "object") return JSON.stringify(val);
    return String(val);
  };

  const fromStr = toStrOrNull(email.from ?? email.from_addr) || "unknown";
  const fromNameStr = toStrOrNull(email.fromName ?? email.from_name) || "";
  const toStr = toStrOrNull(email.to ?? email.to_addr) || "";
  const subjectStr = toStrOrNull(email.subject) || "(No Subject)";
  const bodyStr = toStrOrNull(email.body) || "";

  insert.run(
    String(id),
    fromStr,
    fromNameStr,
    toStr,
    subjectStr,
    bodyStr,
    Number(now) || Date.now(),
    email.read ? 1 : 0,
    email.starred ? 1 : 0,
    email.flagged ? 1 : 0,
    toStrOrNull(email.folder) || "inbox",
    toStrOrNull(email.previousFolder ?? email.previous_folder),
    JSON.stringify(Array.isArray(email.labels) ? email.labels : []),
    toStrOrNull(email.ownerId ?? email.mailboxId) || "",
    toStrOrNull(email.mailboxId ?? email.ownerId) || "",
    JSON.stringify(Array.isArray(email.attachments) ? email.attachments : []),
    toStrOrNull(email.raw_headers) || "",
    toStrOrNull(email.messageId ?? email.message_id) || "",
    toStrOrNull(email.resendMessageId ?? email.resend_message_id) || "",
    email.deleted ? 1 : 0,
    email.trashedAt || email.trashed_at ? Number(email.trashedAt || email.trashed_at) : null,
    Number(email.updatedAt) || Date.now(),
    toStrOrNull(email.status ?? email.deliveryStatus),
    toStrOrNull(email.providerResponse),
    toStrOrNull(email.failureReason),
    toStrOrNull(email.inReplyTo),
    refsVal,
    toStrOrNull(email.threadId),
    ccVal,
    bccVal,
    toStrOrNull(email.replyTo),
    Number(email.retryCount || 0),
    toStrOrNull(email.sentVia)
  );

  return getEmailById(id);
}

export function getEmailById(id: string, mailboxId?: string) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  const cleanMb = String(mailboxId || "").trim().toLowerCase();

  if (cleanMb) {
    const exactRow = sqlite.prepare(
      "SELECT * FROM emails WHERE id = ? AND (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?)) LIMIT 1"
    ).get(cleanId, cleanMb, cleanMb) as unknown as DbEmail | undefined;
    if (exactRow) return formatEmail(exactRow);

    const scopedFallback = sqlite.prepare(
      "SELECT * FROM emails WHERE ((message_id != '' AND message_id = ?) OR (resend_message_id != '' AND resend_message_id = ?)) AND (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?)) LIMIT 1"
    ).get(cleanId, cleanId, cleanMb, cleanMb) as unknown as DbEmail | undefined;
    return formatEmail(scopedFallback);
  }

  const exactRow = sqlite.prepare("SELECT * FROM emails WHERE id = ? LIMIT 1").get(cleanId) as unknown as DbEmail | undefined;
  if (exactRow) return formatEmail(exactRow);

  const row = sqlite.prepare("SELECT * FROM emails WHERE (message_id != '' AND message_id = ?) OR (resend_message_id != '' AND resend_message_id = ?) LIMIT 1").get(cleanId, cleanId) as unknown as DbEmail | undefined;
  return formatEmail(row);
}

export function getSqliteEmailStatesMap(): Map<string, {
  id: string;
  read: boolean;
  starred: boolean;
  flagged: boolean;
  folder: string;
  previousFolder?: string;
  labels: string[];
  deleted: boolean;
  trashedAt: number | null;
  updatedAt: number | null;
}> {
  const map = new Map();
  const rows = sqlite.prepare("SELECT id, read, starred, flagged, folder, previous_folder, labels, deleted, trashed_at, updated_at FROM emails").all() as any[];
  for (const r of rows) {
    if (!r || !r.id) continue;
    let parsedLabels: string[] = [];
    try {
      if (r.labels) parsedLabels = JSON.parse(r.labels);
    } catch (e) {}
    map.set(String(r.id).trim().toLowerCase(), {
      id: r.id,
      read: r.read === 1,
      starred: r.starred === 1,
      flagged: r.flagged === 1,
      folder: r.folder || "inbox",
      previousFolder: r.previous_folder || undefined,
      labels: Array.isArray(parsedLabels) ? parsedLabels : [],
      deleted: r.deleted === 1,
      trashedAt: r.trashed_at || null,
      updatedAt: r.updated_at || null
    });
  }
  return map;
}

export interface FolderQueryOptions {
  filter?: "all" | "unread" | "starred" | "flagged";
  search?: string;
  sort?: "desc" | "asc";
}

export function getEmailsByFolder(
  folder: string,
  mailboxId?: string,
  limit: number = 50,
  offset: number = 0,
  options?: FolderQueryOptions
) {
  if (!mailboxId || !mailboxId.trim()) {
    return [];
  }
  const cleanFolder = folder.trim().toLowerCase();
  const cleanMb = mailboxId.trim().toLowerCase();
  const isTrash = cleanFolder === "trash";
  const filterType = (options?.filter || "all").trim().toLowerCase();
  const searchQuery = (options?.search || "").trim().toLowerCase();
  const sortDir = options?.sort === "asc" ? "ASC" : "DESC";

  let query = "SELECT * FROM emails WHERE (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?))";
  const params: any[] = [cleanMb, cleanMb];

  if (isTrash) {
    query += " AND (LOWER(TRIM(COALESCE(folder, 'inbox'))) = 'trash' OR deleted = 1 OR trashed_at IS NOT NULL)";
  } else if (cleanFolder === "starred") {
    query += " AND starred = 1 AND LOWER(TRIM(COALESCE(folder, 'inbox'))) != 'trash' AND (deleted IS NULL OR deleted = 0) AND trashed_at IS NULL";
  } else if (cleanFolder === "flagged") {
    query += " AND flagged = 1 AND LOWER(TRIM(COALESCE(folder, 'inbox'))) != 'trash' AND (deleted IS NULL OR deleted = 0) AND trashed_at IS NULL";
  } else if (cleanFolder === "all") {
    query += " AND LOWER(TRIM(COALESCE(folder, 'inbox'))) != 'trash' AND (deleted IS NULL OR deleted = 0) AND trashed_at IS NULL";
  } else {
    query += " AND LOWER(TRIM(COALESCE(folder, 'inbox'))) = ? AND (deleted IS NULL OR deleted = 0) AND trashed_at IS NULL";
    params.push(cleanFolder);
  }

  if (filterType === "unread") {
    query += " AND (read IS NULL OR read = 0)";
  } else if (filterType === "starred") {
    query += " AND starred = 1";
  } else if (filterType === "flagged") {
    query += " AND flagged = 1";
  }

  if (searchQuery) {
    const escaped = searchQuery.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
    const likePattern = `%${escaped}%`;
    query += " AND (LOWER(COALESCE(subject, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(from_addr, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(from_name, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(to_addr, '')) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(body, '')) LIKE ? ESCAPE '\\')";
    params.push(likePattern, likePattern, likePattern, likePattern, likePattern);
  }

  query += ` ORDER BY timestamp ${sortDir} LIMIT ? OFFSET ?`;
  params.push(limit, offset);

  return sqlite.prepare(query).all(...params).map(row => formatEmail(row as unknown as DbEmail)).filter(Boolean);
}

export function getUnreadInboxCount(mailboxId: string): number {
  if (!mailboxId || !mailboxId.trim()) return 0;
  const cleanMb = mailboxId.trim().toLowerCase();
  const row = sqlite.prepare(`
    SELECT COUNT(*) AS cnt
    FROM emails
    WHERE (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?))
      AND LOWER(TRIM(COALESCE(folder, 'inbox'))) = 'inbox'
      AND (deleted IS NULL OR deleted = 0)
      AND trashed_at IS NULL
      AND (read IS NULL OR read = 0)
  `).get(cleanMb, cleanMb) as { cnt?: number } | undefined;
  return Number(row?.cnt || 0);
}

export function updateEmailFolder(
  id: string,
  folder: string,
  isDeleted: boolean = false,
  trashedAt?: number | null,
  previousFolder?: string | null,
  mailboxId?: string
) {
  const cleanId = String(id || "").trim();
  const cleanMb = String(mailboxId || "").trim().toLowerCase();
  const cleanFolder = folder.trim().toLowerCase();
  const delVal = isDeleted || cleanFolder === "trash" ? 1 : 0;
  const trashTime = delVal === 1 ? (trashedAt || Date.now()) : null;
  const now = Date.now();

  const mbClause = cleanMb
    ? " AND (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?))"
    : "";
  const mbParams = cleanMb ? [cleanMb, cleanMb] : [];

  let changes = 0;
  if (previousFolder !== undefined) {
    const info = sqlite.prepare(`
      UPDATE emails 
      SET folder = ?, previous_folder = ?, deleted = ?, trashed_at = ?, updated_at = ?
      WHERE id = ?${mbClause}
    `).run(cleanFolder, previousFolder, delVal, trashTime, now, cleanId, ...mbParams);
    changes = Number(info.changes || 0);
    if (changes === 0 && cleanId) {
      sqlite.prepare(`
        UPDATE emails 
        SET folder = ?, previous_folder = ?, deleted = ?, trashed_at = ?, updated_at = ?
        WHERE ((message_id != '' AND message_id = ?) OR (resend_message_id != '' AND resend_message_id = ?))${mbClause}
      `).run(cleanFolder, previousFolder, delVal, trashTime, now, cleanId, cleanId, ...mbParams);
    }
  } else {
    const info = sqlite.prepare(`
      UPDATE emails 
      SET folder = ?, deleted = ?, trashed_at = ?, updated_at = ?
      WHERE id = ?${mbClause}
    `).run(cleanFolder, delVal, trashTime, now, cleanId, ...mbParams);
    changes = Number(info.changes || 0);
    if (changes === 0 && cleanId) {
      sqlite.prepare(`
        UPDATE emails 
        SET folder = ?, deleted = ?, trashed_at = ?, updated_at = ?
        WHERE ((message_id != '' AND message_id = ?) OR (resend_message_id != '' AND resend_message_id = ?))${mbClause}
      `).run(cleanFolder, delVal, trashTime, now, cleanId, cleanId, ...mbParams);
    }
  }

  return getEmailById(cleanId, cleanMb || undefined);
}

export function updateEmail(id: string, updates: any, mailboxId?: string) {
  const cleanId = String(id || "").trim();
  if (!cleanId) return null;
  const cleanMb = String(mailboxId || updates?.mailboxId || updates?.ownerId || "").trim().toLowerCase();

  const fields: string[] = [];
  const values: any[] = [];

  const map: Record<string, string> = {
    read: "read",
    starred: "starred",
    flagged: "flagged",
    folder: "folder",
    previousFolder: "previous_folder",
    previous_folder: "previous_folder",
    subject: "subject",
    body: "body",
    deleted: "deleted",
    trashedAt: "trashed_at",
    trashed_at: "trashed_at",
    updatedAt: "updated_at",
    updated_at: "updated_at",
    status: "status",
    deliveryStatus: "status",
    providerResponse: "provider_response",
    failureReason: "failure_reason",
    resendMessageId: "resend_message_id",
    messageId: "message_id",
    retryCount: "retry_count",
    sentVia: "sent_via"
  };

  for (const [k, v] of Object.entries(updates || {})) {
    const col = map[k];
    if (col && v !== undefined) {
      fields.push(`${col} = ?`);
      if (col === "read" || col === "starred" || col === "flagged" || col === "deleted") {
        const isTrue = v === true || v === 1 || v === "1" || v === "true";
        values.push(isTrue ? 1 : 0);
      } else {
        values.push(v);
      }
    }
  }

  if (updates?.labels !== undefined) {
    fields.push("labels = ?");
    values.push(JSON.stringify(updates.labels));
  }

  if (fields.length === 0) return getEmailById(cleanId, cleanMb || undefined);

  if (!fields.some(f => f.startsWith("updated_at"))) {
    fields.push("updated_at = ?");
    values.push(Date.now());
  }

  const mbClause = cleanMb
    ? " AND (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?))"
    : "";
  const mbParams = cleanMb ? [cleanMb, cleanMb] : [];

  const exactInfo = sqlite.prepare(`UPDATE emails SET ${fields.join(", ")} WHERE id = ?${mbClause}`).run(...values, cleanId, ...mbParams);
  if ((exactInfo.changes || 0) === 0) {
    sqlite.prepare(
      `UPDATE emails SET ${fields.join(", ")} WHERE ((message_id != '' AND message_id = ?) OR (resend_message_id != '' AND resend_message_id = ?))${mbClause}`
    ).run(...values, cleanId, cleanId, ...mbParams);
  }
  return getEmailById(cleanId, cleanMb || undefined);
}

export function updateEmailDeliveryStatusByMsgId(msgId: string, updates: {
  status?: string;
  providerResponse?: string;
  failureReason?: string;
  resendMessageId?: string;
  retryCount?: number;
}) {
  if (!msgId) return 0;
  const fields: string[] = [];
  const values: any[] = [];
  if (updates.status !== undefined) {
    fields.push("status = ?");
    values.push(updates.status);
  }
  if (updates.providerResponse !== undefined) {
    fields.push("provider_response = ?");
    values.push(updates.providerResponse);
  }
  if (updates.failureReason !== undefined) {
    fields.push("failure_reason = ?");
    values.push(updates.failureReason);
  }
  if (updates.resendMessageId !== undefined) {
    fields.push("resend_message_id = ?");
    values.push(updates.resendMessageId);
  }
  if (updates.retryCount !== undefined) {
    fields.push("retry_count = ?");
    values.push(updates.retryCount);
  }
  if (fields.length === 0) return 0;

  fields.push("updated_at = ?");
  values.push(Date.now());
  values.push(msgId, msgId, msgId);

  const info = sqlite.prepare(`
    UPDATE emails SET ${fields.join(", ")}
    WHERE id = ? OR message_id = ? OR resend_message_id = ?
  `).run(...values);
  return info.changes || 0;
}

export function deleteEmail(id: string): boolean {
  sqlite.prepare("DELETE FROM emails WHERE id = ? OR message_id = ? OR resend_message_id = ?").run(id, id, id);
  return true;
}

// --- Delivery Logs SQLite Operations ---
export function formatDeliveryLogRow(row: any) {
  if (!row) return null;
  let r2Refs: string[] = [];
  try {
    if (row.r2_references) r2Refs = JSON.parse(row.r2_references);
  } catch (e) {}

  let payload: any = null;
  try {
    if (row.payload_json) payload = JSON.parse(row.payload_json);
  } catch (e) {}

  return {
    id: row.id,
    messageId: row.message_id || "",
    resendMessageId: row.resend_message_id || "",
    direction: row.direction || "outbound",
    provider: row.provider || "resend",
    sender: row.sender || "",
    recipient: row.recipient || "",
    subject: row.subject || "",
    status: row.status || "queued",
    submissionTime: row.submission_time || 0,
    lastEventTime: row.last_event_time || row.submission_time || 0,
    providerResponse: row.provider_response || "",
    failureReason: row.failure_reason || "",
    errorCode: row.error_code || "",
    retryCount: Number(row.retry_count || 0),
    nextRetryAt: row.next_retry_at || null,
    savedToInbox: row.saved_to_inbox === 1,
    r2References: r2Refs,
    payload,
    updatedAt: row.updated_at || row.last_event_time || row.submission_time || 0
  };
}

export function upsertDeliveryLog(log: any) {
  const id = log.id || log.resendMessageId || log.messageId || `dlog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const existingRow = sqlite.prepare(
    "SELECT * FROM delivery_logs WHERE id = ? OR (resend_message_id != '' AND resend_message_id = ?) OR (message_id != '' AND message_id = ?) LIMIT 1"
  ).get(
    id,
    log.resendMessageId || "__none__",
    log.messageId || "__none__"
  ) as any;

  const targetId = existingRow?.id || id;
  const now = Date.now();
  const r2Str = log.r2References !== undefined
    ? JSON.stringify(log.r2References)
    : (existingRow?.r2_references || "[]");
  const payloadStr = log.payload !== undefined
    ? (log.payload ? JSON.stringify(log.payload) : null)
    : (log.payloadJson !== undefined ? log.payloadJson : (existingRow?.payload_json || null));

  sqlite.prepare(`
    INSERT OR REPLACE INTO delivery_logs (
      id, message_id, resend_message_id, direction, provider, sender, recipient,
      subject, status, submission_time, last_event_time, provider_response,
      failure_reason, error_code, retry_count, next_retry_at, saved_to_inbox,
      r2_references, payload_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    targetId,
    log.messageId ?? existingRow?.message_id ?? "",
    log.resendMessageId ?? existingRow?.resend_message_id ?? "",
    log.direction ?? existingRow?.direction ?? "outbound",
    log.provider ?? existingRow?.provider ?? "resend",
    log.sender ?? existingRow?.sender ?? "",
    log.recipient ?? existingRow?.recipient ?? "",
    log.subject ?? existingRow?.subject ?? "",
    log.status ?? existingRow?.status ?? "queued",
    log.submissionTime ?? existingRow?.submission_time ?? now,
    log.lastEventTime ?? now,
    log.providerResponse ?? existingRow?.provider_response ?? "",
    log.failureReason ?? existingRow?.failure_reason ?? "",
    log.errorCode ?? existingRow?.error_code ?? "",
    log.retryCount !== undefined ? log.retryCount : (existingRow?.retry_count ?? 0),
    log.nextRetryAt !== undefined ? log.nextRetryAt : (existingRow?.next_retry_at ?? null),
    log.savedToInbox !== undefined ? (log.savedToInbox ? 1 : 0) : (existingRow?.saved_to_inbox ?? 0),
    r2Str,
    payloadStr,
    now
  );

  return getDeliveryLogById(targetId);
}

export function getDeliveryLogById(id: string) {
  const row = sqlite.prepare(
    "SELECT * FROM delivery_logs WHERE id = ? OR resend_message_id = ? OR message_id = ? LIMIT 1"
  ).get(id, id, id) as any;
  return formatDeliveryLogRow(row);
}

export function getDeliveryLogs(limit: number = 250) {
  const rows = sqlite.prepare(
    "SELECT * FROM delivery_logs ORDER BY COALESCE(last_event_time, submission_time, 0) DESC LIMIT ?"
  ).all(limit) as any[];
  return rows.map(formatDeliveryLogRow).filter(Boolean);
}

export function getRetryableDeliveryLogs(now: number = Date.now(), maxRetries: number = 5) {
  const rows = sqlite.prepare(`
    SELECT * FROM delivery_logs
    WHERE direction = 'outbound'
      AND status IN ('failed', 'delayed', 'queued', 'pending')
      AND next_retry_at IS NOT NULL
      AND next_retry_at <= ?
      AND COALESCE(retry_count, 0) < ?
      AND payload_json IS NOT NULL
    ORDER BY next_retry_at ASC
    LIMIT 20
  `).all(now, maxRetries) as any[];
  return rows.map(formatDeliveryLogRow).filter(Boolean);
}

// --- Inbound Webhook Logs SQLite Operations ---
export function saveInboundWebhookLog(entry: {
  id?: string;
  status: string;
  sender?: string;
  recipient?: string;
  subject?: string;
  messageId?: string;
  resendMessageId?: string;
  errorMessage?: string;
  details?: string;
  timestamp?: number;
}) {
  const id = entry.id || `inlog-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ts = entry.timestamp || Date.now();
  sqlite.prepare(`
    INSERT OR REPLACE INTO inbound_webhook_logs (
      id, status, sender, recipient, subject, message_id, resend_message_id,
      error_message, details, timestamp
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    entry.status || "error",
    entry.sender || "",
    entry.recipient || "",
    entry.subject || "",
    entry.messageId || "",
    entry.resendMessageId || "",
    entry.errorMessage || "",
    entry.details || "",
    ts
  );
  return id;
}

export function getInboundWebhookLogs(limit: number = 150) {
  const rows = sqlite.prepare("SELECT * FROM inbound_webhook_logs ORDER BY timestamp DESC LIMIT ?").all(limit) as any[];
  return rows.map(r => ({
    id: r.id,
    status: r.status,
    sender: r.sender,
    recipient: r.recipient,
    subject: r.subject,
    messageId: r.message_id,
    resendMessageId: r.resend_message_id,
    error: r.error_message,
    errorMessage: r.error_message,
    details: r.details,
    timestamp: r.timestamp
  }));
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
    WHERE (LOWER(id) = ? 
       OR LOWER(message_id) = ? 
       OR LOWER(resend_message_id) = ? 
       OR LOWER(resend_email_id) = ?)
  `;
  const params: any[] = [needle, needle, needle, needle];

  if (mailboxId) {
    query += " AND (mailbox_id IS NULL OR mailbox_id = '' OR LOWER(mailbox_id) = ?)";
    params.push(mailboxId.trim().toLowerCase());
  }

  const row = sqlite.prepare(query).get(...params);
  return !!row;
}

export function unmarkEmailDeletedSqlite(idOrMsgId: string, mailboxId?: string): boolean {
  if (!idOrMsgId) return false;
  const needle = idOrMsgId.trim().toLowerCase();
  let query = `
    DELETE FROM deleted_emails 
    WHERE (LOWER(id) = ? 
       OR LOWER(message_id) = ? 
       OR LOWER(resend_message_id) = ? 
       OR LOWER(resend_email_id) = ?)
  `;
  const params: any[] = [needle, needle, needle, needle];
  if (mailboxId) {
    query += " AND (mailbox_id IS NULL OR mailbox_id = '' OR LOWER(mailbox_id) = ?)";
    params.push(mailboxId.trim().toLowerCase());
  }
  sqlite.prepare(query).run(...params);
  return true;
}

export function countEmails(folder?: string, mailboxId?: string): number {
  if (!mailboxId || !mailboxId.trim()) return 0;
  const cleanMb = mailboxId.trim().toLowerCase();
  let query = "SELECT COUNT(*) as count FROM emails WHERE (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?))";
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
  const query = "SELECT * FROM emails WHERE (LOWER(TRIM(mailbox_id)) = ? OR ((mailbox_id IS NULL OR TRIM(mailbox_id) = '') AND LOWER(TRIM(owner_id)) = ?)) AND (folder = 'trash' OR deleted = 1 OR trashed_at IS NOT NULL) ORDER BY timestamp DESC";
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

