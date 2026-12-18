import { sqlite } from "./database.js";
import { executeSetDoc, executeUpdateDoc, executeDeleteDoc } from "../../src/lib/localDbEngine.js";
import { computeSubscriptionLifecycle, FREE_PLAN_STORAGE_BYTES } from "../../shared/paystackPlans.js";

export interface DbUser {
  id: string;
  email: string;
  password_hash?: string | null;
  full_name?: string | null;
  name?: string | null;
  phone?: string | null;
  mailbox_id?: string | null;
  plan?: string | null;
  storage_limit?: number | null;
  storage_used?: number | null;
  role?: string | null;
  status?: string | null;
  disabled?: number | null;
  email_verified?: number | null;
  last_login?: number | null;
  created_at?: number | null;
  updated_at?: number | null;
  profile_data?: string | null;
  reset_token?: string | null;
  reset_expires?: number | null;
  subscription_status?: string | null;
  subscription_started_at?: number | null;
  subscription_expires_at?: number | null;
  next_renewal_at?: number | null;
  billing_cycle?: string | null;
  last_payment_reference?: string | null;
  last_payment_amount?: number | null;
  last_payment_date?: number | null;
}

export function sanitizeUser(user: any) {
  if (!user) return null;
  const { password_hash, reset_token, reset_expires, ...rest } = user;
  const cleanEmail = String(rest.email || rest.id || "").trim().toLowerCase();
  const isSuperAdmin =
    cleanEmail === "tonygiststv@gmail.com" ||
    cleanEmail === "tonygists@gmail.com" ||
    cleanEmail === "tonygists2@gmail.com" ||
    rest.role === "super_admin";
  const lifecycle = computeSubscriptionLifecycle(rest);
  return {
    ...rest,
    // Convert snake_case db columns to existing camelCase frontend format
    fullName: rest.full_name || rest.fullName || rest.name || "User",
    name: rest.name || rest.full_name || rest.fullName || "User",
    mailboxId: rest.mailbox_id || rest.mailboxId || `${rest.email?.split("@")[0]}@tonygistsmail.name.ng`,
    storageLimit: isSuperAdmin ? Math.max(Number(rest.storage_limit ?? rest.storageLimit ?? 0), 50 * 1024 * 1024 * 1024) : (rest.storage_limit ?? rest.storageLimit ?? FREE_PLAN_STORAGE_BYTES),
    storageUsed: rest.storage_used ?? rest.storageUsed ?? 0,
    emailVerified: rest.email_verified === 1 || rest.emailVerified === true,
    lastLogin: rest.last_login ?? rest.lastLogin ?? rest.created_at ?? rest.createdAt ?? Date.now(),
    createdAt: rest.created_at ?? rest.createdAt ?? Date.now(),
    disabled: rest.disabled === 1 || rest.disabled === true || rest.status === "suspended",
    status: rest.status || (rest.disabled ? "suspended" : "active"),
    role: isSuperAdmin ? "super_admin" : (rest.role || "user"),
    plan: isSuperAdmin ? "Enterprise" : (rest.plan || "Free"),
    subscriptionStatus: lifecycle.subscriptionStatus,
    subscriptionStartedAt: lifecycle.subscriptionStartedAt,
    subscriptionExpiresAt: lifecycle.subscriptionExpiresAt,
    nextRenewalAt: lifecycle.nextRenewalAt,
    billingCycle: lifecycle.billingCycle,
    lastPaymentReference: rest.last_payment_reference ?? rest.lastPaymentReference ?? null,
    lastPaymentAmountNgn: rest.last_payment_amount ?? rest.lastPaymentAmountNgn ?? null,
    lastPaymentDate: rest.last_payment_date ?? rest.lastPaymentDate ?? null
  };
}

export function findUserByEmail(email: string): DbUser | null {
  if (!email) return null;
  const clean = email.trim().toLowerCase();
  const row = sqlite.prepare("SELECT * FROM users WHERE email = ?").get(clean) as unknown as DbUser | undefined;
  return row || null;
}

