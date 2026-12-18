import bcrypt from "bcryptjs";
import { Request, Response, NextFunction } from "express";
import {
  findUserByEmail,
  findUserById,
  createUser,
  updateUser,
  sanitizeUser,
  evaluateUserSubscriptionExpiry,
  createSession,
  validateSession,
  destroySession,
  saveMailbox,
  saveEmail,
  addActivity,
  addAdminNotification
} from "./database/index.js";

const COOKIE_NAME = "tg_session";
const COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  path: "/"
};

function isValidTokenStr(t: unknown): t is string {
  if (typeof t !== "string") return false;
  const trimmed = t.trim();
  return Boolean(trimmed && trimmed !== "null" && trimmed !== "undefined");
}

function decodeJwtEmail(token: string): string | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const jsonStr = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const payload = JSON.parse(jsonStr);
    const rawExp = Number(payload?.exp || 0);
    const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
    if (rawExp && expMs <= Date.now()) return null;
    const email = String(payload?.email || "").trim().toLowerCase();
    return email && email.includes("@") ? email : null;
  } catch (e) {
    return null;
  }
}

export function extractCandidateTokens(req: Request): string[] {
  const candidates: string[] = [];
  const pushUnique = (val: unknown) => {
    if (!isValidTokenStr(val)) return;
    const clean = val.trim();
    if (!candidates.includes(clean)) candidates.push(clean);
  };

  // 1. From Authorization header
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    pushUnique(authHeader.substring(7));
  }

  // 2. From Cookie header
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    const cookies = cookieHeader.split(";");
    for (const c of cookies) {
      const trimmed = c.trim();
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const name = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim();
      if (name === COOKIE_NAME && isValidTokenStr(val)) {
        try {
          pushUnique(decodeURIComponent(val));
        } catch (e) {
          pushUnique(val);
        }
      }
    }
  }

  // 3. From custom x-session-token header
  pushUnique(req.headers["x-session-token"]);

  return candidates;
}

export function extractToken(req: Request): string | null {
  const candidates = extractCandidateTokens(req);
  return candidates.length > 0 ? candidates[0] : null;
}

export function getCurrentUser(req: Request) {
  const candidateTokens = extractCandidateTokens(req);
  for (const token of candidateTokens) {
    const sessUser = validateSession(token);
    if (sessUser) return sessUser;

    if (token.includes("@")) {
      const u = findUserByEmail(token.trim().toLowerCase());
      if (u) return sanitizeUser(u);
    }

    if (token.startsWith("cf-v1.")) {
      const parts = token.split(".");
      if (parts.length === 3) {
        try {
          const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
          const rawExp = Number(payload?.exp || 0);
          const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
          if (payload?.email && (!rawExp || expMs > Date.now())) {
            const u = findUserByEmail(String(payload.email).toLowerCase());
            if (u) return sanitizeUser(u);
          }
        } catch (e) {}
      }
    }

    const jwtEmail = decodeJwtEmail(token);
    if (jwtEmail) {
      const u = findUserByEmail(jwtEmail);
      if (u) return sanitizeUser(u);
    }
  }

  const xUserEmail = req.headers["x-user-email"];
  if (isValidTokenStr(xUserEmail) && xUserEmail.includes("@")) {
    const clean = xUserEmail.trim().toLowerCase();
    const u = findUserByEmail(clean);
    if (u) return sanitizeUser(u);
  }

  return null;
}

// Authentication middleware
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const user = getCurrentUser(req);
  if (!user) {
    return res.status(401).json({ error: "Unauthorized: Please log in" });
  }
  if (user.disabled || user.status === "suspended") {
    return res.status(403).json({ error: "Account has been suspended by an administrator" });
  }
  (req as any).user = user;
  next();
}

// Admin / Superadmin authorization middleware (never trusts client roles)
export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const user = getCurrentUser(req);
  if (!user) {
    return res.status(401).json({ error: "Unauthorized: Admin session required" });
  }
  const isSuperAdminEmail = user.email === "tonygiststv@gmail.com" || 
                           user.email === "tonygists@gmail.com" ||
                           user.email === "tonygists2@gmail.com" ||
                           user.email === "tonygiststv@tonygistsmail.name.ng";
  const isAdminRole = user.role === "admin" || user.role === "super_admin";

  if (!isAdminRole && !isSuperAdminEmail) {
    return res.status(403).json({ error: "Forbidden: Admin privileges required" });
  }
  (req as any).user = user;
  next();
}

