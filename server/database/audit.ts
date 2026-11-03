import { sqlite } from "./database.js";

export function getAuditLogs(limit: number = 200) {
  const rows = sqlite.prepare("SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?").all(limit) as any[];
  return rows.map(r => ({
    id: r.id,
    adminName: r.admin_name,
    adminEmail: r.admin_email,
    adminUid: r.admin_uid,
    actionPerformed: r.action_performed,
    targetUser: r.target_user,
    timestamp: r.timestamp,
    device: r.device,
    ipAddress: r.ip_address,
    details: r.details
  }));
}

export function addAuditLog(log: any) {
  const id = log.id || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  sqlite.prepare(`
    INSERT INTO audit_logs (id, admin_name, admin_email, admin_uid, action_performed, target_user, timestamp, device, ip_address, details)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    log.adminName || "Admin",
    log.adminEmail || "",
    log.adminUid || "",
    log.actionPerformed || "",
    log.targetUser || "",
    log.timestamp || Date.now(),
    log.device || "",
    log.ipAddress || "",
    log.details || ""
  );
  return id;
}

export function getAdminNotifications(limit: number = 100) {
  const rows = sqlite.prepare("SELECT * FROM admin_notifications ORDER BY timestamp DESC LIMIT ?").all(limit) as any[];
  return rows.map(r => ({
    id: r.id,
    title: r.title,
    message: r.message,
    type: r.type,
    timestamp: r.timestamp,
    read: r.read === 1,
    targetEmail: r.target_email
  }));
}

export function addAdminNotification(note: any) {
  const id = note.id || `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  sqlite.prepare(`
    INSERT INTO admin_notifications (id, title, message, type, timestamp, read, target_email)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    note.title || "Notification",
    note.message || "",
    note.type || "registration",
    note.timestamp || Date.now(),
    note.read ? 1 : 0,
    note.targetEmail || ""
  );
  return id;
}

export function getActivities(userEmail?: string, limit: number = 50) {
  let query = "SELECT * FROM activities";
  const params: any[] = [];
  if (userEmail) {
    query += " WHERE user_email = ?";
    params.push(userEmail.toLowerCase());
  }
  query += " ORDER BY timestamp DESC LIMIT ?";
  params.push(limit);

  const rows = sqlite.prepare(query).all(...params) as any[];
  return rows.map(r => ({
    id: r.id,
    userEmail: r.user_email,
    action: r.action,
    details: r.details,
    timestamp: r.timestamp
  }));
}

export function addActivity(userEmail: string, action: string, details: string) {
  const id = `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  sqlite.prepare(`
    INSERT INTO activities (id, user_email, action, details, timestamp)
    VALUES (?, ?, ?, ?, ?)
  `).run(id, userEmail.toLowerCase(), action, details, Date.now());
  return id;
}