export function findUserById(id: string): DbUser | null {
  if (!id) return null;
  const row = sqlite.prepare("SELECT * FROM users WHERE id = ?").get(id) as unknown as DbUser | undefined;
  return row || null;
}

export function findUserByResetToken(token: string): DbUser | null {
  if (!token) return null;
  const now = Date.now();
  const row = sqlite.prepare("SELECT * FROM users WHERE reset_token = ? AND reset_expires > ?").get(token, now) as unknown as DbUser | undefined;
  return row || null;
}

export function createUser(data: {
  id?: string;
  email: string;
  password_hash?: string | null;
  full_name?: string;
  name?: string;
  phone?: string;
  mailbox_id?: string;
  plan?: string;
  storage_limit?: number;
  role?: string;
  status?: string;
  email_verified?: boolean;
}): DbUser {
  const cleanEmail = data.email.trim().toLowerCase();
  const id = data.id || cleanEmail;
  const isSuperAdmin = cleanEmail === "tonygiststv@gmail.com" || cleanEmail === "tonygiststv@tonygistsmail.name.ng";
  const role = isSuperAdmin ? "super_admin" : (data.role || "user");
  const plan = isSuperAdmin ? "Enterprise" : (data.plan || "free");
  const storageLimit = isSuperAdmin ? 50 * 1024 * 1024 * 1024 : (data.storage_limit || 4 * 1024 * 1024 * 1024);
  const now = Date.now();

  const insert = sqlite.prepare(`
    INSERT INTO users (
      id, email, password_hash, full_name, name, phone, mailbox_id,
      plan, storage_limit, storage_used, role, status, disabled,
      email_verified, last_login, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?, ?)
  `);

  insert.run(
    id,
    cleanEmail,
    data.password_hash || null,
    data.full_name || data.name || cleanEmail.split("@")[0],
    data.name || data.full_name || cleanEmail.split("@")[0],
    data.phone || "",
    data.mailbox_id || `${cleanEmail.split("@")[0]}@tonygistsmail.name.ng`,
    plan,
    storageLimit,
    role,
    data.status || "active",
    data.email_verified === false ? 0 : 1,
    now,
    now,
    now
  );

  // Synchronize with localDbEngine (tonygists_db.json)
  try {
    executeSetDoc("users", cleanEmail, {
      id: cleanEmail,
      uid: cleanEmail,
      email: cleanEmail,
      name: data.name || data.full_name || cleanEmail.split("@")[0],
      fullName: data.full_name || data.name || cleanEmail.split("@")[0],
      username: cleanEmail.split("@")[0],
      phone: data.phone || "",
      mailboxId: data.mailbox_id || `${cleanEmail.split("@")[0]}@tonygistsmail.name.ng`,
      customEmail: data.mailbox_id || `${cleanEmail.split("@")[0]}@tonygistsmail.name.ng`,
      domain: cleanEmail.includes("@") ? cleanEmail.split("@")[1] : "tonygistsmail.name.ng",
      plan,
      storageLimit,
      storageUsed: 0,
      createdAt: now,
      lastLogin: now,
      status: data.status || "active",
      disabled: false,
      role,
      emailVerified: data.email_verified !== false,
      avatar: "",
      provider: "password"
    }, { merge: true });
  } catch (syncErr) {
    console.warn("[USERS SYNC] Failed to mirror user creation to localDbEngine:", syncErr);
  }

  return findUserByEmail(cleanEmail)!;
}