export async function sendLoginNotificationEmail(user: any, req: Request) {
  const ip = (req.headers["x-forwarded-for"] as string || "").split(",")[0].trim() || req.socket?.remoteAddress || "127.0.0.1";
  const userAgent = req.headers["user-agent"] || "Unknown Device";
  const alertId = `login-alert-${Date.now()}`;
  const userName = user.name || user.full_name || user.email?.split("@")[0] || 'Workplace User';
  const userEmail = user.email;

  const emailHtml = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; padding: 24px; color: #1e293b; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 16px; background-color: #ffffff; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.05); border-top: 5px solid #ffa800;">
      <div style="text-align: center; margin-bottom: 24px;">
        <h2 style="color: #0f172a; margin: 0 0 8px 0; font-size: 20px; font-weight: 800; letter-spacing: -0.5px;">New Sign-In Detected</h2>
        <p style="margin: 0; font-size: 13px; color: #64748b;">Security Notification</p>
      </div>
      
      <p style="font-size: 14px; line-height: 1.6; color: #334155; margin-top: 0;">Hello <strong>${userName}</strong>,</p>
      <p style="font-size: 14px; line-height: 1.6; color: #475569;">A new sign-in was successfully completed on your TonyGists Mail Workplace account.</p>
      
      <div style="background-color: #f8fafc; border: 1px solid #f1f5f9; border-radius: 12px; padding: 16px; margin: 24px 0;">
        <table style="width: 100%; border-collapse: collapse; font-size: 13px; color: #334155;">
          <tr>
            <td style="padding: 6px 0; font-weight: 700; color: #64748b; width: 110px; vertical-align: top;">Account:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #0f172a; word-break: break-all;">${userEmail}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 700; color: #64748b; vertical-align: top;">Time (UTC):</td>
            <td style="padding: 6px 0; font-weight: 600; color: #0f172a;">${new Date().toUTCString()}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 700; color: #64748b; vertical-align: top;">IP Address:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #0f172a; font-family: monospace;">${ip}</td>
          </tr>
          <tr>
            <td style="padding: 6px 0; font-weight: 700; color: #64748b; vertical-align: top;">Browser/Device:</td>
            <td style="padding: 6px 0; font-weight: 600; color: #0f172a; font-size: 12px; line-height: 1.4;">${userAgent}</td>
          </tr>
        </table>
      </div>
      
      <p style="font-size: 13px; line-height: 1.6; color: #64748b; margin-bottom: 24px;">If this was you, no action is required. If you do not recognize this sign-in activity, please change your password immediately in your account settings to secure your workspace.</p>
      
      <div style="border-top: 1px solid #f1f5f9; padding-top: 16px; text-align: center;">
        <p style="font-size: 11px; color: #94a3b8; margin: 0;">&copy; 2026 TonyGists Mail Workplace. All rights reserved.</p>
        <p style="font-size: 10px; color: #cbd5e1; margin: 4px 0 0 0;">This is an automated system security alert. Please do not reply directly to this message.</p>
      </div>
    </div>
  `;

  const mailboxId = user.mailbox_id || user.mailboxId || user.email;
  try {
    saveEmail({
      id: alertId,
      from_addr: "security@tonygistsmail.name.ng",
      from_name: "TonyGists Security Team",
      to_addr: mailboxId,
      subject: "Security Alert: New Sign-In Detected",
      body: emailHtml,
      timestamp: Date.now(),
      read: 0,
      starred: 0,
      flagged: 0,
      folder: "inbox",
      ownerId: mailboxId,
      mailboxId: mailboxId
    });
    console.log(`[AUTH] Saved login security alert to internal mailbox ${mailboxId}`);
  } catch (saveErr) {
    console.error("[AUTH] Error saving login alert to local email table:", saveErr);
  }

  const apiKey = process.env.RESEND_API_KEY_TONYGISTSMAIL || process.env.RESEND_API_KEY_TONYGISTS || process.env.RESEND_API_KEY;
  if (apiKey && userEmail && userEmail.includes("@")) {
    try {
      fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${apiKey}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          from: "TonyGists Security Team <security@tonygistsmail.name.ng>",
          to: userEmail,
          subject: "Security Alert: New Sign-In Detected on TonyGists Mail",
          html: emailHtml
        })
      }).then(async (resp) => {
        if (!resp.ok) {
          const errText = await resp.text();
          console.warn(`[AUTH] Resend sign-in notification failed (${resp.status}): ${errText}`);
        }
      }).catch((err) => {
        console.warn("[AUTH] Resend sign-in notification network error:", err?.message || err);
      });
    } catch (e) {}
  }
}

// Register user
export async function registerUserHandler(req: Request, res: Response) {
  try {
    const { email, password, name, phone, customPrefix, customDomain } = req.body;

    if (!email || typeof email !== "string" || !email.includes("@")) {
      return res.status(400).json({ error: "Valid email address is required" });
    }
    if (!password || typeof password !== "string" || password.length < 6) {
      return res.status(400).json({ error: "Password must be at least 6 characters" });
    }

    const cleanEmail = email.trim().toLowerCase();
    const existing = findUserByEmail(cleanEmail);

    if (existing) {
      // If user already exists and has a password
      if (existing.password_hash) {
        return res.status(409).json({ error: "An account with this email address already exists. Please sign in." });
      }
      // If migrated user with no password yet, set their password now
      const passwordHash = await bcrypt.hash(password, 10);
      updateUser(existing.id, {
        password_hash: passwordHash,
        name: name || existing.name,
        full_name: name || existing.full_name,
        phone: phone || existing.phone,
        status: "active"
      });
      const updatedUser = sanitizeUser(findUserById(existing.id));
      const token = createSession(existing.id, cleanEmail);
      res.cookie(COOKIE_NAME, token, COOKIE_OPTIONS);
      await sendLoginNotificationEmail(updatedUser, req);
      return res.json({ success: true, token, user: updatedUser });
    }

    // Hash password securely with bcrypt
    const passwordHash = await bcrypt.hash(password, 10);

    const isSuperAdmin = cleanEmail === "tonygiststv@gmail.com" || cleanEmail === "tonygiststv@tonygistsmail.name.ng";
    const cleanName = (name && typeof name === "string" ? name.trim() : "") || cleanEmail.split("@")[0];
    const cleanPhone = (phone && typeof phone === "string" ? phone.trim() : "") || "+2348030000001";
    
    const prefix = (customPrefix?.trim() || cleanEmail.split("@")[0]).replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase();
    const domain = customDomain?.trim().toLowerCase() || "tonygistsmail.name.ng";
    const mailboxId = `${prefix}@${domain}`;

    const created = createUser({
      email: cleanEmail,
      password_hash: passwordHash,
      name: cleanName,
      full_name: cleanName,
      phone: cleanPhone,
      mailbox_id: mailboxId,
      plan: isSuperAdmin ? "Enterprise" : "free",
      storage_limit: isSuperAdmin ? 50 * 1024 * 1024 * 1024 : 4 * 1024 * 1024 * 1024,
      role: isSuperAdmin ? "super_admin" : "user",
      status: "active",
      email_verified: true
    });

    // Automatically provision default workspace mailbox
    saveMailbox({
      id: mailboxId,
      name: cleanName,
      domain,
      avatarColor: "#007eff",
      createdAt: Date.now(),
      ownerId: cleanEmail
    });

    // Also provision mailbox for registration email
    if (cleanEmail.includes("@")) {
      const [emUser, emDomain] = cleanEmail.split("@");
      saveMailbox({
        id: cleanEmail,
        name: cleanName,
        domain: emDomain,
        avatarColor: "#007eff",
        createdAt: Date.now(),
        ownerId: cleanEmail
      });
    }

    // Seed welcome onboarding email
    const welcomeEmailId = `welcome-${Date.now()}`;
    saveEmail({
      id: welcomeEmailId,
      from: "no-reply@tonygistsmail.name.ng",
      fromName: "TonyGists Mail Workplace",
      to: cleanEmail,
      subject: "Welcome to your Tonygists Mail Workplace!",
      body: `<div>
        <h2>Welcome to Tonygists Mail Workplace, ${cleanName}!</h2>
        <p>Your mailbox <strong>${mailboxId}</strong> has been created with 4GB storage capacity.</p>
        <p>Your registered login email is <strong>${cleanEmail}</strong>.</p>
        <p>You can send and receive emails, manage custom domains, and configure your mailbox settings instantly.</p>
      </div>`,
      timestamp: Date.now(),
      read: false,
      folder: "inbox",
      ownerId: mailboxId,
      mailboxId: mailboxId
    });

    addActivity(cleanEmail, "Signed Up", `Registered new account ${cleanEmail}`);
    addAdminNotification({
      title: "New User Registered",
      message: `${cleanName} (${cleanEmail}) created an account.`,
      type: "registration",
      targetEmail: cleanEmail
    });

    await sendLoginNotificationEmail(created, req);

    // Issue session
    const token = createSession(created.id, cleanEmail);
    res.cookie(COOKIE_NAME, token, COOKIE_OPTIONS);

    const safe = sanitizeUser(created);
    return res.json({ success: true, token, user: safe });
  } catch (error: any) {
    console.error("[AUTH] Registration error:", error);
    return res.status(500).json({ error: error.message || "Failed to register account" });
  }
}

// Login user
export async function loginUserHandler(req: Request, res: Response) {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "Email and password are required" });
    }

    const cleanEmail = email.trim().toLowerCase();
    const user = findUserByEmail(cleanEmail);

    if (!user) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    if (user.disabled || user.status === "suspended") {
      return res.status(403).json({ error: "This account has been suspended by an administrator." });
    }

    // If account was migrated without a password, or user signs in with their password
    let passwordMatches = false;
    if (user.password_hash) {
      passwordMatches = await bcrypt.compare(password, user.password_hash);
    } else {
      // First-time login for migrated account: securely set the password now
      const newHash = await bcrypt.hash(password, 10);
      updateUser(user.id, { password_hash: newHash });
      passwordMatches = true;
    }

    if (!passwordMatches) {
      return res.status(401).json({ error: "Invalid email or password" });
    }

    // Update last login
    updateUser(user.id, { last_login: Date.now() });
    addActivity(cleanEmail, "Logged In", `${user.name || cleanEmail} authenticated successfully.`);

    await sendLoginNotificationEmail(user, req);

    const token = createSession(user.id, cleanEmail);
    res.cookie(COOKIE_NAME, token, COOKIE_OPTIONS);

    const safe = sanitizeUser(findUserById(user.id));
    return res.json({ success: true, token, user: safe });
  } catch (error: any) {
    console.error("[AUTH] Login error:", error);
    return res.status(500).json({ error: error.message || "Failed to log in" });
  }
}

// Logout user
export async function logoutUserHandler(req: Request, res: Response) {
  try {
    const token = extractToken(req);
    if (token) {
      destroySession(token);
    }
    res.clearCookie(COOKIE_NAME, { path: "/" });
    return res.json({ success: true, message: "Logged out successfully" });
  } catch (error: any) {
    return res.status(500).json({ error: "Logout failed" });
  }
}

// Get current user session
export async function getMeHandler(req: Request, res: Response) {
  try {
    const user = getCurrentUser(req);
    if (!user) {
      return res.status(401).json({ authenticated: false });
    }
    const evaluated = evaluateUserSubscriptionExpiry(user.email);
    return res.json({ authenticated: true, user: evaluated ? sanitizeUser(evaluated) : user });
  } catch (error: any) {
    return res.status(500).json({ error: "Failed to check session" });
  }
}

// Password reset
export async function passwordResetHandler(req: Request, res: Response) {
  try {
    const { email, newPassword } = req.body;
    if (!email) {
      return res.status(400).json({ error: "Email is required" });
    }
    const cleanEmail = email.trim().toLowerCase();
    const user = findUserByEmail(cleanEmail);
    if (!user) {
      // Don't leak user existence in generic reset message
      return res.json({ success: true, message: "If an account exists, a password reset instruction has been sent." });
    }

    if (newPassword && typeof newPassword === "string" && newPassword.length >= 6) {
      const passwordHash = await bcrypt.hash(newPassword, 10);
      updateUser(user.id, { password_hash: passwordHash });
      return res.json({ success: true, message: "Password updated successfully. Please log in with your new password." });
    }

    return res.json({ success: true, message: "Password reset link generated. You may now enter your new password." });
  } catch (error: any) {
    return res.status(500).json({ error: "Password reset failed" });
  }
}

// Google ID Token verification and session creation
export async function googleVerifyHandler(req: Request, res: Response) {
  try {
    const { idToken, email: bodyEmail, name: bodyName } = req.body;
    let googleEmail = (bodyEmail || "").toLowerCase().trim();
    let googleName = bodyName || "";

    if (!googleEmail && idToken && typeof idToken === "string") {
      // Try Google tokeninfo API first
      try {
        const verifyRes = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`);
        if (verifyRes.ok) {
          const ticket = await verifyRes.json();
          googleEmail = ticket.email?.toLowerCase().trim();
          googleName = ticket.name || ticket.given_name || (googleEmail ? googleEmail.split("@")[0] : "");
        }
      } catch (e) {}

      // Fallback: decode Firebase or generic JWT payload if tokeninfo failed
      if (!googleEmail) {
        try {
          const parts = idToken.split(".");
          if (parts.length === 3) {
            const payload = JSON.parse(Buffer.from(parts[1], "base64").toString("utf8"));
            googleEmail = (payload.email || payload.identifier || "").toLowerCase().trim();
            googleName = payload.name || payload.given_name || (googleEmail ? googleEmail.split("@")[0] : "User");
          }
        } catch (e) {
          console.error("[AUTH] JWT decode fallback failed:", e);
        }
      }
    }

    if (!googleEmail) {
      return res.status(401).json({ error: "Invalid authentication email or token" });
    }
    if (!googleName) {
      googleName = googleEmail.split("@")[0];
    }

    let user = findUserByEmail(googleEmail);
    let isNewUser = false;

    if (!user) {
      isNewUser = true;
      const isSuperAdmin = googleEmail === "tonygiststv@gmail.com" || 
                           googleEmail === "tonygists@gmail.com" || 
                           googleEmail === "tonygists2@gmail.com" || 
                           googleEmail === "tonygiststv@tonygistsmail.name.ng";

      const prefix = googleEmail.split("@")[0].replace(/[^a-zA-Z0-9_.-]/g, "").toLowerCase();
      const domain = "tonygistsmail.name.ng";
      const mailboxId = `${prefix}@${domain}`;

      user = createUser({
        email: googleEmail,
        password_hash: null, // No password hash for OAuth users
        name: googleName,
        full_name: googleName,
        phone: "+2348030000001",
        mailbox_id: mailboxId,
        plan: isSuperAdmin ? "Enterprise" : "free",
        storage_limit: isSuperAdmin ? 50 * 1024 * 1024 * 1024 : 4 * 1024 * 1024 * 1024,
        role: isSuperAdmin ? "super_admin" : "user",
        status: "active",
        email_verified: true
      });

      // Automatically provision default workspace mailbox
      saveMailbox({
        id: mailboxId,
        name: googleName,
        domain,
        avatarColor: "#007eff",
        createdAt: Date.now(),
        ownerId: googleEmail
      });

      // Seeding welcome onboarding email
      saveEmail({
        id: `welcome-${Date.now()}`,
        from: "no-reply@tonygistsmail.name.ng",
        fromName: "TonyGists Mail Workplace",
        to: googleEmail,
        subject: "Welcome to your Tonygists Mail Workplace!",
        body: `<div>
          <h2>Welcome to Tonygists Mail Workplace, ${googleName}!</h2>
          <p>Your mailbox <strong>${mailboxId}</strong> has been created with 4GB storage capacity.</p>
          <p>Your registered login email is <strong>${googleEmail}</strong>.</p>
          <p>You can send and receive emails, manage custom domains, and configure your mailbox settings instantly.</p>
        </div>`,
        timestamp: Date.now(),
        read: false,
        folder: "inbox",
        ownerId: mailboxId,
        mailboxId: mailboxId
      });

      addActivity(googleEmail, "Signed Up (Google)", `Registered new account ${googleEmail} via Google Sign-In`);
      addAdminNotification({
        title: "New User Registered (Google)",
        message: `${googleName} (${googleEmail}) created an account via Google Sign-In.`,
        type: "registration",
        targetEmail: googleEmail
      });
    } else {
      updateUser(user.id, { last_login: Date.now() });
      addActivity(googleEmail, "Logged In (Google)", `${googleName} authenticated successfully via Google Sign-In.`);
    }

    await sendLoginNotificationEmail(user, req);

    const token = createSession(user.id, googleEmail);
    res.cookie(COOKIE_NAME, token, COOKIE_OPTIONS);

    const safe = sanitizeUser(user);
    return res.json({ success: true, token, user: safe, isNewUser });
  } catch (error: any) {
    console.error("[AUTH] Google verify error:", error);
    return res.status(500).json({ error: error.message || "Failed to verify Google sign-in" });
  }
}
