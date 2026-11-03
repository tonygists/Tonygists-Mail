import crypto from "node:crypto";
import { sqlite } from "./database.js";
import { findUserByEmail, findUserById, sanitizeUser } from "./users.js";

export interface Session {
  id: string;
  user_id: string;
  user_email: string;
  created_at: number;
  expires_at: number;
}

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export function createSession(userId: string, userEmail: string): string {
  const token = crypto.randomBytes(32).toString("hex");
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;

  sqlite.prepare(`
    INSERT INTO sessions (id, user_id, user_email, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(token, userId, userEmail.toLowerCase(), now, expiresAt);

  return token;
}

export function validateSession(token: string) {
  if (!token) return null;
  const row = sqlite.prepare(`
    SELECT * FROM sessions WHERE id = ? AND expires_at > ?
  `).get(token, Date.now()) as unknown as Session | undefined;

  if (!row) return null;

  const user = findUserById(row.user_id) || findUserByEmail(row.user_email);
  if (!user) return null;

  return sanitizeUser(user);
}

export function destroySession(token: string): boolean {
  if (!token) return false;
  sqlite.prepare("DELETE FROM sessions WHERE id = ?").run(token);
  return true;
}

export function cleanExpiredSessions() {
  sqlite.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
}