export function updateUser(emailOrId: string, updates: Partial<DbUser>): DbUser | null {
  const existing = findUserByEmail(emailOrId) || findUserById(emailOrId);
  if (!existing) return null;

  const fields: string[] = [];
  const values: any[] = [];

  const map: Record<string, string> = {
    password_hash: "password_hash",
    full_name: "full_name",
    fullName: "full_name",
    name: "name",
    phone: "phone",
    mailbox_id: "mailbox_id",
    mailboxId: "mailbox_id",
    plan: "plan",
    storage_limit: "storage_limit",
    storageLimit: "storage_limit",
    storage_used: "storage_used",
    storageUsed: "storage_used",
    role: "role",
    status: "status",
    disabled: "disabled",
    email_verified: "email_verified",
    emailVerified: "email_verified",
    last_login: "last_login",
    lastLogin: "last_login",
    reset_token: "reset_token",
    resetToken: "reset_token",
    reset_expires: "reset_expires",
    resetExpires: "reset_expires",
    subscription_status: "subscription_status",
    subscriptionStatus: "subscription_status",
    subscription_started_at: "subscription_started_at",
    subscriptionStartedAt: "subscription_started_at",
    subscription_expires_at: "subscription_expires_at",
    subscriptionExpiresAt: "subscription_expires_at",
    next_renewal_at: "next_renewal_at",
    nextRenewalAt: "next_renewal_at",
    billing_cycle: "billing_cycle",
    billingCycle: "billing_cycle",
    last_payment_reference: "last_payment_reference",
    lastPaymentReference: "last_payment_reference",
    last_payment_amount: "last_payment_amount",
    lastPaymentAmountNgn: "last_payment_amount",
    last_payment_date: "last_payment_date",
    lastPaymentDate: "last_payment_date"
  };

  for (const [k, v] of Object.entries(updates)) {
    const col = map[k];
    if (col && v !== undefined) {
      fields.push(`${col} = ?`);
      if (col === "disabled" || col === "email_verified") {
        values.push((v as unknown) === true || (v as unknown) === 1 ? 1 : 0);
      } else {
        values.push(v);
      }
    }
  }

  fields.push("updated_at = ?");
  values.push(Date.now());

  values.push(existing.id);

  const query = `UPDATE users SET ${fields.join(", ")} WHERE id = ?`;
  sqlite.prepare(query).run(...values);

  // Synchronize updates with localDbEngine (tonygists_db.json)
  try {
    const cleanEmail = existing.email.toLowerCase().trim();
    const jsonUpdates: Record<string, any> = {};
    if (updates.full_name || (updates as any).fullName) jsonUpdates.fullName = updates.full_name || (updates as any).fullName;
    if (updates.name) jsonUpdates.name = updates.name;
    if (updates.phone) jsonUpdates.phone = updates.phone;
    if (updates.mailbox_id || (updates as any).mailboxId) jsonUpdates.mailboxId = updates.mailbox_id || (updates as any).mailboxId;
    if (updates.role) jsonUpdates.role = updates.role;
    if (updates.status) jsonUpdates.status = updates.status;
    if (updates.plan) jsonUpdates.plan = updates.plan;
    if (updates.storage_limit !== undefined || (updates as any).storageLimit !== undefined) {
      jsonUpdates.storageLimit = updates.storage_limit ?? (updates as any).storageLimit;
    }
    if (updates.storage_used !== undefined) jsonUpdates.storageUsed = updates.storage_used;
    if (updates.subscription_status || (updates as any).subscriptionStatus) {
      jsonUpdates.subscriptionStatus = updates.subscription_status || (updates as any).subscriptionStatus;
    }
    if (updates.subscription_started_at !== undefined || (updates as any).subscriptionStartedAt !== undefined) {
      jsonUpdates.subscriptionStartedAt = updates.subscription_started_at ?? (updates as any).subscriptionStartedAt;
    }
    if (updates.subscription_expires_at !== undefined || (updates as any).subscriptionExpiresAt !== undefined) {
      jsonUpdates.subscriptionExpiresAt = updates.subscription_expires_at ?? (updates as any).subscriptionExpiresAt;
    }
    if (updates.next_renewal_at !== undefined || (updates as any).nextRenewalAt !== undefined) {
      jsonUpdates.nextRenewalAt = updates.next_renewal_at ?? (updates as any).nextRenewalAt;
    }
    if (updates.billing_cycle || (updates as any).billingCycle) {
      jsonUpdates.billingCycle = updates.billing_cycle || (updates as any).billingCycle;
    }
    if (updates.last_payment_reference !== undefined || (updates as any).lastPaymentReference !== undefined) {
      jsonUpdates.lastPaymentReference = updates.last_payment_reference ?? (updates as any).lastPaymentReference;
    }
    if (updates.last_payment_amount !== undefined || (updates as any).lastPaymentAmountNgn !== undefined) {
      jsonUpdates.lastPaymentAmountNgn = updates.last_payment_amount ?? (updates as any).lastPaymentAmountNgn;
    }
    if (updates.last_payment_date !== undefined || (updates as any).lastPaymentDate !== undefined) {
      jsonUpdates.lastPaymentDate = updates.last_payment_date ?? (updates as any).lastPaymentDate;
    }
    if (updates.email_verified !== undefined || (updates as any).emailVerified !== undefined) {
      jsonUpdates.emailVerified = (updates as any).emailVerified !== undefined ? !!(updates as any).emailVerified : updates.email_verified === 1;
    }
    if (updates.disabled !== undefined) {
      jsonUpdates.disabled = updates.disabled === 1;
      if (updates.disabled === 1) jsonUpdates.status = "suspended";
    }
    if (updates.last_login || (updates as any).lastLogin) jsonUpdates.lastLogin = updates.last_login || (updates as any).lastLogin;

    const updated = executeUpdateDoc("users", cleanEmail, jsonUpdates);
    if (!updated) {
      executeSetDoc("users", cleanEmail, jsonUpdates, { merge: true });
    }
  } catch (syncErr) {
    console.warn("[USERS SYNC] Error triggering localDbEngine update:", syncErr);
  }

  return findUserById(existing.id);
}

/**
 * Evaluates subscription expiration non-destructively.
 * Never modifies or deletes mailboxes, emails, folders, labels, aliases, or domains.
 */
export function evaluateUserSubscriptionExpiry(emailOrId: string): DbUser | null {
  const existing = findUserByEmail(emailOrId) || findUserById(emailOrId);
  if (!existing) return null;

  const cleanEmail = String(existing.email || "").trim().toLowerCase();
  const isSuperAdmin =
    cleanEmail === "tonygiststv@gmail.com" ||
    cleanEmail === "tonygists@gmail.com" ||
    cleanEmail === "tonygists2@gmail.com" ||
    existing.role === "super_admin";

  if (isSuperAdmin) return existing;

  const lifecycle = computeSubscriptionLifecycle(existing);
  if (lifecycle.isExpired && String(existing.plan || "").toLowerCase() !== "free") {
    return updateUser(existing.id, {
      plan: "Free",
      storage_limit: FREE_PLAN_STORAGE_BYTES,
      subscription_status: "expired"
    });
  }

  return existing;
}

export function deleteUser(emailOrId: string): boolean {
  const existing = findUserByEmail(emailOrId) || findUserById(emailOrId);
  if (!existing) return false;

  sqlite.prepare("DELETE FROM users WHERE id = ?").run(existing.id);
  sqlite.prepare("DELETE FROM mailboxes WHERE owner_id = ? OR id = ?").run(existing.id, existing.mailbox_id || "");
  sqlite.prepare("DELETE FROM sessions WHERE user_email = ? OR user_id = ?").run(existing.email, existing.id);

  // Synchronize deletion with localDbEngine (tonygists_db.json)
  try {
    executeDeleteDoc("users", existing.email.toLowerCase().trim());
    executeDeleteDoc("users", existing.id);
    if (existing.mailbox_id) {
      executeDeleteDoc("mailboxes", existing.mailbox_id.toLowerCase().trim());
    }
  } catch (syncErr) {
    console.warn("[USERS SYNC] Error triggering localDbEngine delete:", syncErr);
  }

  return true;
}

export function getAllUsers(options: {
  search?: string;
  role?: string;
  status?: string;
  verified?: boolean;
  page?: number;
  pageSize?: number;
} = {}): { users: any[]; total: number } {
  let where = "WHERE 1=1";
  const params: any[] = [];

  if (options.search) {
    where += " AND (email LIKE ? OR name LIKE ? OR full_name LIKE ? OR phone LIKE ?)";
    const term = `%${options.search.toLowerCase()}%`;
    params.push(term, term, term, term);
  }

  if (options.role) {
    where += " AND role = ?";
    params.push(options.role);
  }

  if (options.status) {
    if (options.status === "suspended") {
      where += " AND (status = 'suspended' OR disabled = 1)";
    } else if (options.status === "active") {
      where += " AND (status = 'active' AND (disabled IS NULL OR disabled = 0))";
    }
  }

  if (options.verified !== undefined) {
    where += " AND email_verified = ?";
    params.push(options.verified ? 1 : 0);
  }

  const countRow = sqlite.prepare(`SELECT COUNT(*) as count FROM users ${where}`).get(...params) as { count: number };
  const total = countRow ? countRow.count : 0;

  let query = `SELECT * FROM users ${where} ORDER BY created_at DESC`;

  if (options.page && options.pageSize) {
    const offset = (options.page - 1) * options.pageSize;
    query += ` LIMIT ${options.pageSize} OFFSET ${offset}`;
  }

  const rows = sqlite.prepare(query).all(...params) as unknown as DbUser[];
  return {
    users: rows.map(sanitizeUser),
    total
  };
}

export function getUserStats() {
  const now = Date.now();
  const fifteenMinsAgo = now - 15 * 60 * 1000;
  const startOfToday = new Date().setHours(0, 0, 0, 0);
  const startOfWeek = now - 7 * 24 * 60 * 60 * 1000;

  const totalUsersRow = sqlite.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number };
  const activeUsersRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE (disabled IS NULL OR disabled = 0) AND status != 'suspended'").get() as { count: number };
  const suspendedUsersRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE disabled = 1 OR status = 'suspended'").get() as { count: number };
  const verifiedUsersRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE email_verified = 1").get() as { count: number };
  const unverifiedUsersRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE email_verified = 0").get() as { count: number };
  const onlineUsersRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE last_login >= ?").get(fifteenMinsAgo) as { count: number };
  const newUsersTodayRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE created_at >= ?").get(startOfToday) as { count: number };
  const newUsersThisWeekRow = sqlite.prepare("SELECT COUNT(*) as count FROM users WHERE created_at >= ?").get(startOfWeek) as { count: number };
  
  const storageRow = sqlite.prepare("SELECT SUM(storage_used) as total_storage FROM users").get() as { total_storage: number | null };
  const totalEmailsRow = sqlite.prepare("SELECT COUNT(*) as count FROM emails").get() as { count: number };
  const domainsCountRow = sqlite.prepare("SELECT COUNT(*) as count FROM domains").get() as { count: number };
  const aliasesCountRow = sqlite.prepare("SELECT COUNT(*) as count FROM aliases").get() as { count: number };

  return {
    totalUsers: totalUsersRow?.count || 0,
    activeUsers: activeUsersRow?.count || 0,
    suspendedUsers: suspendedUsersRow?.count || 0,
    verifiedUsers: verifiedUsersRow?.count || 0,
    unverifiedUsers: unverifiedUsersRow?.count || 0,
    onlineUsers: onlineUsersRow?.count || 0,
    newUsersToday: newUsersTodayRow?.count || 0,
    newUsersThisWeek: newUsersThisWeekRow?.count || 0,
    storageUsedBytes: storageRow?.total_storage || 0,
    storageUsedFormatted: `${((storageRow?.total_storage || 0) / (1024 * 1024)).toFixed(1)} MB`,
    totalEmails: totalEmailsRow?.count || 0,
    totalDomains: domainsCountRow?.count || 0,
    totalAliases: aliasesCountRow?.count || 0
  };
}
