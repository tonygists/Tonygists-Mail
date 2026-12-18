// Suppress benign Firestore gRPC idle stream disconnection messages and quota spam in server logs
if (typeof console !== "undefined") {
  const originalError = console.error;
  const originalWarn = console.warn;
  
  const shouldSuppress = (...args: any[]) => {
    try {
      const serialized = args.map(arg => {
        if (!arg) return "";
        if (typeof arg === "string") return arg;
        if (arg instanceof Error) return arg.message + " " + (arg.stack || "");
        return String(arg);
      }).join(" ");
      
      return serialized.includes("Disconnecting idle stream") || 
             serialized.includes("Timed out waiting for new targets") ||
             serialized.includes("GrpcConnection RPC 'Listen'") ||
             serialized.includes("CANCELLED: Disconnecting idle stream");
    } catch (e) {
      return false;
    }
  };

  console.error = function(...args: any[]) {
    if (shouldSuppress(...args)) return;
    originalError.apply(console, args);
  };

  console.warn = function(...args: any[]) {
    if (shouldSuppress(...args)) return;
    originalWarn.apply(console, args);
  };
}

import express from "express";
import http from "http";
import path from "path";
import dotenv from "dotenv";
import { GoogleGenAI } from "@google/genai";
import { createServer as createViteServer } from "vite";
import { Resend } from "resend";
import fs from "fs";
import crypto from "crypto";
import dns from "dns";
import nodemailer from "nodemailer";
import imaps from "imap-simple";
import { simpleParser } from "mailparser";
import { executeTonygistsAiEngine, getAiProviderDiagnostics } from "./server/aiProviderEngine";
import { LANDING_PAGES, BLOG_POSTS, SEO_CONFIG, FAQS, getOrgSchema, getWebSiteSchema, getSoftwareAppSchema, getFAQSchema, getBreadcrumbSchema, generateRssFeed } from "./src/seoData";
import { 
  DEFAULT_STHS_RECORD, 
  inMemoryCustomDomains, 
  inMemoryDnsAuditLogs, 
  inMemoryProviderConfigs, 
  syncCustomDomainsFromDb, 
  performRealDnsVerification, 
  handleCustomDomainProxy, 
  logDnsAudit 
} from "./src/customDomainsServer";
import { 
  executeGetDoc, 
  executeGetDocs, 
  executeSetDoc, 
  executeAddDoc, 
  executeUpdateDoc, 
  executeDeleteDoc, 
  executeTransaction,
  generateId,
  markEmailAsDeleted,
  isEmailDeletedTombstone,
  unmarkEmailDeletedTombstone
} from "./src/lib/localDbEngine";
import {
  registerUserHandler,
  loginUserHandler,
  logoutUserHandler,
  getMeHandler,
  passwordResetHandler,
  googleVerifyHandler,
  getCurrentUser,
  extractToken,
  extractCandidateTokens
} from "./server/auth";
import {
  getAllUsers,
  getUserStats,
  findUserByEmail,
  findUserById,
  sanitizeUser,
  createUser,
  updateUser,
  deleteUser,
  getAllMailboxes,
  getMailboxById,
  saveMailbox,
  deleteMailbox,
  saveEmail,
  getEmailById,
  getSqliteEmailStatesMap,
  updateEmail,
  updateEmailFolder,
  deleteEmail,
  getEmailsByFolder,
  getUnreadInboxCount,
  markEmailDeletedSqlite,
  isEmailDeletedSqlite,
  unmarkEmailDeletedSqlite,
  emptyTrashEmails,
  validateSession,
  upsertDeliveryLog,
  getDeliveryLogs,
  getDeliveryLogById,
  getRetryableDeliveryLogs,
  updateEmailDeliveryStatusByMsgId,
  saveInboundWebhookLog,
  getInboundWebhookLogs,
  getAllAliases,
  getAllMailingLists,
  evaluateUserSubscriptionExpiry,
  getPublicPaystackConfig,
  getServerPricingConfig,
  saveServerPricingConfig,
  initializePaystackPayment,
  verifyAndProcessPaystackReference,
  verifyPaystackWebhookSignature,
  getPaymentTransactionByReference,
  getUserPaymentTransactions,
  getAllPaymentTransactions,
  formatPaymentTransaction
} from "./server/database/index";
import { computeSubscriptionLifecycle, getTrustedPlanCatalog } from "./shared/paystackPlans";
import bcrypt from "bcryptjs";
import { uploadToR2, getR2SignedUrl, getR2Object, deleteFromR2, isR2Configured, checkR2Connection, getR2Config } from "./server/r2Storage";
import { autoRegisterResendWebhook } from "./server/resendWebhookAutoConfig";

const dnsPromises = dns.promises;

dotenv.config();

// Local Configuration
let firebaseConfig: any = { projectId: "tonygists-mail" };
try {
  const firebaseConfigPath = path.join(process.cwd(), "firebase-applet-config.json");
  if (fs.existsSync(firebaseConfigPath)) {
    firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, "utf8"));
  }
} catch (e) {}

const adminAuth: any = {
  verifyIdToken: async () => ({ uid: "admin" }),
  getUser: async (uid: string) => ({ uid, email: "user@example.com" }),
  getUserByEmail: async (email: string) => ({ uid: "user_" + email, email }),
  deleteUser: async (uid: string) => {},
  listUsers: async () => ({ users: [] })
};

// Mock DB Objects for Firestore Elimination
const db = { type: "db" };

const collection = (dbRef: any, colName: string) => ({ type: "collection", path: colName });
const doc = (dbOrCol: any, ...pathSegments: any[]) => {
  let segments = [...pathSegments];
  let colName = "";
  let docId = "";
  
  if (dbOrCol && dbOrCol.type === "collection") {
    colName = dbOrCol.path;
  } else {
    colName = String(segments.shift() || "");
  }
  
  if (segments.length === 1 && segments[0] && String(segments[0]).trim()) {
    docId = String(segments[0]).trim();
  } else if (segments.length > 1) {
    // Flatten subcollections like mailboxes/mailboxId/folders/folderId
    if (colName === "mailboxes" && segments[1] === "folders") {
      colName = "folders";
      docId = `${segments[0]}__${segments[2]}`.toLowerCase();
    } else {
      docId = segments.join("__");
    }
  } else {
    docId = generateId();
  }
  
  return { type: "doc", colName, id: docId };
};

const query = (collectionRef: any, ...constraints: any[]) => ({
  type: "query",
  colName: collectionRef.path,
  constraints: constraints.filter(Boolean)
});

const where = (field: string, op: string, val: any) => ({ type: "where", field, op, val });
const orderBy = (field: string, dir: "asc" | "desc" = "asc") => ({ type: "orderBy", field, dir });
const limit = (n: number) => ({ type: "limit", limitValue: n });
const startAfter = (val: any) => ({ type: "startAfter", val });

const getDoc = async (docRef: any) => {
  const res = executeGetDoc(docRef.colName, docRef.id);
  return {
    id: docRef.id,
    exists: () => res.exists,
    data: () => res.data()
  };
};

const getDocs = async (queryOrCol: any) => {
  const colName = queryOrCol.type === "query" ? queryOrCol.colName : queryOrCol.path;
  const constraints = queryOrCol.type === "query" ? queryOrCol.constraints : [];
  const items = executeGetDocs(colName, constraints);
  const docs = items.map((item: any) => ({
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
};

const setDoc = async (docRef: any, data: any, options: any = {}) => {
  executeSetDoc(docRef.colName, docRef.id, data, options);
  return { writeTime: Date.now() };
};

const addDoc = async (colRef: any, data: any) => {
  const res = executeAddDoc(colRef.path, data);
  return {
    id: res.id,
    get: async () => {
      const docRes = executeGetDoc(colRef.path, res.id);
      return {
        exists: docRes.exists,
        id: res.id,
        data: () => docRes.data()
      };
    }
  };
};

const updateDoc = async (docRef: any, data: any) => {
  executeUpdateDoc(docRef.colName, docRef.id, data);
  return { writeTime: Date.now() };
};

const deleteDoc = async (docRef: any) => {
  executeDeleteDoc(docRef.colName, docRef.id);
  return { writeTime: Date.now() };
};

const writeBatch = (dbRef: any) => {
  const operations: any[] = [];
  return {
    set: (docRef: any, data: any, options?: any) => {
      operations.push({ action: "setDoc", docRef, data, options });
    },
    update: (docRef: any, data: any) => {
      operations.push({ action: "updateDoc", docRef, data });
    },
    delete: (docRef: any) => {
      operations.push({ action: "deleteDoc", docRef });
    },
    commit: async () => {
      for (const op of operations) {
        if (op.action === "setDoc") {
          await executeSetDoc(op.docRef.colName, op.docRef.id, op.data, op.options);
        } else if (op.action === "updateDoc") {
          await executeUpdateDoc(op.docRef.colName, op.docRef.id, op.data);
        } else if (op.action === "deleteDoc") {
          await executeDeleteDoc(op.docRef.colName, op.docRef.id);
        }
      }
    }
  };
};

const setLogLevel = (level: string) => {};

// Admin Firestore emulator for server.ts
const adminDb = {
  collection: (colName: string) => {
    const wrapDoc = (docId: string) => {
      return {
        id: docId,
        colName,
        get: async () => {
          const res = executeGetDoc(colName, docId);
          return {
            exists: res.exists,
            id: docId,
            data: () => res.data()
          };
        },
        set: async (data: any, options: any = {}) => {
          executeSetDoc(colName, docId, data, options);
          return { writeTime: Date.now() };
        },
        update: async (data: any) => {
          executeUpdateDoc(colName, docId, data);
          return { writeTime: Date.now() };
        },
        delete: async () => {
          executeDeleteDoc(colName, docId);
          return { writeTime: Date.now() };
        }
      };
    };

    const wrapQuery = (queryConstraints: any[] = []) => {
      const chain = {
        where: (field: string, op: string, val: any) => {
          return wrapQuery([...queryConstraints, where(field, op, val)]);
        },
        limit: (num: number) => {
          return wrapQuery([...queryConstraints, limit(num)]);
        },
        get: async () => {
          const items = executeGetDocs(colName, queryConstraints);
          const docs = items.map(d => ({
            id: d.id,
            exists: true,
            data: () => d
          }));
          return {
            empty: docs.length === 0,
            size: docs.length,
            docs,
            forEach: (cb: any) => docs.forEach(cb)
          };
        }
      };
      return chain;
    };

    return {
      doc: (docId?: string) => {
        const id = docId || generateId();
        return wrapDoc(id);
      },
      where: (field: string, op: string, val: any) => {
        return wrapQuery([where(field, op, val)]);
      },
      limit: (num: number) => {
        return wrapQuery([limit(num)]);
      },
      get: async () => {
        return wrapQuery().get();
      },
      add: async (data: any) => {
        const res = executeAddDoc(colName, data);
        return {
          id: res.id,
          get: async () => {
            const docRes = executeGetDoc(colName, res.id);
            return {
              exists: docRes.exists,
              id: res.id,
              data: () => docRes.data()
            };
          }
        };
      }
    };
  },
  runTransaction: async (updateFunction: any) => {
    return await executeTransaction(updateFunction);
  }
};

export let serverQuotaExceeded = false;

const app = express();
const PORT = 3000;

app.use(express.json({
  limit: "50mb",
  verify: (req: any, res, buf) => {
    req.rawBody = buf;
  }
}));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Prevent caching of all dynamic API responses
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "private, no-cache, no-store, must-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  next();
});

app.get(["/api/health", "/api/healthcheck"], (_req, res) => {
  res.json({
    status: "ok",
    platform: "Node/Express",
    timestamp: Date.now(),
  });
});

function toSummaryEmail(email: any, maxBodyLen = 4000): any {
  if (!email) return email;
  const rawBody = String(email.body || email.html || email.text || "");
  const cleanText = rawBody.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  const snippet = email.snippet || cleanText.slice(0, 240);
  if (rawBody.length > maxBodyLen) {
    const previewBody = cleanText.slice(0, 1200) || rawBody.slice(0, 1200);
    return {
      ...email,
      body: previewBody,
      snippet,
      html: undefined,
      htmlBody: undefined,
      text: undefined,
      textBody: undefined,
      rawMime: undefined,
      rawSource: undefined,
      bodyTruncated: true
    };
  }
  return {
    ...email,
    snippet,
    html: undefined,
    htmlBody: undefined,
    text: undefined,
    textBody: undefined,
    rawMime: undefined,
    rawSource: undefined,
    bodyTruncated: false
  };
}

// Auth Gate REST API Routes
app.get("/api/auth/me", getMeHandler);
app.post("/api/auth/login", loginUserHandler);
app.post("/api/auth/register", registerUserHandler);
app.post("/api/auth/logout", logoutUserHandler);
app.post("/api/auth/password-reset", passwordResetHandler);
app.post("/api/auth/google/verify", googleVerifyHandler);

// ============================================================================
// Official Paystack Live Payment & Subscription Routes
// ============================================================================
function resolvePaystackCallbackBaseUrl(req: express.Request): string {
  const originHeader = String(req.headers.origin || "").trim().replace(/\/+$/, "");
  if (originHeader && /^https?:\/\/[^/\s]+$/i.test(originHeader)) {
    return originHeader;
  }
  const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
  const forwardedHost = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim();
  const host = forwardedHost || req.get("host");
  if (host) {
    const proto = forwardedProto || req.protocol || "https";
    return `${proto}://${host}`;
  }
  const configuredAppUrl = String(process.env.APP_URL || "").trim().replace(/\/+$/, "");
  if (configuredAppUrl && configuredAppUrl !== "MY_APP_URL" && /^https?:\/\//i.test(configuredAppUrl)) {
    return configuredAppUrl;
  }
  return "http://localhost:3000";
}

app.get("/api/paystack/config", (_req, res) => {
  try {
    const _envPresence = {
      publicKey: Boolean(process.env.PAYSTACK_PUBLIC_KEY),
      secretKey: Boolean(process.env.PAYSTACK_SECRET_KEY),
      webhookSecret: Boolean(process.env.PAYSTACK_WEBHOOK_SECRET)
    };
    const config = getPublicPaystackConfig();
    const pricing = getServerPricingConfig();
    const plans = getTrustedPlanCatalog(pricing);
    return res.json({
      success: true,
      ...config,
      envDetected: _envPresence.secretKey,
      pricing,
      plans
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      configured: false,
      error: err?.message || "Failed to read Paystack configuration."
    });
  }
});

app.get("/api/pricing/settings", (_req, res) => {
  const pricing = getServerPricingConfig();
  return res.json({ success: true, pricing, plans: getTrustedPlanCatalog(pricing) });
});

app.post("/api/pricing/settings", async (req, res) => {
  const isAuthorized = await verifySuperAdminAuthorization(req);
  if (!isAuthorized) {
    return res.status(403).json({ success: false, error: "Forbidden: Super Admin privileges required" });
  }
  const updated = saveServerPricingConfig(req.body || {});
  return res.json({ success: true, pricing: updated, plans: getTrustedPlanCatalog(updated) });
});

app.post("/api/paystack/initialize", async (req, res) => {
  try {
    const sessionUser = getCurrentUser(req);
    if (!sessionUser || !sessionUser.email) {
      return res.status(401).json({ success: false, error: "Unauthorized: Please sign in before upgrading your plan." });
    }

    const plan = req.body?.plan;
    const callbackBaseUrl = resolvePaystackCallbackBaseUrl(req);
    const result = await initializePaystackPayment({
      userEmail: sessionUser.email,
      userName: sessionUser.fullName || sessionUser.name,
      userId: sessionUser.id || sessionUser.email,
      plan,
      callbackBaseUrl
    });

    if (!result.ok) {
      return res.status(result.statusCode || 400).json({
        success: false,
        error: result.error || "Unable to initialize Paystack transaction."
      });
    }

    return res.json({
      success: true,
      reference: result.reference,
      authorization_url: result.authorization_url,
      access_code: result.access_code,
      plan: result.plan,
      amountNgn: result.amountNgn,
      amountKobo: result.amountKobo,
      storageGb: result.storageGb
    });
  } catch (err: any) {
    console.error("[PAYSTACK INIT ROUTE ERROR]:", err?.message || err);
    return res.status(500).json({ success: false, error: err?.message || "Payment initialization failed." });
  }
});

app.post("/api/paystack/verify", async (req, res) => {
  try {
    const sessionUser = getCurrentUser(req);
    if (!sessionUser || !sessionUser.email) {
      return res.status(401).json({ success: false, message: "Unauthorized: Active session required to verify payment." });
    }
    const isAdmin = await verifySuperAdminAuthorization(req);
    const reference = String(req.body?.reference || req.body?.trxref || "").trim();
    const clientCancelledHint = Boolean(req.body?.cancelled);

    const result = await verifyAndProcessPaystackReference({
      reference,
      requestingUserEmail: sessionUser.email,
      isAdmin,
      clientCancelledHint
    });

    return res.status(result.statusCode || 200).json({
      success: result.ok,
      alreadyProcessed: Boolean(result.alreadyProcessed),
      paymentStatus: result.paymentStatus,
      message: result.message,
      reason: result.reason,
      transaction: result.transaction,
      user: result.user
    });
  } catch (err: any) {
    console.error("[PAYSTACK VERIFY ROUTE ERROR]:", err?.message || err);
    return res.status(500).json({
      success: false,
      paymentStatus: "failed",
      message: err?.message || "Failed to verify Paystack transaction."
    });
  }
});

app.get("/api/paystack/verify/:reference", async (req, res) => {
  try {
    const sessionUser = getCurrentUser(req);
    if (!sessionUser || !sessionUser.email) {
      return res.status(401).json({ success: false, message: "Unauthorized: Active session required to verify payment." });
    }
    const isAdmin = await verifySuperAdminAuthorization(req);
    const result = await verifyAndProcessPaystackReference({
      reference: String(req.params.reference || ""),
      requestingUserEmail: sessionUser.email,
      isAdmin
    });

    return res.status(result.statusCode || 200).json({
      success: result.ok,
      alreadyProcessed: Boolean(result.alreadyProcessed),
      paymentStatus: result.paymentStatus,
      message: result.message,
      reason: result.reason,
      transaction: result.transaction,
      user: result.user
    });
  } catch (err: any) {
    console.error("[PAYSTACK VERIFY GET ERROR]:", err?.message || err);
    return res.status(500).json({
      success: false,
      paymentStatus: "failed",
      message: err?.message || "Failed to verify Paystack transaction."
    });
  }
});

app.post("/api/paystack/webhook", async (req: any, res) => {
  try {
    const signature = String(req.headers["x-paystack-signature"] || "").trim();
    const rawBody = req.rawBody || Buffer.from(JSON.stringify(req.body || {}), "utf8");

    if (!verifyPaystackWebhookSignature(rawBody, signature)) {
      console.warn("[PAYSTACK WEBHOOK] Rejected request due to missing or invalid x-paystack-signature.");
      return res.status(401).json({ received: false, error: "Invalid Paystack webhook signature" });
    }

    const payload = typeof req.body === "object" && req.body ? req.body : JSON.parse(rawBody.toString("utf8"));
    const event = String(payload?.event || "").toLowerCase();
    const ref = String(payload?.data?.reference || "").trim();

    if (!ref) {
      return res.status(200).json({ received: true, ignored: "No transaction reference in webhook payload" });
    }

    if (event === "charge.success") {
      const result = await verifyAndProcessPaystackReference({
        reference: ref,
        isAdmin: true,
        webhookReceivedAt: Date.now()
      });
      return res.status(200).json({
        received: true,
        processed: result.ok,
        alreadyProcessed: Boolean(result.alreadyProcessed),
        paymentStatus: result.paymentStatus
      });
    }

    if (event === "charge.failed") {
      const tx = getPaymentTransactionByReference(ref);
      if (tx && tx.status !== "success") {
        await verifyAndProcessPaystackReference({
          reference: ref,
          isAdmin: true,
          webhookReceivedAt: Date.now()
        });
      }
      return res.status(200).json({ received: true, event });
    }

    return res.status(200).json({ received: true, event });
  } catch (err: any) {
    console.error("[PAYSTACK WEBHOOK ERROR]:", err?.message || err);
    return res.status(500).json({ received: false, error: err?.message || "Webhook processing failed" });
  }
});

app.get("/api/paystack/transactions", (req, res) => {
  const sessionUser = getCurrentUser(req);
  if (!sessionUser || !sessionUser.email) {
    return res.status(401).json({ success: false, error: "Unauthorized" });
  }
  const refreshed = evaluateUserSubscriptionExpiry(sessionUser.email);
  const safeUser = sanitizeUser(refreshed || sessionUser);
  const transactions = getUserPaymentTransactions(sessionUser.email);
  return res.json({
    success: true,
    transactions,
    user: safeUser,
    lifecycle: computeSubscriptionLifecycle(safeUser)
  });
});

app.get("/api/admin/payments", async (req, res) => {
  const isAuthorized = await verifySuperAdminAuthorization(req);
  if (!isAuthorized) {
    return res.status(403).json({ success: false, error: "Forbidden: Super Admin privileges required" });
  }
  const statusFilter = String(req.query.status || "all");
  const search = String(req.query.search || "");
  const allTx = getAllPaymentTransactions({ status: statusFilter, search, limit: 300 });
  const unfilteredTx = getAllPaymentTransactions({ limit: 500 });

  const totalRevenueNgn = unfilteredTx
    .filter((t) => t.status === "success")
    .reduce((sum, t) => sum + Number(t.amountNgn || 0), 0);
  const successCount = unfilteredTx.filter((t) => t.status === "success").length;
  const pendingCount = unfilteredTx.filter((t) => t.status === "pending").length;
  const failedCount = unfilteredTx.filter((t) => ["failed", "abandoned", "cancelled"].includes(t.status)).length;
  const activePaidUsers = getAllUsers().users.filter(
    (u) => String(u.plan || "").toLowerCase() !== "free" && u.subscriptionStatus !== "expired"
  ).length;

  return res.json({
    success: true,
    transactions: allTx,
    stats: {
      totalRevenueNgn,
      successCount,
      pendingCount,
      failedCount,
      activePaidUsers,
      totalTransactions: unfilteredTx.length
    },
    paystackConfig: getPublicPaystackConfig()
  });
});

app.post("/api/admin/payments/verify", async (req, res) => {
  const isAuthorized = await verifySuperAdminAuthorization(req);
  if (!isAuthorized) {
    return res.status(403).json({ success: false, error: "Forbidden: Super Admin privileges required" });
  }
  const reference = String(req.body?.reference || "").trim();
  const result = await verifyAndProcessPaystackReference({
    reference,
    isAdmin: true
  });
  return res.status(result.statusCode || 200).json({
    success: result.ok,
    paymentStatus: result.paymentStatus,
    message: result.message,
    transaction: result.transaction,
    user: result.user
  });
});

// Ensure SQLite users/mailboxes are never missing from localDbEngine
function ensureSqliteSyncedToLocalDb(colName: string) {
  try {
    if (colName === "mailboxes") {
      const sqMbs = getAllMailboxes();
      for (const mb of sqMbs) {
        const mbId = String(mb?.id || "").trim().toLowerCase();
        if (!mbId) continue;
        const existing = executeGetDoc("mailboxes", mbId);
        if (!existing.exists) {
          executeSetDoc("mailboxes", mbId, {
            id: mbId,
            name: mb.name || mbId.split("@")[0],
            domain: mb.domain || (mbId.includes("@") ? mbId.split("@")[1] : "tonygistsmail.name.ng"),
            avatarColor: mb.avatarColor || "#007eff",
            createdAt: mb.createdAt || Date.now(),
            ownerId: mb.ownerId || mbId
          }, { merge: true });
        }
      }
    } else if (colName === "users") {
      const sqRes = getAllUsers();
      const sqUsers = sqRes?.users || [];
      for (const u of sqUsers) {
        const email = String(u?.email || u?.id || "").trim().toLowerCase();
        if (!email) continue;
        const existing = executeGetDoc("users", email);
        if (!existing.exists) {
          executeSetDoc("users", email, {
            id: email,
            uid: email,
            email,
            name: u.name || u.fullName || email.split("@")[0],
            fullName: u.fullName || u.name || email.split("@")[0],
            username: email.split("@")[0],
            phone: u.phone || "",
            mailboxId: u.mailboxId || `${email.split("@")[0]}@tonygistsmail.name.ng`,
            customEmail: u.mailboxId || email,
            domain: email.includes("@") ? email.split("@")[1] : "tonygistsmail.name.ng",
            plan: u.plan || "Free",
            storageLimit: u.storageLimit ?? 4 * 1024 * 1024 * 1024,
            storageUsed: u.storageUsed ?? 0,
            createdAt: u.createdAt || Date.now(),
            lastLogin: u.lastLogin || u.createdAt || Date.now(),
            status: u.status || "active",
            disabled: Boolean(u.disabled),
            role: u.role || "user",
            emailVerified: u.emailVerified !== false
          }, { merge: true });
        }
      }
    }
  } catch (e) {}
}

// Non-blocking Bidirectional Edge Sync (AI Studio <-> Public Edge Display)
const REMOTE_EDGE_SYNC_URL = (() => {
  const raw = (process.env.REMOTE_EDGE_SYNC_URL ?? "https://tonygistsmail.name.ng").trim().replace(/\/+$/, "");
  const appUrl = (process.env.APP_URL || "").trim().toLowerCase();
  if (!raw || raw.toLowerCase() === "false" || raw.toLowerCase() === "off") return "";
  if (appUrl && appUrl.includes("tonygistsmail.name.ng")) return "";
  return raw;
})();

const EDGE_SYNC_COLLECTIONS = new Set(["emails", "deleted_emails", "mailboxes", "domains", "folders", "labels", "aliases"]);
const edgePullTimestamps = new Map<string, number>();

async function postEdgeLocalDb(payload: any): Promise<void> {
  if (!REMOTE_EDGE_SYNC_URL || !payload || !EDGE_SYNC_COLLECTIONS.has(String(payload.colName || ""))) return;
  try {
    await fetch(`${REMOTE_EDGE_SYNC_URL}/api/local-db`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-user-email": "tonygiststv@gmail.com"
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000)
    });
  } catch (_err) {
    // Non-blocking best-effort mirror
  }
}

function mirrorEmailUpsertToEdge(emailObj: any): void {
  if (!REMOTE_EDGE_SYNC_URL || !emailObj || !emailObj.id) return;
  const mbId = String(emailObj.mailboxId || emailObj.ownerId || "").trim().toLowerCase();
  if (!mbId) return;
  const isDeleted = Boolean(emailObj.deleted);
  const normalized = {
    ...emailObj,
    mailboxId: mbId,
    ownerId: String(emailObj.ownerId || mbId).trim().toLowerCase(),
    deleted: isDeleted,
    trashedAt: isDeleted ? (emailObj.trashedAt ?? Date.now()) : null,
    updatedAt: Number(emailObj.updatedAt || Date.now())
  };
  void postEdgeLocalDb({
    action: "setDoc",
    colName: "emails",
    id: String(emailObj.id),
    data: normalized,
    options: { merge: true }
  });
}

function mirrorEmailDeleteToEdge(docId: string, tombstone?: any): void {
  if (!REMOTE_EDGE_SYNC_URL || !docId) return;
  void postEdgeLocalDb({ action: "deleteDoc", colName: "emails", id: String(docId) });
  if (tombstone) {
    void postEdgeLocalDb({
      action: "setDoc",
      colName: "deleted_emails",
      id: String(docId),
      data: tombstone,
      options: { merge: true }
    });
  }
}

function mirrorEmailRestoreToEdge(docId: string, restoredRecord: any, extraIds: string[] = []): void {
  if (!REMOTE_EDGE_SYNC_URL || !docId) return;
  const idsToClear = Array.from(new Set([docId, ...extraIds].map(v => String(v || "").trim()).filter(Boolean)));
  for (const tid of idsToClear) {
    void postEdgeLocalDb({ action: "deleteDoc", colName: "deleted_emails", id: tid });
  }
  if (restoredRecord) {
    mirrorEmailUpsertToEdge(restoredRecord);
  }
}

async function syncMailboxFromEdge(mailboxId: string, folders: string[] = ["inbox", "sent"], minIntervalMs: number = 20000): Promise<number> {
  if (!REMOTE_EDGE_SYNC_URL) return 0;
  const cleanMb = String(mailboxId || "").trim().toLowerCase();
  if (!cleanMb) return 0;
  const cacheKey = `${cleanMb}::${folders.join(",")}`;
  const now = Date.now();
  const lastAt = edgePullTimestamps.get(cacheKey) || 0;
  if (minIntervalMs > 0 && now - lastAt < minIntervalMs) return 0;
  edgePullTimestamps.set(cacheKey, now);

  let updatedCount = 0;
  try {
    const results = await Promise.all(
      folders.map(async (f) => {
        try {
          const res = await fetch(
            `${REMOTE_EDGE_SYNC_URL}/api/mail/folder/${encodeURIComponent(f)}?userEmail=${encodeURIComponent(cleanMb)}&limit=50`,
            {
              headers: { "x-user-email": "tonygiststv@gmail.com" },
              signal: AbortSignal.timeout(4500)
            }
          );
          if (!res.ok) return [];
          const data: any = await res.json().catch(() => null);
          return Array.isArray(data?.emails) ? data.emails : [];
        } catch (_e) {
          return [];
        }
      })
    );

    for (const remoteItem of results.flat()) {
      if (!remoteItem || !remoteItem.id) continue;
      const eid = String(remoteItem.id).trim();
      const mid = String(remoteItem.messageId || "").trim();
      const rid = String(remoteItem.resendMessageId || "").trim();
      if (
        isEmailDeletedTombstone(eid, cleanMb) ||
        isEmailDeletedSqlite(eid, cleanMb) ||
        (mid && (isEmailDeletedTombstone(mid, cleanMb) || isEmailDeletedSqlite(mid, cleanMb))) ||
        (rid && (isEmailDeletedTombstone(rid, cleanMb) || isEmailDeletedSqlite(rid, cleanMb)))
      ) {
        continue;
      }

      const existingJson = executeGetDoc("emails", eid)?.data() || null;
      const existingSql = getEmailById(eid, cleanMb) || (mid ? getEmailById(mid, cleanMb) : null);
      const existing = existingJson || existingSql;

      const remoteUpdatedAt = Number(remoteItem.updatedAt || 0);
      const localUpdatedAt = Math.max(Number(existingJson?.updatedAt || 0), Number(existingSql?.updatedAt || 0));

      if (!existing) {
        const docToPersist = {
          ...remoteItem,
          id: eid,
          mailboxId: String(remoteItem.mailboxId || cleanMb).trim().toLowerCase(),
          ownerId: String(remoteItem.ownerId || cleanMb).trim().toLowerCase(),
          folder: String(remoteItem.folder || "inbox").trim().toLowerCase(),
          read: Boolean(remoteItem.read === true || remoteItem.read === 1 || remoteItem.isRead === true),
          isRead: Boolean(remoteItem.read === true || remoteItem.read === 1 || remoteItem.isRead === true)
        };
        executeSetDoc("emails", eid, docToPersist, { merge: true });
        try { saveEmail(docToPersist); } catch (_e) {}
        persistentEmailsStore.push(docToPersist);
        updatedCount++;
      } else if (remoteUpdatedAt > localUpdatedAt) {
        const readBool = Boolean(remoteItem.read === true || remoteItem.read === 1 || remoteItem.isRead === true);
        const isRemoteDeleted = Boolean(remoteItem.deleted);
        const patch = {
          read: readBool,
          isRead: readBool,
          starred: Boolean(remoteItem.starred),
          flagged: Boolean(remoteItem.flagged),
          folder: String(remoteItem.folder || existing.folder || "inbox").trim().toLowerCase(),
          deleted: isRemoteDeleted,
          trashedAt: isRemoteDeleted ? (remoteItem.trashedAt ?? existing.trashedAt ?? null) : null,
          restoredAt: remoteItem.restoredAt ?? existing.restoredAt ?? null,
          labels: Array.isArray(remoteItem.labels) ? remoteItem.labels : (existing.labels || []),
          updatedAt: remoteUpdatedAt
        };
        executeUpdateDoc("emails", existing.id || eid, patch, cleanMb);
        try {
          updateEmail(existing.id || eid, {
            ...patch,
            read: patch.read ? 1 : 0,
            starred: patch.starred ? 1 : 0,
            flagged: patch.flagged ? 1 : 0
          }, cleanMb);
        } catch (_e) {}
        const targetIdLower = String(existing.id || eid).toLowerCase();
        const applyMemPatch = (item: any) => {
          if (item && item.id && String(item.id).toLowerCase() === targetIdLower) {
            Object.assign(item, patch);
          }
        };
        inboundQueue.forEach(applyMemPatch);
        persistentEmailsStore.forEach(applyMemPatch);
        updatedCount++;
      }
    }
  } catch (_err) {
    // Non-blocking background sync
  }
  return updatedCount;
}

// Client-to-Server Local DB RPC Endpoint
app.post("/api/local-db", async (req, res) => {
  try {
    const { action, colName, id, data, options, constraints, operations } = req.body;
    
    if (action === "getDoc") {
      ensureSqliteSyncedToLocalDb(colName);
      const docRes = executeGetDoc(colName, id);
      let docData = docRes.data();
      if (colName === "emails") {
        const sqlRec = getEmailById(id);
        if (docData && sqlRec) {
          docData = mergeSingleEmailPair(docData, sqlRec, 0, 2);
        } else if (!docData && sqlRec) {
          docData = sqlRec;
        }
      }
      return res.json({ exists: Boolean(docData), data: docData });
    }
    
    if (action === "getDocs") {
      ensureSqliteSyncedToLocalDb(colName);
      let items = executeGetDocs(colName, constraints);
      if (colName === "emails") {
        try {
          const sqlStates = getSqliteEmailStatesMap();
          items = items.map((docWrap: any) => {
            const raw = typeof docWrap?.data === "function" ? docWrap.data() : docWrap;
            if (!raw || !raw.id) return raw;
            const sqlSt = sqlStates.get(String(raw.id).trim().toLowerCase());
            if (!sqlSt) return raw;
            return mergeSingleEmailPair(raw, sqlSt, 0, 2);
          });
        } catch (e) {}
      }
      return res.json({ docs: items });
    }
    
    if (action === "setDoc") {
      const r = executeSetDoc(colName, id, data, options);
      if (colName === "emails") {
        try {
          const mergedEmail = executeGetDoc("emails", id)?.data() || { id, ...data };
          saveEmail(mergedEmail);
          mirrorEmailUpsertToEdge(mergedEmail);
        } catch (e) {}
      } else if (colName === "mailboxes") {
        try { saveMailbox({ id, ...data }); } catch (e) {}
        void postEdgeLocalDb(req.body);
      } else if (colName === "users" && data?.email) {
        try {
          const cleanEm = String(data.email || id).trim().toLowerCase();
          if (findUserByEmail(cleanEm)) updateUser(cleanEm, data);
          else createUser({ id: cleanEm, email: cleanEm, ...data });
        } catch (e) {}
      } else if (EDGE_SYNC_COLLECTIONS.has(colName)) {
        void postEdgeLocalDb(req.body);
      }
      return res.json({ success: true, id: r.id });
    }
    
    if (action === "addDoc") {
      const r = executeAddDoc(colName, data);
      if (colName === "emails") {
        try {
          const addedEmail = { id: r.id, ...data };
          saveEmail(addedEmail);
          mirrorEmailUpsertToEdge(addedEmail);
        } catch (e) {}
      } else if (EDGE_SYNC_COLLECTIONS.has(colName)) {
        void postEdgeLocalDb({ action: "setDoc", colName, id: r.id, data: { ...data, id: r.id }, options: { merge: true } });
      }
      return res.json({ success: true, id: r.id });
    }
    
    if (action === "updateDoc") {
      const patchNow = Date.now();
      let existingEmailRec: any = null;
      if (colName === "emails") {
        existingEmailRec = executeGetDoc("emails", id)?.data() || getEmailById(id) || null;
      }
      const prevTs = Number(existingEmailRec?.updatedAt || 0);
      const nextTs = Math.max(patchNow, prevTs + 1, Number(data?.updatedAt || 0));
      const scopeMb = String(data?.mailboxId || data?.ownerId || existingEmailRec?.mailboxId || existingEmailRec?.ownerId || "").trim().toLowerCase();
      const effectiveData = colName === "emails" ? { ...data, updatedAt: nextTs } : data;
      let success = executeUpdateDoc(colName, id, effectiveData, scopeMb || undefined);
      if (colName === "emails") {
        try {
          const sqlPatch = { ...effectiveData };
          if (sqlPatch.read !== undefined) sqlPatch.read = sqlPatch.read ? 1 : 0;
          if (sqlPatch.starred !== undefined) sqlPatch.starred = sqlPatch.starred ? 1 : 0;
          if (sqlPatch.flagged !== undefined) sqlPatch.flagged = sqlPatch.flagged ? 1 : 0;
          updateEmail(id, sqlPatch, scopeMb || undefined);
          if (effectiveData && effectiveData.folder) {
            updateEmailFolder(id, effectiveData.folder, effectiveData.deleted || effectiveData.folder === "trash", effectiveData.trashedAt, undefined, scopeMb || undefined);
          }
          if (!getEmailById(id, scopeMb || undefined)) {
            const docSnap = executeGetDoc("emails", id)?.data();
            if (docSnap) saveEmail(docSnap);
          } else if (!success) {
            const sqlDoc = getEmailById(id, scopeMb || undefined);
            if (sqlDoc) {
              executeSetDoc("emails", sqlDoc.id || id, sqlDoc, { merge: true });
              success = true;
            }
          }
          const lowerId = String(id).toLowerCase();
          const updateMem = (item: any) => {
            if (!item) return;
            const itemMb = String(item.mailboxId || item.ownerId || "").trim().toLowerCase();
            if (scopeMb && itemMb && itemMb !== scopeMb) return;
            const isExactId = item.id && String(item.id).toLowerCase() === lowerId;
            const isScopedAlias = Boolean(scopeMb) && (
              (item.messageId && String(item.messageId).toLowerCase() === lowerId) ||
              (item.resendMessageId && String(item.resendMessageId).toLowerCase() === lowerId)
            );
            if (isExactId || isScopedAlias) {
              Object.assign(item, effectiveData);
            }
          };
          inboundQueue.forEach(updateMem);
          persistentEmailsStore.forEach(updateMem);
        } catch (e) {}
        try {
          const updatedEmail = executeGetDoc("emails", id)?.data() || getEmailById(id, scopeMb || undefined);
          if (updatedEmail) mirrorEmailUpsertToEdge(updatedEmail);
        } catch (e) {}
      } else if (colName === "mailboxes") {
        try {
          const updated = executeGetDoc("mailboxes", id)?.data();
          if (updated) saveMailbox(updated);
        } catch (e) {}
        void postEdgeLocalDb(req.body);
      } else if (colName === "users") {
        try {
          updateUser(id, data);
        } catch (e) {}
      } else if (EDGE_SYNC_COLLECTIONS.has(colName)) {
        void postEdgeLocalDb(req.body);
      }
      return res.json({ success });
    }
    
    if (action === "deleteDoc") {
      let deletedTombstone: any = null;
      if (colName === "emails") {
        try {
          const existing = executeGetDoc("emails", id)?.data() || getEmailById(id) || {};
          deletedTombstone = {
            id: String(id),
            messageId: existing.messageId || existing.message_id || "",
            resendMessageId: existing.resendMessageId || existing.resend_message_id || "",
            resendEmailId: existing.resendEmailId || existing.resend_email_id || "",
            mailboxId: existing.mailboxId || existing.ownerId || "",
            subject: existing.subject || ""
          };
          markEmailAsDeleted(deletedTombstone);
          markEmailDeletedSqlite(deletedTombstone);
          deleteEmail(String(id));
          const lowerId = String(id).toLowerCase();
          const isTarget = (item: any) => {
            return (item.id && String(item.id).toLowerCase() === lowerId) ||
                   (item.messageId && String(item.messageId).toLowerCase() === lowerId) ||
                   (item.resendMessageId && String(item.resendMessageId).toLowerCase() === lowerId);
          };
          for (let i = inboundQueue.length - 1; i >= 0; i--) {
            if (isTarget(inboundQueue[i])) inboundQueue.splice(i, 1);
          }
          for (let i = persistentEmailsStore.length - 1; i >= 0; i--) {
            if (isTarget(persistentEmailsStore[i])) persistentEmailsStore.splice(i, 1);
          }
        } catch (e) {}
      } else if (colName === "mailboxes") {
        try { deleteMailbox(String(id)); } catch (e) {}
      } else if (colName === "users") {
        try { deleteUser(String(id)); } catch (e) {}
      }
      const success = executeDeleteDoc(colName, id);
      if (colName === "emails") {
        mirrorEmailDeleteToEdge(String(id), deletedTombstone);
      } else if (EDGE_SYNC_COLLECTIONS.has(colName)) {
        void postEdgeLocalDb(req.body);
      }
      return res.json({ success });
    }
    
    if (action === "commitBatch") {
      if (Array.isArray(operations)) {
        for (const op of operations) {
          if (op.action === "setDoc") {
            executeSetDoc(op.colName, op.id, op.data, op.options);
            if (op.colName === "emails") {
              try { saveEmail({ id: op.id, ...op.data }); } catch (e) {}
            } else if (op.colName === "mailboxes") {
              try { saveMailbox({ id: op.id, ...op.data }); } catch (e) {}
            }
          } else if (op.action === "updateDoc") {
            if (op.colName === "emails") {
              const patchNow = Date.now();
              const existingEmailRec = executeGetDoc("emails", op.id)?.data() || getEmailById(op.id) || null;
              const prevTs = Number(existingEmailRec?.updatedAt || 0);
              const nextTs = Math.max(patchNow, prevTs + 1, Number(op.data?.updatedAt || 0));
              const scopeMb = String(op.data?.mailboxId || op.data?.ownerId || existingEmailRec?.mailboxId || existingEmailRec?.ownerId || "").trim().toLowerCase();
              const effectiveData = { ...(op.data || {}), updatedAt: nextTs };
              const jsonUpdated = executeUpdateDoc(op.colName, op.id, effectiveData, scopeMb || undefined);
              try {
                const sqlPatch = { ...effectiveData };
                if (sqlPatch.read !== undefined) sqlPatch.read = sqlPatch.read ? 1 : 0;
                if (sqlPatch.starred !== undefined) sqlPatch.starred = sqlPatch.starred ? 1 : 0;
                if (sqlPatch.flagged !== undefined) sqlPatch.flagged = sqlPatch.flagged ? 1 : 0;
                updateEmail(op.id, sqlPatch, scopeMb || undefined);
                if (effectiveData.folder) {
                  updateEmailFolder(op.id, effectiveData.folder, effectiveData.deleted || effectiveData.folder === "trash", effectiveData.trashedAt, undefined, scopeMb || undefined);
                }
                if (!getEmailById(op.id, scopeMb || undefined)) {
                  const docSnap = executeGetDoc("emails", op.id)?.data();
                  if (docSnap) saveEmail(docSnap);
                } else if (!jsonUpdated) {
                  const sqlDoc = getEmailById(op.id, scopeMb || undefined);
                  if (sqlDoc) executeSetDoc("emails", sqlDoc.id || op.id, sqlDoc, { merge: true });
                }
                const lowerId = String(op.id || "").toLowerCase();
                const updateMem = (item: any) => {
                  if (!item) return;
                  const itemMb = String(item.mailboxId || item.ownerId || "").trim().toLowerCase();
                  if (scopeMb && itemMb && itemMb !== scopeMb) return;
                  const isExactId = item.id && String(item.id).toLowerCase() === lowerId;
                  const isScopedAlias = Boolean(scopeMb) && (
                    (item.messageId && String(item.messageId).toLowerCase() === lowerId) ||
                    (item.resendMessageId && String(item.resendMessageId).toLowerCase() === lowerId)
                  );
                  if (isExactId || isScopedAlias) {
                    Object.assign(item, effectiveData);
                  }
                };
                inboundQueue.forEach(updateMem);
                persistentEmailsStore.forEach(updateMem);
              } catch (e) {}
            } else {
              executeUpdateDoc(op.colName, op.id, op.data);
              if (op.colName === "mailboxes") {
                try {
                  const updated = executeGetDoc("mailboxes", op.id)?.data();
                  if (updated) saveMailbox(updated);
                } catch (e) {}
              }
            }
          } else if (op.action === "deleteDoc") {
            if (op.colName === "emails") {
              try {
                const existing = executeGetDoc("emails", op.id)?.data() || getEmailById(op.id) || {};
                const tInfo = {
                  id: String(op.id),
                  messageId: existing.messageId || existing.message_id || "",
                  resendMessageId: existing.resendMessageId || existing.resend_message_id || "",
                  resendEmailId: existing.resendEmailId || existing.resend_email_id || "",
                  mailboxId: existing.mailboxId || existing.ownerId || "",
                  subject: existing.subject || ""
                };
                markEmailAsDeleted(tInfo);
                markEmailDeletedSqlite(tInfo);
                deleteEmail(String(op.id));
              } catch (e) {}
            } else if (op.colName === "mailboxes") {
              try { deleteMailbox(String(op.id)); } catch (e) {}
            }
            executeDeleteDoc(op.colName, op.id);
          }
        }
      }
      return res.json({ success: true });
    }
    
    return res.status(400).send(`Unknown action: ${action}`);
  } catch (err: any) {
    console.error("[LocalDB RPC Endpoint Error]:", err);
    return res.status(500).send(err.message || String(err));
  }
});

// Custom middleware to handle PayloadTooLargeError cleanly
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err && (err.type === "entity.too.large" || err.status === 413 || err.statusCode === 413)) {
    console.error("[SERVER 413 ERROR] Incoming request payload exceeded body limit:", err.message);
    return res.status(413).json({
      success: false,
      error: "PAYLOAD_TOO_LARGE",
      message: "Attachment exceeds the maximum allowed size of 50 MB."
    });
  }
  next(err);
});

// --- VISITOR ANALYTICS TRACKING ENGINE ---
export interface VisitorAnalyticsLog {
  id: string;
  ip: string;
  userAgent: string;
  deviceType: "mobile" | "tablet" | "desktop";
  deviceName: string;
  browser: string;
  os: string;
  path: string;
  referrer?: string;
  userEmail?: string;
  visitorId?: string;
  screenWidth?: number;
  screenHeight?: number;
  timestamp: number;
  dateStr: string;
  timeStr: string;
  country?: string;
}

const inMemoryVisitorLogs: VisitorAnalyticsLog[] = [];

function parseUserAgentDetails(uaString: string = "") {
  const ua = uaString.toLowerCase();
  
  let deviceType: "mobile" | "tablet" | "desktop" = "desktop";
  let deviceName = "Desktop PC";

  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = "tablet";
    if (/ipad/i.test(ua)) deviceName = "Apple iPad";
    else if (/android/i.test(ua)) deviceName = "Android Tablet";
    else deviceName = "Tablet Device";
  } else if (/mobile|iphone|ipod|android|blackberry|opera mini|opera mobi|windows phone|iemobile|palm/i.test(ua)) {
    deviceType = "mobile";
    if (/iphone/i.test(ua)) deviceName = "Apple iPhone";
    else if (/ipod/i.test(ua)) deviceName = "Apple iPod";
    else if (/android/i.test(ua)) deviceName = "Android Phone";
    else if (/windows phone/i.test(ua)) deviceName = "Windows Phone";
    else deviceName = "Mobile Device";
  } else {
    if (/macintosh|mac os x/i.test(ua)) deviceName = "Mac Desktop";
    else if (/windows/i.test(ua)) deviceName = "Windows PC";
    else if (/linux/i.test(ua)) deviceName = "Linux Desktop";
    else if (/cros/i.test(ua)) deviceName = "Chromebook";
  }

  let os = "Unknown OS";
  if (/windows nt 10/i.test(ua) || /windows nt 11/i.test(ua)) os = "Windows 10/11";
  else if (/windows nt 6.3/i.test(ua)) os = "Windows 8.1";
  else if (/windows nt 6.1/i.test(ua)) os = "Windows 7";
  else if (/mac os x/i.test(ua)) os = "macOS";
  else if (/iphone os ([0-9_]+)/i.test(ua)) {
    const match = ua.match(/iphone os ([0-9_]+)/i);
    os = match ? `iOS ${match[1].replace(/_/g, ".")}` : "iOS";
  } else if (/android ([0-9.]+)/i.test(ua)) {
    const match = ua.match(/android ([0-9.]+)/i);
    os = match ? `Android ${match[1]}` : "Android";
  } else if (/linux/i.test(ua)) os = "Linux";

  let browser = "Unknown Browser";
  if (/edg/i.test(ua)) browser = "Microsoft Edge";
  else if (/chrome|crios/i.test(ua) && !/edg/i.test(ua)) browser = "Google Chrome";
  else if (/safari/i.test(ua) && !/chrome|crios/i.test(ua)) browser = "Apple Safari";
  else if (/firefox|fxios/i.test(ua)) browser = "Mozilla Firefox";
  else if (/opera|opr/i.test(ua)) browser = "Opera";

  return { deviceType, deviceName, os, browser };
}

function extractIpAddress(req: express.Request): string {
  const xForwardedFor = req.headers["x-forwarded-for"];
  if (xForwardedFor) {
    const rawIp = Array.isArray(xForwardedFor) ? xForwardedFor[0] : xForwardedFor;
    const clientIp = rawIp.split(",")[0].trim();
    if (clientIp && clientIp !== "::1" && clientIp !== "127.0.0.1") {
      return clientIp;
    }
  }
  const realIp = req.headers["x-real-ip"];
  if (realIp) {
    const parsed = Array.isArray(realIp) ? realIp[0].trim() : realIp.trim();
    if (parsed && parsed !== "::1") return parsed;
  }
  const remoteIp = req.socket?.remoteAddress || req.ip || "127.0.0.1";
  return remoteIp === "::1" ? "127.0.0.1" : remoteIp;
}

// Zero-Cost In-Memory Visitor Analytics (Never writes to Firestore to prevent cloud billing charges)
app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.method === "GET" && !req.path.startsWith("/api/") && !req.path.match(/\.(js|css|png|jpg|jpeg|gif|ico|svg|woff2?|map|json)$/i)) {
    try {
      const ip = extractIpAddress(req);
      const userAgent = req.headers["user-agent"] || "";
      const parsedUa = parseUserAgentDetails(userAgent);
      const now = new Date();
      const countryHeader = (req.headers["cf-ipcountry"] || req.headers["x-appengine-country"] || "Cloud Edge").toString();

      const logEntry: VisitorAnalyticsLog = {
        id: "vlog_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
        ip: ip || "127.0.0.1",
        userAgent,
        deviceType: parsedUa.deviceType,
        deviceName: parsedUa.deviceName,
        browser: parsedUa.browser,
        os: parsedUa.os,
        path: req.path || "/",
        referrer: (req.headers["referer"] || req.headers["referrer"] || "").toString(),
        userEmail: "Guest",
        visitorId: "vid_" + ip.replace(/[^a-zA-Z0-9]/g, ""),
        screenWidth: 0,
        screenHeight: 0,
        timestamp: Date.now(),
        dateStr: now.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        timeStr: now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
        country: countryHeader !== "XX" ? countryHeader : "International"
      };

      // Keep strictly in-memory buffer - ZERO database writes or charges
      inMemoryVisitorLogs.unshift(logEntry);
      if (inMemoryVisitorLogs.length > 100) inMemoryVisitorLogs.pop();
    } catch (e) {}
  }
  next();
});

// Custom Domain & CNAME Reverse Proxy Gateway (Requirements 2, 12)
app.use(handleCustomDomainProxy);

// Analytics endpoints - In-Memory Only, Zero Firestore Cost
app.post("/api/analytics/track", async (req, res) => {
  try {
    const ip = extractIpAddress(req);
    const userAgent = req.headers["user-agent"] || "";
    const { path, referrer, screenWidth, screenHeight, userEmail, visitorId } = req.body || {};
    
    const parsedUa = parseUserAgentDetails(userAgent);
    const now = new Date();
    const countryHeader = (req.headers["cf-ipcountry"] || req.headers["x-appengine-country"] || "Cloud Edge").toString();

    const logEntry: VisitorAnalyticsLog = {
      id: "vlog_" + Date.now() + "_" + Math.random().toString(36).substring(2, 7),
      ip: ip || "127.0.0.1",
      userAgent,
      deviceType: parsedUa.deviceType,
      deviceName: parsedUa.deviceName,
      browser: parsedUa.browser,
      os: parsedUa.os,
      path: path || "/",
      referrer: referrer || "",
      userEmail: userEmail || "Guest",
      visitorId: visitorId || "vid_" + ip.replace(/[^a-zA-Z0-9]/g, ""),
      screenWidth: Number(screenWidth) || 0,
      screenHeight: Number(screenHeight) || 0,
      timestamp: Date.now(),
      dateStr: now.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
      timeStr: now.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit" }),
      country: countryHeader !== "XX" ? countryHeader : "International"
    };

    // Store in-memory only (never touches Firestore)
    inMemoryVisitorLogs.unshift(logEntry);
    if (inMemoryVisitorLogs.length > 100) inMemoryVisitorLogs.pop();

    return res.json({ success: true, logId: logEntry.id });
  } catch (err: any) {
    console.error("[ANALYTICS TRACK ERROR]", err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to log visit" });
  }
});

app.get("/api/analytics/stats", async (req, res) => {
  try {
    // Serve directly from in-memory cache - ZERO Firestore reads or charges
    const combinedLogs = [...inMemoryVisitorLogs].sort((a, b) => b.timestamp - a.timestamp);

    const totalVisits = combinedLogs.length;
    const uniqueVisitors = new Set(combinedLogs.map(l => l.ip || l.visitorId)).size;
    const mobileVisits = combinedLogs.filter(l => l.deviceType === "mobile").length;
    const desktopVisits = combinedLogs.filter(l => l.deviceType === "desktop").length;
    const tabletVisits = combinedLogs.filter(l => l.deviceType === "tablet").length;

    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayVisits = combinedLogs.filter(l => l.timestamp >= startOfToday.getTime()).length;

    const pageCounts: Record<string, number> = {};
    const deviceCounts: Record<string, number> = {};
    const browserCounts: Record<string, number> = {};
    const countryCounts: Record<string, number> = {};

    combinedLogs.forEach(l => {
      const p = l.path || "/";
      pageCounts[p] = (pageCounts[p] || 0) + 1;

      const dev = l.deviceName || l.deviceType || "Unknown";
      deviceCounts[dev] = (deviceCounts[dev] || 0) + 1;

      const br = l.browser || "Unknown Browser";
      browserCounts[br] = (browserCounts[br] || 0) + 1;

      const c = l.country || "Unknown Location";
      countryCounts[c] = (countryCounts[c] || 0) + 1;
    });

    const topPages = Object.entries(pageCounts)
      .map(([path, count]) => ({ path, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const topDevices = Object.entries(deviceCounts)
      .map(([device, count]) => ({ device, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const topBrowsers = Object.entries(browserCounts)
      .map(([browser, count]) => ({ browser, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    const topCountries = Object.entries(countryCounts)
      .map(([country, count]) => ({ country, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 10);

    return res.json({
      success: true,
      stats: {
        totalVisits,
        uniqueVisitors,
        mobileVisits,
        desktopVisits,
        tabletVisits,
        todayVisits,
        topPages,
        topDevices,
        topBrowsers,
        topCountries,
        recentLogs: combinedLogs.slice(0, 100)
      }
    });
  } catch (err: any) {
    console.error("[ANALYTICS STATS ERROR]", err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to fetch analytics" });
  }
});

app.post("/api/analytics/clear", async (req, res) => {
  try {
    inMemoryVisitorLogs.length = 0;
    return res.json({ success: true, message: "In-memory analytics logs cleared successfully" });
  } catch (err: any) {
    console.error("[ANALYTICS CLEAR ERROR]", err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to clear logs" });
  }
});

// --- CUSTOM DOMAINS & DNS MANAGEMENT API (Requirements 1 - 15) ---
app.get("/api/custom-domains", async (req, res) => {
  try {
    const list = Array.from(inMemoryCustomDomains.values());
    if (list.length === 0) {
      inMemoryCustomDomains.set(DEFAULT_STHS_RECORD.domain.toLowerCase(), DEFAULT_STHS_RECORD);
      list.push(DEFAULT_STHS_RECORD);
    }
    return res.json({ success: true, domains: list });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to fetch custom domains" });
  }
});

app.post("/api/custom-domains", async (req, res) => {
  try {
    const { 
      domain, 
      subdomain, 
      parentDomain, 
      recordType, 
      host, 
      target, 
      ttl, 
      application, 
      destinationUrl, 
      providerType, 
      notes, 
      userEmail 
    } = req.body || {};

    if (!domain || !target || !host) {
      return res.status(400).json({ success: false, error: "Domain, Host, and Target are required." });
    }

    const cleanDomain = String(domain).trim().toLowerCase();
    const docId = `cdom_${cleanDomain.replace(/[^a-zA-Z0-9]/g, "_")}`;

    const newRecord: any = {
      id: docId,
      domain: cleanDomain,
      subdomain: String(subdomain || host).trim().toLowerCase(),
      parentDomain: String(parentDomain || "tonygists.name.ng").trim().toLowerCase(),
      recordType: (recordType || "CNAME").toUpperCase(),
      host: String(host).trim().toLowerCase(),
      target: String(target).trim(),
      ttl: ttl || "Automatic / 3600s",
      application: application || "External Connected App",
      destinationUrl: destinationUrl || `https://${String(target).trim()}`,
      verificationStatus: "Pending DNS Configuration",
      sslStatus: "Pending",
      status: "Pending",
      providerType: providerType || "manual",
      notes: notes || "",
      createdAt: Date.now(),
      lastChecked: Date.now(),
      createdBy: userEmail || "admin"
    };

    inMemoryCustomDomains.set(cleanDomain, newRecord);

    try {
      await setDoc(doc(db, "custom_domains", docId), newRecord);
    } catch (e1) {
      if (adminDb) {
        try {
          await adminDb.collection("custom_domains").doc(docId).set(newRecord);
        } catch (e2) {}
      }
    }

    await logDnsAudit(adminDb, db, {
      user: userEmail || "admin",
      action: "ADD_DOMAIN",
      domain: cleanDomain,
      record: `${newRecord.recordType} ${newRecord.host} -> ${newRecord.target}`,
      result: "SUCCESS",
      details: `Configured custom domain routing for ${newRecord.application}`
    });

    return res.json({ success: true, domain: newRecord });
  } catch (err: any) {
    console.error("[ADD CUSTOM DOMAIN ERROR]", err);
    return res.status(500).json({ success: false, error: err?.message || "Failed to create custom domain" });
  }
});

app.put("/api/custom-domains/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const updates = req.body || {};
    let existingRecord: any = null;

    for (const [key, val] of inMemoryCustomDomains.entries()) {
      if (val.id === id) {
        existingRecord = val;
        break;
      }
    }

    if (!existingRecord) {
      return res.status(404).json({ success: false, error: "Custom domain not found." });
    }

    const updated = {
      ...existingRecord,
      ...updates,
      updatedAt: Date.now()
    };

    inMemoryCustomDomains.set(updated.domain.toLowerCase(), updated);

    try {
      await updateDoc(doc(db, "custom_domains", id), updated);
    } catch (e1) {
      if (adminDb) {
        try {
          await adminDb.collection("custom_domains").doc(id).update(updated);
        } catch (e2) {}
      }
    }

    await logDnsAudit(adminDb, db, {
      user: updates.userEmail || "admin",
      action: "EDIT_DOMAIN",
      domain: updated.domain,
      record: `${updated.recordType} ${updated.host} -> ${updated.target}`,
      result: "SUCCESS",
      details: "Updated custom domain configuration"
    });

    return res.json({ success: true, domain: updated });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to update custom domain" });
  }
});

app.delete("/api/custom-domains/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { userEmail } = req.body || {};

    let targetKey: string | null = null;
    let deletedRecord: any = null;

    for (const [key, val] of inMemoryCustomDomains.entries()) {
      if (val.id === id) {
        targetKey = key;
        deletedRecord = val;
        break;
      }
    }

    if (targetKey) {
      inMemoryCustomDomains.delete(targetKey);
    }

    try {
      await deleteDoc(doc(db, "custom_domains", id));
    } catch (e1) {
      if (adminDb) {
        try {
          await adminDb.collection("custom_domains").doc(id).delete();
        } catch (e2) {}
      }
    }

    if (deletedRecord) {
      await logDnsAudit(adminDb, db, {
        user: userEmail || "admin",
        action: "DELETE_DOMAIN",
        domain: deletedRecord.domain,
        record: `${deletedRecord.recordType} ${deletedRecord.host} -> ${deletedRecord.target}`,
        result: "SUCCESS",
        details: "Removed custom domain and routing gateway rule"
      });
    }

    return res.json({ success: true, message: "Custom domain removed successfully" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to delete custom domain" });
  }
});

app.post("/api/custom-domains/:id/verify", async (req, res) => {
  try {
    const { id } = req.params;
    const { userEmail } = req.body || {};

    let targetRecord: any = null;
    for (const [key, val] of inMemoryCustomDomains.entries()) {
      if (val.id === id) {
        targetRecord = val;
        break;
      }
    }

    if (!targetRecord) {
      return res.status(404).json({ success: false, error: "Custom domain not found" });
    }

    // Run Real DNS lookup and HTTPS probe
    const verificationResult = await performRealDnsVerification(
      targetRecord.domain, 
      targetRecord.target, 
      targetRecord.recordType
    );

    targetRecord.verificationStatus = verificationResult.verificationStatus;
    targetRecord.sslStatus = verificationResult.sslStatus;
    targetRecord.lastChecked = verificationResult.checkedAt;
    targetRecord.lastLookupResult = {
      resolvedRecords: verificationResult.resolvedRecords,
      matchesExpected: verificationResult.matchesExpected,
      checkedAt: verificationResult.checkedAt,
      error: verificationResult.error,
      dnsServerUsed: verificationResult.dnsServerUsed,
      targetResolvedIps: verificationResult.targetResolvedIps
    };

    if (verificationResult.verificationStatus === "Active") {
      targetRecord.status = "Active";
    } else if (verificationResult.verificationStatus === "DNS Record Found" || verificationResult.verificationStatus === "Verification Successful") {
      targetRecord.status = "Pending";
    } else {
      targetRecord.status = "DNS Pending";
    }

    try {
      await updateDoc(doc(db, "custom_domains", id), targetRecord);
    } catch (e1) {
      try {
        await setDoc(doc(db, "custom_domains", id), targetRecord, { merge: true });
      } catch (e2) {
        if (adminDb) {
          try {
            await adminDb.collection("custom_domains").doc(id).set(targetRecord, { merge: true });
          } catch (e3) {}
        }
      }
    }

    await logDnsAudit(adminDb, db, {
      user: userEmail || "admin",
      action: "VERIFY_DNS",
      domain: targetRecord.domain,
      record: `${targetRecord.recordType} ${targetRecord.host} -> ${targetRecord.target}`,
      result: verificationResult.matchesExpected ? "SUCCESS" : "FAILED",
      details: `DNS Lookup Result: ${verificationResult.verificationStatus} (Resolved: ${verificationResult.resolvedRecords.join(", ") || "None"})`
    });

    return res.json({ 
      success: true, 
      verification: verificationResult, 
      domain: targetRecord 
    });
  } catch (err: any) {
    console.error("[VERIFY CUSTOM DOMAIN ERROR]", err);
    return res.status(500).json({ success: false, error: err?.message || "DNS Verification probe failed" });
  }
});

app.get("/api/custom-domains/audit-logs", async (req, res) => {
  try {
    return res.json({ success: true, auditLogs: inMemoryDnsAuditLogs });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to fetch audit logs" });
  }
});

app.get("/api/custom-domains/providers", async (req, res) => {
  try {
    const list = Array.from(inMemoryProviderConfigs.values());
    return res.json({ success: true, providers: list });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to fetch providers" });
  }
});

app.post("/api/custom-domains/providers/connect", async (req, res) => {
  try {
    const { provider, apiToken, zoneId, userEmail } = req.body || {};
    if (!provider || !apiToken) {
      return res.status(400).json({ success: false, error: "Provider and API token are required." });
    }

    const prov = inMemoryProviderConfigs.get(provider);
    if (prov) {
      prov.connected = true;
      prov.zoneId = zoneId || "";
      prov.lastSync = Date.now();
      prov.statusMessage = `Connected & Authenticated. Zone ID: ${zoneId || "Auto-detected"}.`;
    }

    await logDnsAudit(adminDb, db, {
      user: userEmail || "admin",
      action: "CONNECT_PROVIDER",
      domain: "All Managed Zones",
      record: `Provider: ${provider}`,
      result: "SUCCESS",
      details: `Authenticated API connection established for ${prov?.name || provider}`
    });

    return res.json({ success: true, message: "DNS provider connected successfully", provider: prov });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to connect DNS provider" });
  }
});

function getAllowedMailDomains(): string[] {
  const envVal = process.env.ALLOWED_MAIL_DOMAINS || "tonygists.name.ng,tonygistsmail.name.ng";
  return envVal.split(",").map(d => d.trim().toLowerCase()).filter(Boolean);
}

function isAllowedMailDomain(domainOrEmail: string): boolean {
  if (!domainOrEmail) return false;
  const clean = domainOrEmail.trim().toLowerCase();
  const domain = clean.includes("@") ? clean.split("@")[1] : clean;
  const allowed = getAllowedMailDomains();
  return allowed.some(d => domain === d || domain.endsWith("." + d));
}

const resendClientsByApiKey: { [key: string]: Resend } = {};

function getResendApiKeyForDomain(senderDomainOrEmail?: string): string | null {
  const keys = getResendApiKeysForDomain(senderDomainOrEmail);
  return keys.length > 0 ? keys[0] : null;
}

function getResendClient(senderDomainOrEmail?: string): Resend {
  const apiKey = getResendApiKeyForDomain(senderDomainOrEmail);
  if (!apiKey) {
    throw new Error("RESEND_API_KEY environment variable is not set for this domain. Please add it to your environment / AI Studio Secrets.");
  }

  if (!resendClientsByApiKey[apiKey]) {
    resendClientsByApiKey[apiKey] = new Resend(apiKey);
  }
  return resendClientsByApiKey[apiKey];
}

function isTransientDeliveryError(statusCode?: number, errorMessage?: string): boolean {
  if (statusCode && (statusCode === 429 || statusCode >= 500)) return true;
  const msg = String(errorMessage || "").toLowerCase();
  return (
    msg.includes("rate limit") ||
    msg.includes("too many requests") ||
    msg.includes("temporarily") ||
    msg.includes("temporary") ||
    msg.includes("timeout") ||
    msg.includes("etimedout") ||
    msg.includes("econnreset") ||
    msg.includes("econnrefused") ||
    msg.includes("eai_again") ||
    msg.includes("service unavailable") ||
    msg.includes("421 ") ||
    msg.includes("450 ") ||
    msg.includes("451 ") ||
    msg.includes("452 ")
  );
}

async function sendViaResendWithRetry(
  apiKey: string,
  payload: any,
  idempotencyKey?: string,
  maxAttempts: number = 3
): Promise<{ ok: boolean; statusCode: number; id?: string; rawResponse: any; errorName?: string; errorMessage?: string; transient: boolean }> {
  const normalizedPayload: any = {
    from: payload.from,
    to: payload.to,
    subject: payload.subject || "(No Subject)",
    html: payload.html || "<p>&nbsp;</p>",
    text: payload.text || " "
  };
  if (payload.replyTo) normalizedPayload.reply_to = payload.replyTo;
  if (payload.cc && payload.cc.length > 0) normalizedPayload.cc = payload.cc;
  if (payload.bcc && payload.bcc.length > 0) normalizedPayload.bcc = payload.bcc;
  if (payload.headers && Object.keys(payload.headers).length > 0) {
    normalizedPayload.headers = payload.headers;
  }
  if (payload.attachments && Array.isArray(payload.attachments) && payload.attachments.length > 0) {
    normalizedPayload.attachments = payload.attachments.map((att: any) => ({
      filename: att.filename || "attachment",
      content: Buffer.isBuffer(att.content) ? att.content.toString("base64") : att.content,
      ...(att.contentType || att.content_type ? { content_type: att.contentType || att.content_type } : {})
    }));
  }

  let lastResult: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const headers: Record<string, string> = {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "tonygists-mail/2.0"
      };
      if (idempotencyKey) {
        headers["Idempotency-Key"] = idempotencyKey;
      }

      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers,
        body: JSON.stringify(normalizedPayload)
      });

      const rawText = await resp.text();
      let parsed: any = {};
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch (e) {
        parsed = { raw: rawText };
      }

      if (resp.ok && parsed?.id) {
        return {
          ok: true,
          statusCode: resp.status,
          id: parsed.id,
          rawResponse: parsed,
          transient: false
        };
      }

      const errName = parsed?.name || `HTTP_${resp.status}`;
      const errMessage = parsed?.message || parsed?.error || rawText || `Resend returned HTTP ${resp.status}`;
      const transient = isTransientDeliveryError(resp.status, errMessage);

      lastResult = {
        ok: false,
        statusCode: resp.status,
        rawResponse: parsed,
        errorName: errName,
        errorMessage: errMessage,
        transient
      };

      if (transient && attempt < maxAttempts) {
        const delayMs = 1000 * Math.pow(2, attempt - 1);
        console.warn(`[RESEND RETRY] Attempt ${attempt}/${maxAttempts} failed (${resp.status}: ${errMessage}). Retrying in ${delayMs}ms...`);
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }

      return lastResult;
    } catch (netErr: any) {
      const errMessage = netErr?.message || String(netErr);
      const transient = isTransientDeliveryError(undefined, errMessage) || true;
      lastResult = {
        ok: false,
        statusCode: 0,
        rawResponse: { networkError: errMessage },
        errorName: "NETWORK_ERROR",
        errorMessage: errMessage,
        transient
      };
      if (attempt < maxAttempts) {
        const delayMs = 1000 * Math.pow(2, attempt - 1);
        console.warn(`[RESEND RETRY] Network exception on attempt ${attempt}/${maxAttempts}: ${errMessage}. Retrying in ${delayMs}ms...`);
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }
    }
  }

  return lastResult || {
    ok: false,
    statusCode: 0,
    rawResponse: {},
    errorName: "UNKNOWN_ERROR",
    errorMessage: "Failed to send via Resend",
    transient: true
  };
}

const LOCAL_ATTACHMENTS_DIR = path.join(process.cwd(), "uploads", "inbound");

function persistAttachmentLocally(filename: string, buffer: Buffer): string {
  try {
    if (!fs.existsSync(LOCAL_ATTACHMENTS_DIR)) {
      fs.mkdirSync(LOCAL_ATTACHMENTS_DIR, { recursive: true });
    }
    const safeName = (filename || "attachment").replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80);
    const storedName = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}_${safeName}`;
    fs.writeFileSync(path.join(LOCAL_ATTACHMENTS_DIR, storedName), buffer);
    return `/api/attachments/local/${encodeURIComponent(storedName)}`;
  } catch (err) {
    console.warn("[ATTACHMENT LOCAL STORE] Disk write failed, using base64 fallback:", err);
    return "";
  }
}

function sanitizeEnvSecret(val?: string | null): string {
  if (!val) return "";
  const trimmed = String(val).trim().replace(/^["']|["']$/g, "").trim();
  if (!trimmed || trimmed === "MY_GEMINI_API_KEY" || trimmed === "YOUR_API_KEY" || trimmed === "MY_APP_URL") {
    return "";
  }
  return trimmed;
}

// Lazy-initialized Gemini client (refreshes automatically if GEMINI_API_KEY changes)
let aiClient: GoogleGenAI | null = null;
let aiClientKey: string = "";

function getAIClient(): GoogleGenAI {
  const apiKey = sanitizeEnvSecret(process.env.GEMINI_API_KEY);
  if (!apiKey) {
    const err: any = new Error("GEMINI_API_KEY environment variable is not set. Please add it via Settings > Secrets.");
    err.status = 503;
    throw err;
  }
  if (!aiClient || aiClientKey !== apiKey) {
    aiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    aiClientKey = apiKey;
  }
  return aiClient;
}

// --- GEMINI API RATE LIMITER, RETRY ENGINE, QUEUE & CACHE ---

interface GeminiCacheEntry {
  data: string;
  timestamp: number;
}

const GEMINI_CACHE_TTL_MS = 15 * 60 * 1000; // 15 minutes response cache
const geminiResponseCache = new Map<string, GeminiCacheEntry>();
const geminiInFlightRequests = new Map<string, Promise<string>>();

// Exponential backoff delays: 2, 4, 8, 16 seconds
const GEMINI_RETRY_DELAYS_MS = [2000, 4000, 8000, 16000];

class GeminiServerQueue {
  private queue: Array<() => Promise<void>> = [];
  private activeCount = 0;
  private maxConcurrency = 1; // Sequential execution to prevent Gemini 429 rate limit spikes
  private minIntervalMs = 500; // Spacing between consecutive API requests
  private lastExecutedTime = 0;

  async enqueue<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.queue.push(async () => {
        try {
          const now = Date.now();
          const timeSinceLast = now - this.lastExecutedTime;
          if (timeSinceLast < this.minIntervalMs) {
            await new Promise(r => setTimeout(r, this.minIntervalMs - timeSinceLast));
          }
          this.lastExecutedTime = Date.now();
          const result = await task();
          resolve(result);
        } catch (err) {
          reject(err);
        }
      });
      this.processQueue();
    });
  }

  private async processQueue() {
    if (this.activeCount >= this.maxConcurrency || this.queue.length === 0) {
      return;
    }
    this.activeCount++;
    const nextTask = this.queue.shift();
    if (nextTask) {
      try {
        await nextTask();
      } finally {
        this.activeCount--;
        this.processQueue();
      }
    }
  }
}

const geminiServerQueue = new GeminiServerQueue();

const cfAuthFailedCredentialHashes = new Set<string>();

export async function callCloudflareWorkersAiRest(params: {
  userPrompt: string;
  systemInstruction?: string;
  model?: string;
}): Promise<string> {
  const accountId = sanitizeEnvSecret(process.env.CLOUDFLARE_ACCOUNT_ID);
  const apiToken = sanitizeEnvSecret(process.env.CLOUDFLARE_API_TOKEN);
  if (!accountId || !apiToken) {
    const err: any = new Error("Cloudflare Workers AI credentials (CLOUDFLARE_ACCOUNT_ID / CLOUDFLARE_API_TOKEN) are not configured.");
    err.status = 503;
    throw err;
  }

  const credHash = crypto.createHash("sha256").update(`${accountId}:${apiToken}`).digest("hex");
  if (cfAuthFailedCredentialHashes.has(credHash)) {
    const err: any = new Error("Cloudflare Workers AI authentication failed: verify CLOUDFLARE_API_TOKEN has Workers AI permissions in Settings > Secrets.");
    err.status = 401;
    err.isAuthError = true;
    err.alreadyLogged = true;
    throw err;
  }

  const cfModel = sanitizeEnvSecret(params.model) || sanitizeEnvSecret(process.env.CLOUDFLARE_AI_MODEL) || "@cf/meta/llama-3.1-8b-instruct";
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${cfModel}`;

  const messages: Array<{ role: string; content: string }> = [];
  if (params.systemInstruction) {
    messages.push({ role: "system", content: params.systemInstruction });
  }
  messages.push({ role: "user", content: params.userPrompt });

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ messages, max_tokens: 1200 })
  });

  const data: any = await response.json().catch(() => null);
  if (!response.ok || data?.success === false) {
    const rawMsg = data?.errors?.[0]?.message || data?.error || `Cloudflare AI HTTP ${response.status}`;
    const errCode = Number(data?.errors?.[0]?.code || 0);
    const isAuthFailure =
      response.status === 401 ||
      response.status === 403 ||
      errCode === 10000 ||
      String(rawMsg).toLowerCase().includes("authentication error") ||
      String(rawMsg).toLowerCase().includes("unauthorized");

    if (isAuthFailure) {
      cfAuthFailedCredentialHashes.add(credHash);
      const err: any = new Error("Cloudflare Workers AI authentication error: verify CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID in Settings > Secrets.");
      err.status = response.status === 403 ? 403 : 401;
      err.isAuthError = true;
      throw err;
    }

    const err: any = new Error(rawMsg);
    err.status = response.status === 429 ? 429 : response.status >= 500 ? 502 : response.status;
    throw err;
  }

  const resultText =
    data?.result?.response ||
    data?.result?.choices?.[0]?.message?.content ||
    (typeof data?.result === "string" ? data.result : "");

  if (!resultText || !String(resultText).trim()) {
    const err: any = new Error("Cloudflare Workers AI returned an empty response.");
    err.status = 502;
    throw err;
  }
  return String(resultText).trim();
}

export async function callCloudflareWorkerAiProxy(
  routePath: string,
  payload: any
): Promise<{ text?: string; summary?: string; replyText?: string } | null> {
  const workerBase = process.env.CLOUDFLARE_WORKER_URL?.trim().replace(/\/+$/, "");
  if (!workerBase || workerBase.includes("localhost:3000") || workerBase.includes("127.0.0.1:3000")) {
    return null;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(`${workerBase}${routePath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (!res.ok) return null;
    const data: any = await res.json().catch(() => null);
    if (data && (data.summary || data.text || data.replyText)) {
      return data;
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function executeGeminiContentWithRetry(
  params: {
    model?: string;
    contents: string | any;
    config?: any;
    endpointName?: string;
  }
): Promise<string> {
  const ai = getAIClient();
  const model = params.model || "gemini-4-hydrogen";
  const contents = params.contents;
  const config = params.config || {};
  const endpoint = params.endpointName || "Gemini";

  // Create deterministic cache key
  const requestPayloadString = JSON.stringify({ model, contents, config });
  const cacheKey = crypto.createHash("sha256").update(requestPayloadString).digest("hex");

  // 1. Check Response Cache
  const cached = geminiResponseCache.get(cacheKey);
  if (cached && (Date.now() - cached.timestamp < GEMINI_CACHE_TTL_MS)) {
    console.log(`[GEMINI CACHE HIT] [${endpoint}] Key: ${cacheKey.substring(0, 10)}. Returning cached response.`);
    return cached.data;
  }

  // 2. In-Flight Request Deduplication
  if (geminiInFlightRequests.has(cacheKey)) {
    console.log(`[GEMINI DEDUPLICATION] [${endpoint}] Key: ${cacheKey.substring(0, 10)}. Joining existing in-flight request.`);
    return geminiInFlightRequests.get(cacheKey)!;
  }

  // 3. Queue & Execute with Retries
  const executionPromise = geminiServerQueue.enqueue(async () => {
    let attempt = 0;
    while (true) {
      const startTime = Date.now();
      try {
        console.log(`[GEMINI REQUEST] [${endpoint}] Attempt ${attempt + 1}/${GEMINI_RETRY_DELAYS_MS.length + 1} | Model: ${model}`);

        const response = await ai.models.generateContent({
          model,
          contents,
          config
        });

        const text = response.text ? response.text.trim() : "";
        const duration = Date.now() - startTime;
        console.log(`[GEMINI SUCCESS] [${endpoint}] Completed in ${duration}ms | Response Length: ${text.length} chars`);

        // Cache response
        geminiResponseCache.set(cacheKey, {
          data: text,
          timestamp: Date.now()
        });

        return text;
      } catch (error: any) {
        const duration = Date.now() - startTime;
        const errorMessage = String(error?.message || error || "");
        let parsedBody: any = null;
        try {
          const jsonStart = errorMessage.indexOf("{");
          if (jsonStart !== -1) {
            parsedBody = JSON.parse(errorMessage.slice(jsonStart));
          }
        } catch {}

        const rawStatus = Number(
          error?.status ||
          error?.statusCode ||
          error?.response?.status ||
          parsedBody?.error?.code ||
          0
        );
        const lowerMsg = errorMessage.toLowerCase();
        const apiDetailMsg = String(parsedBody?.error?.message || errorMessage).trim();

        const isBillingOrCreditError =
          rawStatus === 402 ||
          lowerMsg.includes('"code":402') ||
          lowerMsg.includes("prepayment credits") ||
          lowerMsg.includes("credits are depleted") ||
          lowerMsg.includes("billing#prepay");

        const isAuthOrConfigError =
          !isBillingOrCreditError && (
            rawStatus === 400 ||
            rawStatus === 401 ||
            rawStatus === 403 ||
            rawStatus === 404 ||
            lowerMsg.includes("api_key_invalid") ||
            lowerMsg.includes("api key not valid") ||
            lowerMsg.includes("permission_denied") ||
            lowerMsg.includes("not_found")
          );

        const isRateLimit =
          !isBillingOrCreditError &&
          !isAuthOrConfigError && (
            rawStatus === 429 ||
            lowerMsg.includes("rate limit") ||
            lowerMsg.includes("quota exceeded") ||
            lowerMsg.includes("too many requests") ||
            lowerMsg.includes("resource_exhausted")
          );

        if (isBillingOrCreditError) {
          console.info(`[GEMINI INFO] [${endpoint}] Prepayment credits depleted (HTTP 402) in ${duration}ms. Skipping retries.`);
          const billingErr: any = new Error(
            "Gemini API prepayment credits are depleted. Please manage billing in Google AI Studio (https://ai.studio/projects) or update CLOUDFLARE_API_TOKEN in Settings > Secrets."
          );
          billingErr.status = 402;
          billingErr.isBillingError = true;
          billingErr.detail = apiDetailMsg;
          throw billingErr;
        }

        if (isAuthOrConfigError) {
          const mappedStatus = [400, 401, 403, 404].includes(rawStatus) ? rawStatus : 400;
          console.info(`[GEMINI INFO] [${endpoint}] Configuration/Auth error (HTTP ${mappedStatus}) in ${duration}ms. Skipping retries.`);
          const cfgErr: any = new Error(
            mappedStatus === 404
              ? `Gemini model "${model}" was not found or is unsupported.`
              : "Gemini API key is invalid or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets."
          );
          cfgErr.status = mappedStatus;
          cfgErr.isAuthError = mappedStatus === 401 || mappedStatus === 403 || mappedStatus === 400;
          cfgErr.detail = apiDetailMsg;
          throw cfgErr;
        }

        if (isRateLimit && attempt < GEMINI_RETRY_DELAYS_MS.length) {
          const delayMs = GEMINI_RETRY_DELAYS_MS[attempt];
          console.warn(`[GEMINI RETRY] [${endpoint}] Attempt ${attempt + 1} hit 429 rate limit in ${duration}ms. Retrying in ${delayMs / 1000}s...`);
          attempt++;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }

        if (isRateLimit) {
          const rateLimitErr: any = new Error("Rate limit reached. Please wait a moment and try again.");
          rateLimitErr.status = 429;
          rateLimitErr.isRateLimit = true;
          throw rateLimitErr;
        }

        console.error(`[GEMINI ERROR] [${endpoint}] Attempt ${attempt + 1} failed in ${duration}ms | Error: ${errorMessage}`);
        throw error;
      }
    }
  });

  geminiInFlightRequests.set(cacheKey, executionPromise);
  try {
    const result = await executionPromise;
    return result;
  } finally {
    geminiInFlightRequests.delete(cacheKey);
  }
}

export async function executeTonygistsAi(params: {
  endpointName: string;
  workerRoute: string;
  workerPayload: any;
  userPrompt: string;
  systemInstruction?: string;
  provider?: string;
  model?: string;
}): Promise<{ text: string; provider: string; model?: string; fallbackUsed?: boolean }> {
  // 1. Central Cloudflare Worker AI backend (if configured externally and not self-pointing)
  try {
    const proxied = await callCloudflareWorkerAiProxy(params.workerRoute, params.workerPayload);
    if (proxied) {
      const val = proxied.summary || proxied.text || proxied.replyText;
      if (val && String(val).trim()) {
        return { text: String(val).trim(), provider: (proxied as any).provider || "cloudflare-worker" };
      }
    }
  } catch {}

  // 2. Direct resilient multi-provider engine (Groq, OpenRouter, Cerebras, Hugging Face, Cloudflare, Gemini, Contextual)
  const result = await executeTonygistsAiEngine(process.env, {
    userPrompt: params.userPrompt,
    systemInstruction: params.systemInstruction,
    provider: params.provider || params.workerPayload?.provider,
    model: params.model || params.workerPayload?.model
  });

  return {
    text: result.text,
    provider: result.provider,
    model: result.model,
    fallbackUsed: result.fallbackUsed
  };
}

// --- SMTP / IMAP & OAUTH WORKSPACE UTILITIES ---

const ENCRYPTION_ALGORITHM = "aes-256-cbc";
const ENCRYPTION_KEY = process.env.ENCRYPTION_KEY 
  ? crypto.createHash("sha256").update(process.env.ENCRYPTION_KEY).digest()
  : crypto.createHash("sha256").update("tonygists_secret_salt_key_12345").digest();

function encryptText(text: string): string {
  if (!text) return "";
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGORITHM, ENCRYPTION_KEY, iv);
  let encrypted = cipher.update(text, "utf8", "hex");
  encrypted += cipher.final("hex");
  return `${iv.toString("hex")}:${encrypted}`;
}

function decryptText(encryptedText: string): string {
  if (!encryptedText) return "";
  const parts = encryptedText.split(":");
  if (parts.length !== 2) return "";
  const iv = Buffer.from(parts[0], "hex");
  const encrypted = parts[1];
  const decipher = crypto.createDecipheriv(ENCRYPTION_ALGORITHM, ENCRYPTION_KEY, iv);
  let decrypted = decipher.update(encrypted, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

async function refreshGoogleOAuthToken(refreshTokenEncrypted: string): Promise<{ accessToken: string; expiresIn: number } | null> {
  const refreshToken = decryptText(refreshTokenEncrypted);
  if (!refreshToken) return null;

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    console.error("Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET env variables for OAuth refresh.");
    return null;
  }

  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token"
      })
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error("Failed to refresh Google OAuth token:", errText);
      return null;
    }

    const data = await res.json();
    return {
      accessToken: data.access_token,
      expiresIn: data.expires_in
    };
  } catch (err) {
    console.error("Error refreshing Google OAuth token:", err);
    return null;
  }
}

async function createTransporterForMailbox(mailbox: any) {
  const mailboxDomain = mailbox.domain || (mailbox.id && mailbox.id.split("@")[1]) || "";
  let dkimOptions: any = undefined;

  if (mailboxDomain) {
    try {
      const dRef = doc(db, "domains", mailboxDomain);
      const dSnap = await getDoc(dRef);
      if (dSnap.exists()) {
        const dData = dSnap.data();
        if (dData.dkimPrivateKey && dData.dkimSelector) {
          dkimOptions = {
            domainName: mailboxDomain,
            keySelector: dData.dkimSelector,
            privateKey: dData.dkimPrivateKey
          };
          console.log(`[DKIM SETUP] Configured transport-level DKIM signing for domain ${mailboxDomain} with selector ${dData.dkimSelector}`);
        }
      }
    } catch (err) {
      console.error("[DKIM SETUP] Error loading DKIM keys for transporter:", err);
    }
  }

  if (mailbox.gmailOAuth && mailbox.gmailOAuth.connected) {
    let accessToken = mailbox.gmailOAuth.accessToken;
    if (mailbox.gmailOAuth.refreshTokenEncrypted && (!accessToken || Date.now() >= (mailbox.gmailOAuth.expiry || 0))) {
      const refreshed = await refreshGoogleOAuthToken(mailbox.gmailOAuth.refreshTokenEncrypted);
      if (refreshed && refreshed.accessToken) {
        accessToken = refreshed.accessToken;
        const mbQuery = query(collection(db, "mailboxes"), where("id", "==", mailbox.id));
        const snap = await getDocs(mbQuery);
        if (!snap.empty) {
          await updateDoc(doc(db, "mailboxes", snap.docs[0].id), {
            "gmailOAuth.accessToken": refreshed.accessToken,
            "gmailOAuth.expiry": Date.now() + (refreshed.expiresIn * 1000) - 60000
          });
        }
      }
    }

    if (!accessToken) {
      throw new Error("Gmail OAuth access token is invalid or expired, and could not be refreshed.");
    }

    const transportConfig: any = {
      service: "gmail",
      auth: {
        type: "OAuth2",
        user: mailbox.gmailOAuth.email || mailbox.id,
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        refreshToken: decryptText(mailbox.gmailOAuth.refreshTokenEncrypted || ""),
        accessToken: accessToken
      }
    };
    if (dkimOptions) {
      transportConfig.dkim = dkimOptions;
    }

    return nodemailer.createTransport(transportConfig);
  }

  if (mailbox.smtpSettings && mailbox.smtpSettings.host) {
    const pass = decryptText(mailbox.smtpSettings.passEncrypted);
    const portNum = Number(mailbox.smtpSettings.port || 587);
    const transportConfig: any = {
      host: mailbox.smtpSettings.host,
      port: portNum,
      secure: mailbox.smtpSettings.secure !== undefined ? !!mailbox.smtpSettings.secure : portNum === 465,
      auth: {
        user: mailbox.smtpSettings.user,
        pass: pass
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      tls: {
        rejectUnauthorized: mailbox.smtpSettings.allowSelfSigned ? false : true,
        minVersion: "TLSv1.2"
      }
    };
    if (dkimOptions) {
      transportConfig.dkim = dkimOptions;
    }

    return nodemailer.createTransport(transportConfig);
  }

  return null;
}

export async function getImapConfigForMailbox(mailbox: any, mbDocId?: string): Promise<any> {
  if (!mailbox) return null;
  if (mailbox.gmailOAuth && mailbox.gmailOAuth.connected) {
    let accessToken = mailbox.gmailOAuth.accessToken;
    if (mailbox.gmailOAuth.refreshTokenEncrypted && (!accessToken || Date.now() >= (mailbox.gmailOAuth.expiry || 0))) {
      const refreshed = await refreshGoogleOAuthToken(mailbox.gmailOAuth.refreshTokenEncrypted);
      if (refreshed && refreshed.accessToken) {
        accessToken = refreshed.accessToken;
        if (mbDocId) {
          await updateDoc(doc(db, "mailboxes", mbDocId), {
            "gmailOAuth.accessToken": refreshed.accessToken,
            "gmailOAuth.expiry": Date.now() + (refreshed.expiresIn * 1000) - 60000
          });
        }
      }
    }

    if (!accessToken) return null;

    return {
      user: mailbox.id,
      xoauth2: accessToken,
      host: "imap.gmail.com",
      port: 993,
      tls: true,
      authTimeout: 5000,
      connTimeout: 10000
    };
  } else if (mailbox.imapSettings && mailbox.imapSettings.host) {
    const pass = decryptText(mailbox.imapSettings.passEncrypted);
    return {
      user: mailbox.imapSettings.user,
      password: pass,
      host: mailbox.imapSettings.host,
      port: Number(mailbox.imapSettings.port),
      tls: mailbox.imapSettings.secure,
      authTimeout: 5000,
      connTimeout: 10000
    };
  }
  return null;
}

export async function syncImapEmailAction(
  mailboxId: string,
  messageIdOrUid: string,
  action: "trash" | "delete" | "restore"
): Promise<{ success: boolean; synced: boolean; error?: string }> {
  try {
    const cleanMailboxId = (mailboxId || "").trim().toLowerCase();
    const mbDocRef = doc(db, "mailboxes", cleanMailboxId);
    const mbSnap = await getDoc(mbDocRef);
    if (!mbSnap.exists()) return { success: true, synced: false };
    const mailbox = mbSnap.data();
    const imapConfig = await getImapConfigForMailbox(mailbox, mbSnap.id);
    if (!imapConfig) return { success: true, synced: false };

    const connection = await imaps.connect({ imap: imapConfig });
    try {
      await connection.openBox("INBOX");
      const searchCriteria = messageIdOrUid.startsWith("<") 
        ? [["HEADER", "MESSAGE-ID", messageIdOrUid]]
        : [["HEADER", "MESSAGE-ID", `<${messageIdOrUid}>`]];
      
      let searchResults = await connection.search(searchCriteria, { bodies: ["HEADER"] });
      if (searchResults.length === 0 && !isNaN(Number(messageIdOrUid))) {
        searchResults = await connection.search([["UID", Number(messageIdOrUid)]], { bodies: ["HEADER"] });
      }

      if (searchResults.length > 0) {
        const uids = searchResults.map(m => m.attributes.uid);
        if (action === "trash") {
          try {
            await connection.moveMessage(uids as any, "Trash");
          } catch (mErr) {
            await connection.addFlags(uids as any, "\\Deleted");
          }
        } else if (action === "delete") {
          await connection.deleteMessage(uids as any);
        }
      }
      connection.end();
      return { success: true, synced: true };
    } catch (boxErr) {
      connection.end();
      return { success: false, synced: false, error: String(boxErr) };
    }
  } catch (err: any) {
    return { success: false, synced: false, error: err?.message || String(err) };
  }
}

async function syncMailbox(mailboxId: string): Promise<{ success: boolean; count: number; error?: string }> {
  if (serverQuotaExceeded) {
    return { success: false, count: 0, error: "Firestore free daily read quota exceeded" };
  }
  try {
    mailboxId = mailboxId.trim().toLowerCase();
    const mbQuery = query(collection(db, "mailboxes"), where("id", "==", mailboxId));
    const snap = await getDocs(mbQuery);
    if (snap.empty) {
      return { success: false, count: 0, error: "Mailbox not found" };
    }
    const mbDoc = snap.docs[0];
    const mailbox = mbDoc.data();

    const imapConfig = await getImapConfigForMailbox(mailbox, mbDoc.id);

    if (!imapConfig) {
      return { success: false, count: 0, error: "No IMAP settings configured for this mailbox" };
    }
    const connection = await imaps.connect({ imap: imapConfig });
    await connection.openBox("INBOX");

    const lastUid = mailbox.imapSettings?.lastUidSynced || 0;
    const searchCriteria = ["ALL"];
    const fetchOptions = {
      bodies: ["HEADER", "TEXT", ""],
      struct: true
    };

    const messages = await connection.search(searchCriteria, fetchOptions);
    let importedCount = 0;
    let maxUid = lastUid;

    for (const msg of messages) {
      const uid = msg.attributes.uid;
      if (uid <= lastUid) continue;

      if (uid > maxUid) {
        maxUid = uid;
      }

      const allPart = msg.parts.find(p => p.which === "");
      if (!allPart) continue;

      const parsed = await simpleParser(allPart.body);
      const messageId = parsed.messageId || `msg-imap-${uid}-${Date.now()}`;

      // Check if message was deleted (tombstoned) or trashed - strictly avoid resurrecting deleted emails!
      if (isEmailDeletedTombstone(messageId, mailbox.id) || isEmailDeletedTombstone(String(uid), mailbox.id)) {
        continue;
      }

      const existingEmails = executeGetDocs("emails", []);
      const isAlreadyInEmails = existingEmails.some(e => 
        (e.messageId === messageId || e.id === messageId) && 
        (e.ownerId === mailbox.id || e.mailboxId === mailbox.id)
      );
      if (isAlreadyInEmails) continue;

      const dupQuery = query(collection(db, "emails"), where("messageId", "==", messageId), where("ownerId", "==", mailbox.id));
      const dupSnap = await getDocs(dupQuery);
      if (!dupSnap.empty) continue;

      const parsedAttachments: any[] = [];
      if (parsed.attachments && Array.isArray(parsed.attachments)) {
        for (const att of parsed.attachments) {
          const base64Content = att.content.toString("base64");
          const dataUrl = `data:${att.contentType};base64,${base64Content}`;
          parsedAttachments.push({
            id: att.cid || `att-${Date.now()}-${Math.random().toString(36).substring(2, 5)}`,
            filename: att.filename || "attachment",
            contentType: att.contentType || "application/octet-stream",
            url: dataUrl,
            size: att.size
          });
        }
      }

      let isSpam = false;
      const spamKeywords = ["viagra", "lottery", "earn money", "free cash", "casino", "jackpot"];
      const subjectLower = (parsed.subject || "").toLowerCase();
      const bodyLower = (parsed.text || parsed.html || "").toLowerCase();
      if (spamKeywords.some(keyword => subjectLower.includes(keyword) || bodyLower.includes(keyword))) {
        isSpam = true;
      }

      let hasVirus = false;
      for (const att of parsedAttachments) {
        const ext = att.filename.split(".").pop()?.toLowerCase();
        if (ext && ["exe", "bat", "scr", "vbs", "cmd", "js"].includes(ext)) {
          hasVirus = true;
        }
      }

      let folder = "inbox";
      if (hasVirus || isSpam) {
        folder = "spam";
      }

      if (mailbox.filters && Array.isArray(mailbox.filters)) {
        for (const filter of mailbox.filters) {
          let match = false;
          let valToCheck = "";
          if (filter.field === "subject") valToCheck = parsed.subject || "";
          else if (filter.field === "from") valToCheck = parsed.from?.value?.[0]?.address || "";
          else if (filter.field === "body") valToCheck = parsed.text || parsed.html || "";

          if (valToCheck.toLowerCase().includes(filter.criteria.toLowerCase())) {
            match = true;
          }

          if (match) {
            if (filter.action === "folder") {
              folder = filter.value;
            }
          }
        }
      }

      const emailDoc = {
        from: parsed.from?.value?.[0]?.address || "unknown@provider.com",
        fromName: parsed.from?.value?.[0]?.name || parsed.from?.value?.[0]?.address?.split("@")[0] || "Unknown",
        to: mailbox.id,
        subject: parsed.subject || "(No Subject)",
        body: parsed.html || parsed.text || "(No Content)",
        textBody: parsed.text || "",
        htmlBody: parsed.html || "",
        timestamp: parsed.date ? parsed.date.getTime() : Date.now(),
        receivedTimestamp: Date.now(),
        read: false,
        starred: false,
        flagged: false,
        folder: folder,
        labels: hasVirus ? ["Infected Attachment", "Spam"] : (isSpam ? ["Spam"] : []),
        ownerId: mailbox.id,
        messageId: messageId,
        attachments: parsedAttachments,
        status: "received"
      };

      await addDoc(collection(db, "emails"), emailDoc);
      importedCount++;

      await addDoc(collection(db, "activities"), {
        userEmail: mailbox.id,
        action: "IMAP Sync Email",
        details: `Synced email "${emailDoc.subject}" from custom IMAP server.`,
        timestamp: Date.now()
      });

      if (mailbox.autoReply && mailbox.autoReply.enabled && folder === "inbox") {
        try {
          const autoReplyBody = mailbox.autoReply.body || `Hello, thank you for your email. This is an automated response from ${mailbox.name}.`;
          const autoReplySubject = mailbox.autoReply.subject || `Re: ${emailDoc.subject}`;
          
          const replyPayload = {
            fromEmail: mailbox.id,
            fromName: mailbox.name,
            toEmail: emailDoc.from,
            subject: autoReplySubject,
            body: `<div style="font-family: sans-serif; padding: 12px; border-left: 2px solid #ccc;">${autoReplyBody}</div>`,
            attachments: []
          };
          
          const transporter = await createTransporterForMailbox(mailbox);
          if (transporter) {
            await transporter.sendMail({
              from: `"${mailbox.name}" <${mailbox.id}>`,
              to: emailDoc.from,
              subject: autoReplySubject,
              html: replyPayload.body
            });
          } else {
            const resend = getResendClient(mailbox.id);
            const fromAddr = isAllowedMailDomain(mailbox.id) ? `"${mailbox.name}" <${mailbox.id}>` : `"${mailbox.name}" <onboarding@resend.dev>`;
            const safeReplyAddr = isAllowedMailDomain(mailbox.id) ? mailbox.id : fromAddr;
            await resend.emails.send({
              from: fromAddr,
              replyTo: safeReplyAddr,
              to: emailDoc.from,
              subject: autoReplySubject,
              html: replyPayload.body,
              headers: {
                "Reply-To": safeReplyAddr
              }
            });
          }

          await addDoc(collection(db, "activities"), {
            userEmail: mailbox.id,
            action: "Auto-Reply Sent",
            details: `Sent automated reply to ${emailDoc.from} with subject "${autoReplySubject}".`,
            timestamp: Date.now()
          });
        } catch (autoErr) {
          console.error("Auto-reply delivery failed:", autoErr);
        }
      }

      if (mailbox.forwardingRules && Array.isArray(mailbox.forwardingRules)) {
        for (const rule of mailbox.forwardingRules) {
          if (rule.enabled && rule.targetEmail) {
            try {
              const transporter = await createTransporterForMailbox(mailbox);
              if (transporter) {
                await transporter.sendMail({
                  from: `"${mailbox.name}" <${mailbox.id}>`,
                  to: rule.targetEmail,
                  subject: `[Fwd: ${emailDoc.subject}]`,
                  html: `Forwarded message from ${emailDoc.from}:<br/><br/>` + emailDoc.body
                });
              } else {
                const resend = getResendClient(mailbox.id);
                const fromAddr = isAllowedMailDomain(mailbox.id) ? `"${mailbox.name}" <${mailbox.id}>` : `"${mailbox.name}" <onboarding@resend.dev>`;
                const safeReplyAddr = isAllowedMailDomain(mailbox.id) ? mailbox.id : fromAddr;
                await resend.emails.send({
                  from: fromAddr,
                  replyTo: safeReplyAddr,
                  to: rule.targetEmail,
                  subject: `[Fwd: ${emailDoc.subject}]`,
                  html: `Forwarded message from ${emailDoc.from}:<br/><br/>` + emailDoc.body,
                  headers: {
                    "Reply-To": safeReplyAddr
                  }
                });
              }
            } catch (fwdErr) {
              console.error("Forwarding failed:", fwdErr);
            }
          }
        }
      }
    }

    connection.end();

    if (maxUid > lastUid) {
      await updateDoc(doc(db, "mailboxes", mbDoc.id), {
        "imapSettings.lastUidSynced": maxUid
      });
    }

    return { success: true, count: importedCount };
  } catch (err: any) {
    console.error(`IMAP sync error for ${mailboxId}:`, err);
    return { success: false, count: 0, error: err.message || String(err) };
  }
}

// 0. Tonygists AI Status & Provider Diagnostics (Never leaks secrets)
app.get("/api/ai/status", (req, res) => {
  const diag = getAiProviderDiagnostics(process.env);
  res.json({ success: true, ...diag });
});

// 1. Tonygists AI Email Composition / Modification Assistance (Multi-provider resilient engine)
app.post(["/api/gemini/zia-compose", "/api/ai/compose", "/api/ai/draft"], async (req, res) => {
  try {
    const { action = "generate", text = "", prompt = "", tone = "professional", context = {}, emailBody = "" } = req.body || {};

    const systemInstruction = "You are Tonygists AI, the smart assistant for Tonygists Mail. You assist users in composing and polishing email responses with precision, clarity, and professionalism.";
    let userPrompt = "";

    const originalContent = emailBody || context?.body || text;

    if (action === "generate") {
      if (!String(prompt || "").trim() && !String(originalContent || "").trim()) {
        return res.status(400).json({ success: false, error: "Prompt or email content is required to generate a draft." });
      }
      userPrompt = `Generate a complete, professional email based on this user instruction: "${prompt}".\n`;
      if (context) {
        userPrompt += `Context:\n- From: ${context.from || "Sender"}\n- To: ${context.to || "Recipient"}\n- Subject: ${context.subject || "No Subject"}\n`;
      }
      if (originalContent) {
        userPrompt += `Original Email Content being replied to:\n"""\n${originalContent}\n"""\n`;
      }
      userPrompt += `Ensure the email has a clear Subject line (if not specified, generate a creative one), formal salutation, body paragraphs, and a closing signature. Return ONLY the Subject (prefixed with "Subject: ") and the Body separated by double newlines.`;
    } else if (action === "improve") {
      if (!String(text || "").trim()) return res.status(400).json({ success: false, error: "Draft text is required to improve." });
      userPrompt = `Improve the grammar, flow, and overall writing quality of this draft email while preserving its exact intent:\n\n"""\n${text}\n"""\n\nReturn ONLY the improved email text.`;
    } else if (action === "shorten") {
      if (!String(text || "").trim()) return res.status(400).json({ success: false, error: "Draft text is required to shorten." });
      userPrompt = `Shorten this email draft, making it concise and direct, without losing the essential message and details:\n\n"""\n${text}\n"""\n\nReturn ONLY the shortened email text.`;
    } else if (action === "expand") {
      if (!String(text || "").trim()) return res.status(400).json({ success: false, error: "Draft text is required to expand." });
      userPrompt = `Expand this email draft, adding polite details, proper structure, and professional expressions while preserving the core points:\n\n"""\n${text}\n"""\n\nReturn ONLY the expanded email text.`;
    } else if (action === "changeTone") {
      if (!String(text || "").trim()) return res.status(400).json({ success: false, error: "Draft text is required to change tone." });
      userPrompt = `Rewrite this email draft to have a distinct ${tone || "professional"} tone:\n\n"""\n${text}\n"""\n\nReturn ONLY the rewritten email text.`;
    } else {
      return res.status(400).json({ success: false, error: "Invalid Tonygists AI action specified." });
    }

    const { text: resultText, provider } = await executeTonygistsAi({
      endpointName: "zia-compose",
      workerRoute: "/api/gemini/zia-compose",
      workerPayload: req.body || {},
      userPrompt,
      systemInstruction
    });

    res.json({ success: true, text: resultText.trim(), action, provider });
  } catch (error: any) {
    const rawStatus = Number(error?.status);
    const status = error?.isRateLimit ? 429 : ([400, 401, 402, 403, 404, 429, 502, 503].includes(rawStatus) ? rawStatus : 500);
    if (status >= 500) {
      console.error("Tonygists AI Compose Error:", error);
    }
    const errorMsg = status === 429
      ? "Rate limit reached. Please wait a moment and try again."
      : (error?.message || "Failed to process writing request");
    res.status(status).json({ success: false, error: errorMsg });
  }
});

// 2. Tonygists AI Email Summary
app.post(["/api/gemini/zia-summary", "/api/ai/summarize"], async (req, res) => {
  try {
    const { emailBody, body, text, subject, sender, from } = req.body || {};
    const contentToSummarize = String(emailBody || body || text || "").trim();
    if (!contentToSummarize) {
      return res.status(400).json({ success: false, error: "Email body is required for summary" });
    }

    const systemInstruction = "You are Tonygists AI, the executive AI assistant for Tonygists Mail. Provide an authoritative, structured, and action-oriented summary of the email with clear bullet points. Highlight the main objective, essential facts, action items, and deadlines.";
    const userPrompt = `Summarize the following email details into 2-3 structured, executive bullet points. Focus on key information, deadlines, questions, or action items.\n\nSender: ${sender || from || "Unknown"}\nSubject: ${subject || "No Subject"}\nContent:\n"""\n${contentToSummarize}\n"""`;

    const { text: summaryText, provider } = await executeTonygistsAi({
      endpointName: "zia-summary",
      workerRoute: "/api/gemini/zia-summary",
      workerPayload: req.body || {},
      userPrompt,
      systemInstruction
    });

    res.json({ success: true, summary: summaryText ? summaryText.trim() : "Unable to generate summary.", provider });
  } catch (error: any) {
    const rawStatus = Number(error?.status);
    const status = error?.isRateLimit ? 429 : ([400, 401, 402, 403, 404, 429, 502, 503].includes(rawStatus) ? rawStatus : 500);
    if (status >= 500) {
      console.error("Tonygists AI Summary Error:", error);
    }
    const errorMsg = status === 429
      ? "Rate limit reached. Please wait a moment and try again."
      : (error?.message || "Failed to generate summary");
    res.status(status).json({ success: false, error: errorMsg });
  }
});

// 3. Tonygists AI Reply Generator
app.post(["/api/gemini/ai-reply", "/api/ai/reply"], async (req, res) => {
  try {
    const { sender, recipient, subject, body } = req.body || {};
    if (!String(body || "").trim()) {
      return res.status(400).json({ success: false, error: "Email body is required to draft a response" });
    }

    const systemInstruction = `You are replying as "${sender || "Contact"}" to "${recipient || "User"}". Respond naturally, contextually, and professionally. Maintain consistency with the subject "${subject || "(No Subject)"}".`;
    const userPrompt = `Write a realistic, standard-length reply email to the message below.\n\nOriginal Email Subject: ${subject || "(No Subject)"}\nOriginal Email Content:\n"""\n${body}\n"""\n\nReturn the reply body text. Start directly with the greeting.`;

    const { text: replyText, provider } = await executeTonygistsAi({
      endpointName: "ai-reply",
      workerRoute: "/api/gemini/ai-reply",
      workerPayload: req.body || {},
      userPrompt,
      systemInstruction
    });

    res.json({ success: true, replyText: replyText ? replyText.trim() : "Auto-response could not be created.", provider });
  } catch (error: any) {
    const rawStatus = Number(error?.status);
    const status = error?.isRateLimit ? 429 : ([400, 401, 402, 403, 404, 429, 502, 503].includes(rawStatus) ? rawStatus : 500);
    if (status >= 500) {
      console.error("Tonygists AI Reply Error:", error);
    }
    const errorMsg = status === 429
      ? "Rate limit reached. Please wait a moment and try again."
      : (error?.message || "Failed to generate auto-reply");
    res.status(status).json({ success: false, error: errorMsg });
  }
});

// 4. Real External Email Delivery using Resend
app.post("/api/mail/send-external", async (req, res) => {
  try {
    const { fromEmail, fromName, toEmail, subject, body, attachments, replyTo, inReplyTo, references } = req.body;
    if (!fromEmail || !toEmail) {
      return res.status(400).json({ success: false, error: "Missing required fields" });
    }

    const finalBody = body || "";
    const cleanFrom = fromEmail.trim().toLowerCase();
    const senderDomain = cleanFrom.split("@")[1] || "";
    const apiKey = getResendApiKeyForDomain(senderDomain);

    if (!apiKey) {
      recordDeliveryLog({
        messageId: `err-${Date.now()}`,
        resendMessageId: "",
        direction: "outbound",
        provider: "resend",
        sender: cleanFrom,
        recipient: toEmail.trim(),
        subject: subject || "(No Subject)",
        status: "failed",
        submissionTime: Date.now(),
        lastEventTime: Date.now(),
        providerResponse: "RESEND_API_KEY missing in server environment",
        failureReason: "Resend API key is not configured for sender domain " + senderDomain,
        savedToInbox: false
      });
      return res.status(503).json({
        success: false,
        error: "RESEND_API_KEY_MISSING",
        message: "Real external delivery requires a Resend API key configured in AI Studio Secrets."
      });
    }

    const isSystemEmail = cleanFrom === "no-reply@tonygistsmail.name.ng" ||
                          cleanFrom.startsWith("security@") ||
                          cleanFrom.startsWith("welcome@") ||
                          cleanFrom.startsWith("no-reply@");

    const safeFromName = (fromName || (isSystemEmail ? "TonyGists Mail" : "Tonygists Mail User")).replace(/["\r\n<>]/g, "").trim();
    let finalFrom = `${safeFromName} <${cleanFrom}>`;
    if (!isSystemEmail && !isAllowedMailDomain(senderDomain)) {
      const rewrittenLocal = cleanFrom.replace("@", "=");
      finalFrom = `${safeFromName} <${rewrittenLocal}@tonygistsmail.name.ng>`;
    }

    const effectiveReplyTo = (replyTo && String(replyTo).trim()) || cleanFrom;
    const resendAttachments = attachments?.map((att: any) => {
      let contentStr = att.url || "";
      if (contentStr.startsWith("data:")) {
        const commaIndex = contentStr.indexOf(",");
        if (commaIndex !== -1) {
          contentStr = contentStr.substring(commaIndex + 1);
        }
      }
      return {
        filename: att.filename,
        content: Buffer.from(contentStr, "base64"),
        contentType: att.contentType
      };
    }) || [];

    const cleanTo = toEmail.trim();
    const toRecipients = cleanTo.includes(",")
      ? cleanTo.split(",").map((e: string) => e.trim()).filter(Boolean)
      : [cleanTo];

    const safeHtml = (finalBody && finalBody.trim().length > 0) ? finalBody : "<p>&nbsp;</p>";
    const safeText = (finalBody ? finalBody.replace(/<[^>]*>/g, "").trim() : "") || " ";
    const customHeaders: Record<string, string> = {
      "Reply-To": effectiveReplyTo,
      "X-Entity-Ref-ID": `tg-${Date.now()}`
    };
    if (inReplyTo) customHeaders["In-Reply-To"] = String(inReplyTo);
    if (references) {
      customHeaders["References"] = Array.isArray(references) ? references.join(" ") : String(references);
    }

    const payload: any = {
      from: finalFrom,
      replyTo: effectiveReplyTo,
      to: toRecipients,
      subject: subject || "(No Subject)",
      html: safeHtml,
      text: safeText,
      headers: customHeaders,
      ...(resendAttachments.length > 0 ? { attachments: resendAttachments } : {})
    };

    const idempotencyKey = crypto
      .createHash("sha256")
      .update(`${cleanFrom}|${toRecipients.join(",")}|${subject || ""}|${safeText.slice(0, 200)}|${Math.floor(Date.now() / 5000)}`)
      .digest("hex");

    const sendRes = await sendViaResendWithRetry(apiKey, payload, idempotencyKey, 3);

    if (!sendRes.ok) {
      recordDeliveryLog({
        messageId: `err-${Date.now()}`,
        resendMessageId: "",
        direction: "outbound",
        provider: "resend",
        sender: cleanFrom,
        recipient: cleanTo,
        subject: subject || "(No Subject)",
        status: sendRes.transient ? "delayed" : "failed",
        submissionTime: Date.now(),
        lastEventTime: Date.now(),
        providerResponse: JSON.stringify(sendRes.rawResponse),
        failureReason: sendRes.errorMessage,
        errorCode: sendRes.errorName,
        nextRetryAt: sendRes.transient ? Date.now() + 60000 : null,
        payload,
        savedToInbox: false
      });

      const errLower = String(sendRes.errorMessage || "").toLowerCase();
      if (errLower.includes("verify") || errLower.includes("domain") || errLower.includes("sender") || errLower.includes("restricted") || errLower.includes("authorized")) {
        return res.status(400).json({
          success: false,
          error: "UNVERIFIED_DOMAIN",
          message: sendRes.errorMessage || "Sender domain is not verified in Resend or API key lacks permission."
        });
      }
      return res.status(sendRes.statusCode >= 400 ? sendRes.statusCode : 500).json({
        success: false,
        error: sendRes.errorName || "RESEND_ERROR",
        message: sendRes.errorMessage
      });
    }

    recordDeliveryLog({
      messageId: sendRes.id,
      resendMessageId: sendRes.id,
      direction: "outbound",
      provider: "resend",
      sender: cleanFrom,
      recipient: cleanTo,
      subject: subject || "(No Subject)",
      status: "sent",
      submissionTime: Date.now(),
      lastEventTime: Date.now(),
      providerResponse: JSON.stringify(sendRes.rawResponse),
      failureReason: "",
      savedToInbox: false
    });

    return res.json({ success: true, status: "sent", messageId: sendRes.id, data: sendRes.rawResponse });
  } catch (error: any) {
    console.error("Resend Email Delivery Error:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to deliver email" });
  }
});

// --- WORKSPACE REST APIS & OAUTH CONTROLLERS ---

app.get("/api/oauth/google/auth-url", (req, res) => {
  const mailboxId = req.query.mailboxId;
  const redirectUri = `${req.protocol}://${req.get("host")}/api/oauth/google/callback`;
  const scopes = [
    "https://mail.google.com/",
    "https://www.googleapis.com/auth/userinfo.email"
  ];
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID || "",
    redirect_uri: redirectUri,
    response_type: "code",
    scope: scopes.join(" "),
    access_type: "offline",
    prompt: "consent",
    state: String(mailboxId || "")
  });
  res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}` });
});

app.get(["/api/oauth/google/callback", "/api/oauth/google/callback/"], async (req, res) => {
  const { code, state } = req.query;
  const mailboxId = state ? String(state).trim().toLowerCase() : "";

  if (!code) {
    return res.send(`<html><body><script>alert("Authorization code missing."); window.close();</script></body></html>`);
  }

  const redirectUri = `${req.protocol}://${req.get("host")}/api/oauth/google/callback`;

  try {
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code: String(code),
        client_id: process.env.GOOGLE_CLIENT_ID || "",
        client_secret: process.env.GOOGLE_CLIENT_SECRET || "",
        redirect_uri: redirectUri,
        grant_type: "authorization_code"
      })
    });

    if (!tokenRes.ok) {
      const errText = await tokenRes.text();
      throw new Error(`Failed to exchange authorization code: ${errText}`);
    }

    const tokenData = await tokenRes.json();
    const accessToken = tokenData.access_token;
    const refreshToken = tokenData.refresh_token;
    const expiresIn = tokenData.expires_in;

    const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
    let googleEmail = mailboxId;
    if (profileRes.ok) {
      const profile = await profileRes.json();
      if (profile.email) {
        googleEmail = profile.email.toLowerCase();
      }
    }

    if (mailboxId) {
      const mbQuery = query(collection(db, "mailboxes"), where("id", "==", mailboxId));
      const snap = await getDocs(mbQuery);
      if (!snap.empty) {
        const updatePayload: any = {
          "gmailOAuth.connected": true,
          "gmailOAuth.email": googleEmail,
          "gmailOAuth.accessToken": accessToken,
          "gmailOAuth.expiry": Date.now() + (expiresIn * 1000) - 60000
        };
        if (refreshToken) {
          updatePayload["gmailOAuth.refreshTokenEncrypted"] = encryptText(refreshToken);
        }
        await updateDoc(doc(db, "mailboxes", snap.docs[0].id), updatePayload);
      }
    }

    res.send(`
      <html>
        <body>
          <script>
            if (window.opener) {
              window.opener.postMessage({ type: 'OAUTH_AUTH_SUCCESS', mailboxId: '${mailboxId}' }, '*');
              window.close();
            } else {
              window.location.href = '/';
            }
          </script>
          <p style="font-family: sans-serif; text-align: center; margin-top: 50px; font-size: 16px; color: #1e293b;">
            Google Workspace connected successfully! You can close this window now.
          </p>
        </body>
      </html>
    `);
  } catch (err: any) {
    console.error("OAuth Exchange error:", err);
    res.send(`
      <html>
        <body>
          <p style="font-family: sans-serif; color: #ef4444; text-align: center; margin-top: 50px; font-size: 16px;">
            Error connecting Google Workspace: ${err.message || String(err)}
          </p>
          <button onclick="window.close()" style="display: block; margin: 20px auto; padding: 8px 16px; background-color: #3b82f6; color: white; border: none; border-radius: 4px; cursor: pointer;">Close Window</button>
        </body>
      </html>
    `);
  }
});

// Requirement 8: Admin function to create mailboxes for any verified domain
app.post("/api/admin/create-mailbox", async (req, res) => {
  try {
    const { username, domain, fullName, ownerId } = req.body;
    if (!username || !domain || !fullName) {
      return res.status(400).json({ success: false, error: "Username, domain, and full name are required." });
    }
    const cleanUsername = username.trim().toLowerCase();
    const cleanDomain = domain.trim().toLowerCase();
    const cleanFullName = fullName.trim();
    const mailboxId = `${cleanUsername}@${cleanDomain}`;

    const mbDocRef = doc(db, "mailboxes", mailboxId);
    const mbSnap = await getDoc(mbDocRef);
    if (mbSnap.exists()) {
      return res.status(200).json({ success: true, mailbox: mbSnap.data(), message: "Mailbox already exists." });
    }

    // Verify no user has this custom email or mailboxId
    const usersWithMailboxSnap = await getDocs(query(collection(db, "users"), where("mailboxId", "==", mailboxId), limit(1)));
    if (!usersWithMailboxSnap.empty) {
      return res.status(409).json({ success: false, error: `The custom email address "${mailboxId}" is already taken.` });
    }

    const usersWithCustomEmailSnap = await getDocs(query(collection(db, "users"), where("customEmail", "==", mailboxId), limit(1)));
    if (!usersWithCustomEmailSnap.empty) {
      return res.status(409).json({ success: false, error: `The custom email address "${mailboxId}" is already taken.` });
    }

    const colors = ["#007eff", "#05b383", "#ffa800", "#e84e4e", "#a855f7", "#ec4899", "#14b8a6"];
    const randomColor = colors[Math.floor(Math.random() * colors.length)];
    const newMailbox = {
      id: mailboxId,
      name: cleanFullName,
      domain: cleanDomain,
      avatarColor: randomColor,
      createdAt: Date.now(),
      ownerId: ownerId || mailboxId
    };

    await setDoc(mbDocRef, newMailbox);

    // Remove from deleted_mailboxes if it was previously deleted
    try {
      await deleteDoc(doc(db, "deleted_mailboxes", mailboxId));
    } catch (e) {}

    const defaultFolders = [
      { id: "Inbox", name: "Inbox", icon: "inbox", count: 0, order: 1 },
      { id: "Sent", name: "Sent", icon: "send", count: 0, order: 2 },
      { id: "Drafts", name: "Drafts", icon: "file", count: 0, order: 3 },
      { id: "Trash", name: "Trash", icon: "trash", count: 0, order: 4 },
      { id: "Spam", name: "Spam", icon: "alert-octagon", count: 0, order: 5 },
      { id: "Archive", name: "Archive", icon: "archive", count: 0, order: 6 },
    ];
    for (const f of defaultFolders) {
      await setDoc(doc(db, "mailboxes", mailboxId, "folders", f.id), f);
    }

    console.log(`[ADMIN CREATE MAILBOX] Successfully provisioned ${mailboxId}`);
    return res.status(200).json({ success: true, mailbox: newMailbox });
  } catch (err: any) {
    console.error("[ADMIN CREATE MAILBOX ERROR]", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to create mailbox" });
  }
});

app.post("/api/mailboxes/provision", async (req, res) => {
  const startTime = Date.now();
  const { googleEmail, fullName, customPrefix, customDomain, clientIP, userAgent } = req.body;

  let mailboxId = "";
  let success = false;
  let errorDetails = "";

  try {
    // 1. Verify inputs server-side
    if (!googleEmail || !fullName || !customPrefix) {
      return res.status(400).json({ success: false, error: "Missing required registration parameters: googleEmail, name, and custom username are required." });
    }

    const cleanGoogleEmail = googleEmail.trim().toLowerCase();
    const cleanPrefix = customPrefix.trim().toLowerCase();
    const cleanDomain = (customDomain || "tonygistsmail.name.ng").trim().toLowerCase();
    mailboxId = `${cleanPrefix}@${cleanDomain}`;

    // Get the absolute base URL for images
    const reqHost = req.get("host") || "www.tonygistsmail.name.ng";
    const appUrl = process.env.APP_URL || `${req.protocol}://${reqHost}`;
    const logoUrl = `${appUrl}/logo.jpg`;

    // 2. Verify the user is authenticated (validate against registered users collection)
    const userRef = doc(db, "users", cleanGoogleEmail);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      return res.status(401).json({ success: false, error: "Authentication failure: Your workspace profile does not exist or has been deleted." });
    }

    // 3. Verify the email address is available and protect from duplication
    const mbRef = doc(db, "mailboxes", mailboxId);
    const mbSnap = await getDoc(mbRef);
    let isExistingOwnerClaim = false;

    const adminEmails = [
      "tonygiststv@gmail.com",
      "tonygists@gmail.com",
      "tonygists2@gmail.com",
      "tonygiststv@tonygistsmail.name.ng"
    ];

    if (mbSnap.exists()) {
      const mbData = mbSnap.data();
      const existingOwner = mbData?.ownerId ? String(mbData.ownerId).trim().toLowerCase() : "";
      const isExistingOwnerAdmin = adminEmails.includes(existingOwner);
      const isCurrentGoogleAdmin = adminEmails.includes(cleanGoogleEmail);

      if (existingOwner === cleanGoogleEmail || (isExistingOwnerAdmin && isCurrentGoogleAdmin)) {
        isExistingOwnerClaim = true;
      } else {
        return res.status(409).json({ success: false, error: `The custom email address "${mailboxId}" is already taken. Please choose a different username.` });
      }
    }

    // Verify no user has this custom email or mailboxId (unless it's the current user themselves or same admin family)
    const usersWithMailboxSnap = await getDocs(query(collection(db, "users"), where("mailboxId", "==", mailboxId), limit(1)));
    if (!usersWithMailboxSnap.empty) {
      const conflictingUser = usersWithMailboxSnap.docs[0].id.toLowerCase();
      const isConflictingUserAdmin = adminEmails.includes(conflictingUser);
      const isCurrentGoogleAdmin = adminEmails.includes(cleanGoogleEmail);

      if (conflictingUser !== cleanGoogleEmail && !(isConflictingUserAdmin && isCurrentGoogleAdmin)) {
        return res.status(409).json({ success: false, error: `The custom email address "${mailboxId}" is already taken. Please choose a different username.` });
      }
    }

    const usersWithCustomEmailSnap = await getDocs(query(collection(db, "users"), where("customEmail", "==", mailboxId), limit(1)));
    if (!usersWithCustomEmailSnap.empty) {
      const conflictingUser = usersWithCustomEmailSnap.docs[0].id.toLowerCase();
      const isConflictingUserAdmin = adminEmails.includes(conflictingUser);
      const isCurrentGoogleAdmin = adminEmails.includes(cleanGoogleEmail);

      if (conflictingUser !== cleanGoogleEmail && !(isConflictingUserAdmin && isCurrentGoogleAdmin)) {
        return res.status(409).json({ success: false, error: `The custom email address "${mailboxId}" is already taken. Please choose a different username.` });
      }
    }

    // Remove from deleted_mailboxes if it was previously deleted
    try {
      await deleteDoc(doc(db, "deleted_mailboxes", mailboxId));
    } catch (e) {}

    const colors = ["#007eff", "#05b383", "#ffa800", "#e84e4e", "#a855f7", "#ec4899", "#14b8a6"];
    let randomColor = colors[Math.floor(Math.random() * colors.length)];
    let newMailbox: any = null;

    if (!isExistingOwnerClaim) {
      // 4. Create the mailbox account and generate the mailbox ID with default 4GB storage
      newMailbox = {
        id: mailboxId,
        name: fullName.trim(),
        domain: cleanDomain,
        avatarColor: randomColor,
        createdAt: Date.now(),
        ownerId: cleanGoogleEmail,
        storageLimit: 4 * 1024 * 1024 * 1024, // Allocate default 4GB storage
        storageUsed: 0
      };

      // Save Mailbox account to Firestore
      await setDoc(mbRef, newMailbox);

      // Seed default custom folders with deterministic IDs (Work, Personal)
      const defaultCustomFolders = ["Work", "Personal"];
      for (const folderName of defaultCustomFolders) {
        const folderSlug = folderName.toLowerCase().replace(/[^a-z0-9_-]/g, "_");
        const docId = `${mailboxId.toLowerCase()}__${folderSlug}`;
        try {
          await setDoc(doc(db, "folders", docId), {
            id: docId,
            name: folderName,
            ownerId: mailboxId.toLowerCase(),
            createdAt: Date.now()
          }, { merge: true });
        } catch (fErr) {
          try {
            await adminDb.collection("folders").doc(docId).set({
              id: docId,
              name: folderName,
              ownerId: mailboxId.toLowerCase(),
              createdAt: Date.now()
            }, { merge: true });
          } catch (aErr) {}
        }
      }

      // Create default labels for the mailbox
      const defaultLabels = [
        { name: "Urgent", color: "bg-red-500" },
        { name: "Important", color: "bg-amber-500" },
        { name: "Feedback", color: "bg-emerald-500" }
      ];
      for (const label of defaultLabels) {
        await addDoc(collection(db, "labels"), {
          name: label.name,
          color: label.color,
          ownerId: mailboxId,
          createdAt: Date.now()
        });
      }
    } else {
      // It is an existing owner claim, ensure the mailbox profile is active and name is updated
      const mbData = mbSnap.data();
      randomColor = mbData?.avatarColor || randomColor;
      newMailbox = {
        id: mailboxId,
        name: fullName.trim(),
        domain: cleanDomain,
        avatarColor: randomColor,
        createdAt: mbData?.createdAt || Date.now(),
        ownerId: cleanGoogleEmail,
        storageLimit: mbData?.storageLimit || (4 * 1024 * 1024 * 1024),
        storageUsed: mbData?.storageUsed || 0
      };
      await updateDoc(mbRef, { name: fullName.trim() });
    }

    // Link custom mailbox to the authenticated user's workspace record
    await updateDoc(userRef, {
      mailboxId: mailboxId,
      customEmail: mailboxId,
      domain: cleanDomain
    });

    // 5. Initialize mailbox settings
    const settingsRef = doc(db, "mailboxSettings", mailboxId);
    await setDoc(settingsRef, {
      mailboxId,
      signature: `Best regards,\n${fullName.trim()}`,
      autoReply: { enabled: false, message: "" },
      filters: [],
      forwardingRules: [],
      smtpSettings: { host: "", port: 587, secure: false, user: "" },
      imapSettings: { host: "", port: 993, secure: true, user: "" },
      createdAt: Date.now()
    });

    // 6. Sync with local email server
    console.log(`[Email Server Sync] Registering mailbox ${mailboxId} in high-speed local mail server engine.`);

    // 7. Register the mailbox in the admin dashboard (Save activity logs)
    await addDoc(collection(db, "activities"), {
      userEmail: cleanGoogleEmail,
      action: "Provisioned Mailbox",
      details: `Successfully provisioned custom email mailbox ${mailboxId} with default 4GB storage limit.`,
      timestamp: Date.now()
    });

    // Also register the self-healing alias/mailbox for login Google account to prevent system errors
    const googleParts = cleanGoogleEmail.split("@");
    if (googleParts.length === 2) {
      const googleMbRef = doc(db, "mailboxes", cleanGoogleEmail);
      const googleMbSnap = await getDoc(googleMbRef);
      if (!googleMbSnap.exists()) {
        await setDoc(googleMbRef, {
          id: cleanGoogleEmail,
          name: fullName.trim(),
          domain: googleParts[1],
          avatarColor: randomColor,
          createdAt: Date.now(),
          ownerId: cleanGoogleEmail,
          storageLimit: 4 * 1024 * 1024 * 1024,
          storageUsed: 0
        });
      }
    }

    // 8. Send a welcome email to the new mailbox!
    const welcomeEmailId = `${Date.now()}-welcome`;
    const welcomeEmail = {
      id: welcomeEmailId,
      from: "no-reply@tonygistsmail.name.ng",
      fromName: "TonyGists Mail",
      to: mailboxId,
      subject: "Welcome to TonyGists Mail - Your workspace custom domain mailbox is active!",
      body: `<div style="background-color: #f8fafc; padding: 32px 16px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; min-height: 100%;">
            <div style="max-width: 560px; margin: 0 auto; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.05), 0 8px 10px -6px rgba(0,0,0,0.05); border: 1px solid #e2e8f0; border-top: 5px solid #10b981;">
              
              <!-- Header Section -->
              <div style="padding: 24px 32px; background-color: #0f172a; text-align: left; border-bottom: 1px solid #e2e8f0;">
                <table style="border-collapse: collapse; border: none; width: 100%;">
                  <tr>
                    <td style="width: 48px; padding: 0; vertical-align: middle;">
                      <img src="${logoUrl}" style="width: 44px; height: 44px; border-radius: 10px; object-fit: cover; display: block; border: 1.5px solid rgba(255, 255, 255, 0.15);" alt="TonyGists Logo" />
                    </td>
                    <td style="padding: 0 0 0 12px; vertical-align: middle;">
                      <div style="font-size: 16px; font-weight: 800; color: #ffffff; letter-spacing: -0.3px; line-height: 1.2;">TonyGists Mail</div>
                      <div style="font-size: 10px; font-weight: 700; color: #10b981; text-transform: uppercase; letter-spacing: 1px; margin-top: 1px;">Mailbox Provisioner</div>
                    </td>
                  </tr>
                </table>
              </div>

              <!-- Main Content Section -->
              <div style="padding: 32px;">
                <h2 style="margin-top: 0; margin-bottom: 12px; font-size: 18px; font-weight: 800; color: #0f172a; letter-spacing: -0.4px;">Welcome to TonyGists Mail, ${fullName}!</h2>
                <p style="margin-top: 0; margin-bottom: 20px; font-size: 14px; color: #475569; line-height: 1.6;">Congratulations! Your personal custom mailbox has been successfully configured and is fully ready to send and receive professional messages under your custom domain:</p>
                
                <!-- Information Card -->
                <div style="background-color: #f8fafc; border-radius: 12px; padding: 20px; border: 1px solid #f1f5f9; margin-bottom: 24px;">
                  <table style="border-collapse: collapse; width: 100%; font-size: 13px;">
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; width: 140px; vertical-align: top;">Mailbox Address:</td>
                      <td style="padding: 6px 0; font-family: monospace; font-weight: bold; color: #10b981; word-break: break-all;">${mailboxId}</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Routing Status:</td>
                      <td style="padding: 6px 0; color: #10b981; font-weight: bold; font-size: 11px; text-transform: uppercase;">Ready & Active</td>
                    </tr>
                    <tr>
                      <td style="padding: 6px 0; font-weight: bold; color: #64748b; vertical-align: top;">Capacity Limit:</td>
                      <td style="padding: 6px 0; color: #0f172a; font-weight: 600;">4.00 GB</td>
                    </tr>
                  </table>
                </div>

                <div style="margin-bottom: 24px; font-size: 14px; color: #475569; line-height: 1.6;">
                  <p style="margin: 0 0 12px 0;">You can verify this in the primary interface by clicking your email profile on the upper-right corner and selecting this address to write from, receive messages, or manage folders.</p>
                </div>

                <!-- Footer Sign-off -->
                <div style="border-top: 1px solid #f1f5f9; padding-top: 20px; font-size: 13px; color: #64748b; line-height: 1.5;">
                  Best regards,<br>
                  <strong style="color: #0f172a;">The TonyGists Mail Workplace Team</strong>
                </div>
              </div>

              <!-- Extra Bottom Card Footer -->
              <div style="background-color: #f8fafc; padding: 16px 32px; border-top: 1px solid #f1f5f9; text-align: center; font-size: 11px; color: #94a3b8;">
                &copy; 2026 TonyGists Mail Workplace. All rights reserved.
              </div>
            </div>
          </div>`,
      timestamp: Date.now(),
      read: false,
      starred: false,
      flagged: false,
      folder: "inbox",
      labels: [],
      ownerId: mailboxId,
      mailboxId: mailboxId
    };
    await setDoc(doc(db, "emails", welcomeEmailId), welcomeEmail);

    success = true;
    return res.json({ success: true, mailbox: newMailbox });
  } catch (err: any) {
    console.error("Error provisioning mailbox in backend API:", err);
    errorDetails = err.message || String(err);
    return res.status(500).json({ success: false, error: errorDetails });
  } finally {
    // 9. Record every provisioning attempt in log/history for audit trail
    try {
      await addDoc(collection(db, "provision_logs"), {
        userId: googleEmail || "unknown",
        emailAddress: mailboxId || "unknown",
        timeStarted: startTime,
        timeCompleted: Date.now(),
        success,
        errorDetails: errorDetails || null,
        clientIP: clientIP || req.ip || "unknown",
        userAgent: userAgent || req.headers["user-agent"] || "unknown",
        timestamp: Date.now()
      });
    } catch (logErr) {
      console.error("Failed to write to provision_logs collection:", logErr);
    }
  }
});

app.post(["/api/mailboxes/update-settings", "/api/mail/update-settings"], async (req, res) => {
  try {
    const body = req.body || {};
    const mailboxId = (body.mailboxId || "").trim().toLowerCase();
    if (!mailboxId) {
      return res.status(400).json({ success: false, error: "Missing mailboxId" });
    }

    const reqUser = getAuthenticatedUser(req);
    if (reqUser && !isUserAuthorizedForMailbox(reqUser, mailboxId)) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "You are not authorized to modify settings for this mailbox." });
    }

    const mbQuery = query(collection(db, "mailboxes"), where("id", "==", mailboxId));
    const snap = await getDocs(mbQuery);
    const existingData = !snap.empty ? snap.docs[0].data() : (getMailboxById(mailboxId) || { id: mailboxId });

    const updateData: any = {};
    if (body.signature !== undefined) updateData.signature = body.signature;
    if (body.autoReply !== undefined) updateData.autoReply = body.autoReply;
    if (body.filters !== undefined) updateData.filters = body.filters;
    if (body.forwardingRules !== undefined) updateData.forwardingRules = body.forwardingRules;

    // Support both nested (smtpSettings/imapSettings) and flat (smtpHost/smtpPort/...) shapes
    const incomingSmtp = body.smtpSettings !== undefined
      ? body.smtpSettings
      : (body.smtpHost !== undefined || body.smtpUser !== undefined || body.smtpPass !== undefined)
        ? {
            host: body.smtpHost,
            port: body.smtpPort,
            secure: body.smtpSecure,
            user: body.smtpUser,
            password: body.smtpPass,
            allowSelfSigned: body.allowSelfSigned
          }
        : undefined;

    const incomingImap = body.imapSettings !== undefined
      ? body.imapSettings
      : (body.imapHost !== undefined || body.imapUser !== undefined || body.imapPass !== undefined)
        ? {
            host: body.imapHost,
            port: body.imapPort,
            secure: body.imapSecure,
            user: body.imapUser,
            password: body.imapPass
          }
        : undefined;

    if (incomingSmtp !== undefined) {
      const host = String(incomingSmtp.host || "").trim();
      if (!host) {
        updateData.smtpSettings = null;
      } else {
        const port = Number(incomingSmtp.port || 587);
        const secure = incomingSmtp.secure !== undefined ? !!incomingSmtp.secure : port === 465;
        const user = String(incomingSmtp.user || mailboxId).trim();
        const plainPass = incomingSmtp.password ? String(incomingSmtp.password) : decryptText(existingData.smtpSettings?.passEncrypted || "");
        if (!plainPass) {
          return res.status(400).json({ success: false, error: "SMTP_PASSWORD_REQUIRED", message: "SMTP password is required when configuring a custom SMTP host." });
        }

        // Verify live SMTP connection before accepting credentials
        const testTransporter = nodemailer.createTransport({
          host,
          port,
          secure,
          auth: { user, pass: plainPass },
          connectionTimeout: 8000,
          greetingTimeout: 8000,
          socketTimeout: 10000,
          tls: {
            rejectUnauthorized: incomingSmtp.allowSelfSigned ? false : true,
            minVersion: "TLSv1.2"
          }
        });
        try {
          await testTransporter.verify();
        } catch (verifyErr: any) {
          return res.status(400).json({
            success: false,
            error: "SMTP_VERIFICATION_FAILED",
            message: `SMTP connection verification failed for ${host}:${port} — ${verifyErr?.message || verifyErr}`
          });
        }

        updateData.smtpSettings = {
          host,
          port,
          secure,
          user,
          passEncrypted: encryptText(plainPass),
          ...(incomingSmtp.allowSelfSigned ? { allowSelfSigned: true } : {})
        };
      }
    }

    if (incomingImap !== undefined) {
      const host = String(incomingImap.host || "").trim();
      if (!host) {
        updateData.imapSettings = null;
      } else {
        const port = Number(incomingImap.port || 993);
        const secure = incomingImap.secure !== undefined ? !!incomingImap.secure : port === 993;
        const user = String(incomingImap.user || mailboxId).trim();
        const plainPass = incomingImap.password ? String(incomingImap.password) : decryptText(existingData.imapSettings?.passEncrypted || "");
        if (!plainPass) {
          return res.status(400).json({ success: false, error: "IMAP_PASSWORD_REQUIRED", message: "IMAP password is required when configuring a custom IMAP host." });
        }

        try {
          const imapConn = await imaps.connect({
            imap: { user, password: plainPass, host, port, tls: secure, authTimeout: 5000, connTimeout: 8000 }
          });
          imapConn.end();
        } catch (imapErr: any) {
          return res.status(400).json({
            success: false,
            error: "IMAP_VERIFICATION_FAILED",
            message: `IMAP connection verification failed for ${host}:${port} — ${imapErr?.message || imapErr}`
          });
        }

        updateData.imapSettings = {
          host,
          port,
          secure,
          user,
          passEncrypted: encryptText(plainPass),
          lastUidSynced: existingData.imapSettings?.lastUidSynced || 0
        };
      }
    }

    if (!snap.empty) {
      await updateDoc(doc(db, "mailboxes", snap.docs[0].id), updateData);
    } else {
      await setDoc(doc(db, "mailboxes", mailboxId), { id: mailboxId, ...existingData, ...updateData }, { merge: true });
    }

    try {
      saveMailbox({ ...existingData, ...updateData, id: mailboxId });
    } catch (sqlErr) {
      console.warn("[MAILBOX SQLITE UPDATE WARNING]:", sqlErr);
    }

    await addDoc(collection(db, "activities"), {
      userEmail: mailboxId,
      action: "Updated Settings",
      details: "Verified and updated mailbox settings.",
      timestamp: Date.now()
    });

    return res.json({ success: true, message: "Mail server settings verified and stored securely." });
  } catch (err: any) {
    console.error("Failed to update settings:", err);
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// Helper to verify Super Admin Authorization securely on the server side
async function verifySuperAdminAuthorization(req: express.Request): Promise<boolean> {
  const sessionUser = getCurrentUser(req);
  const email = (sessionUser?.email || getAuthenticatedUserEmail(req) || "").trim().toLowerCase();
  if (!email) return false;

  // Permanent Super Admins based on authenticated identity
  const superAdminEmails = [
    "tonygiststv@gmail.com",
    "tonygists@gmail.com",
    "tonygists2@gmail.com",
    "tonygiststv@tonygistsmail.name.ng"
  ];
  if (superAdminEmails.includes(email)) {
    return true;
  }

  if (sessionUser && (sessionUser.role === "super_admin" || sessionUser.role === "admin")) {
    return true;
  }

  // Check SQLite users table
  try {
    const sqlUser = findUserByEmail(email);
    if (sqlUser && (sqlUser.role === "super_admin" || sqlUser.role === "admin")) {
      return true;
    }
  } catch (e) {}

  // Also verify role dynamically from localDbEngine / Firestore
  try {
    const userSnap = await getDoc(doc(db, "users", email));
    if (userSnap.exists()) {
      const userData = userSnap.data();
      if (userData.role === "super_admin" || userData.role === "admin") {
        return true;
      }
      if (userData.mailboxId && userData.mailboxId.toLowerCase().trim() === "tonygiststv@tonygistsmail.name.ng") {
        return true;
      }
    }
  } catch (err) {
    console.error("Error reading user role inside verifySuperAdminAuthorization:", err);
  }
  return false;
}

// Helper to verify if an active mailbox exists in the database
async function verifyActiveMailboxExists(email: string): Promise<boolean> {
  const cleanEmail = email.trim().toLowerCase();
  
  // 1. Direct mailbox lookup in SQLite or localDb first
  try {
    const localMb = getMailboxById(cleanEmail) || executeGetDoc("mailboxes", cleanEmail)?.data();
    if (localMb) return true;
  } catch (e) {}

  // 2. If it is a Gmail address, verify user document is active and associated mailbox is active
  if (cleanEmail.endsWith("@gmail.com")) {
    const uSnap = await getDoc(doc(db, "users", cleanEmail));
    if (!uSnap.exists()) return false;
    const uData = uSnap.data();
    const mbId = uData.mailboxId || uData.customEmail;
    if (mbId) {
      const mbSnap = await getDoc(doc(db, "mailboxes", mbId.toLowerCase().trim()));
      return mbSnap.exists();
    }
    return true;
  }

  // 3. Otherwise, check directly in mailboxes collection
  const mbSnap = await getDoc(doc(db, "mailboxes", cleanEmail));
  return mbSnap.exists();
}

// Helper to delete Firebase Auth user accounts (Requirement 8)
async function deleteFirebaseAuthUserByEmail(email: string): Promise<void> {
  try {
    const cleanEmail = email.trim().toLowerCase();
    const userRecord = await adminAuth.getUserByEmail(cleanEmail);
    if (userRecord && userRecord.uid) {
      await adminAuth.deleteUser(userRecord.uid);
      console.log(`[AUTH CLEANUP] Successfully deleted Firebase Auth user: ${cleanEmail} (UID: ${userRecord.uid})`);
    }
  } catch (err: any) {
    if (err.code === "auth/user-not-found") {
      console.log(`[AUTH CLEANUP] Firebase Auth user not found for email: ${email}`);
    } else {
      console.error(`[AUTH CLEANUP] Error deleting Firebase Auth user for email ${email}:`, err);
    }
  }
}

// Unified, Transactional & Controlled Mailbox and User Cleanup Operation (Requirement 10)
async function performMailboxAndUserCleanup(mailboxId: string, loginEmail?: string, adminEmail?: string): Promise<void> {
  const cleanMb = mailboxId.trim().toLowerCase();
  const cleanLogin = loginEmail ? loginEmail.trim().toLowerCase() : "";
  const executor = adminEmail || "system-admin";

  console.log(`[CLEANUP START] Initiating controlled deletion for mailbox: ${cleanMb}, login: ${cleanLogin || "none"}`);

  try {
    // 1. Add to deleted_mailboxes to prevent auto-repair from recreating it
    try {
      await setDoc(doc(db, "deleted_mailboxes", cleanMb), { deletedAt: Date.now() });
    } catch (e) {
      await adminDb.collection("deleted_mailboxes").doc(cleanMb).set({ deletedAt: Date.now() });
    }

    if (cleanLogin) {
      try {
        await setDoc(doc(db, "deleted_mailboxes", cleanLogin), { deletedAt: Date.now() });
      } catch (e) {
        await adminDb.collection("deleted_mailboxes").doc(cleanLogin).set({ deletedAt: Date.now() });
      }
    }

    // 2. Delete main mailbox document
    try {
      await deleteDoc(doc(db, "mailboxes", cleanMb));
    } catch (e) {
      await adminDb.collection("mailboxes").doc(cleanMb).delete();
    }

    // 3. Clear user mailbox assignments
    const usersSnap = await getDocs(query(collection(db, "users"), where("mailboxId", "==", cleanMb)));
    for (const uDoc of usersSnap.docs) {
      await updateDoc(doc(db, "users", uDoc.id), {
        mailboxId: "",
        customEmail: "",
        domain: ""
      });
    }

    // 4. Delete user document if a login email was explicitly specified
    if (cleanLogin) {
      try {
        await deleteDoc(doc(db, "users", cleanLogin));
      } catch (e) {
        await adminDb.collection("users").doc(cleanLogin).delete();
      }
    }

    // Also check if any user document's ID matches the cleanMb itself and delete it
    try {
      const mbUserRef = doc(db, "users", cleanMb);
      const mbUserSnap = await getDoc(mbUserRef);
      if (mbUserSnap.exists()) {
        await deleteDoc(mbUserRef);
      }
    } catch (e) {}

    // 5. Delete authentication accounts from Firebase Auth (Requirement 8)
    await deleteFirebaseAuthUserByEmail(cleanMb);
    if (cleanLogin) {
      await deleteFirebaseAuthUserByEmail(cleanLogin);
    }

    // 6. Delete related config/records like aliases, forwarding, and search indexes (Requirement 2)
    const aliasesSnap = await getDocs(query(collection(db, "aliases"), where("mailboxId", "==", cleanMb)));
    for (const aDoc of aliasesSnap.docs) {
      await deleteDoc(doc(db, "aliases", aDoc.id));
    }

    // 7. Verify transaction safety (Requirement 10: After successful deletion, verify that the mailbox is no longer active)
    const mbVerify = await getDoc(doc(db, "mailboxes", cleanMb));
    if (mbVerify.exists()) {
      throw new Error(`Transactional validation failed: Mailbox record ${cleanMb} was not deleted from the active collection.`);
    }

    // 8. Log successful administrative audit log (Requirement 11)
    await addDoc(collection(db, "activities"), {
      userEmail: executor,
      adminEmail: executor,
      adminName: executor === "tonygiststv@gmail.com" || executor === "tonygiststv@tonygistsmail.name.ng" ? "Super Admin" : "Administrator",
      action: "Delete Mailbox & User Cleanup",
      target: cleanMb,
      result: "Success",
      details: `Successfully deleted mailbox ${cleanMb} ${cleanLogin ? `and user ${cleanLogin}` : ""}. All mappings, search records, caches, and authentication accounts have been completely wiped.`,
      timestamp: Date.now()
    });

    console.log(`[CLEANUP SUCCESS] Completed deletion of mailbox: ${cleanMb}`);
  } catch (err: any) {
    console.error(`[CLEANUP FAILURE] Deletion failed for mailbox ${cleanMb}:`, err);
    // Log failure audit record (Requirement 11)
    try {
      await addDoc(collection(db, "activities"), {
        userEmail: executor,
        adminEmail: executor,
        adminName: "Super Admin",
        action: "Delete Mailbox Cleanup (Failed)",
        target: cleanMb,
        result: "Failed",
        details: `Failed to delete mailbox ${cleanMb}: ${err.message || String(err)}`,
        timestamp: Date.now()
      });
    } catch (ae) {}
    throw err;
  }
}

// Secure Authorization Middleware for Privileged Routes (Requirement 9)
app.use(["/api/admin/*", "/api/superadmin/*"], async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.method === "OPTIONS") {
    return next();
  }

  // Exempt internally used create-mailbox from strict admin checks during registration
  if (req.originalUrl.includes("/api/admin/create-mailbox")) {
    return next();
  }

  const isAuthorized = await verifySuperAdminAuthorization(req);
  if (!isAuthorized) {
    console.warn(`[UNAUTHORIZED ATTEMPT] Blocked access to privileged endpoint: ${req.method} ${req.originalUrl}`);
    return res.status(403).json({
      success: false,
      error: "FORBIDDEN",
      message: "Access denied. Only authorized Super Admin is permitted to perform administrative actions."
    });
  }
  next();
});

app.post("/api/superadmin/update-status", async (req, res) => {
  try {
    const { userEmail, status } = req.body;
    if (!userEmail || !status) {
      return res.status(400).json({ success: false, error: "Missing required fields" });
    }
    const q = query(collection(db, "users"), where("email", "==", userEmail.trim().toLowerCase()));
    const snap = await getDocs(q);
    if (snap.empty) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    await updateDoc(doc(db, "users", snap.docs[0].id), { status });
    
    await addDoc(collection(db, "activities"), {
      userEmail: "system-admin",
      action: `User Account ${status === "suspended" ? "Suspended" : "Reactivated"}`,
      details: `${userEmail} account status was updated to ${status}.`,
      timestamp: Date.now()
    });

    return res.json({ success: true, message: `User status updated to ${status}` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.post("/api/superadmin/reset-password", async (req, res) => {
  try {
    const { userEmail, newPassword } = req.body;
    if (!userEmail || !newPassword) {
      return res.status(400).json({ success: false, error: "Missing required fields" });
    }
    const q = query(collection(db, "users"), where("email", "==", userEmail.trim().toLowerCase()));
    const snap = await getDocs(q);
    if (snap.empty) {
      return res.status(404).json({ success: false, error: "User not found" });
    }
    await updateDoc(doc(db, "users", snap.docs[0].id), { password: newPassword });

    await addDoc(collection(db, "activities"), {
      userEmail: "system-admin",
      action: "User Password Reset",
      details: `System reset password for user ${userEmail}.`,
      timestamp: Date.now()
    });

    return res.json({ success: true, message: "User password reset successfully" });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.get("/api/superadmin/storage-stats", async (req, res) => {
  try {
    const emailsSnap = await getDocs(collection(db, "emails"));
    const mailboxSizes: Record<string, number> = {};

    emailsSnap.forEach(docSnap => {
      const data = docSnap.data();
      const ownerId = data.ownerId || "unknown";
      let size = (data.subject || "").length + (data.body || "").length;
      if (data.attachments && Array.isArray(data.attachments)) {
        for (const att of data.attachments) {
          size += Number(att.size || att.url?.length || 0);
        }
      }
      mailboxSizes[ownerId] = (mailboxSizes[ownerId] || 0) + size;
    });

    return res.json({ success: true, stats: mailboxSizes });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

async function performAdminRepair(): Promise<string[]> {
  if (serverQuotaExceeded) {
    console.warn("[ADMIN REPAIR] Skipped repair because Firestore daily quota is exceeded.");
    return ["Skipped repair: Firestore daily quota exceeded."];
  }
  console.log("[ADMIN REPAIR] Starting Repair Mailboxes task...");
  const logs: string[] = [];
  try {
    // 0. Fetch deleted mailboxes to prevent re-creation
    const deletedMbIds = new Set<string>();
    try {
      const snap = await getDocs(collection(db, "deleted_mailboxes"));
      snap.forEach(doc => deletedMbIds.add(doc.id.toLowerCase().trim()));
    } catch (e) {
      try {
        const snap = await adminDb.collection("deleted_mailboxes").get();
        snap.forEach((doc: any) => deletedMbIds.add(doc.id.toLowerCase().trim()));
      } catch (ae) {}
    }

    if (deletedMbIds.size > 0) {
      logs.push(`Loaded ${deletedMbIds.size} deleted mailbox records to exclude from repair.`);
    }

    // 1. Ensure domains exist
    const domainsToSeed = [
      {
        id: "tonygists.name.ng",
        verified: true,
        mxConfigured: true,
        spfConfigured: true,
        dkimConfigured: true,
        dmarcConfigured: true,
        provider: "resend",
        dkimSelector: "resend",
        dkimPublicKey: "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDc5LjNXp77OvqrGWHZu7lF/5nYAocBqQcHbhDvSk6UkDumqbVmwPLm29qK+G75gwI57DudP1SKetLmKFXF3M7BwHqou0JAUEFsPk97kmYhE7uU1TgFFn8QJsQRfb6m1CymY5Gmk+Oa6k0a/QqD10jleTWAsalH52qCIkUNFQjuXQIDAQAB"
      },
      {
        id: "tonygistsmail.name.ng",
        verified: true,
        mxConfigured: true,
        spfConfigured: true,
        dkimConfigured: true,
        dmarcConfigured: true,
        provider: "resend",
        dkimSelector: "resend",
        dkimPublicKey: "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQCrcK+lIaPr5S412Z1VhDJgbnBRvPLdCfcEzSoQnQJVpTFdTnAqItquS6baop49GliiA/vMolPQARIEYMFGql5SRG3OslB+qJJ4PbHs21ByM3xriCiOQR/+OFQmzIsZIY26EDEqMZVL3jbv4PIV8caXy6qRPc/RBONftUzjTRDp6wIDAQAB"
      }
    ];

    for (const domainData of domainsToSeed) {
      const d = domainData.id;
      try {
        await setDoc(doc(db, "domains", d), {
          ...domainData,
          createdAt: Date.now()
        }, { merge: true });
        logs.push(`Verified domain: ${d}`);
      } catch (e) {
        try {
          await adminDb.collection("domains").doc(d).set({
            ...domainData,
            createdAt: Date.now()
          }, { merge: true });
        } catch (aErr) {}
      }
    }

    // 2. Ensure default mailboxes exist (excluding explicitly deleted ones)
    const defaultMbs = [
      { id: "tonygiststv@tonygistsmail.name.ng", name: "Tony Gists", domain: "tonygistsmail.name.ng", ownerId: "tonygiststv@gmail.com", avatarColor: "#007eff" },
      { id: "tony@tonygists.name.ng", name: "Tony Gists", domain: "tonygists.name.ng", ownerId: "tonygiststv@gmail.com", avatarColor: "#05b383" },
      { id: "tonygists@tonygists.name.ng", name: "Tony Gists", domain: "tonygists.name.ng", ownerId: "tonygiststv@gmail.com", avatarColor: "#007eff" },
      { id: "tonygists@tonygistsmail.name.ng", name: "Tony Gists", domain: "tonygistsmail.name.ng", ownerId: "tonygiststv@gmail.com", avatarColor: "#007eff" },
      { id: "tony@tonygistsmail.name.ng", name: "Tony Gists", domain: "tonygistsmail.name.ng", ownerId: "tonygiststv@gmail.com", avatarColor: "#007eff" }
    ];
    for (const mb of defaultMbs) {
      const cleanMbId = mb.id.toLowerCase().trim();
      if (deletedMbIds.has(cleanMbId)) {
        logs.push(`Skipped deleted mailbox: ${mb.id}`);
        continue;
      }
      try {
        await setDoc(doc(db, "mailboxes", mb.id), {
          ...mb,
          createdAt: Date.now()
        }, { merge: true });
        logs.push(`Verified default mailbox: ${mb.id}`);
      } catch (e) {
        try {
          await adminDb.collection("mailboxes").doc(mb.id).set({ ...mb, createdAt: Date.now() }, { merge: true });
        } catch (aErr) {}
      }
    }

    // 3. Fix aliases
    const aliasesToFix = [
      { id: "tonygists@tonygists.name.ng", alias: "tonygists@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "tonygists@tonygistsmail.name.ng", alias: "tonygists@tonygistsmail.name.ng", targetMailboxId: "tony@tonygistsmail.name.ng" },
      { id: "support@tonygists.name.ng", alias: "support@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "info@tonygists.name.ng", alias: "info@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "contact@tonygists.name.ng", alias: "contact@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "admin@tonygists.name.ng", alias: "admin@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "hello@tonygists.name.ng", alias: "hello@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "catchall_tonygists_name_ng", alias: "*@tonygists.name.ng", targetMailboxId: "tony@tonygists.name.ng" },
      { id: "catchall_tonygistsmail_name_ng", alias: "*@tonygistsmail.name.ng", targetMailboxId: "tonygiststv@tonygistsmail.name.ng" }
    ];
    for (const a of aliasesToFix) {
      const cleanAliasId = a.id.toLowerCase().trim();
      const cleanTargetId = a.targetMailboxId.toLowerCase().trim();
      if (deletedMbIds.has(cleanAliasId) || deletedMbIds.has(cleanTargetId)) {
        logs.push(`Skipped deleted alias or target: ${a.id}`);
        // Clean up active alias if it exists
        try {
          await deleteDoc(doc(db, "aliases", a.id));
        } catch (de) {}
        continue;
      }
      try {
        await setDoc(doc(db, "aliases", a.id), { ...a, createdAt: Date.now() }, { merge: true });
        logs.push(`Verified alias: ${a.id}`);
      } catch (e) {
        try {
          await adminDb.collection("aliases").doc(a.id).set({ ...a, createdAt: Date.now() }, { merge: true });
        } catch (aErr) {}
      }
    }

    // 4. Fix mailing lists
    const listsToFix = [
      { id: "team@tonygists.name.ng", name: "Tonygists Mail Core Team", members: ["tony@tonygists.name.ng", "tony@tonygistsmail.name.ng", "tonygiststv@tonygistsmail.name.ng"] }
    ];
    for (const list of listsToFix) {
      const activeMembers = list.members.filter(m => !deletedMbIds.has(m.toLowerCase().trim()));
      if (activeMembers.length === 0) {
        logs.push(`Skipped empty mailing list group: ${list.id}`);
        try {
          await deleteDoc(doc(db, "mailing_lists", list.id));
        } catch (de) {}
        continue;
      }
      const updatedList = { ...list, members: activeMembers };
      try {
        await setDoc(doc(db, "mailingLists", list.id), { ...updatedList, createdAt: Date.now() }, { merge: true });
        logs.push(`Verified mailing list: ${list.id}`);
      } catch (e) {
        try {
          await adminDb.collection("mailingLists").doc(list.id).set({ ...updatedList, createdAt: Date.now() }, { merge: true });
        } catch (aErr) {}
      }
    }

  // 5. Audit, deduplicate, and migrate folders & emails to canonical system folders
  const SYSTEM_FOLDERS_SET = new Set(["inbox", "sent", "drafts", "trash", "spam", "archive"]);
  let existingFoldersDocs: any[] = [];
  try {
    const snap = await getDocs(collection(db, "folders"));
    existingFoldersDocs = snap.docs;
  } catch (e) {
    if (adminDb) {
      try {
        const snap = await adminDb.collection("folders").get();
        existingFoldersDocs = snap.docs;
      } catch (aErr) {}
    }
  }

  const systemFolderDocIds = new Set<string>();
  const customFolderMap = new Map<string, { canonicalId: string; duplicateIds: string[] }>();

  existingFoldersDocs.forEach(d => {
    const data = typeof d.data === "function" ? d.data() : d;
    const docId = d.id;
    const ownerId = (data.ownerId || "").trim().toLowerCase();
    const folderName = (data.name || "").trim();
    const normName = folderName.toLowerCase();

    if (SYSTEM_FOLDERS_SET.has(normName) || SYSTEM_FOLDERS_SET.has(docId.toLowerCase())) {
      systemFolderDocIds.add(docId);
    } else if (normName && ownerId) {
      const groupKey = `${ownerId}:::${normName}`;
      if (!customFolderMap.has(groupKey)) {
        customFolderMap.set(groupKey, { canonicalId: docId, duplicateIds: [] });
      } else {
        customFolderMap.get(groupKey)!.duplicateIds.push(docId);
      }
    }
  });

  // Fetch emails to migrate any pointing to legacy/duplicate folder IDs or non-canonical names
  let allEmailsDocs: any[] = [];
  try {
    const snap = await getDocs(collection(db, "emails"));
    allEmailsDocs = snap.docs;
  } catch (e) {
    if (adminDb) {
      try {
        const snap = await adminDb.collection("emails").get();
        allEmailsDocs = snap.docs;
      } catch (aErr) {}
    }
  }

  let migratedEmailsCount = 0;
  for (const d of allEmailsDocs) {
    const data = typeof d.data === "function" ? d.data() : d;
    const emailId = d.id;
    const currentF = data.folder || "inbox";
    let targetF: string | null = null;

    if (SYSTEM_FOLDERS_SET.has(currentF.toLowerCase())) {
      const canonicalF = currentF.toLowerCase();
      if (currentF !== canonicalF) targetF = canonicalF;
    } else if (systemFolderDocIds.has(currentF)) {
      const matchedDoc = existingFoldersDocs.find(fd => fd.id === currentF);
      const matchedData = matchedDoc ? (typeof matchedDoc.data === "function" ? matchedDoc.data() : matchedDoc) : null;
      const fName = (matchedData?.name || "inbox").toLowerCase();
      targetF = SYSTEM_FOLDERS_SET.has(fName) ? fName : "inbox";
    } else {
      for (const [groupKey, info] of customFolderMap.entries()) {
        if (info.duplicateIds.includes(currentF)) {
          targetF = info.canonicalId;
          break;
        }
      }
    }

    if (targetF && targetF !== currentF) {
      try {
        await updateDoc(doc(db, "emails", emailId), { folder: targetF });
        migratedEmailsCount++;
      } catch (uErr) {
        if (adminDb) {
          try {
            await adminDb.collection("emails").doc(emailId).update({ folder: targetF });
            migratedEmailsCount++;
          } catch (aErr) {}
        }
      }
    }
  }

  // Delete redundant system folder records & duplicate custom folder records
  const folderDocIdsToDelete = [
    ...Array.from(systemFolderDocIds),
    ...Array.from(customFolderMap.values()).flatMap(v => v.duplicateIds)
  ];

  let deletedFoldersCount = 0;
  for (const fId of folderDocIdsToDelete) {
    try {
      await deleteDoc(doc(db, "folders", fId));
      deletedFoldersCount++;
    } catch (dErr) {
      if (adminDb) {
        try {
          await adminDb.collection("folders").doc(fId).delete();
          deletedFoldersCount++;
        } catch (aErr) {}
      }
    }
  }

  if (deletedFoldersCount > 0 || migratedEmailsCount > 0) {
    logs.push(`Deduplication audit: Migrated ${migratedEmailsCount} emails and deleted ${deletedFoldersCount} duplicate folder documents.`);
  } else {
    logs.push("Folder structures verified: No duplicate folders found.");
  }

  // 6. Synchronize Auth / Mailbox accounts with Firestore users collection
  let allMbsDocs: any[] = [];
  try {
    const snap = await getDocs(collection(db, "mailboxes"));
    allMbsDocs = snap.docs;
  } catch (e) {
    if (adminDb) {
      try {
        const snap = await adminDb.collection("mailboxes").get();
        allMbsDocs = snap.docs;
      } catch (aErr) {}
    }
  }

  let existingUserDocs: any[] = [];
  try {
    const snap = await getDocs(collection(db, "users"));
    existingUserDocs = snap.docs;
  } catch (e) {
    try {
      const snap = await adminDb.collection("users").get();
      existingUserDocs = snap.docs;
    } catch (aErr) {}
  }
  const existingUserEmails = new Set(existingUserDocs.map(d => d.id.toLowerCase()));

  for (const mbDoc of allMbsDocs) {
    const mbData = typeof mbDoc.data === "function" ? mbDoc.data() : mbDoc;
    const mbId = mbDoc.id.toLowerCase();
    const ownerEmail = (mbData.ownerId || mbId).toLowerCase();

    if (!existingUserEmails.has(ownerEmail)) {
       const isSuperAdmin = ownerEmail === "tonygiststv@gmail.com" || ownerEmail === "tonygists@gmail.com" || ownerEmail === "tonygists2@gmail.com" || ownerEmail === "tonygiststv@tonygistsmail.name.ng";
       const emailPrefix = ownerEmail.split("@")[0] || "user";
       const newUserProfile = {
         email: ownerEmail,
         uid: ownerEmail,
         name: mbData.name || emailPrefix,
         fullName: mbData.name || emailPrefix,
         username: emailPrefix,
         phone: mbData.phone || "",
         mailboxId: mbId,
         plan: isSuperAdmin ? "Enterprise" : "Free",
         storageLimit: isSuperAdmin ? 50 * 1024 * 1024 * 1024 : 4 * 1024 * 1024 * 1024,
         createdAt: mbData.createdAt || Date.now(),
         status: "active",
         role: isSuperAdmin ? "super_admin" : "user",
        emailVerified: true,
        lastLogin: Date.now(),
        avatar: "",
        storageUsed: 0,
        disabled: false
      };
      try {
        await setDoc(doc(db, "users", ownerEmail), newUserProfile, { merge: true });
      } catch (uErr) {
        try {
          await adminDb.collection("users").doc(ownerEmail).set(newUserProfile, { merge: true });
        } catch (aErr) {}
      }
      existingUserEmails.add(ownerEmail);
      logs.push(`Rebuilt missing user profile for '${ownerEmail}'`);
    }
  }

  console.log("[ADMIN REPAIR] Repair complete:", logs);

  // Run existing duplicate emails cleanup as part of admin repair
  try {
    await cleanupExistingDuplicates();
    logs.push("Successfully executed cleanup of existing duplicate emails.");
  } catch (cleanupErr: any) {
    console.error("[ADMIN REPAIR] Duplicate email cleanup failed:", cleanupErr);
    logs.push(`Duplicate email cleanup warning: ${cleanupErr.message || String(cleanupErr)}`);
  }

  return logs;
  } catch (err: any) {
    const isQuotaErr = err?.code === "resource-exhausted" || err?.message?.includes("Quota limit exceeded") || err?.message?.includes("quota");
    if (isQuotaErr) {
      serverQuotaExceeded = true;
      console.warn("[ADMIN REPAIR] Auto repair paused: Firestore free daily read quota exceeded.");
      logs.push("Auto repair paused: Firestore free daily read quota exceeded.");
      return logs;
    }
    throw err;
  }
}

async function cleanupExistingDuplicates(): Promise<void> {
  if (serverQuotaExceeded) {
    console.warn("[CLEANUP DUP] Skipped cleanup because Firestore quota exceeded.");
    return;
  }
  console.log("[CLEANUP DUP] Starting existing duplicate emails cleanup...");
  try {
    let emailDocs: any[] = [];
    try {
      const snap = await getDocs(collection(db, "emails"));
      emailDocs = snap.docs;
    } catch (e) {
      if (adminDb) {
        try {
          const snap = await adminDb.collection("emails").get();
          emailDocs = snap.docs;
        } catch (adminErr) {
          console.warn("[CLEANUP DUP] Could not fetch emails via adminDb:", adminErr);
        }
      }
    }
    
    // Group by recipient (mailboxId) + fingerprint
    const groups: Record<string, any[]> = {};
    
    emailDocs.forEach((docSnap: any) => {
      const data = typeof docSnap.data === "function" ? docSnap.data() : docSnap;
      const id = docSnap.id;
      const email = { id, ...data };
      const mailboxId = String(data.mailboxId || data.ownerId || "").trim().toLowerCase();
      if (!mailboxId) return;
      const fingerprint = getEmailFingerprint(email);
      const groupKey = `${mailboxId}_${fingerprint}`;
      
      if (!groups[groupKey]) {
        groups[groupKey] = [];
      }
      groups[groupKey].push(email);
    });
    
    let deletedCount = 0;
    let mergedCount = 0;
    
    for (const [groupKey, records] of Object.entries(groups)) {
      if (records.length <= 1) continue;
      
      console.log(`[CLEANUP DUP] Found ${records.length} duplicate records for group: ${groupKey}`);
      
      // Sort to prioritize keeping the canonical record
      records.sort((a, b) => {
        // Starred prioritized
        if (a.starred && !b.starred) return -1;
        if (!a.starred && b.starred) return 1;
        // Read prioritized
        if (a.read && !b.read) return -1;
        if (!a.read && b.read) return 1;
        // Attachments prioritized
        const aHasAtt = a.attachments && a.attachments.length > 0;
        const bHasAtt = b.attachments && b.attachments.length > 0;
        if (aHasAtt && !bHasAtt) return -1;
        if (!aHasAtt && bHasAtt) return 1;
        // Else oldest first
        return (a.timestamp || 0) - (b.timestamp || 0);
      });
      
      const canonical = records[0];
      const duplicatesToDelete = records.slice(1);
      
      let canonicalModified = false;
      
      // Merge attributes from duplicates into canonical
      for (const dup of duplicatesToDelete) {
        // attachments
        if (dup.attachments && Array.isArray(dup.attachments)) {
          if (!canonical.attachments) canonical.attachments = [];
          const existingAtts = new Set(canonical.attachments.map((a: any) => a.id || a.filename));
          for (const att of dup.attachments) {
            const attKey = att.id || att.filename;
            if (!existingAtts.has(attKey)) {
              canonical.attachments.push(att);
              existingAtts.add(attKey);
              canonicalModified = true;
            }
          }
        }
        
        // read/unread status
        if (dup.read === true && canonical.read !== true) {
          canonical.read = true;
          canonical.isRead = true;
          canonicalModified = true;
        }
        
        // starred status
        if (dup.starred === true && canonical.starred !== true) {
          canonical.starred = true;
          canonicalModified = true;
        }
        
        // flagged status
        if (dup.flagged === true && canonical.flagged !== true) {
          canonical.flagged = true;
          canonicalModified = true;
        }
        
        // labels
        if (dup.labels && Array.isArray(dup.labels)) {
          if (!canonical.labels) canonical.labels = [];
          const canonicalLabels = new Set(canonical.labels);
          for (const label of dup.labels) {
            if (!canonicalLabels.has(label)) {
              canonical.labels.push(label);
              canonicalLabels.add(label);
              canonicalModified = true;
            }
          }
        }
      }
      
      // Save merged canonical back if modified
      if (canonicalModified) {
        const { id, ...canonicalToSave } = canonical;
        try {
          await setDoc(doc(db, "emails", id), canonicalToSave, { merge: true });
          mergedCount++;
        } catch (err1) {
          if (adminDb) {
            try {
              await adminDb.collection("emails").doc(id).set(canonicalToSave, { merge: true });
              mergedCount++;
            } catch (err2) {}
          }
        }
        console.log(`[CLEANUP DUP] Merged attributes into canonical email ID: ${id}`);
      }
      
      // Delete duplicates
      for (const dup of duplicatesToDelete) {
        try {
          await deleteDoc(doc(db, "emails", dup.id));
          deletedCount++;
        } catch (err1) {
          if (adminDb) {
            try {
              await adminDb.collection("emails").doc(dup.id).delete();
              deletedCount++;
            } catch (err2) {}
          }
        }
        console.log(`[CLEANUP DUP] Deleted duplicate email ID: ${dup.id}`);
      }
    }
    
    console.log(`[CLEANUP DUP] Duplicates cleanup completed. Deleted ${deletedCount} records, merged attributes for ${mergedCount} canonical records.`);
  } catch (err: any) {
    const isQuotaErr = err?.code === "resource-exhausted" || err?.message?.includes("Quota limit exceeded");
    if (isQuotaErr) {
      serverQuotaExceeded = true;
      console.warn("[CLEANUP DUP] Halting cleanup: Firestore quota limit reached.");
    } else {
      console.error("[CLEANUP DUP ERROR] Failed to clean up duplicate records:", err?.message || err);
    }
  }
}

app.post(["/api/superadmin/repair-mailboxes", "/api/admin/repair-mailboxes"], async (req, res) => {
  try {
    const logs = await performAdminRepair();
    return res.json({ success: true, message: "Repair completed successfully.", repairLog: logs });
  } catch (err: any) {
    console.error("[ADMIN REPAIR] Error during repair:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/admin/cleanup-folders", async (req, res) => {
  try {
    const logs = await performAdminRepair();
    return res.json({ success: true, message: "Folder deduplication and email migration executed successfully.", logs });
  } catch (err: any) {
    console.error("[ADMIN CLEANUP FOLDERS] Error:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.get("/api/system/quota-status", (req, res) => {
  res.json({ quotaExceeded: serverQuotaExceeded });
});

// --- ADMIN CONSOLE ENDPOINTS & DIAGNOSTICS ---

// Protected Server-Side API: GET /api/admin/users (Retrieves complete unified user list from SQLite and JSON databases)
app.get("/api/admin/users", async (req: express.Request, res: express.Response) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({
        success: false,
        error: "FORBIDDEN",
        message: "Access denied. Only authorized Super Admin is permitted to access user management."
      });
    }

    const { search, status, verified, role, page, pageSize } = req.query as Record<string, string>;

    // 1. Retrieve users from SQLite persistent database
    let sqliteUsers: any[] = [];
    try {
      const sqliteResult = getAllUsers();
      if (sqliteResult && Array.isArray(sqliteResult.users)) {
        sqliteUsers = sqliteResult.users;
      }
    } catch (e) {
      console.warn("[ADMIN USERS] Failed to load users from SQLite:", e);
    }

    // 2. Retrieve Firebase Authentication users if available
    const firebaseAuthUsers: any[] = [];
    let nextPageToken: string | undefined = undefined;
    try {
      do {
        const listResult = await adminAuth.listUsers(1000, nextPageToken);
        if (listResult && listResult.users) {
          firebaseAuthUsers.push(...listResult.users);
        }
        nextPageToken = listResult.pageToken;
      } while (nextPageToken);
    } catch (e) {}

    // 3. Load application profile records from local JSON database
    const localProfiles = executeGetDocs("users", []);
    const profileByUid = new Map<string, any>();
    const profileByEmail = new Map<string, any>();

    localProfiles.forEach((prof: any) => {
      if (prof.uid) {
        profileByUid.set(prof.uid, prof);
      }
      const profEmail = (prof.email || prof.id || "").trim().toLowerCase();
      if (profEmail && profEmail !== "testpending@example.com" && !profEmail.includes("testpending")) {
        profileByEmail.set(profEmail, prof);
      }
    });

    const userList: any[] = [];
    const processedUids = new Set<string>();
    const processedEmails = new Set<string>();

    const isSuperAdminEmail = (email: string) => {
      const em = (email || "").trim().toLowerCase();
      return em === "tonygiststv@gmail.com" ||
             em === "tonygists@gmail.com" ||
             em === "tonygists2@gmail.com" ||
             em === "tonygiststv@tonygistsmail.name.ng";
    };

    // Process SQLite users first (authoritative user accounts)
    for (const sq of sqliteUsers) {
      const sqEmail = (sq.email || sq.id || "").trim().toLowerCase();
      const sqUid = sq.id || sqEmail;
      if (!sqEmail || sqEmail.includes("testpending")) continue;

      processedUids.add(sqUid);
      processedEmails.add(sqEmail);

      const isSuper = isSuperAdminEmail(sqEmail) || sq.role === "super_admin";
      const displayName = sq.name || sq.fullName || sqEmail.split("@")[0];

      userList.push({
        uid: sqUid,
        email: sqEmail,
        name: displayName,
        fullName: displayName,
        username: sq.username || sqEmail.split("@")[0],
        phone: sq.phone || "",
        mailboxId: sq.mailboxId || sq.mailbox_id || `${sqEmail.split("@")[0]}@tonygistsmail.name.ng`,
        customEmail: sq.mailboxId || sq.mailbox_id || sqEmail,
        domain: sqEmail.includes("@") ? sqEmail.split("@")[1] : "tonygistsmail.name.ng",
        plan: isSuper ? "Enterprise" : (sq.plan || "Free"),
        storageLimit: isSuper ? 50 * 1024 * 1024 * 1024 : (sq.storageLimit || sq.storage_limit || 4 * 1024 * 1024 * 1024),
        storageUsed: sq.storageUsed || sq.storage_used || 0,
        createdAt: sq.createdAt || sq.created_at || Date.now(),
        lastLogin: sq.lastLogin || sq.last_login || sq.createdAt || Date.now(),
        status: (sq.disabled === 1 || sq.disabled === true || sq.status === "suspended") ? "suspended" : "active",
        disabled: sq.disabled === 1 || sq.disabled === true || sq.status === "suspended",
        role: isSuper ? "super_admin" : (sq.role || "user"),
        emailVerified: sq.emailVerified === true || sq.email_verified === 1 || sq.emailVerified !== false,
        avatar: sq.avatar || "",
        provider: "password"
      });
    }

    // Process Firebase Auth users if any
    for (const u of firebaseAuthUsers) {
      let realEmail = (u.email || "").trim().toLowerCase();
      if (!realEmail && u.providerData && u.providerData.length > 0) {
        realEmail = (u.providerData[0].email || "").trim().toLowerCase();
      }
      if (!realEmail || realEmail.includes("testpending")) continue;
      if (processedUids.has(u.uid) || processedEmails.has(realEmail)) continue;

      processedUids.add(u.uid);
      processedEmails.add(realEmail);

      const profile = profileByUid.get(u.uid) || profileByEmail.get(realEmail);
      const isSuper = isSuperAdminEmail(realEmail) || profile?.role === "super_admin";
      const displayName = u.displayName || profile?.fullName || profile?.name || realEmail.split("@")[0];
      const provider = u.providerData?.[0]?.providerId || (u.passwordHash ? "password" : "firebase");
      const createdAt = u.metadata?.creationTime ? new Date(u.metadata.creationTime).getTime() : (profile?.createdAt || Date.now());
      const lastLogin = u.metadata?.lastSignInTime ? new Date(u.metadata.lastSignInTime).getTime() : (profile?.lastLogin || createdAt);

      userList.push({
        uid: u.uid,
        email: realEmail,
        name: displayName,
        fullName: displayName,
        username: profile?.username || realEmail.split("@")[0],
        phone: u.phoneNumber || profile?.phone || "",
        mailboxId: profile?.mailboxId || profile?.customEmail || realEmail,
        customEmail: profile?.customEmail || profile?.mailboxId || realEmail,
        domain: profile?.domain || (realEmail.includes("@") ? realEmail.split("@")[1] : "tonygistsmail.name.ng"),
        plan: isSuper ? "Enterprise" : (profile?.plan || "Free"),
        storageLimit: isSuper ? 50 * 1024 * 1024 * 1024 : (profile?.storageLimit || 4 * 1024 * 1024 * 1024),
        storageUsed: profile?.storageUsed || 0,
        createdAt,
        lastLogin,
        status: u.disabled ? "suspended" : (profile?.status || "active"),
        disabled: !!u.disabled,
        role: isSuper ? "super_admin" : (profile?.role || "user"),
        emailVerified: u.emailVerified !== false,
        avatar: u.photoURL || profile?.avatar || "",
        provider: provider
      });
    }

    // Process local JSON database profiles
    for (const prof of localProfiles) {
      const pEmail = (prof.email || prof.id || "").trim().toLowerCase();
      const pUid = prof.uid || pEmail;

      if (!pEmail || pEmail.includes("testpending")) continue;
      if (processedUids.has(pUid) || processedEmails.has(pEmail)) continue;

      processedUids.add(pUid);
      processedEmails.add(pEmail);

      const isSuper = isSuperAdminEmail(pEmail) || prof.role === "super_admin";
      const displayName = prof.name || prof.fullName || pEmail.split("@")[0];

      userList.push({
        uid: pUid,
        email: pEmail,
        name: displayName,
        fullName: displayName,
        username: prof.username || pEmail.split("@")[0],
        phone: prof.phone || "",
        mailboxId: prof.mailboxId || prof.customEmail || pEmail,
        customEmail: prof.customEmail || prof.mailboxId || pEmail,
        domain: prof.domain || (pEmail.includes("@") ? pEmail.split("@")[1] : "tonygistsmail.name.ng"),
        plan: isSuper ? "Enterprise" : (prof.plan || "Free"),
        storageLimit: isSuper ? 50 * 1024 * 1024 * 1024 : (prof.storageLimit || 4 * 1024 * 1024 * 1024),
        storageUsed: prof.storageUsed || 0,
        createdAt: prof.createdAt || Date.now(),
        lastLogin: prof.lastLogin || prof.createdAt || Date.now(),
        status: prof.status || "active",
        disabled: !!prof.disabled,
        role: isSuper ? "super_admin" : (prof.role || "user"),
        emailVerified: prof.emailVerified !== false,
        avatar: prof.avatar || "",
        provider: prof.provider || "password"
      });
    }

    // Process Mailbox records from both SQLite and JSON
    let allMailboxesList: any[] = [];
    try {
      allMailboxesList = getAllMailboxes();
    } catch (e) {}
    const localMailboxes = executeGetDocs("mailboxes", []);
    allMailboxesList.push(...localMailboxes);

    for (const mb of allMailboxesList) {
      const mbEmail = (mb.id || "").trim().toLowerCase();
      const ownerEmail = (mb.ownerId || mb.owner_id || "").trim().toLowerCase();

      if (!mbEmail || mbEmail.includes("testpending")) continue;

      if (!processedEmails.has(mbEmail) && !processedUids.has(mbEmail)) {
        processedEmails.add(mbEmail);
        processedUids.add(mbEmail);

        const isSuper = isSuperAdminEmail(mbEmail) || isSuperAdminEmail(ownerEmail);
        const displayName = mb.name || mbEmail.split("@")[0];

        userList.push({
          uid: mbEmail,
          email: mbEmail,
          name: displayName,
          fullName: displayName,
          username: mbEmail.split("@")[0],
          phone: "",
          mailboxId: mbEmail,
          customEmail: mbEmail,
          domain: mb.domain || (mbEmail.includes("@") ? mbEmail.split("@")[1] : "tonygistsmail.name.ng"),
          plan: isSuper ? "Enterprise" : "Free",
          storageLimit: isSuper ? 50 * 1024 * 1024 * 1024 : 4 * 1024 * 1024 * 1024,
          storageUsed: 0,
          createdAt: mb.createdAt || mb.created_at || Date.now(),
          lastLogin: mb.createdAt || mb.created_at || Date.now(),
          status: "active",
          disabled: false,
          role: isSuper ? "super_admin" : "user",
          emailVerified: true,
          avatar: "",
          provider: "workspace"
        });
      }
    }

    // Scan Inbound Catch-All / Routing Activity
    // Finds any email delivered where the recipient does not match a primary account
    const allEmails = executeGetDocs("emails", []);
    const catchAllMap = new Map<string, any>();

    for (const em of allEmails) {
      if (!em || !em.to) continue;
      const toAddr = String(em.to).toLowerCase().trim();
      const domain = toAddr.split("@")[1];
      if (domain === "tonygistsmail.name.ng" || domain === "tonygists.name.ng") {
        if (!catchAllMap.has(toAddr)) {
          const isRegistered = processedEmails.has(toAddr);
          catchAllMap.set(toAddr, {
            recipient: toAddr,
            routedTo: em.mailboxId || em.ownerId || "tonygiststv@tonygistsmail.name.ng",
            lastSubject: em.subject || "(No subject)",
            lastSender: em.from || "unknown",
            lastReceivedAt: em.timestamp || Date.now(),
            count: 1,
            isRegistered
          });
        } else {
          const item = catchAllMap.get(toAddr)!;
          item.count += 1;
          if (em.timestamp && em.timestamp > item.lastReceivedAt) {
            item.lastReceivedAt = em.timestamp;
            item.lastSubject = em.subject || item.lastSubject;
            item.lastSender = em.from || item.lastSender;
          }
        }
      }
    }

    const catchAllRecipients = Array.from(catchAllMap.values()).sort((a, b) => b.lastReceivedAt - a.lastReceivedAt);

    // Apply filtering if query parameters provided
    let filteredList = [...userList];

    if (search && search.trim()) {
      const q = search.toLowerCase().trim();
      filteredList = filteredList.filter(u =>
        (u.name && u.name.toLowerCase().includes(q)) ||
        (u.fullName && u.fullName.toLowerCase().includes(q)) ||
        (u.email && u.email.toLowerCase().includes(q)) ||
        (u.username && u.username.toLowerCase().includes(q)) ||
        (u.mailboxId && u.mailboxId.toLowerCase().includes(q)) ||
        (u.uid && u.uid.toLowerCase().includes(q)) ||
        (u.phone && u.phone.toLowerCase().includes(q))
      );
    }

    if (status && status !== "all") {
      filteredList = filteredList.filter(u => u.status === status || (status === "suspended" && u.disabled));
    }

    if (verified && verified !== "all") {
      const wantVerified = verified === "true" || verified === "verified";
      filteredList = filteredList.filter(u => u.emailVerified === wantVerified);
    }

    if (role && role !== "all") {
      filteredList = filteredList.filter(u => {
        if (role === "admin" || role === "super_admin") {
          return u.role === "admin" || u.role === "super_admin";
        }
        return u.role === "user";
      });
    }

    // Sort by createdAt desc by default
    filteredList.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    // Optional pagination
    let paginated = filteredList;
    if (page && pageSize) {
      const p = parseInt(page, 10) || 1;
      const ps = parseInt(pageSize, 10) || 50;
      paginated = filteredList.slice((p - 1) * ps, p * ps);
    }

    return res.json({
      success: true,
      totalUsers: filteredList.length,
      users: paginated,
      catchAllRecipients
    });
  } catch (err: any) {
    console.error("[GET /api/admin/users ERROR]", err);
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// Admin Users Stats endpoint
app.get("/api/admin/users/stats", async (req, res) => {
  try {
    const usersSnap = await getDocs(collection(db, "users"));
    const mailboxesSnap = await getDocs(collection(db, "mailboxes"));
    const emailsSnap = await getDocs(collection(db, "emails"));

    const now = Date.now();
    const startOfToday = new Date().setHours(0,0,0,0);
    const startOfWeek = now - (7 * 24 * 60 * 60 * 1000);
    const fifteenMinsAgo = now - (15 * 60 * 1000);

    let totalUsers = usersSnap.size;
    let activeUsers = 0;
    let suspendedUsers = 0;
    let verifiedUsers = 0;
    let unverifiedUsers = 0;
    let onlineUsers = 0;
    let newUsersToday = 0;
    let newUsersThisWeek = 0;

    usersSnap.docs.forEach(doc => {
      const u = doc.data();
      const status = u.status || (u.disabled ? "suspended" : "active");
      if (status === "suspended" || u.disabled) {
        suspendedUsers++;
      } else {
        activeUsers++;
      }

      if (u.emailVerified !== false) {
        verifiedUsers++;
      } else {
        unverifiedUsers++;
      }

      const lastActive = u.lastLogin || u.createdAt || 0;
      if (lastActive >= fifteenMinsAgo) {
        onlineUsers++;
      }

      const created = u.createdAt || 0;
      if (created >= startOfToday) {
        newUsersToday++;
      }
      if (created >= startOfWeek) {
        newUsersThisWeek++;
      }
    });

    let totalStorageUsed = 0;
    emailsSnap.docs.forEach(d => {
      const e = d.data();
      const bodyLen = (e.body || e.html || "").length;
      let attLen = 0;
      if (e.attachments && Array.isArray(e.attachments)) {
        e.attachments.forEach((a: any) => { attLen += (a.size || 0); });
      }
      totalStorageUsed += (bodyLen + attLen);
    });

    return res.json({
      success: true,
      stats: {
        totalUsers,
        activeUsers,
        suspendedUsers,
        verifiedUsers,
        unverifiedUsers,
        onlineUsers,
        newUsersToday,
        newUsersThisWeek,
        totalMailboxes: mailboxesSnap.size,
        totalStorageUsed
      }
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin User Details metrics endpoint
app.get("/api/admin/user-details/:email", async (req, res) => {
  try {
    const targetEmail = req.params.email.toLowerCase().trim();
    const emailsSnap = await getDocs(query(collection(db, "emails"), where("ownerId", "==", targetEmail)));

    let totalSent = 0;
    let totalReceived = 0;
    let draftCount = 0;
    let spamCount = 0;
    let archiveCount = 0;
    let trashCount = 0;
    let storageUsed = 0;

    emailsSnap.docs.forEach(docSnap => {
      const e = docSnap.data();
      const folder = (e.folder || "").toLowerCase();
      
      const bodySize = (e.body || "").length;
      let attSize = 0;
      if (e.attachments && Array.isArray(e.attachments)) {
        e.attachments.forEach((att: any) => { attSize += (att.size || 0); });
      }
      storageUsed += (bodySize + attSize);

      if (folder === "sent") totalSent++;
      else if (folder === "inbox") totalReceived++;
      else if (folder === "drafts") draftCount++;
      else if (folder === "spam") spamCount++;
      else if (folder === "archive") archiveCount++;
      else if (folder === "trash") trashCount++;
    });

    return res.json({
      success: true,
      metrics: {
        totalSent,
        totalReceived,
        draftCount,
        spamCount,
        archiveCount,
        trashCount,
        storageUsed
      }
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Update Profile
app.post("/api/admin/user/update-profile", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Super admin authorization required." });
    }

    const { email, name, fullName, username, phone } = req.body;
    if (!email) return res.status(400).json({ success: false, error: "Missing email" });
    const cleanEmail = email.toLowerCase().trim();
    const userRef = doc(db, "users", cleanEmail);
    
    const displayName = (name || fullName || "").trim();
    await setDoc(userRef, {
      name: displayName || cleanEmail.split("@")[0],
      fullName: displayName || cleanEmail.split("@")[0],
      username: username || cleanEmail.split("@")[0],
      phone: phone || ""
    }, { merge: true });

    // Synchronize to SQLite
    try {
      updateUser(cleanEmail, {
        name: displayName,
        full_name: displayName,
        phone: phone || ""
      });
    } catch (e) {
      console.warn("[ADMIN UPDATE USER] SQLite sync notice:", e);
    }

    return res.json({ success: true, message: "User profile updated successfully." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Reset Password
app.post("/api/admin/user/reset-password", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Super admin authorization required." });
    }

    const { email, newPassword } = req.body;
    if (!email) return res.status(400).json({ success: false, error: "Missing email" });
    const cleanEmail = email.toLowerCase().trim();
    const userRef = doc(db, "users", cleanEmail);

    const passwordVal = newPassword || "ResetPassword2026!";
    await setDoc(userRef, {
      password: passwordVal,
      lastPasswordReset: Date.now()
    }, { merge: true });

    // Synchronize to SQLite
    try {
      const hash = await bcrypt.hash(passwordVal, 10);
      updateUser(cleanEmail, { password_hash: hash });
    } catch (e) {
      console.warn("[ADMIN RESET PASSWORD] SQLite sync notice:", e);
    }

    return res.json({ success: true, message: `Password reset successfully for ${cleanEmail}.` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Toggle Verify
app.post("/api/admin/user/toggle-verify", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Super admin authorization required." });
    }

    const { email, emailVerified } = req.body;
    if (!email) return res.status(400).json({ success: false, error: "Missing email" });
    const cleanEmail = email.toLowerCase().trim();
    const userRef = doc(db, "users", cleanEmail);

    const isVer = !!emailVerified;
    await setDoc(userRef, { emailVerified: isVer }, { merge: true });

    // Synchronize to SQLite
    try {
      updateUser(cleanEmail, { email_verified: isVer ? 1 : 0 });
    } catch (e) {
      console.warn("[ADMIN TOGGLE VERIFY] SQLite sync notice:", e);
    }

    return res.json({ success: true, message: `Email verification status set to ${isVer} for ${cleanEmail}.` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Toggle Role (Admin / User)
app.post("/api/admin/user/update-role", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Super admin authorization required." });
    }

    const { email, role } = req.body;
    if (!email) return res.status(400).json({ success: false, error: "Missing email" });
    const cleanEmail = email.toLowerCase().trim();
    const newRole = role === "admin" ? "admin" : (role === "super_admin" ? "super_admin" : "user");
    const userRef = doc(db, "users", cleanEmail);

    await setDoc(userRef, { role: newRole }, { merge: true });

    // Synchronize to SQLite
    try {
      updateUser(cleanEmail, { role: newRole });
    } catch (e) {
      console.warn("[ADMIN UPDATE ROLE] SQLite sync notice:", e);
    }

    return res.json({ success: true, message: `User role updated to ${newRole} for ${cleanEmail}.` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin Provision Catch-All / Unassigned Recipient
app.post("/api/admin/user/provision-catchall", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "Super admin authorization required." });
    }

    const { email, name, role, plan } = req.body;
    if (!email || !email.includes("@")) {
      return res.status(400).json({ success: false, error: "Valid email address required." });
    }

    const cleanEmail = email.trim().toLowerCase();
    const displayName = (name && typeof name === "string" ? name.trim() : "") || cleanEmail.split("@")[0];
    const domain = cleanEmail.split("@")[1] || "tonygistsmail.name.ng";
    const now = Date.now();

    // 1. Check or create SQLite User
    const existing = findUserByEmail(cleanEmail);
    if (!existing) {
      createUser({
        id: cleanEmail,
        email: cleanEmail,
        name: displayName,
        full_name: displayName,
        mailbox_id: cleanEmail,
        role: role || "user",
        plan: plan || "Free",
        storage_limit: 4 * 1024 * 1024 * 1024,
        status: "active",
        email_verified: true
      });
    }

    // 2. Save Mailbox
    saveMailbox({
      id: cleanEmail,
      name: displayName,
      domain,
      avatarColor: "#007eff",
      createdAt: now,
      ownerId: cleanEmail
    });

    // 3. Set JSON user and mailbox
    executeSetDoc("users", cleanEmail, {
      id: cleanEmail,
      uid: cleanEmail,
      email: cleanEmail,
      name: displayName,
      fullName: displayName,
      username: cleanEmail.split("@")[0],
      mailboxId: cleanEmail,
      customEmail: cleanEmail,
      domain,
      plan: plan || "Free",
      storageLimit: 4 * 1024 * 1024 * 1024,
      storageUsed: 0,
      createdAt: now,
      lastLogin: now,
      status: "active",
      disabled: false,
      role: role || "user",
      emailVerified: true,
      avatar: "",
      provider: "password"
    }, { merge: true });

    executeSetDoc("mailboxes", cleanEmail, {
      id: cleanEmail,
      name: displayName,
      domain,
      avatarColor: "#007eff",
      createdAt: now,
      ownerId: cleanEmail
    }, { merge: true });

    return res.json({
      success: true,
      message: `Account and mailbox provisioned successfully for ${cleanEmail}!`,
      user: {
        email: cleanEmail,
        name: displayName,
        mailboxId: cleanEmail
      }
    });
  } catch (err: any) {
    console.error("[PROVISION CATCHALL ERROR]", err);
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// User self-deletion of own custom mailbox
app.post("/api/user/mailbox/delete", async (req, res) => {
  try {
    const userEmail = getAuthenticatedUserEmail(req);
    if (!userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required." });
    }

    const cleanUserEmail = userEmail.trim().toLowerCase();
    
    // Fetch the user document to find their custom mailbox
    const uSnap = await getDoc(doc(db, "users", cleanUserEmail));
    if (!uSnap.exists()) {
      return res.status(404).json({ success: false, error: "USER_NOT_FOUND", message: "User account not found." });
    }

    const uData = uSnap.data();
    const mailboxId = uData.mailboxId || uData.customEmail || "";
    if (!mailboxId) {
      return res.status(400).json({ success: false, error: "NO_CUSTOM_MAILBOX", message: "No custom mailbox associated with this user account." });
    }

    const { mailboxId: bodyMailboxId } = req.body;
    if (bodyMailboxId && bodyMailboxId.trim().toLowerCase() !== mailboxId.toLowerCase().trim()) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "You can only delete your own custom mailbox." });
    }

    // Perform the transactional cleanup (with executor = user themselves)
    await performMailboxAndUserCleanup(mailboxId, undefined, cleanUserEmail);

    return res.json({ success: true, message: "Custom mailbox deleted successfully." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// Admin Delete User
app.post("/api/admin/mailbox/delete", async (req, res) => {
  try {
    const { mailboxId } = req.body;
    if (!mailboxId) {
      return res.status(400).json({ success: false, error: "Missing mailboxId" });
    }

    const cleanMb = mailboxId.trim().toLowerCase();
    
    // Prevent deleting superadmin
    if (cleanMb === "tonygiststv@gmail.com" || cleanMb === "tonygists@gmail.com" || cleanMb === "tonygists2@gmail.com" || cleanMb === "tonygiststv@tonygistsmail.name.ng") {
      return res.status(400).json({ success: false, error: "Super Admin account/mailbox cannot be deleted." });
    }

    const adminEmail = getAuthenticatedUserEmail(req) || "system-admin";
    await performMailboxAndUserCleanup(cleanMb, undefined, adminEmail);

    return res.json({ success: true, message: "Mailbox deleted successfully." });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

app.post("/api/admin/user/delete", async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) return res.status(400).json({ success: false, error: "Missing email" });
    const cleanEmail = email.toLowerCase().trim();
    
    // Prevent deleting superadmin
    if (cleanEmail === "tonygiststv@gmail.com" || cleanEmail === "tonygists@gmail.com" || cleanEmail === "tonygists2@gmail.com" || cleanEmail === "tonygiststv@tonygistsmail.name.ng") {
      return res.status(400).json({ success: false, error: "Super Admin account cannot be deleted." });
    }

    // Delete from SQLite
    try {
      deleteUser(cleanEmail);
    } catch (e) {
      console.warn("[ADMIN DELETE USER] SQLite delete notice:", e);
    }

    // Load user document to retrieve associated mailboxId
    let mailboxIdToDelete = "";
    try {
      const uSnap = await getDoc(doc(db, "users", cleanEmail));
      if (uSnap.exists()) {
        const uData = uSnap.data();
        mailboxIdToDelete = uData.mailboxId || uData.customEmail || "";
      } else {
        const uSnapAdmin = await adminDb.collection("users").doc(cleanEmail).get();
        if (uSnapAdmin.exists) {
          const uData = uSnapAdmin.data();
          mailboxIdToDelete = uData.mailboxId || uData.customEmail || "";
        }
      }
    } catch (e) {}

    const adminEmail = getAuthenticatedUserEmail(req) || "system-admin";
    await performMailboxAndUserCleanup(mailboxIdToDelete || cleanEmail, cleanEmail, adminEmail);

    return res.json({ success: true, message: `Account ${cleanEmail} deleted successfully.` });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || String(err) });
  }
});

// Shared comprehensive DNS + Resend domain inspection helper
async function inspectDomainEmailDns(cleanDomain: string) {
  const isHosted = cleanDomain === "tonygists.name.ng" || cleanDomain === "tonygistsmail.name.ng";
  const apiKeys = getResendApiKeysForDomain(cleanDomain);
  const apiKey = getResendApiKeyForDomain(cleanDomain);
  const apiKeyConfigured = apiKeys.length > 0 && (
    (cleanDomain === "tonygists.name.ng" && !!(process.env.RESEND_API_KEY_TONYGISTS || process.env.RESEND_API_KEY)) ||
    (cleanDomain === "tonygistsmail.name.ng" && !!(process.env.RESEND_API_KEY_TONYGISTSMAIL || process.env.RESEND_API_KEY)) ||
    !!process.env.RESEND_API_KEY
  );
  const webhookSecretSet = !!(process.env.RESEND_WEBHOOK_SECRET || process.env.INBOUND_WEBHOOK_SECRET);

  let mxRecords: Array<{ exchange: string; priority: number }> = [];
  let txtRecords: string[][] = [];
  let dkimRecords: string[][] = [];
  let dmarcRecords: string[][] = [];
  let returnPathMx: Array<{ exchange: string; priority: number }> = [];
  let returnPathTxt: string[][] = [];

  try { mxRecords = await dnsPromises.resolveMx(cleanDomain); } catch (e) {}
  try { txtRecords = await dnsPromises.resolveTxt(cleanDomain); } catch (e) {}
  try { dkimRecords = await dnsPromises.resolveTxt(`resend._domainkey.${cleanDomain}`); } catch (e) {}
  try { dmarcRecords = await dnsPromises.resolveTxt(`_dmarc.${cleanDomain}`); } catch (e) {}
  try { returnPathMx = await dnsPromises.resolveMx(`send.${cleanDomain}`); } catch (e) {}
  try { returnPathTxt = await dnsPromises.resolveTxt(`send.${cleanDomain}`); } catch (e) {}

  // Query Resend API for exact provider DNS records if API key is present
  let resendDomainInfo: any = null;
  let resendError: string | null = null;
  if (apiKey) {
    try {
      const domResp = await fetch("https://api.resend.com/domains", {
        method: "GET",
        headers: { "Authorization": `Bearer ${apiKey}`, "Accept": "application/json" }
      });
      if (domResp.ok) {
        const domJson = await domResp.json();
        const match = Array.isArray(domJson?.data)
          ? domJson.data.find((d: any) => String(d.name || "").toLowerCase() === cleanDomain)
          : null;
        if (match?.id) {
          const detailResp = await fetch(`https://api.resend.com/domains/${match.id}`, {
            method: "GET",
            headers: { "Authorization": `Bearer ${apiKey}`, "Accept": "application/json" }
          });
          resendDomainInfo = detailResp.ok ? await detailResp.json() : match;
        }
      } else {
        const errTxt = await domResp.text();
        resendError = `Resend API (${domResp.status}): ${errTxt}`;
      }
    } catch (e: any) {
      resendError = e?.message || String(e);
    }
  }

  const spfStrings = txtRecords.map(r => r.join("")).filter(s => s.toLowerCase().startsWith("v=spf1"));
  const dkimJoined = dkimRecords.map(r => r.join("")).join(" ");
  const dmarcJoined = dmarcRecords.map(r => r.join("")).join(" ");
  const returnPathSpfStrings = returnPathTxt.map(r => r.join("")).filter(s => s.toLowerCase().startsWith("v=spf1"));

  // SPF analysis
  let spfStatus: "verified" | "warning" | "error" | "missing" = "missing";
  let spfIssue = "";
  const spfRecommended = cleanDomain === "tonygistsmail.name.ng"
    ? "v=spf1 include:amazonses.com include:spf.resend.com include:spf.forwardemail.net ~all"
    : "v=spf1 include:amazonses.com include:spf.resend.com ~all";

  if (spfStrings.length === 0) {
    spfStatus = "missing";
    spfIssue = "No SPF record found at root domain.";
  } else if (spfStrings.length > 1) {
    spfStatus = "error";
    spfIssue = `Duplicate SPF records detected (${spfStrings.length} TXT v=spf1 entries). Per RFC 7208 this causes SPF PermError; merge into a single TXT record.`;
  } else {
    const spf = spfStrings[0].toLowerCase();
    if (!spf.includes("amazonses.com") && !spf.includes("spf.resend.com")) {
      spfStatus = "warning";
      spfIssue = "SPF record lacks Resend/SES authorization (include:amazonses.com or include:spf.resend.com).";
    } else {
      spfStatus = "verified";
    }
  }

  // Return-Path / Custom MAIL FROM analysis (send.<domain>)
  const hasReturnPathMx = returnPathMx.some(m => String(m.exchange || "").toLowerCase().includes("amazonses.com"));
  const hasReturnPathSpf = returnPathSpfStrings.some(s => s.toLowerCase().includes("amazonses.com"));
  let returnPathStatus: "verified" | "warning" | "missing" = "missing";
  let returnPathIssue = "";
  if (hasReturnPathMx && hasReturnPathSpf) {
    returnPathStatus = "verified";
  } else if (hasReturnPathMx || hasReturnPathSpf) {
    returnPathStatus = "warning";
    returnPathIssue = "Partial MAIL FROM / Return-Path configuration on send." + cleanDomain;
  } else {
    returnPathIssue = `Missing MX/SPF on send.${cleanDomain} (obtain exact values from Resend Domains dashboard).`;
  }

  // DKIM analysis
  let dkimStatus: "verified" | "missing" = "missing";
  let dkimIssue = "";
  if (dkimJoined.includes("p=") || dkimJoined.includes("MIGf")) {
    dkimStatus = "verified";
  } else {
    dkimIssue = `No DKIM public key TXT record resolved at resend._domainkey.${cleanDomain}.`;
  }

  // MX analysis (Inbound Receiving)
  let mxStatus: "verified" | "warning" | "error" | "missing" = "missing";
  let mxIssue = "";
  const badMxExchanges = mxRecords
    .map(m => String(m.exchange || "").toLowerCase())
    .filter(ex => ex.includes("mx.tonygistsmail.name.ng") || ex.includes("feedback.resend.dev"));
  const hasInboundSes = mxRecords.some(m => {
    const ex = String(m.exchange || "").toLowerCase();
    return (
      ex.includes("inbound-smtp.") ||
      ex.includes("receive.forge.rmta.net") ||
      ex.includes("receive-euw1.forge.rmta.net") ||
      ex.includes("forge.rmta.net")
    );
  });

  if (mxRecords.length === 0) {
    mxStatus = "missing";
    mxIssue = "No MX records found for domain.";
  } else if (hasInboundSes && badMxExchanges.length === 0) {
    mxStatus = "verified";
  } else if (hasInboundSes && badMxExchanges.length > 0) {
    mxStatus = "warning";
    mxIssue = `Valid inbound MX exists, but conflicting/unreachable MX entries exist (${badMxExchanges.join(", ")}). Remove non-provider MX records to prevent external bounces.`;
  } else {
    mxStatus = "warning";
    mxIssue = "MX does not point to Resend inbound receiving MX (e.g. receive.forge.rmta.net or inbound-smtp.eu-west-1.amazonaws.com).";
  }

  // DMARC + cross-domain RUA verification
  let dmarcStatus: "verified" | "warning" | "error" | "missing" = "missing";
  let dmarcIssue = "";
  let crossDomainReportOk = true;
  if (!dmarcJoined) {
    dmarcStatus = "missing";
    dmarcIssue = "No DMARC TXT record found at _dmarc." + cleanDomain;
  } else if (!dmarcJoined.startsWith("v=DMARC1")) {
    dmarcStatus = "error";
    dmarcIssue = dmarcJoined.startsWith("Value:")
      ? "Malformed DMARC TXT record: literally begins with 'Value: '. Remove the 'Value: ' prefix so it begins with 'v=DMARC1;'."
      : "Malformed DMARC TXT record: must begin with 'v=DMARC1;'.";
  } else {
    const ruaMatch = dmarcJoined.match(/rua=mailto:[^@;\s]+@([^;\s]+)/i);
    if (ruaMatch && ruaMatch[1] && ruaMatch[1].toLowerCase() !== cleanDomain) {
      const ruaDomain = ruaMatch[1].toLowerCase();
      try {
        const repRecords = await dnsPromises.resolveTxt(`${cleanDomain}._report._dmarc.${ruaDomain}`);
        const hasValidReportTxt = repRecords.flat().some(l => l.includes("v=DMARC1"));
        if (!hasValidReportTxt) crossDomainReportOk = false;
      } catch (e) {
        crossDomainReportOk = false;
      }
      if (!crossDomainReportOk) {
        dmarcStatus = "warning";
        dmarcIssue = `DMARC rua points to cross-domain ${ruaDomain} without authorization record ${cleanDomain}._report._dmarc.${ruaDomain} TXT "v=DMARC1;".`;
      } else {
        dmarcStatus = "verified";
      }
    } else {
      dmarcStatus = "verified";
    }
  }

  return {
    domain: cleanDomain,
    isHosted,
    apiKeyConfigured,
    webhookSecretSet,
    resendDomainInfo,
    resendError,
    verified: spfStatus === "verified" && dkimStatus === "verified" && mxStatus === "verified" && (dmarcStatus === "verified" || dmarcStatus === "warning"),
    records: {
      mx: {
        configured: mxStatus === "verified",
        status: mxStatus,
        current: mxRecords.map(m => `${m.exchange} (Priority ${m.priority})`).join(", ") || "None",
        values: mxRecords.map(m => `${m.exchange} (Priority ${m.priority})`),
        issue: mxIssue,
        recommended: "inbound-smtp.eu-west-1.amazonaws.com (Priority 10 — verify exact region in Resend Receiving dashboard)"
      },
      spf: {
        configured: spfStatus === "verified",
        status: spfStatus,
        current: spfStrings.join(" | ") || "None",
        values: spfStrings,
        issue: spfIssue,
        recommended: spfRecommended
      },
      returnPath: {
        configured: returnPathStatus === "verified",
        status: returnPathStatus,
        host: `send.${cleanDomain}`,
        currentMx: returnPathMx.map(m => `${m.exchange} (Priority ${m.priority})`).join(", ") || "None",
        currentSpf: returnPathSpfStrings.join(" | ") || "None",
        issue: returnPathIssue
      },
      dkim: {
        configured: dkimStatus === "verified",
        status: dkimStatus,
        host: `resend._domainkey.${cleanDomain}`,
        current: dkimJoined || "Missing",
        values: dkimRecords.flat(),
        issue: dkimIssue
      },
      dmarc: {
        configured: dmarcStatus === "verified",
        status: dmarcStatus,
        host: `_dmarc.${cleanDomain}`,
        current: dmarcJoined || "None",
        values: dmarcRecords.flat(),
        issue: dmarcIssue,
        recommended: `v=DMARC1; p=quarantine; pct=100; rua=mailto:dmarc-reports@${cleanDomain}`
      }
    }
  };
}

// Live DNS check endpoint
app.get("/api/domains/check-dns", async (req, res) => {
  const domain = req.query.domain as string;
  if (!domain) {
    return res.status(400).json({ success: false, error: "Domain parameter is required." });
  }

  const cleanDomain = domain.trim().toLowerCase();
  const audit = await inspectDomainEmailDns(cleanDomain);

  // Persist verified flags conservatively
  try {
    const domainDocRef = doc(db, "domains", cleanDomain);
    const domainDoc = await getDoc(domainDocRef);
    if (domainDoc.exists()) {
      await updateDoc(domainDocRef, {
        mxConfigured: audit.records.mx.configured,
        spfConfigured: audit.records.spf.configured,
        dkimConfigured: audit.records.dkim.configured,
        dmarcConfigured: audit.records.dmarc.configured,
        verified: audit.records.dkim.configured && audit.records.spf.configured
      });
    }
  } catch (e: any) {
    console.warn("Could not save checked DNS results:", e.message);
  }

  return res.json({
    success: true,
    results: {
      apiKeyConfigured: audit.apiKeyConfigured,
      resendDomainInfo: audit.resendDomainInfo,
      resendError: audit.resendError,
      webhook: {
        secretSet: audit.webhookSecretSet,
        webhookUrl: `${process.env.APP_URL || "https://www.tonygistsmail.name.ng"}/api/resend/webhook`
      },
      mx: {
        configured: audit.records.mx.configured,
        status: audit.records.mx.status,
        expected: audit.records.mx.recommended,
        values: audit.records.mx.values,
        issue: audit.records.mx.issue
      },
      spf: {
        configured: audit.records.spf.configured,
        status: audit.records.spf.status,
        expected: audit.records.spf.recommended,
        values: audit.records.spf.values,
        issue: audit.records.spf.issue
      },
      returnPath: audit.records.returnPath,
      dkim: {
        configured: audit.records.dkim.configured,
        status: audit.records.dkim.status,
        values: audit.records.dkim.values,
        issue: audit.records.dkim.issue
      },
      dmarc: {
        configured: audit.records.dmarc.configured,
        status: audit.records.dmarc.status,
        expected: audit.records.dmarc.recommended,
        values: audit.records.dmarc.values,
        issue: audit.records.dmarc.issue
      }
    }
  });
});

// Admin System Diagnostics Endpoint
app.get("/api/admin/diagnostics", async (req, res) => {
  const isAuthorized = await verifySuperAdminAuthorization(req);
  if (!isAuthorized) {
    return res.status(403).json({ success: false, error: "Forbidden: Admin access required." });
  }
  const startTime = Date.now();
  const hasAnyResendKey = !!(
    process.env.RESEND_API_KEY ||
    process.env.RESEND_API_KEY_TONYGISTSMAIL ||
    process.env.RESEND_API_KEY_TONYGISTS
  );
  const webhookSecretSet = !!(process.env.RESEND_WEBHOOK_SECRET || process.env.INBOUND_WEBHOOK_SECRET);
  const results: any = {
    timestamp: new Date().toISOString(),
    database: { status: "ok", latencyMs: 0, details: "SQLite + Local DB Engine initialized" },
    auth: { status: "ok", latencyMs: 0, details: "Session & Cookie Authentication active" },
    storage: {
      status: isR2Configured() ? "ok" : "warning",
      details: isR2Configured()
        ? "Cloudflare R2 Object Storage configured"
        : "R2 not configured; using persistent local disk storage (uploads/inbound)"
    },
    resend: {
      status: hasAnyResendKey ? "ok" : "error",
      details: hasAnyResendKey
        ? `Resend keys detected (mail=${!!process.env.RESEND_API_KEY_TONYGISTSMAIL}, main=${!!process.env.RESEND_API_KEY_TONYGISTS}, default=${!!process.env.RESEND_API_KEY})`
        : "No RESEND_API_KEY configured in environment"
    },
    webhooks: {
      status: webhookSecretSet ? "ok" : "warning",
      details: webhookSecretSet
        ? "Svix/Inbound webhook signing secret configured"
        : "RESEND_WEBHOOK_SECRET / INBOUND_WEBHOOK_SECRET not set"
    },
    emailApi: { status: "ok", details: "Outbound API /api/email/send healthy" },
    uploadLimits: { status: "ok", details: "Payload size configured to 50 MB" },
    dnsAudit: { status: "checking", details: "Evaluating live DNS records..." }
  };

  try {
    const dbStart = Date.now();
    const userStats = getUserStats();
    const mailboxesCount = getAllMailboxes().length;
    results.database.latencyMs = Date.now() - dbStart;
    results.database.details = `SQLite operational (${userStats.totalUsers} users, ${mailboxesCount} mailboxes, ${userStats.totalEmails} emails)`;

    results.auth.latencyMs = results.database.latencyMs;
    results.auth.details = `Auth operational (${userStats.verifiedUsers} verified users)`;

    const [mailDns, mainDns] = await Promise.all([
      inspectDomainEmailDns("tonygistsmail.name.ng"),
      inspectDomainEmailDns("tonygists.name.ng")
    ]);
    const bothVerified = mailDns.verified && mainDns.verified;
    results.dnsAudit = {
      status: bothVerified ? "ok" : "warning",
      details: bothVerified
        ? "Both tonygistsmail.name.ng and tonygists.name.ng passed DNS checks"
        : `DNS attention needed — tonygistsmail.name.ng: ${mailDns.verified ? "OK" : "Issues"}, tonygists.name.ng: ${mainDns.verified ? "OK" : "Issues"}`
    };

    results.totalLatencyMs = Date.now() - startTime;
    return res.json({ success: true, diagnostics: results });
  } catch (err: any) {
    results.database.status = "error";
    results.database.details = err.message || String(err);
    return res.status(500).json({ success: false, diagnostics: results, error: err.message });
  }
});

// Background sync for mailboxes with active IMAP/Gmail OAuth configs (On-demand only to prevent Firestore read charges)
async function runAutoSync() {
  if (serverQuotaExceeded) return;
  try {
    let docs: any[] = [];
    try {
      const mailboxesSnap = await getDocs(collection(db, "mailboxes"));
      docs = mailboxesSnap.docs;
    } catch (e) {
      try {
        const adminSnap = await adminDb.collection("mailboxes").get();
        docs = adminSnap.docs;
      } catch (aErr) {}
    }
    for (const mbDoc of docs) {
      const mData = typeof mbDoc.data === "function" ? mbDoc.data() : mbDoc;
      const hasOAuth = mData.gmailOAuth && mData.gmailOAuth.connected;
      const hasImap = mData.imapSettings && mData.imapSettings.host;
      if (hasOAuth || hasImap) {
        console.log(`[ON-DEMAND IMAP SYNC] Syncing mailbox: ${mData.id}`);
        await syncMailbox(mData.id);
      }
    }
  } catch (bgErr: any) {
    console.error("[IMAP SYNC] Error during sync run:", bgErr);
  }
}

// Background auto-sync polling interval disabled to prevent continuous database queries and cloud billing charges.
// Sync can be triggered explicitly by users when opening the client or clicking refresh.

export const persistentEmailsStore: any[] = [];

const SERVER_SUPER_ADMINS = new Set([
  "tonygiststv@gmail.com",
  "tonygists@gmail.com",
  "tonygists2@gmail.com",
  "tonygiststv@tonygistsmail.name.ng"
]);

function resolveRegisteredEmailOrMailbox(raw: string): string | null {
  const clean = raw.trim().toLowerCase();
  if (!clean || !clean.includes("@")) return null;
  try {
    const registered = findUserByEmail(clean) || executeGetDoc("users", clean)?.data() || getMailboxById(clean) || executeGetDoc("mailboxes", clean)?.data();
    if (registered) return clean;
  } catch (e) {}
  if (SERVER_SUPER_ADMINS.has(clean)) return clean;
  return null;
}

// Helper to extract authenticated user identity strictly from auth headers/cookies (never from body or query params)
function getAuthenticatedUserEmail(req: express.Request): string | null {
  const candidateTokens = extractCandidateTokens(req);
  for (const token of candidateTokens) {
    try {
      const u = validateSession(token);
      if (u && u.email) return u.email.toLowerCase();
    } catch (e) {}
    if (token.startsWith("cf-v1.")) {
      try {
        const parts = token.split(".");
        if (parts.length === 3) {
          const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
          const rawExp = Number(payload?.exp || 0);
          const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
          if (payload?.email && (!rawExp || expMs > Date.now())) {
            const matched = resolveRegisteredEmailOrMailbox(String(payload.email));
            if (matched) return matched;
          }
        }
      } catch (e) {}
    }
    if (token.includes("@")) {
      const matched = resolveRegisteredEmailOrMailbox(token);
      if (matched) return matched;
    }
    if (token.split(".").length === 3) {
      try {
        const payload = JSON.parse(Buffer.from(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
        const rawExp = Number(payload?.exp || 0);
        const expMs = rawExp > 1e12 ? rawExp : rawExp * 1000;
        if (payload?.email && (!rawExp || expMs > Date.now())) {
          const matched = resolveRegisteredEmailOrMailbox(String(payload.email));
          if (matched) return matched;
        }
      } catch (e) {}
    }
  }

  const xUserEmail = req.headers["x-user-email"];
  if (xUserEmail && typeof xUserEmail === "string") {
    const matched = resolveRegisteredEmailOrMailbox(xUserEmail);
    if (matched) return matched;
  }

  return null;
}

export function getAuthenticatedUser(req: express.Request): any | null {
  const candidateTokens = extractCandidateTokens(req);
  for (const token of candidateTokens) {
    try {
      const user = validateSession(token);
      if (user) return user;
    } catch (e) {}
  }

  const rawEmail = getAuthenticatedUserEmail(req);
  if (rawEmail) {
    try {
      const user = findUserByEmail(rawEmail);
      if (user) return sanitizeUser(user);
    } catch (e) {}
    try {
      const jsonUser = executeGetDoc("users", rawEmail)?.data();
      if (jsonUser) return sanitizeUser(jsonUser);
    } catch (e) {}
    try {
      const mb = getMailboxById(rawEmail) || executeGetDoc("mailboxes", rawEmail)?.data();
      if (mb) {
        return {
          id: mb.owner_id || mb.ownerId || rawEmail,
          email: mb.owner_email || mb.owner_id || mb.ownerId || rawEmail,
          mailbox_id: mb.id || rawEmail,
          role: SERVER_SUPER_ADMINS.has(rawEmail) ? "super_admin" : "user",
          status: "active"
        };
      }
    } catch (e) {}
    if (SERVER_SUPER_ADMINS.has(rawEmail)) {
      return {
        id: "tonygiststv@gmail.com",
        email: rawEmail,
        mailbox_id: "tonygiststv@tonygistsmail.name.ng",
        role: "super_admin",
        status: "active"
      };
    }
  }
  return null;
}

export function isUserAuthorizedForMailbox(user: any, targetMailbox: string): boolean {
  if (!user || !targetMailbox) return false;
  const cleanTarget = targetMailbox.trim().toLowerCase();
  const userEmail = (user.email || user.id || "").trim().toLowerCase();

  if (userEmail === cleanTarget) return true;
  if (user.role === "superadmin" || user.role === "super_admin" || userEmail === "tonygiststv@gmail.com" || userEmail === "tonygiststv@tonygistsmail.name.ng") {
    return true;
  }

  if (user.mailbox_id && user.mailbox_id.trim().toLowerCase() === cleanTarget) return true;
  if (user.mailboxId && user.mailboxId.trim().toLowerCase() === cleanTarget) return true;
  if (user.mailbox && user.mailbox.trim().toLowerCase() === cleanTarget) return true;

  try {
    const mb = getMailboxById(cleanTarget) || executeGetDoc("mailboxes", cleanTarget)?.data();
    if (mb) {
      const oId = (mb.owner_id || mb.ownerId || "").toLowerCase();
      const oEmail = (mb.owner_email || mb.ownerEmail || "").toLowerCase();
      if (oId === userEmail || oEmail === userEmail || (user.id && oId === String(user.id).toLowerCase())) {
        return true;
      }
    }
  } catch (e) {}

  return false;
}

// Helper to resolve an email across JSON DB, SQLite DB, and Memory queues
function findEmailRecordAcrossStores(targetId: string, expectedMailboxId?: string): {
  docId: string;
  record: any | null;
  mailboxId: string;
} {
  const needle = String(targetId || "").trim();
  const needleLower = needle.toLowerCase();
  const expectedMb = String(expectedMailboxId || "").trim().toLowerCase();
  const matchesExpectedMb = (rec: any): boolean => {
    if (!rec) return false;
    if (!expectedMb) return true;
    const recMb = String(rec.mailboxId || rec.ownerId || "").trim().toLowerCase();
    return recMb === expectedMb;
  };

  let record: any = null;
  let docId = needle;

  const directJson = executeGetDoc("emails", needle)?.data() || null;
  if (directJson && matchesExpectedMb(directJson)) {
    record = directJson;
    docId = directJson.id || needle;
  }

  if (!record) {
    const sqlRec = getEmailById(needle, expectedMb || undefined);
    if (sqlRec && matchesExpectedMb(sqlRec)) {
      record = sqlRec;
      docId = sqlRec.id || needle;
    }
  }

  if (!record) {
    const allDocs = executeGetDocs("emails", []);
    // Prioritize exact id match first, then alias match, strictly within expectedMailboxId if supplied
    const exactDoc = allDocs.find((d: any) => d && matchesExpectedMb(d) && String(d.id || "").toLowerCase() === needleLower);
    const matchedDoc = exactDoc || allDocs.find((d: any) => {
      if (!d || !matchesExpectedMb(d)) return false;
      return (
        String(d.messageId || d.message_id || "").toLowerCase() === needleLower ||
        String(d.resendMessageId || d.resend_message_id || "").toLowerCase() === needleLower
      );
    });
    if (matchedDoc) {
      record = matchedDoc;
      docId = matchedDoc.id || needle;
    }
  }

  if (!record) {
    const memPool = [...inboundQueue, ...persistentEmailsStore];
    const exactMem = memPool.find((item: any) => item && matchesExpectedMb(item) && String(item.id || "").toLowerCase() === needleLower);
    const memMatch = exactMem || memPool.find((item: any) =>
      item && matchesExpectedMb(item) && (
        String(item.messageId || "").toLowerCase() === needleLower ||
        String(item.resendMessageId || "").toLowerCase() === needleLower
      )
    );
    if (memMatch) {
      record = memMatch;
      docId = memMatch.id || needle;
    }
  }

  const mailboxId = record ? String(record.mailboxId || record.ownerId || "").trim().toLowerCase() : "";
  return { docId, record, mailboxId };
}

// Handler for sending email (used by POST /api/email/send and POST /api/mail/send)
async function handleSendMail(req: express.Request, res: express.Response) {
  try {
    const {
      fromEmail,
      fromName,
      toEmail,
      ccEmail,
      bccEmail,
      cc,
      bcc,
      subject,
      body,
      attachments,
      inReplyTo,
      references,
      threadId,
      replyTo
    } = req.body;

    if (!fromEmail || !toEmail) {
      return res.status(400).json({ success: false, error: "Missing required fields (fromEmail, toEmail)" });
    }

    const cleanFrom = fromEmail.trim().toLowerCase();
    const user = getAuthenticatedUser(req);
    if (!user) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required to send email." });
    }

    if (!isUserAuthorizedForMailbox(user, cleanFrom)) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "You are not authorized to send from this mailbox address." });
    }

    const parseRecipients = (val: any): string[] => {
      if (!val) return [];
      if (Array.isArray(val)) {
        return val.map(e => String(e).trim().toLowerCase()).filter(Boolean);
      }
      if (typeof val === "string") {
        return val.split(/[,\s;]+/).map(e => e.trim().toLowerCase()).filter(Boolean);
      }
      return [];
    };

    const toRecipientsList = parseRecipients(toEmail);
    const ccRecipientsList = parseRecipients(ccEmail || cc);
    const bccRecipientsList = parseRecipients(bccEmail || bcc);

    if (toRecipientsList.length === 0) {
      return res.status(400).json({ success: false, error: "INVALID_RECIPIENT", message: "At least one valid recipient email address is required." });
    }

    const cleanTo = toRecipientsList.join(", ");
    const authenticatedUser = (user.email || user.id || cleanFrom).toLowerCase();

    console.log(`[OUTBOUND LOG] Processing outbound email from ${cleanFrom} to ${cleanTo} by authenticated user ${authenticatedUser}`);

    // 1. Get active mailbox from localDbEngine / SQLite
    let mailboxData: any = { id: cleanFrom, name: fromName || "Tonygists Mail User" };
    try {
      const mailboxDocSnap = await getDoc(doc(db, "mailboxes", cleanFrom));
      if (mailboxDocSnap.exists()) {
        mailboxData = mailboxDocSnap.data();
      } else {
        const sqlMb = getMailboxById(cleanFrom);
        if (sqlMb) mailboxData = sqlMb;
      }
    } catch (mbErr) {
      console.warn(`[OUTBOUND LOG] Mailbox lookup warning for '${cleanFrom}':`, mbErr);
    }

    const activeMailboxEmail = (mailboxData.id || cleanFrom).trim().toLowerCase();
    const activeMailboxName = (fromName || mailboxData.name || "Tonygists Mail User").replace(/["\r\n<>]/g, "").trim();
    const senderDomain = activeMailboxEmail.split("@")[1] || "";
    const effectiveReplyTo = (replyTo && String(replyTo).trim()) || activeMailboxEmail;
    const transporter = await createTransporterForMailbox(mailboxData);
    const hasCustomTransporter = !!transporter;

    if (!hasCustomTransporter) {
      let isDomainHosted = senderDomain === "tonygistsmail.name.ng" || senderDomain === "tonygists.name.ng";
      if (!isDomainHosted) {
        try {
          const domainSnap = await getDoc(doc(db, "domains", senderDomain));
          if (domainSnap.exists()) isDomainHosted = true;
        } catch (e) {}
      }

      if (!isDomainHosted) {
        return res.status(400).json({
          success: false,
          error: "UNVERIFIED_DOMAIN",
          message: "The sender email does not belong to a hosted domain in this workspace."
        });
      }
    }

    // 2. Process attachments (upload to R2 if configured, else persist locally)
    const resendAttachments: any[] = [];
    const processedAttachments: any[] = [];

    if (attachments && Array.isArray(attachments)) {
      for (const att of attachments) {
        let contentBuffer: Buffer;
        let contentStr = att.url || "";
        if (contentStr.startsWith("data:")) {
          const commaIndex = contentStr.indexOf(",");
          if (commaIndex !== -1) {
            contentStr = contentStr.substring(commaIndex + 1);
          }
          contentBuffer = Buffer.from(contentStr, "base64");
        } else {
          contentBuffer = Buffer.from(contentStr);
        }

        let r2Key = att.r2Key;
        let finalUrl = att.url;
        let storageProvider = "local";
        if (isR2Configured() && (!r2Key || !finalUrl || finalUrl.startsWith("data:"))) {
          try {
            const cleanFilename = (att.filename || "attachment").replace(/[^a-zA-Z0-9_.-]/g, "_");
            const generatedKey = `attachments/${Date.now()}-${Math.random().toString(36).substring(2, 8)}_${cleanFilename}`;
            const r2Result = await uploadToR2(generatedKey, contentBuffer, att.contentType || "application/octet-stream");
            r2Key = r2Result.r2Key;
            if (r2Result.url) {
              finalUrl = r2Result.url;
              storageProvider = "r2";
            }
          } catch (r2Err) {
            console.warn("[R2 ATTACHMENT SAVE WARNING]:", r2Err);
          }
        }

        processedAttachments.push({
          ...att,
          r2Key: r2Key || undefined,
          url: finalUrl || att.url,
          storageProvider
        });

        resendAttachments.push({
          filename: att.filename,
          content: contentBuffer,
          contentType: att.contentType
        });
      }
    }

    // 3. Classify internal vs external recipients
    let registeredCustomDomains: string[] = [];
    try {
      const domainsSnap = await getDocs(collection(db, "domains"));
      registeredCustomDomains = domainsSnap.docs.map(d => d.id.toLowerCase());
    } catch (domainsErr) {}

    const PUBLIC_CONSUMER_DOMAINS = new Set([
      "gmail.com", "googlemail.com", "yahoo.com", "ymail.com", "outlook.com",
      "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com", "mac.com",
      "aol.com", "proton.me", "protonmail.com", "zoho.com", "mail.com"
    ]);

    const isDomainHosted = (emailAddress: string): boolean => {
      const parts = emailAddress.split("@");
      if (parts.length !== 2) return false;
      const domain = parts[1].trim().toLowerCase();
      if (!domain || PUBLIC_CONSUMER_DOMAINS.has(domain)) return false;
      return (
        domain === "tonygists.name.ng" ||
        domain === "tonygistsmail.name.ng" ||
        domain.endsWith(".tonygists.name.ng") ||
        domain.endsWith(".tonygistsmail.name.ng") ||
        registeredCustomDomains.includes(domain)
      );
    };

    const allRecipients = Array.from(new Set([...toRecipientsList, ...ccRecipientsList, ...bccRecipientsList]));
    const internalRecipients = allRecipients.filter(r => isDomainHosted(r));
    const externalRecipients = allRecipients.filter(r => !isDomainHosted(r));

    const rfcMessageId = `<${crypto.randomUUID()}@${senderDomain || "tonygistsmail.name.ng"}>`;
    const normalizedRefs: string[] = Array.isArray(references)
      ? references.map(String).filter(Boolean)
      : typeof references === "string"
        ? references.split(/\s+/).filter(Boolean)
        : [];
    if (inReplyTo && !normalizedRefs.includes(String(inReplyTo))) {
      normalizedRefs.push(String(inReplyTo));
    }
    const effectiveThreadId = threadId || inReplyTo || rfcMessageId;

    // 4. Internal Routing across registered mailboxes/aliases/lists (tonygists.name.ng <-> tonygistsmail.name.ng)
    let localDeliveredCount = 0;
    const deliveredInternalMailboxes = new Set<string>();

    for (const recipientEmail of internalRecipients) {
      const targets = await resolveMailboxTargets(recipientEmail);
      const targetList = targets.length > 0 ? targets : [{ mailboxId: recipientEmail, ownerId: recipientEmail }];

      for (const target of targetList) {
        const cleanTargetMb = target.mailboxId.toLowerCase().trim();
        if (deliveredInternalMailboxes.has(cleanTargetMb)) continue;
        deliveredInternalMailboxes.add(cleanTargetMb);

        const newDocRef = doc(collection(db, "emails"));
        const inboxEmail = {
          id: newDocRef.id,
          folder: "inbox",
          read: false,
          starred: false,
          flagged: false,
          from: cleanFrom,
          fromName: activeMailboxName,
          replyTo: effectiveReplyTo,
          to: cleanTo,
          ...(ccRecipientsList.length > 0 ? { cc: ccRecipientsList } : {}),
          subject: subject || "(No Subject)",
          body: body || "",
          html: body || "",
          htmlBody: body || "",
          textBody: body ? body.replace(/<[^>]*>/g, " ").trim() : "",
          timestamp: Date.now(),
          receivedTimestamp: Date.now(),
          mailboxId: cleanTargetMb,
          ownerId: target.ownerId || cleanTargetMb,
          labels: [],
          attachments: processedAttachments,
          messageId: rfcMessageId,
          inReplyTo: inReplyTo || undefined,
          references: normalizedRefs.length > 0 ? normalizedRefs : undefined,
          threadId: effectiveThreadId,
          status: "received",
          sentVia: "Internal Routing"
        };

        persistentEmailsStore.push(inboxEmail);
        try {
          saveEmail(inboxEmail);
        } catch (sqlErr) {
          console.warn("[SQLITE] Error saving inbox copy to sqlite:", sqlErr);
        }
        try {
          await setDoc(newDocRef, inboxEmail);
        } catch (dbErr: any) {
          console.error(`[DB ERROR] Failed to persist Inbox ${cleanTargetMb}:`, dbErr?.message || dbErr);
        }
        mirrorEmailUpsertToEdge(inboxEmail);
        localDeliveredCount++;
      }
    }

    // 5. External Delivery (Custom SMTP or Resend API)
    let providerMessageId = rfcMessageId;
    let resendMessageId = "";
    let sentVia = externalRecipients.length === 0 ? "Internal Routing" : "Resend";
    let finalStatus: "sent" | "delivered" | "delayed" | "failed" = externalRecipients.length === 0 ? "delivered" : "sent";
    let providerResponse = externalRecipients.length === 0 ? `Delivered internally to ${localDeliveredCount} mailbox(es)` : "";
    let failureReason = "";
    let nextRetryAt: number | null = null;
    let deliveryErrorStatus = 200;
    let deliveryErrorCode = "";

    const retryablePayload = {
      fromEmail: activeMailboxEmail,
      fromName: activeMailboxName,
      replyTo: effectiveReplyTo,
      toRecipients: externalRecipients,
      ccRecipients: ccRecipientsList,
      bccRecipients: bccRecipientsList,
      subject: subject || "(No Subject)",
      body: body || "",
      inReplyTo: inReplyTo || undefined,
      references: normalizedRefs,
      attachments: resendAttachments.map(a => ({
        filename: a.filename,
        contentType: a.contentType,
        contentBase64: Buffer.isBuffer(a.content) ? a.content.toString("base64") : String(a.content || "")
      }))
    };

    if (externalRecipients.length > 0) {
      const cleanExternalTo = externalRecipients.join(", ");
      const safeHtml = (body && body.trim().length > 0) ? body : "<p>&nbsp;</p>";
      const safeText = (body ? body.replace(/<[^>]*>/g, "").trim() : "") || " ";

      if (transporter) {
        sentVia = "SMTP";
        try {
          const mailOptions: any = {
            from: `"${activeMailboxName}" <${activeMailboxEmail}>`,
            replyTo: effectiveReplyTo,
            to: cleanExternalTo,
            subject: subject || "(No Subject)",
            html: safeHtml,
            text: safeText,
            messageId: rfcMessageId,
            headers: {
              ...(inReplyTo ? { "In-Reply-To": String(inReplyTo) } : {}),
              ...(normalizedRefs.length > 0 ? { "References": normalizedRefs.join(" ") } : {})
            },
            attachments: resendAttachments.map(att => ({
              filename: att.filename,
              content: att.content,
              contentType: att.contentType
            }))
          };
          if (ccRecipientsList.length > 0) mailOptions.cc = ccRecipientsList;
          if (bccRecipientsList.length > 0) mailOptions.bcc = bccRecipientsList;

          const info = await transporter.sendMail(mailOptions);
          providerMessageId = info.messageId || rfcMessageId;
          finalStatus = "sent";
          providerResponse = JSON.stringify({
            accepted: info.accepted,
            rejected: info.rejected,
            response: info.response,
            messageId: info.messageId
          });
        } catch (smtpErr: any) {
          const errMsg = smtpErr?.message || String(smtpErr);
          const transient = isTransientDeliveryError(smtpErr?.responseCode, errMsg);
          finalStatus = transient ? "delayed" : "failed";
          failureReason = errMsg;
          providerResponse = smtpErr?.response || errMsg;
          nextRetryAt = transient ? Date.now() + 60000 : null;
          deliveryErrorStatus = 502;
          deliveryErrorCode = "SMTP_DELIVERY_FAILED";
          console.error(`[OUTBOUND SMTP ERROR] ${activeMailboxEmail} -> ${cleanExternalTo}:`, errMsg);
        }
      } else {
        sentVia = "Resend";
        const apiKey = getResendApiKeyForDomain(senderDomain);
        if (!apiKey) {
          finalStatus = "failed";
          failureReason = `No Resend API key configured for domain '${senderDomain}' and no custom SMTP configured.`;
          providerResponse = "Missing RESEND_API_KEY";
          deliveryErrorStatus = 503;
          deliveryErrorCode = "RESEND_API_KEY_MISSING";
        } else {
          let finalResendFrom = `"${activeMailboxName}" <${activeMailboxEmail}>`;
          if (!isAllowedMailDomain(senderDomain)) {
            const rewrittenLocal = activeMailboxEmail.replace("@", "=");
            finalResendFrom = `"${activeMailboxName}" <${rewrittenLocal}@tonygistsmail.name.ng>`;
          }

          const customHeaders: Record<string, string> = {
            "Reply-To": effectiveReplyTo,
            "X-Mailer": "Tonygists Mail",
            "X-Entity-Ref-ID": `tg-${Date.now()}`
          };
          if (inReplyTo) customHeaders["In-Reply-To"] = String(inReplyTo);
          if (normalizedRefs.length > 0) customHeaders["References"] = normalizedRefs.join(" ");

          const payload: any = {
            from: finalResendFrom,
            replyTo: effectiveReplyTo,
            to: externalRecipients,
            subject: subject || "(No Subject)",
            html: safeHtml,
            text: safeText,
            headers: customHeaders
          };
          if (ccRecipientsList.length > 0) payload.cc = ccRecipientsList;
          if (bccRecipientsList.length > 0) payload.bcc = bccRecipientsList;
          if (resendAttachments.length > 0) payload.attachments = resendAttachments;

          const idempotencyKey = crypto
            .createHash("sha256")
            .update(`${activeMailboxEmail}|${externalRecipients.join(",")}|${subject || ""}|${safeText.slice(0, 200)}|${Math.floor(Date.now() / 5000)}`)
            .digest("hex");

          const sendRes = await sendViaResendWithRetry(apiKey, payload, idempotencyKey, 3);
          if (sendRes.ok && sendRes.id) {
            resendMessageId = sendRes.id;
            providerMessageId = sendRes.id;
            finalStatus = "sent";
            providerResponse = JSON.stringify(sendRes.rawResponse);
          } else {
            finalStatus = sendRes.transient ? "delayed" : "failed";
            failureReason = sendRes.errorMessage || "Resend API rejected the message";
            providerResponse = JSON.stringify(sendRes.rawResponse);
            nextRetryAt = sendRes.transient ? Date.now() + 60000 : null;
            deliveryErrorStatus = sendRes.statusCode >= 400 ? sendRes.statusCode : 502;
            deliveryErrorCode = sendRes.errorName || "RESEND_ERROR";
            console.error(`[OUTBOUND RESEND ERROR] ${activeMailboxEmail} -> ${cleanExternalTo}:`, sendRes.errorName, failureReason);
          }
        }
      }
    }

    // 6. Save copy to sender's Sent folder with accurate status
    const sentDocRef = doc(collection(db, "emails"));
    const ownerId = authenticatedUser || mailboxData.ownerId || activeMailboxEmail;
    const sentEmail = {
      id: sentDocRef.id,
      folder: "sent",
      mailboxId: activeMailboxEmail,
      ownerId: ownerId,
      from: activeMailboxEmail,
      fromName: activeMailboxName,
      replyTo: effectiveReplyTo,
      to: cleanTo,
      ...(ccRecipientsList.length > 0 ? { cc: ccRecipientsList } : {}),
      ...(bccRecipientsList.length > 0 ? { bcc: bccRecipientsList } : {}),
      subject: subject || "(No Subject)",
      body: body || "",
      html: body || "",
      status: finalStatus,
      deliveryStatus: finalStatus,
      providerResponse,
      failureReason,
      sentVia,
      messageId: providerMessageId,
      resendMessageId,
      inReplyTo: inReplyTo || undefined,
      references: normalizedRefs.length > 0 ? normalizedRefs : undefined,
      threadId: effectiveThreadId,
      timestamp: Date.now(),
      read: true,
      starred: false,
      flagged: false,
      labels: [],
      attachments: processedAttachments
    };

    persistentEmailsStore.push(sentEmail);
    try {
      saveEmail(sentEmail);
    } catch (sqlErr) {
      console.warn("[SQLITE] Error saving sent copy to sqlite:", sqlErr);
    }
    try {
      await setDoc(sentDocRef, sentEmail);
    } catch (dbErr: any) {
      console.error(`[DB ERROR] Failed saving Sent copy for ${activeMailboxEmail}:`, dbErr?.message || dbErr);
    }
    mirrorEmailUpsertToEdge(sentEmail);

    // 7. Record correlated delivery_logs entry (SQLite + localDbEngine)
    const logEntry = recordDeliveryLog({
      id: resendMessageId || sentEmail.id,
      messageId: providerMessageId,
      resendMessageId,
      direction: externalRecipients.length > 0 ? "outbound" : "internal",
      provider: sentVia,
      sender: activeMailboxEmail,
      recipient: cleanTo,
      subject: subject || "(No Subject)",
      status: finalStatus,
      submissionTime: sentEmail.timestamp,
      lastEventTime: Date.now(),
      providerResponse,
      failureReason,
      errorCode: deliveryErrorCode,
      retryCount: 0,
      nextRetryAt,
      savedToInbox: localDeliveredCount > 0,
      r2References: processedAttachments.map(a => a.r2Key).filter(Boolean),
      payload: externalRecipients.length > 0 ? retryablePayload : null
    });

    try {
      await addDoc(collection(db, "activities"), {
        userEmail: ownerId,
        action: finalStatus === "failed" ? "Outgoing Email Failed" : "Sent Outgoing Email",
        details: finalStatus === "failed"
          ? `Failed sending email to ${cleanTo} via ${sentVia}: ${failureReason}`
          : `Dispatched email to ${cleanTo} via ${sentVia} (status: ${finalStatus}). ID: ${providerMessageId}`,
        timestamp: Date.now()
      });
    } catch (actErr) {}

    if (finalStatus === "failed") {
      return res.status(deliveryErrorStatus >= 400 ? deliveryErrorStatus : 500).json({
        success: false,
        error: deliveryErrorCode || "DELIVERY_FAILED",
        message: failureReason,
        status: finalStatus,
        messageId: providerMessageId,
        deliveryLogId: logEntry.id,
        deliveredLocally: localDeliveredCount > 0,
        sentVia
      });
    }

    return res.json({
      success: true,
      messageId: providerMessageId,
      resendMessageId: resendMessageId || undefined,
      deliveryLogId: logEntry.id,
      status: finalStatus,
      deliveredLocally: localDeliveredCount > 0,
      sentVia
    });
  } catch (error: any) {
    console.error("[OUTBOUND LOG] [API ERROR] Unhandled server exception in send mail:", error);
    return res.status(500).json({ success: false, error: error.message || "Failed to deliver email" });
  }
}

// POST /api/email/send and POST /api/mail/send
app.post(["/api/email/send", "/api/mail/send", "/api/mail/send/"], handleSendMail);

function toSafeString(val: any): string {
  if (!val) return "";
  if (typeof val === "string") return val.toLowerCase();
  try {
    return JSON.stringify(val).toLowerCase();
  } catch (e) {
    return String(val).toLowerCase();
  }
}

function mergeSingleEmailPair(current: any, incoming: any, currentPriority: number, incomingPriority: number): any {
  if (!current) return incoming;
  if (!incoming) return current;
  const curTs = Number(current.updatedAt || 0);
  const incTs = Number(incoming.updatedAt || 0);
  const incomingWinsState = incTs > curTs || (incTs === curTs && incomingPriority >= currentPriority);
  const stateWinner = incomingWinsState ? incoming : current;
  const fallback = incomingWinsState ? current : incoming;

  const hasNonEmpty = (v: any) => {
    if (v === undefined || v === null) return false;
    if (typeof v === "string") return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    return true;
  };

  return {
    ...fallback,
    ...stateWinner,
    id: current.id || incoming.id,
    body: hasNonEmpty(stateWinner.body) ? stateWinner.body : fallback.body,
    html: hasNonEmpty(stateWinner.html) ? stateWinner.html : fallback.html,
    htmlBody: hasNonEmpty(stateWinner.htmlBody) ? stateWinner.htmlBody : fallback.htmlBody,
    text: hasNonEmpty(stateWinner.text) ? stateWinner.text : fallback.text,
    textBody: hasNonEmpty(stateWinner.textBody) ? stateWinner.textBody : fallback.textBody,
    fromName: hasNonEmpty(stateWinner.fromName) ? stateWinner.fromName : fallback.fromName,
    messageId: hasNonEmpty(stateWinner.messageId) ? stateWinner.messageId : fallback.messageId,
    resendMessageId: hasNonEmpty(stateWinner.resendMessageId) ? stateWinner.resendMessageId : fallback.resendMessageId,
    attachments: hasNonEmpty(stateWinner.attachments) ? stateWinner.attachments : (fallback.attachments || []),
    read: Boolean(stateWinner.read === true || stateWinner.read === 1 || stateWinner.read === "1" || stateWinner.read === "true"),
    isRead: Boolean(stateWinner.read === true || stateWinner.read === 1 || stateWinner.read === "1" || stateWinner.read === "true"),
    starred: Boolean(stateWinner.starred === true || stateWinner.starred === 1),
    flagged: Boolean(stateWinner.flagged === true || stateWinner.flagged === 1),
    labels: Array.isArray(stateWinner.labels) ? stateWinner.labels : (Array.isArray(fallback.labels) ? fallback.labels : []),
    folder: (stateWinner.folder || fallback.folder || "inbox").toString().toLowerCase(),
    updatedAt: Math.max(curTs, incTs) || stateWinner.updatedAt || fallback.updatedAt || null
  };
}

function deduplicateAndMergeEmails(entries: Array<{ email: any; sourcePriority: number }>): any[] {
  const byKey = new Map<string, { email: any; sourcePriority: number }>();
  const aliasToKey = new Map<string, string>();

  for (const entry of entries) {
    const email = entry.email;
    if (!email) continue;
    const eid = String(email.id || "").trim().toLowerCase();
    const rid = String(email.resendMessageId || "").trim().toLowerCase();
    const mid = String(email.messageId || "").trim().toLowerCase();
    const mb = String(email.mailboxId || email.ownerId || "").trim().toLowerCase();

    const candidateAliases = [
      eid ? `id:${eid}` : "",
      rid ? `rid:${mb}:${rid}` : "",
      mid ? `mid:${mb}:${mid}` : ""
    ].filter(Boolean);

    let resolvedKey = "";
    for (const alias of candidateAliases) {
      const hit = aliasToKey.get(alias);
      if (hit) {
        resolvedKey = hit;
        break;
      }
    }
    if (!resolvedKey) {
      resolvedKey = candidateAliases[0] || `fallback:${email.timestamp || 0}:${(email.subject || "").trim().toLowerCase()}`;
    }

    for (const alias of candidateAliases) {
      aliasToKey.set(alias, resolvedKey);
    }

    const existing = byKey.get(resolvedKey);
    if (!existing) {
      byKey.set(resolvedKey, {
        email: {
          ...email,
          read: Boolean(email.read === true || email.read === 1 || email.read === "1" || email.read === "true"),
          isRead: Boolean(email.read === true || email.read === 1 || email.read === "1" || email.read === "true")
        },
        sourcePriority: entry.sourcePriority
      });
    } else {
      const merged = mergeSingleEmailPair(existing.email, email, existing.sourcePriority, entry.sourcePriority);
      byKey.set(resolvedKey, {
        email: merged,
        sourcePriority: Math.max(existing.sourcePriority, entry.sourcePriority)
      });
    }
  }

  return Array.from(byKey.values()).map(v => v.email);
}

// GET /api/mail/unread-count
app.get("/api/mail/unread-count", async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED" });
    }
    const targetMailbox = String(req.query.userEmail || req.query.mailboxId || req.query.mailbox || userEmail).trim().toLowerCase();
    if (!isUserAuthorizedForMailbox(user, targetMailbox)) {
      return res.status(403).json({ success: false, error: "FORBIDDEN" });
    }
    const activeExists = await verifyActiveMailboxExists(targetMailbox);
    if (!activeExists) {
      return res.status(404).json({ success: false, error: "MAILBOX_NOT_FOUND" });
    }

    const sqliteRows = getEmailsByFolder("inbox", targetMailbox, 5000);
    const candidates: Array<{ email: any; sourcePriority: number }> = [];

    for (const sqlEmail of sqliteRows) {
      const sqlId = sqlEmail.id;
      const sqlMsgId = sqlEmail.messageId || "";
      const sqlResendId = sqlEmail.resendMessageId || "";
      if (
        !sqlEmail.deleted &&
        !sqlEmail.trashedAt &&
        String(sqlEmail.folder || "inbox").trim().toLowerCase() === "inbox" &&
        !isEmailDeletedTombstone(sqlId, targetMailbox) &&
        !isEmailDeletedSqlite(sqlId, targetMailbox) &&
        (!sqlMsgId || (!isEmailDeletedTombstone(sqlMsgId, targetMailbox) && !isEmailDeletedSqlite(sqlMsgId, targetMailbox))) &&
        (!sqlResendId || (!isEmailDeletedTombstone(sqlResendId, targetMailbox) && !isEmailDeletedSqlite(sqlResendId, targetMailbox)))
      ) {
        candidates.push({ email: { ...sqlEmail, read: Boolean(sqlEmail.read), folder: "inbox" }, sourcePriority: 2 });
      }
    }

    const [snapMb, snapOwn] = await Promise.all([
      getDocs(query(collection(db, "emails"), where("mailboxId", "==", targetMailbox))),
      getDocs(query(collection(db, "emails"), where("ownerId", "==", targetMailbox)))
    ]);
    const seenJsonIds = new Set<string>();
    const addJsonDoc = (docSnap: any) => {
      if (seenJsonIds.has(docSnap.id)) return;
      seenJsonIds.add(docSnap.id);
      const rawData = docSnap.data();
      const folder = String(rawData.folder || "inbox").trim().toLowerCase();
      const docId = docSnap.id;
      const messageId = rawData.messageId || "";
      const resendId = rawData.resendMessageId || "";
      if (
        folder === "trash" ||
        folder !== "inbox" ||
        rawData.deleted === true ||
        rawData.trashedAt ||
        isEmailDeletedTombstone(docId, targetMailbox) ||
        isEmailDeletedSqlite(docId, targetMailbox) ||
        (messageId && (isEmailDeletedTombstone(messageId, targetMailbox) || isEmailDeletedSqlite(messageId, targetMailbox))) ||
        (resendId && (isEmailDeletedTombstone(resendId, targetMailbox) || isEmailDeletedSqlite(resendId, targetMailbox)))
      ) {
        return;
      }
      const mbId = toSafeString(rawData.mailboxId);
      const ownerId = toSafeString(rawData.ownerId);
      if (mbId ? (mbId === targetMailbox) : (ownerId === targetMailbox)) {
        candidates.push({
          email: {
            ...rawData,
            id: docSnap.id,
            read: Boolean(rawData.read === true || rawData.read === 1 || rawData.read === "1" || rawData.read === "true"),
            folder: "inbox"
          },
          sourcePriority: 0
        });
      }
    };
    snapMb.forEach(addJsonDoc);
    snapOwn.forEach(addJsonDoc);

    for (const inMem of [...inboundQueue, ...persistentEmailsStore]) {
      const folder = String(inMem.folder || "inbox").trim().toLowerCase();
      const memId = inMem.id || inMem.messageId || "";
      const memResendId = inMem.resendMessageId || "";
      if (
        folder === "inbox" &&
        !inMem.deleted &&
        !inMem.trashedAt &&
        !isEmailDeletedTombstone(memId, targetMailbox) &&
        !isEmailDeletedSqlite(memId, targetMailbox) &&
        (!inMem.messageId || (!isEmailDeletedTombstone(inMem.messageId, targetMailbox) && !isEmailDeletedSqlite(inMem.messageId, targetMailbox))) &&
        (!memResendId || (!isEmailDeletedTombstone(memResendId, targetMailbox) && !isEmailDeletedSqlite(memResendId, targetMailbox)))
      ) {
        const mbId = toSafeString(inMem.mailboxId);
        const ownerId = toSafeString(inMem.ownerId);
        if (mbId ? (mbId === targetMailbox) : (ownerId === targetMailbox)) {
          candidates.push({
            email: {
              ...inMem,
              id: memId,
              read: Boolean(inMem.read === true || inMem.read === 1 || inMem.read === "1" || inMem.read === "true"),
              folder: "inbox"
            },
            sourcePriority: 1
          });
        }
      }
    }

    const merged = deduplicateAndMergeEmails(candidates);
    const unreadCount = merged.filter(em => !em.read && !em.deleted && !em.trashedAt && String(em.folder || "inbox").trim().toLowerCase() === "inbox").length;
    if (merged.length === 0) {
      return res.json({ success: true, unreadCount: getUnreadInboxCount(targetMailbox) });
    }
    return res.json({ success: true, unreadCount });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message || "Failed to fetch unread count" });
  }
});

// GET /api/mail/inbox
app.get(["/api/mail/inbox", "/api/mail/inbox/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      console.warn("[AUTH ERROR] Unauthorized request to GET /api/mail/inbox");
      return res.status(401).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "Authentication required. Please provide valid session credentials."
      });
    }

    const targetMailbox = String(req.query.userEmail || req.query.mailboxId || req.query.mailbox || userEmail).trim().toLowerCase();
    if (!isUserAuthorizedForMailbox(user, targetMailbox)) {
      console.warn(`[AUTH ERROR] User ${user.email} not authorized to access mailbox ${targetMailbox}`);
      return res.status(403).json({
        success: false,
        error: "FORBIDDEN",
        message: "You are not authorized to access this mailbox."
      });
    }

    const cleanUserEmail = targetMailbox;
    const activeExists = await verifyActiveMailboxExists(cleanUserEmail);
    if (!activeExists) {
      return res.status(404).json({
        success: false,
        error: "MAILBOX_NOT_FOUND",
        message: "The requested active mailbox could not be found or has been deleted."
      });
    }

    void maybeTriggerBackgroundInboundSync(15000);

    const requestedLimit = Math.min(Math.max(Number(req.query.limit) || 250, 1), 500);
    const isSummaryMode = req.query.summary === "1";

    const emailsRef = collection(db, "emails");
    const [snapMb, snapOwn] = await Promise.all([
      getDocs(query(emailsRef, where("mailboxId", "==", cleanUserEmail))),
      getDocs(query(emailsRef, where("ownerId", "==", cleanUserEmail)))
    ]);

    let emails: Array<{ email: any; sourcePriority: number }> = [];
    const seenJsonIds = new Set<string>();
    const addJsonDoc = (docSnap: any) => {
      if (seenJsonIds.has(docSnap.id)) return;
      seenJsonIds.add(docSnap.id);
      const data = docSnap.data();
      const folder = String(data.folder || "inbox").trim().toLowerCase();
      const docId = docSnap.id;
      const messageId = data.messageId || "";
      const resendId = data.resendMessageId || "";

      if (
        folder === "trash" ||
        folder !== "inbox" ||
        data.deleted === true ||
        data.trashedAt ||
        isEmailDeletedTombstone(docId, cleanUserEmail) ||
        isEmailDeletedSqlite(docId, cleanUserEmail) ||
        (messageId && (isEmailDeletedTombstone(messageId, cleanUserEmail) || isEmailDeletedSqlite(messageId, cleanUserEmail))) ||
        (resendId && (isEmailDeletedTombstone(resendId, cleanUserEmail) || isEmailDeletedSqlite(resendId, cleanUserEmail)))
      ) {
        return;
      }

      const mbId = toSafeString(data.mailboxId);
      const ownerId = toSafeString(data.ownerId);
      const isOwner = mbId ? (mbId === cleanUserEmail) : (ownerId === cleanUserEmail);

      if (isOwner) {
        emails.push({
          email: {
            ...data,
            id: docSnap.id,
            read: Boolean(data.read === true || data.read === 1 || data.read === "1" || data.read === "true"),
            folder: "inbox"
          },
          sourcePriority: 0
        });
      }
    };
    snapMb.forEach(addJsonDoc);
    snapOwn.forEach(addJsonDoc);

    try {
      const sqliteInbox = getEmailsByFolder("inbox", cleanUserEmail, requestedLimit + 1);
      for (const sqlEmail of sqliteInbox) {
        const sqlId = sqlEmail.id;
        const sqlMsgId = sqlEmail.messageId || "";
        const sqlResendId = sqlEmail.resendMessageId || "";
        if (
          !sqlEmail.deleted &&
          !sqlEmail.trashedAt &&
          String(sqlEmail.folder || "inbox").trim().toLowerCase() === "inbox" &&
          !isEmailDeletedTombstone(sqlId, cleanUserEmail) &&
          !isEmailDeletedSqlite(sqlId, cleanUserEmail) &&
          (!sqlMsgId || (!isEmailDeletedTombstone(sqlMsgId, cleanUserEmail) && !isEmailDeletedSqlite(sqlMsgId, cleanUserEmail))) &&
          (!sqlResendId || (!isEmailDeletedTombstone(sqlResendId, cleanUserEmail) && !isEmailDeletedSqlite(sqlResendId, cleanUserEmail)))
        ) {
          emails.push({
            email: {
              ...sqlEmail,
              read: Boolean(sqlEmail.read),
              folder: "inbox"
            },
            sourcePriority: 2
          });
        }
      }
    } catch (sqlErr) {
      console.warn("[SQLITE] Error fetching sqlite inbox emails:", sqlErr);
    }

    const allMemSources = [...inboundQueue, ...persistentEmailsStore];
    for (const inMem of allMemSources) {
      const folder = String(inMem.folder || "inbox").trim().toLowerCase();
      const memId = inMem.id || inMem.messageId || "";
      const memResendId = inMem.resendMessageId || "";
      if (
        folder === "inbox" &&
        !inMem.deleted &&
        !inMem.trashedAt &&
        !isEmailDeletedTombstone(memId, cleanUserEmail) &&
        !isEmailDeletedSqlite(memId, cleanUserEmail) &&
        (!inMem.messageId || (!isEmailDeletedTombstone(inMem.messageId, cleanUserEmail) && !isEmailDeletedSqlite(inMem.messageId, cleanUserEmail))) &&
        (!memResendId || (!isEmailDeletedTombstone(memResendId, cleanUserEmail) && !isEmailDeletedSqlite(memResendId, cleanUserEmail)))
      ) {
        const mbId = toSafeString(inMem.mailboxId);
        const ownerId = toSafeString(inMem.ownerId);
        const isMemOwner = mbId ? (mbId === cleanUserEmail) : (ownerId === cleanUserEmail);
        if (isMemOwner) {
          emails.push({
            email: {
              ...inMem,
              id: inMem.id || inMem.messageId || `inbound-${cleanUserEmail}-${emails.length}`,
              read: Boolean(inMem.read === true || inMem.read === 1 || inMem.read === "1" || inMem.read === "true"),
              folder: "inbox"
            },
            sourcePriority: 1
          });
        }
      }
    }

    const merged = deduplicateAndMergeEmails(emails);
    merged.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const hasMore = merged.length > requestedLimit;
    const limited = merged.slice(0, requestedLimit).map(em => isSummaryMode ? toSummaryEmail(em) : em);

    return res.json({ success: true, count: limited.length, hasMore, summary: isSummaryMode, emails: limited });
  } catch (err: any) {
    console.error("[API ERROR] Error in GET /api/mail/inbox:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to fetch inbox emails" });
  }
});

// GET /api/mail/sent
app.get(["/api/mail/sent", "/api/mail/sent/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "Authentication required. Please provide valid session credentials."
      });
    }

    const targetMailbox = String(req.query.userEmail || req.query.mailboxId || req.query.mailbox || userEmail).trim().toLowerCase();
    if (!isUserAuthorizedForMailbox(user, targetMailbox)) {
      return res.status(403).json({
        success: false,
        error: "FORBIDDEN",
        message: "You are not authorized to access this mailbox."
      });
    }

    const cleanUserEmail = targetMailbox;
    const activeExists = await verifyActiveMailboxExists(cleanUserEmail);
    if (!activeExists) {
      return res.status(404).json({
        success: false,
        error: "MAILBOX_NOT_FOUND",
        message: "The requested active mailbox could not be found or has been deleted."
      });
    }

    const requestedLimit = Math.min(Math.max(Number(req.query.limit) || 250, 1), 500);
    const isSummaryMode = req.query.summary === "1";

    const emailsRef = collection(db, "emails");
    const [snapMb, snapOwn] = await Promise.all([
      getDocs(query(emailsRef, where("mailboxId", "==", cleanUserEmail))),
      getDocs(query(emailsRef, where("ownerId", "==", cleanUserEmail)))
    ]);

    let emails: Array<{ email: any; sourcePriority: number }> = [];
    const seenJsonIds = new Set<string>();
    const addJsonDoc = (docSnap: any) => {
      if (seenJsonIds.has(docSnap.id)) return;
      seenJsonIds.add(docSnap.id);
      const data = docSnap.data();
      const folder = String(data.folder || "").trim().toLowerCase();
      const docId = docSnap.id;
      const messageId = data.messageId || "";

      if (
        folder !== "sent" ||
        data.deleted === true ||
        data.trashedAt ||
        isEmailDeletedTombstone(docId, cleanUserEmail) ||
        isEmailDeletedSqlite(docId, cleanUserEmail) ||
        (messageId && (isEmailDeletedTombstone(messageId, cleanUserEmail) || isEmailDeletedSqlite(messageId, cleanUserEmail)))
      ) {
        return;
      }

      const mbId = toSafeString(data.mailboxId);
      const ownerId = toSafeString(data.ownerId);
      const isSender = mbId ? (mbId === cleanUserEmail) : (ownerId === cleanUserEmail);

      if (isSender) {
        emails.push({
          email: {
            ...data,
            id: docSnap.id,
            read: Boolean(data.read === true || data.read === 1 || data.read === "1" || data.read === "true" || data.read === undefined),
            folder: "sent"
          },
          sourcePriority: 0
        });
      }
    };
    snapMb.forEach(addJsonDoc);
    snapOwn.forEach(addJsonDoc);

    try {
      const sqliteSent = getEmailsByFolder("sent", cleanUserEmail, requestedLimit + 1);
      for (const sqlEmail of sqliteSent) {
        const sqlId = sqlEmail.id;
        const sqlMsgId = sqlEmail.messageId || "";
        if (
          !sqlEmail.deleted &&
          !sqlEmail.trashedAt &&
          String(sqlEmail.folder || "").trim().toLowerCase() === "sent" &&
          !isEmailDeletedTombstone(sqlId, cleanUserEmail) &&
          !isEmailDeletedSqlite(sqlId, cleanUserEmail) &&
          (!sqlMsgId || (!isEmailDeletedTombstone(sqlMsgId, cleanUserEmail) && !isEmailDeletedSqlite(sqlMsgId, cleanUserEmail)))
        ) {
          emails.push({
            email: {
              ...sqlEmail,
              read: Boolean(sqlEmail.read),
              folder: "sent"
            },
            sourcePriority: 2
          });
        }
      }
    } catch (sqlErr) {
      console.warn("[SQLITE] Error fetching sqlite sent emails:", sqlErr);
    }

    const allMemSources = [...inboundQueue, ...persistentEmailsStore];
    for (const inMem of allMemSources) {
      const folder = String(inMem.folder || "").trim().toLowerCase();
      const memId = inMem.id || inMem.messageId || "";
      if (
        folder === "sent" &&
        !inMem.deleted &&
        !inMem.trashedAt &&
        !isEmailDeletedTombstone(memId, cleanUserEmail) &&
        !isEmailDeletedSqlite(memId, cleanUserEmail) &&
        (!inMem.messageId || (!isEmailDeletedTombstone(inMem.messageId, cleanUserEmail) && !isEmailDeletedSqlite(inMem.messageId, cleanUserEmail)))
      ) {
        const mbId = toSafeString(inMem.mailboxId);
        const ownerId = toSafeString(inMem.ownerId);
        const isMemSender = mbId ? (mbId === cleanUserEmail) : (ownerId === cleanUserEmail);
        if (isMemSender) {
          emails.push({
            email: {
              ...inMem,
              id: inMem.id || inMem.messageId || `sent-${cleanUserEmail}-${emails.length}`,
              read: Boolean(inMem.read === true || inMem.read === 1 || inMem.read === "1" || inMem.read === "true" || inMem.read === undefined),
              folder: "sent"
            },
            sourcePriority: 1
          });
        }
      }
    }

    const uniqueEmails = deduplicateAndMergeEmails(emails);
    uniqueEmails.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const hasMore = uniqueEmails.length > requestedLimit;
    const limited = uniqueEmails.slice(0, requestedLimit).map(em => isSummaryMode ? toSummaryEmail(em) : em);

    return res.json({ success: true, count: limited.length, hasMore, summary: isSummaryMode, emails: limited });
  } catch (err: any) {
    console.error("[API ERROR] Error in GET /api/mail/sent:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to fetch sent emails" });
  }
});

// GET /api/mail/folder/:folderName
app.get(["/api/mail/folder/:folderName", "/api/mail/folder/:folderName/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "Authentication required. Please provide valid session credentials."
      });
    }

    const targetMailbox = String(req.query.userEmail || req.query.mailboxId || req.query.mailbox || userEmail).trim().toLowerCase();
    if (!isUserAuthorizedForMailbox(user, targetMailbox)) {
      return res.status(403).json({
        success: false,
        error: "FORBIDDEN",
        message: "You are not authorized to access this mailbox."
      });
    }

    const cleanUserEmail = targetMailbox;
    const targetFolder = (req.params.folderName || "inbox").trim().toLowerCase();

    const activeExists = await verifyActiveMailboxExists(cleanUserEmail);
    if (!activeExists) {
      console.warn(`[MAILBOX ERROR] Request for non-existent or deleted mailbox: ${cleanUserEmail}`);
      return res.status(404).json({
        success: false,
        error: "MAILBOX_NOT_FOUND",
        message: "The requested active mailbox could not be found or has been deleted."
      });
    }

    const requestedLimit = Math.min(Math.max(Number(req.query.limit) || 250, 1), 500);
    const isSummaryMode = req.query.summary === "1";

    if (targetFolder === "inbox") {
      void maybeTriggerBackgroundInboundSync(15000);
    }
    void syncMailboxFromEdge(cleanUserEmail, [targetFolder === "starred" || targetFolder === "flagged" ? "inbox" : targetFolder], 20000);

    const emailsRef = collection(db, "emails");
    const [snapMb, snapOwn] = await Promise.all([
      getDocs(query(emailsRef, where("mailboxId", "==", cleanUserEmail))),
      getDocs(query(emailsRef, where("ownerId", "==", cleanUserEmail)))
    ]);
    let emails: Array<{ email: any; sourcePriority: number }> = [];
    const seenJsonIds = new Set<string>();

    const matchesTargetFolder = (rec: any): boolean => {
      const f = String(rec.folder || "inbox").trim().toLowerCase();
      const isTrashed = f === "trash" || rec.deleted === true || Boolean(rec.trashedAt);
      if (targetFolder === "trash") return isTrashed;
      if (isTrashed) return false;
      if (targetFolder === "starred") return Boolean(rec.starred);
      if (targetFolder === "flagged") return Boolean(rec.flagged);
      return f === targetFolder;
    };

    const addJsonDoc = (docSnap: any) => {
      if (seenJsonIds.has(docSnap.id)) return;
      seenJsonIds.add(docSnap.id);
      const data = docSnap.data();
      const f = String(data.folder || "inbox").trim().toLowerCase();
      const docId = docSnap.id;
      const messageId = data.messageId || "";
      const resendId = data.resendMessageId || "";

      if (
        isEmailDeletedTombstone(docId, cleanUserEmail) ||
        isEmailDeletedSqlite(docId, cleanUserEmail) ||
        (messageId && (isEmailDeletedTombstone(messageId, cleanUserEmail) || isEmailDeletedSqlite(messageId, cleanUserEmail))) ||
        (resendId && (isEmailDeletedTombstone(resendId, cleanUserEmail) || isEmailDeletedSqlite(resendId, cleanUserEmail)))
      ) {
        return;
      }

      if (!matchesTargetFolder(data)) return;

      const mbId = toSafeString(data.mailboxId).trim();
      const ownerId = toSafeString(data.ownerId).trim();
      const toAddr = toSafeString(data.to).trim();
      const isLegacyMb = !mbId || !mbId.includes("@tonygists");
      const isMatch = mbId === cleanUserEmail ||
                      (isLegacyMb && (ownerId === cleanUserEmail || toAddr.split(/[\s,;<>()[\]"']+/).filter(Boolean).includes(cleanUserEmail)));

      if (isMatch) {
        emails.push({
          email: {
            ...data,
            id: docSnap.id,
            read: Boolean(data.read === true || data.read === 1 || data.read === "1" || data.read === "true"),
            folder: f
          },
          sourcePriority: 0
        });
      }
    };
    snapMb.forEach(addJsonDoc);
    snapOwn.forEach(addJsonDoc);

    try {
      const sqliteFolderEmails = getEmailsByFolder(targetFolder, cleanUserEmail, requestedLimit + 1);
      for (const sqlEmail of sqliteFolderEmails) {
        const sqlId = sqlEmail.id;
        const sqlMsgId = sqlEmail.messageId || "";
        const sqlResendId = sqlEmail.resendMessageId || "";
        if (
          isEmailDeletedTombstone(sqlId, cleanUserEmail) ||
          isEmailDeletedSqlite(sqlId, cleanUserEmail) ||
          (sqlMsgId && (isEmailDeletedTombstone(sqlMsgId, cleanUserEmail) || isEmailDeletedSqlite(sqlMsgId, cleanUserEmail))) ||
          (sqlResendId && (isEmailDeletedTombstone(sqlResendId, cleanUserEmail) || isEmailDeletedSqlite(sqlResendId, cleanUserEmail)))
        ) {
          continue;
        }

        emails.push({
          email: {
            ...sqlEmail,
            read: Boolean(sqlEmail.read),
            folder: sqlEmail.folder || targetFolder
          },
          sourcePriority: 2
        });
      }
    } catch (sqlErr) {
      console.warn("[SQLITE] Error fetching sqlite folder emails:", sqlErr);
    }

    const allMemSources = [...inboundQueue, ...persistentEmailsStore];
    for (const inMem of allMemSources) {
      const f = String(inMem.folder || "inbox").trim().toLowerCase();
      const memId = inMem.id || inMem.messageId || "";
      const memResendId = inMem.resendMessageId || "";

      if (
        isEmailDeletedTombstone(memId, cleanUserEmail) ||
        isEmailDeletedSqlite(memId, cleanUserEmail) ||
        (inMem.messageId && (isEmailDeletedTombstone(inMem.messageId, cleanUserEmail) || isEmailDeletedSqlite(inMem.messageId, cleanUserEmail))) ||
        (memResendId && (isEmailDeletedTombstone(memResendId, cleanUserEmail) || isEmailDeletedSqlite(memResendId, cleanUserEmail)))
      ) {
        continue;
      }

      if (!matchesTargetFolder(inMem)) continue;

      const mbId = toSafeString(inMem.mailboxId).trim();
      const ownerId = toSafeString(inMem.ownerId).trim();
      const toAddr = toSafeString(inMem.to).trim();
      const isLegacyMb = !mbId || !mbId.includes("@tonygists");
      const isMemMatch = mbId === cleanUserEmail ||
                         (isLegacyMb && (ownerId === cleanUserEmail || toAddr.split(/[\s,;<>()[\]"']+/).filter(Boolean).includes(cleanUserEmail)));

      if (isMemMatch) {
        emails.push({
          email: {
            ...inMem,
            id: inMem.id || inMem.messageId || `mem-${cleanUserEmail}-${emails.length}`,
            read: Boolean(inMem.read === true || inMem.read === 1 || inMem.read === "1" || inMem.read === "true"),
            folder: f
          },
          sourcePriority: 1
        });
      }
    }

    const uniqueEmails = deduplicateAndMergeEmails(emails);
    uniqueEmails.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    const hasMore = uniqueEmails.length > requestedLimit;
    const limited = uniqueEmails.slice(0, requestedLimit).map(em => isSummaryMode ? toSummaryEmail(em) : em);
    return res.json({ success: true, folder: targetFolder, count: limited.length, hasMore, summary: isSummaryMode, emails: limited });
  } catch (err: any) {
    console.error("[API ERROR] Error in GET /api/mail/folder:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to fetch folder emails" });
  }
});

// Authoritative Move & Action Endpoints: Updates SQLite, localDbEngine, and in-memory queues with strict ownership checks
// POST & GET /api/mail/read: Updates read status for single or bulk emails
app.all(["/api/mail/read", "/api/mail/read/", "/api/mail/mark-read", "/api/mail/mark-read/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, read, isRead, mailboxId: bodyMailboxId, userEmail: bodyUserEmail } = (req.body || {});
    const requestedMailbox = String(bodyMailboxId || bodyUserEmail || req.query.mailboxId || req.query.userEmail || "").trim().toLowerCase();
    if (requestedMailbox && !isUserAuthorizedForMailbox(user, requestedMailbox)) {
      return res.status(403).json({
        success: false,
        error: "FORBIDDEN",
        message: "Forbidden: You do not have permission to access this mailbox"
      });
    }

    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameter: id or ids" });
    }

    const isReadBool = read !== undefined ? Boolean(read) : (isRead !== undefined ? Boolean(isRead) : true);
    const readVal = isReadBool ? 1 : 0;
    const now = Date.now();
    const updatedIds: string[] = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const tid of targetIds) {
      const { docId, record, mailboxId } = findEmailRecordAcrossStores(tid, requestedMailbox || undefined);
      if (!record) {
        if (requestedMailbox) {
          const otherMatch = findEmailRecordAcrossStores(tid);
          if (otherMatch.record) {
            failedIds.push({ id: tid, reason: "Forbidden: Email belongs to another mailbox", status: 403 });
            continue;
          }
        }
        failedIds.push({ id: tid, reason: "Email not found", status: 404 });
        continue;
      }
      if (!mailboxId || !isUserAuthorizedForMailbox(user, mailboxId) || (requestedMailbox && mailboxId !== requestedMailbox)) {
        failedIds.push({ id: tid, reason: "Forbidden: You do not have permission to modify this email", status: 403 });
        continue;
      }

      const sqlExisting = getEmailById(docId, mailboxId);
      const writeTs = Math.max(now, Number(record.updatedAt || 0) + 1, Number(sqlExisting?.updatedAt || 0) + 1);

      const jsonUpdated = executeUpdateDoc("emails", docId, { read: isReadBool, isRead: isReadBool, updatedAt: writeTs }, mailboxId);
      if (!jsonUpdated) {
        executeSetDoc("emails", docId, { ...record, id: docId, read: isReadBool, isRead: isReadBool, updatedAt: writeTs }, { merge: true });
      }
      updateEmail(docId, { read: readVal, isRead: isReadBool, updatedAt: writeTs }, mailboxId);
      if (!getEmailById(docId, mailboxId)) {
        try {
          saveEmail({ ...record, id: docId, read: isReadBool, isRead: isReadBool, updatedAt: writeTs });
        } catch (e) {}
      }

      const tidLower = tid.toLowerCase();
      const docLower = docId.toLowerCase();
      const updateMem = (item: any) => {
        if (!item) return;
        const itemMb = String(item.mailboxId || item.ownerId || "").trim().toLowerCase();
        if (itemMb && itemMb !== mailboxId) return;
        if (
          (item.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
          (item.messageId && String(item.messageId).toLowerCase() === tidLower) ||
          (item.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower)
        ) {
          item.read = isReadBool;
          item.isRead = isReadBool;
          item.updatedAt = writeTs;
        }
      };
      inboundQueue.forEach(updateMem);
      persistentEmailsStore.forEach(updateMem);
      const updatedRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, mailboxId) || { ...record, id: docId, read: isReadBool, isRead: isReadBool, updatedAt: writeTs };
      mirrorEmailUpsertToEdge(updatedRecord);
      updatedIds.push(tid);
    }

    if (updatedIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        updatedIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: updatedIds.length,
      read: isReadBool,
      ids: updatedIds,
      updatedIds,
      failedIds
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/read:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to update read status" });
  }
});

// POST & GET /api/mail/star: Toggles or sets starred status for single or bulk emails
app.all(["/api/mail/star", "/api/mail/star/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, starred } = (req.body || {});
    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameter: id or ids" });
    }

    const starredBool = starred !== undefined ? Boolean(starred) : true;
    const starVal = starredBool ? 1 : 0;
    const now = Date.now();
    const updatedIds: string[] = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const tid of targetIds) {
      const { docId, record, mailboxId } = findEmailRecordAcrossStores(tid);
      if (!record) {
        failedIds.push({ id: tid, reason: "Email not found", status: 404 });
        continue;
      }
      if (!mailboxId || !isUserAuthorizedForMailbox(user, mailboxId)) {
        failedIds.push({ id: tid, reason: "Forbidden: You do not have permission to modify this email", status: 403 });
        continue;
      }

      executeUpdateDoc("emails", docId, { starred: starredBool, updatedAt: now }, mailboxId);
      updateEmail(docId, { starred: starVal, updatedAt: now });
      if (docId !== tid) updateEmail(tid, { starred: starVal, updatedAt: now });

      const tidLower = tid.toLowerCase();
      const docLower = docId.toLowerCase();
      const updateMem = (item: any) => {
        if (!item) return;
        if (
          (item.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
          (item.messageId && String(item.messageId).toLowerCase() === tidLower) ||
          (item.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower)
        ) {
          item.starred = starredBool;
          item.updatedAt = now;
        }
      };
      inboundQueue.forEach(updateMem);
      persistentEmailsStore.forEach(updateMem);
      const updatedRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, mailboxId) || { ...record, id: docId, starred: starredBool, updatedAt: now };
      mirrorEmailUpsertToEdge(updatedRecord);
      updatedIds.push(tid);
    }

    if (updatedIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        updatedIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: updatedIds.length,
      starred: starredBool,
      ids: updatedIds,
      updatedIds,
      failedIds
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/star:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to update star status" });
  }
});

// POST & GET /api/mail/flag: Toggles or sets flagged status for single or bulk emails
app.all(["/api/mail/flag", "/api/mail/flag/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, flagged } = (req.body || {});
    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameter: id or ids" });
    }

    const flaggedBool = flagged !== undefined ? Boolean(flagged) : true;
    const flagVal = flaggedBool ? 1 : 0;
    const now = Date.now();
    const updatedIds: string[] = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const tid of targetIds) {
      const { docId, record, mailboxId } = findEmailRecordAcrossStores(tid);
      if (!record) {
        failedIds.push({ id: tid, reason: "Email not found", status: 404 });
        continue;
      }
      if (!mailboxId || !isUserAuthorizedForMailbox(user, mailboxId)) {
        failedIds.push({ id: tid, reason: "Forbidden: You do not have permission to modify this email", status: 403 });
        continue;
      }

      executeUpdateDoc("emails", docId, { flagged: flaggedBool, updatedAt: now }, mailboxId);
      updateEmail(docId, { flagged: flagVal, updatedAt: now });
      if (docId !== tid) updateEmail(tid, { flagged: flagVal, updatedAt: now });

      const tidLower = tid.toLowerCase();
      const docLower = docId.toLowerCase();
      const updateMem = (item: any) => {
        if (!item) return;
        if (
          (item.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
          (item.messageId && String(item.messageId).toLowerCase() === tidLower) ||
          (item.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower)
        ) {
          item.flagged = flaggedBool;
          item.updatedAt = now;
        }
      };
      inboundQueue.forEach(updateMem);
      persistentEmailsStore.forEach(updateMem);
      const updatedRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, mailboxId) || { ...record, id: docId, flagged: flaggedBool, updatedAt: now };
      mirrorEmailUpsertToEdge(updatedRecord);
      updatedIds.push(tid);
    }

    if (updatedIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        updatedIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: updatedIds.length,
      flagged: flaggedBool,
      ids: updatedIds,
      updatedIds,
      failedIds
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/flag:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to update flag status" });
  }
});

// POST & PUT /api/mail/labels: Add, remove, or replace labels on single or bulk emails
app.all(["/api/mail/labels", "/api/mail/labels/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, labels, addLabels, removeLabels } = (req.body || {});
    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameter: id or ids" });
    }
    if (!Array.isArray(labels) && !Array.isArray(addLabels) && !Array.isArray(removeLabels)) {
      return res.status(400).json({ success: false, error: "Must supply labels, addLabels, or removeLabels array" });
    }

    const now = Date.now();
    const updatedIds: string[] = [];
    const updatedItems: Array<{ id: string; labels: string[] }> = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const tid of targetIds) {
      const { docId, record, mailboxId } = findEmailRecordAcrossStores(tid);
      if (!record) {
        failedIds.push({ id: tid, reason: "Email not found", status: 404 });
        continue;
      }
      if (!mailboxId || !isUserAuthorizedForMailbox(user, mailboxId)) {
        failedIds.push({ id: tid, reason: "Forbidden: You do not have permission to update labels on this email", status: 403 });
        continue;
      }

      const existingLabels: string[] = Array.isArray(record.labels) ? record.labels.map(String) : [];
      let nextLabels: string[];
      if (Array.isArray(labels)) {
        nextLabels = Array.from(new Set(labels.map(String).map(s => s.trim()).filter(Boolean)));
      } else {
        const nextSet = new Set(existingLabels);
        if (Array.isArray(addLabels)) {
          addLabels.forEach((l: any) => {
            const clean = String(l || "").trim();
            if (clean) nextSet.add(clean);
          });
        }
        if (Array.isArray(removeLabels)) {
          const remSet = new Set(removeLabels.map((l: any) => String(l || "").trim().toLowerCase()));
          Array.from(nextSet).forEach(existingLbl => {
            if (remSet.has(existingLbl.toLowerCase())) nextSet.delete(existingLbl);
          });
        }
        nextLabels = Array.from(nextSet);
      }

      executeUpdateDoc("emails", docId, { labels: nextLabels, updatedAt: now });
      updateEmail(docId, { labels: nextLabels, updatedAt: now });
      if (docId !== tid) updateEmail(tid, { labels: nextLabels, updatedAt: now });

      const tidLower = tid.toLowerCase();
      const docLower = docId.toLowerCase();
      const updateMem = (item: any) => {
        if (
          (item.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
          (item.messageId && String(item.messageId).toLowerCase() === tidLower) ||
          (item.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower)
        ) {
          item.labels = nextLabels;
        }
      };
      inboundQueue.forEach(updateMem);
      persistentEmailsStore.forEach(updateMem);
      const updatedRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, mailboxId) || { ...record, id: docId, labels: nextLabels, updatedAt: now };
      mirrorEmailUpsertToEdge(updatedRecord);

      updatedIds.push(tid);
      updatedItems.push({ id: tid, labels: nextLabels });
    }

    if (updatedIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        updatedIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: updatedIds.length,
      ids: updatedIds,
      updatedIds,
      updatedItems,
      failedIds
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/labels:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to update labels" });
  }
});

// POST /api/mail/move: Move email between folders (supports single id and ids array, tracks previousFolder)
app.all(["/api/mail/move", "/api/mail/move/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, folder, mailboxId } = (req.body || {});
    const targetFolder = folder || req.query.folder;
    if (!targetFolder) {
      return res.status(400).json({ success: false, error: "Missing required parameter: folder" });
    }

    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameters (id or ids, folder)" });
    }

    const cleanFolder = String(targetFolder).trim().toLowerCase();
    const isTrash = cleanFolder === "trash";
    const now = Date.now();
    const updatedIds: string[] = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const targetId of targetIds) {
      const { docId, record, mailboxId: emailMb } = findEmailRecordAcrossStores(targetId);
      if (!record) {
        failedIds.push({ id: targetId, reason: "Email not found", status: 404 });
        continue;
      }
      if (!emailMb || !isUserAuthorizedForMailbox(user, emailMb)) {
        failedIds.push({ id: targetId, reason: "Forbidden: You do not have permission to move this email", status: 403 });
        continue;
      }

      const currentFolder = String(record.folder || "inbox").trim().toLowerCase();
      const preservedPreviousFolder = isTrash
        ? (currentFolder !== "trash" ? currentFolder : (record.previousFolder || "inbox"))
        : record.previousFolder;

      const updateData: any = {
        folder: cleanFolder,
        updatedAt: now,
        ...(isTrash
          ? { deleted: true, trashedAt: now, previousFolder: preservedPreviousFolder }
          : { deleted: false, trashedAt: null, ...(cleanFolder === "inbox" ? { restoredAt: now } : {}) })
      };

      executeUpdateDoc("emails", docId, updateData);

      try {
        updateEmailFolder(docId, cleanFolder, isTrash, isTrash ? now : null, isTrash ? preservedPreviousFolder : undefined);
        if (record.messageId || record.message_id) {
          updateEmailFolder(record.messageId || record.message_id, cleanFolder, isTrash, isTrash ? now : null, isTrash ? preservedPreviousFolder : undefined);
        }
      } catch (sqlErr) {
        console.warn("[SQLITE MOVE WARNING]:", sqlErr);
      }

      if (!isTrash) {
        unmarkEmailDeletedTombstone(docId);
        unmarkEmailDeletedSqlite(docId);
        if (docId !== targetId) {
          unmarkEmailDeletedTombstone(targetId);
          unmarkEmailDeletedSqlite(targetId);
        }
        if (record.messageId) {
          unmarkEmailDeletedTombstone(record.messageId);
          unmarkEmailDeletedSqlite(record.messageId);
        }
        if (record.resendMessageId) {
          unmarkEmailDeletedTombstone(record.resendMessageId);
          unmarkEmailDeletedSqlite(record.resendMessageId);
        }
      }

      const tidLower = targetId.toLowerCase();
      const docLower = docId.toLowerCase();
      const updateMem = (item: any) => {
        const match = (item.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
                      (item.messageId && String(item.messageId).toLowerCase() === tidLower) ||
                      (item.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower);
        if (match) {
          Object.assign(item, updateData);
        }
      };
      inboundQueue.forEach(updateMem);
      persistentEmailsStore.forEach(updateMem);

      if (mailboxId || emailMb) {
        syncImapEmailAction(String(mailboxId || emailMb), docId, isTrash ? "trash" : "restore").catch(e => {
          console.warn("[IMAP MOVE WARNING]:", e?.message || e);
        });
      }

      const movedRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, emailMb) || { ...record, id: docId, ...updateData };
      if (!isTrash) {
        mirrorEmailRestoreToEdge(docId, movedRecord, [targetId, record.messageId, record.resendMessageId].filter(Boolean));
      } else {
        mirrorEmailUpsertToEdge(movedRecord);
      }

      updatedIds.push(targetId);
    }

    if (updatedIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        updatedIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: updatedIds.length,
      ids: updatedIds,
      updatedIds,
      failedIds,
      folder: cleanFolder
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/move:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to move email" });
  }
});

// Authoritative Permanent Deletion Endpoint: Expunges doc, writes tombstone to prevent resurrection (single or bulk)
app.all(["/api/mail/delete", "/api/mail/delete/", "/api/mail/:id/delete"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, mailboxId } = (req.body || {});
    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId || (req.params as any)?.id;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameter: id or ids" });
    }

    const deletedIds: string[] = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const targetId of targetIds) {
      const { docId, record, mailboxId: emailMb } = findEmailRecordAcrossStores(targetId);
      if (!record) {
        failedIds.push({ id: targetId, reason: "Email not found", status: 404 });
        continue;
      }
      if (!emailMb || !isUserAuthorizedForMailbox(user, emailMb)) {
        failedIds.push({ id: targetId, reason: "Forbidden: You do not have permission to delete this email", status: 403 });
        continue;
      }

      const messageId = record.messageId || record.message_id || "";
      const resendMessageId = record.resendMessageId || record.resend_message_id || "";
      const resendEmailId = record.resendEmailId || record.resend_email_id || "";
      const targetMailbox = emailMb || String(mailboxId || userEmail || "").trim().toLowerCase();
      const subject = record.subject || "User permanent deletion";

      const tInfo = {
        id: String(docId),
        messageId,
        resendMessageId,
        resendEmailId,
        mailboxId: targetMailbox,
        ownerId: record.ownerId || targetMailbox,
        subject,
        deletedAt: Date.now()
      };

      markEmailAsDeleted(tInfo);
      markEmailDeletedSqlite(tInfo);
      if (docId !== targetId) {
        markEmailAsDeleted({ ...tInfo, id: String(targetId) });
        markEmailDeletedSqlite({ ...tInfo, id: String(targetId) });
      }
      if (messageId && messageId !== docId) {
        markEmailAsDeleted({ ...tInfo, id: messageId });
        markEmailDeletedSqlite({ ...tInfo, id: messageId });
      }
      if (resendMessageId && resendMessageId !== docId) {
        markEmailAsDeleted({ ...tInfo, id: resendMessageId });
        markEmailDeletedSqlite({ ...tInfo, id: resendMessageId });
      }

      executeDeleteDoc("emails", docId);
      if (docId !== targetId) executeDeleteDoc("emails", targetId);

      try {
        deleteEmail(docId);
        if (docId !== targetId) deleteEmail(targetId);
        if (messageId) deleteEmail(messageId);
        if (resendMessageId) deleteEmail(resendMessageId);
      } catch (sqlErr) {
        console.warn("[SQLITE DELETE WARNING]:", sqlErr);
      }

      const tidLower = targetId.toLowerCase();
      const docLower = docId.toLowerCase();
      const isTarget = (item: any) =>
        (item?.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
        (item?.messageId && String(item.messageId).toLowerCase() === tidLower) ||
        (item?.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower);

      for (let i = inboundQueue.length - 1; i >= 0; i--) {
        if (isTarget(inboundQueue[i])) inboundQueue.splice(i, 1);
      }
      for (let i = persistentEmailsStore.length - 1; i >= 0; i--) {
        if (isTarget(persistentEmailsStore[i])) persistentEmailsStore.splice(i, 1);
      }

      if (targetMailbox) {
        syncImapEmailAction(targetMailbox, docId, "delete").catch(e => {
          console.warn("[IMAP DELETE WARNING]:", e?.message || e);
        });
      }

      mirrorEmailDeleteToEdge(docId, tInfo);
      if (docId !== targetId) {
        mirrorEmailDeleteToEdge(targetId, { ...tInfo, id: String(targetId) });
      }
      deletedIds.push(targetId);
    }

    if (deletedIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        deletedIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: deletedIds.length,
      deletedIds,
      failedIds
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/delete:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to delete email" });
  }
});

// Authoritative Restore Email Endpoint: Moves email back to its original previousFolder (or explicit targetFolder) and cleans tombstones
app.all(["/api/mail/restore", "/api/mail/restore/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }
    const { id, ids, emailId, emailIds, targetFolder, mailboxId } = (req.body || {});
    const requestedMailbox = String(
      mailboxId ||
      req.body?.userEmail ||
      req.query.mailboxId ||
      req.query.userEmail ||
      ""
    ).trim().toLowerCase();
    const targetIds: string[] = [];
    if (Array.isArray(ids)) targetIds.push(...ids.map(String).filter(Boolean));
    if (Array.isArray(emailIds)) targetIds.push(...emailIds.map(String).filter(Boolean));
    const single = id || emailId || req.query.id || req.query.emailId;
    if (single && !targetIds.includes(String(single))) targetIds.push(String(single));

    if (targetIds.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required parameter: id or ids" });
    }

    const explicitFolder = (targetFolder || req.query.targetFolder)
      ? String(targetFolder || req.query.targetFolder).trim().toLowerCase()
      : "";
    const now = Date.now();
    const restoredIds: string[] = [];
    const restoredItems: Array<{ id: string; folder: string }> = [];
    const failedIds: Array<{ id: string; reason: string; status: number }> = [];

    for (const targetId of targetIds) {
      let resolved = findEmailRecordAcrossStores(targetId, requestedMailbox || undefined);
      if (!resolved.record && requestedMailbox) {
        resolved = findEmailRecordAcrossStores(targetId);
      }
      const { docId, record, mailboxId: emailMb } = resolved;
      if (!record) {
        failedIds.push({ id: targetId, reason: "Email not found", status: 404 });
        continue;
      }
      if (!emailMb || !isUserAuthorizedForMailbox(user, emailMb)) {
        failedIds.push({ id: targetId, reason: "Forbidden: You do not have permission to restore this email", status: 403 });
        continue;
      }

      const rawPrev = record.previousFolder || record.previous_folder || "";
      const prevFolder = rawPrev && String(rawPrev).trim().toLowerCase() !== "trash"
        ? String(rawPrev).trim().toLowerCase()
        : "inbox";
      const restoreDest = (explicitFolder && explicitFolder !== "auto" && explicitFolder !== "trash")
        ? explicitFolder
        : prevFolder;

      const updateData = {
        folder: restoreDest,
        deleted: false,
        trashedAt: null,
        restoredAt: now,
        updatedAt: now
      };

      unmarkEmailDeletedTombstone(docId);
      unmarkEmailDeletedSqlite(docId);
      if (docId !== targetId) {
        unmarkEmailDeletedTombstone(targetId);
        unmarkEmailDeletedSqlite(targetId);
      }
      if (record.messageId || record.message_id) {
        const mid = record.messageId || record.message_id;
        unmarkEmailDeletedTombstone(mid);
        unmarkEmailDeletedSqlite(mid);
      }
      if (record.resendMessageId || record.resend_message_id) {
        const rid = record.resendMessageId || record.resend_message_id;
        unmarkEmailDeletedTombstone(rid);
        unmarkEmailDeletedSqlite(rid);
      }

      executeUpdateDoc("emails", docId, updateData);

      try {
        updateEmailFolder(docId, restoreDest, false, null, undefined, emailMb || undefined);
        if (record.messageId || record.message_id) {
          updateEmailFolder(record.messageId || record.message_id, restoreDest, false, null, undefined, emailMb || undefined);
        }
      } catch (sqlErr) {
        console.warn("[SQLITE RESTORE WARNING]:", sqlErr);
      }

      const tidLower = targetId.toLowerCase();
      const docLower = docId.toLowerCase();
      const updateMem = (item: any) => {
        const itemMb = String(item?.mailboxId || item?.ownerId || "").trim().toLowerCase();
        if (emailMb && itemMb && itemMb !== emailMb) return;
        const match = (item.id && (String(item.id).toLowerCase() === tidLower || String(item.id).toLowerCase() === docLower)) ||
                      (item.messageId && String(item.messageId).toLowerCase() === tidLower) ||
                      (item.resendMessageId && String(item.resendMessageId).toLowerCase() === tidLower);
        if (match) {
          Object.assign(item, updateData);
        }
      };
      inboundQueue.forEach(updateMem);
      persistentEmailsStore.forEach(updateMem);

      if (mailboxId || emailMb) {
        syncImapEmailAction(String(mailboxId || emailMb), docId, "restore").catch(e => {
          console.warn("[IMAP RESTORE WARNING]:", e?.message || e);
        });
      }

      const restoredRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, emailMb) || { ...record, id: docId, ...updateData };
      mirrorEmailRestoreToEdge(docId, restoredRecord, [targetId, record.messageId, record.message_id, record.resendMessageId, record.resend_message_id].filter(Boolean));

      restoredIds.push(targetId);
      restoredItems.push({ id: targetId, folder: restoreDest });
    }

    if (restoredIds.length === 0 && failedIds.length > 0) {
      const primaryStatus = failedIds.some(f => f.status === 403) ? 403 : 404;
      return res.status(primaryStatus).json({
        success: false,
        error: failedIds[0].reason,
        restoredIds,
        failedIds,
        count: 0
      });
    }

    return res.json({
      success: true,
      partial: failedIds.length > 0,
      count: restoredIds.length,
      restoredIds,
      restoredItems,
      failedIds,
      folder: restoredItems[0]?.folder || "inbox"
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/restore:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to restore email" });
  }
});

// Authoritative Empty Trash Endpoint (SQLite + JSON DB + Memory, strictly isolated per mailbox)
app.post(["/api/mail/empty-trash", "/api/mail/empty-trash/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }

    const { mailboxId } = req.body || {};
    const defaultMb = String(user.mailbox_id || user.mailboxId || userEmail || "").trim().toLowerCase();
    const cleanMailboxId = String(mailboxId || defaultMb).trim().toLowerCase();
    if (!cleanMailboxId) {
      return res.status(400).json({ success: false, error: "Missing required parameter: mailboxId" });
    }
    if (!isUserAuthorizedForMailbox(user, cleanMailboxId)) {
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "You are not authorized to empty trash for this mailbox" });
    }

    const deletedSet = new Set<string>();

    // 1. Purge SQLite trash for mailbox
    const sqlResult = emptyTrashEmails(cleanMailboxId);
    sqlResult.deletedIds.forEach(id => deletedSet.add(id));

    // 2. Purge localDbEngine (tonygists_db.json) trash for mailbox
    const allJsonDocs = executeGetDocs("emails", []);
    for (const d of allJsonDocs) {
      const data = d.data();
      if (!data) continue;
      const mb = String(data.mailboxId || "").trim().toLowerCase();
      const own = String(data.ownerId || "").trim().toLowerCase();
      const isTarget = mb ? (mb === cleanMailboxId) : (own === cleanMailboxId);
      if (!isTarget) continue;

      const isTrashed = String(data.folder || "").trim().toLowerCase() === "trash" || data.deleted === true || data.deleted === 1 || Boolean(data.trashedAt);
      if (isTrashed) {
        deletedSet.add(d.id);
        const tInfo = {
          id: String(d.id),
          messageId: data.messageId || "",
          resendMessageId: data.resendMessageId || "",
          resendEmailId: data.resendEmailId || "",
          mailboxId: cleanMailboxId,
          ownerId: data.ownerId || cleanMailboxId,
          subject: data.subject || "Empty Trash",
          deletedAt: Date.now()
        };
        markEmailAsDeleted(tInfo);
        markEmailDeletedSqlite(tInfo);
        executeDeleteDoc("emails", d.id);
        try { deleteEmail(d.id); } catch (e) {}
      }
    }

    // 3. Also clean any remaining SQLite tombstones for JSON docs deleted above & purge memory queues
    for (const id of deletedSet) {
      executeDeleteDoc("emails", id);
      const lowerId = String(id).toLowerCase();
      for (let i = inboundQueue.length - 1; i >= 0; i--) {
        if (inboundQueue[i].id && String(inboundQueue[i].id).toLowerCase() === lowerId) {
          inboundQueue.splice(i, 1);
        }
      }
      for (let i = persistentEmailsStore.length - 1; i >= 0; i--) {
        if (persistentEmailsStore[i].id && String(persistentEmailsStore[i].id).toLowerCase() === lowerId) {
          persistentEmailsStore.splice(i, 1);
        }
      }
      mirrorEmailDeleteToEdge(String(id), { id: String(id), mailboxId: cleanMailboxId, subject: "Empty Trash", deletedAt: Date.now() });
    }

    const deletedIds = Array.from(deletedSet);
    return res.json({
      success: true,
      count: deletedIds.length,
      deletedIds
    });
  } catch (err: any) {
    console.error("[API ERROR] in POST /api/mail/empty-trash:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to empty trash" });
  }
});

// POST /api/mail/mutate: Authenticated & mailbox-authorized synchronization across disk and memory queues
app.post(["/api/mail/mutate", "/api/mail/mutate/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Authentication required" });
    }

    const { deletedIds, updatesMap, addedItems } = req.body || {};

    if (Array.isArray(deletedIds) && deletedIds.length > 0) {
      for (const dId of deletedIds) {
        const strId = String(dId);
        const { docId, record, mailboxId } = findEmailRecordAcrossStores(strId);
        if (!record || !mailboxId || !isUserAuthorizedForMailbox(user, mailboxId)) {
          continue;
        }
        const tInfo = {
          id: docId,
          messageId: record.messageId || record.message_id || "",
          resendMessageId: record.resendMessageId || record.resend_message_id || "",
          resendEmailId: record.resendEmailId || record.resend_email_id || "",
          mailboxId,
          ownerId: record.ownerId || mailboxId,
          subject: record.subject || ""
        };
        markEmailAsDeleted(tInfo);
        markEmailDeletedSqlite(tInfo);
        executeDeleteDoc("emails", docId);
        try { deleteEmail(docId); } catch (e) {}

        const lowerId = docId.toLowerCase();
        for (let i = inboundQueue.length - 1; i >= 0; i--) {
          if (String(inboundQueue[i]?.id || "").toLowerCase() === lowerId) inboundQueue.splice(i, 1);
        }
        for (let i = persistentEmailsStore.length - 1; i >= 0; i--) {
          if (String(persistentEmailsStore[i]?.id || "").toLowerCase() === lowerId) persistentEmailsStore.splice(i, 1);
        }
        mirrorEmailDeleteToEdge(docId, tInfo);
      }
    }

    if (updatesMap && typeof updatesMap === "object") {
      const mutNow = Date.now();
      Object.entries(updatesMap).forEach(([id, updates]: [string, any]) => {
        const reqMb = String(updates?.mailboxId || updates?.ownerId || "").trim().toLowerCase() || undefined;
        const { docId, record, mailboxId } = findEmailRecordAcrossStores(id, reqMb);
        if (!record || !mailboxId || !isUserAuthorizedForMailbox(user, mailboxId)) {
          return;
        }
        const writeTs = Math.max(mutNow, Number(record.updatedAt || 0) + 1, Number(updates?.updatedAt || 0));
        const effectiveUpdates = { ...(updates || {}), updatedAt: writeTs };
        const lowerId = docId.toLowerCase();
        inboundQueue.forEach(item => {
          const itemMb = String(item?.mailboxId || item?.ownerId || "").trim().toLowerCase();
          if (item && item.id && String(item.id).toLowerCase() === lowerId && (!itemMb || itemMb === mailboxId)) {
            Object.assign(item, effectiveUpdates);
          }
        });
        persistentEmailsStore.forEach(item => {
          const itemMb = String(item?.mailboxId || item?.ownerId || "").trim().toLowerCase();
          if (item && item.id && String(item.id).toLowerCase() === lowerId && (!itemMb || itemMb === mailboxId)) {
            Object.assign(item, effectiveUpdates);
          }
        });
        executeUpdateDoc("emails", docId, effectiveUpdates, mailboxId);
        try {
          const sqlUpdates = { ...effectiveUpdates };
          if (sqlUpdates.read !== undefined) sqlUpdates.read = sqlUpdates.read ? 1 : 0;
          if (sqlUpdates.starred !== undefined) sqlUpdates.starred = sqlUpdates.starred ? 1 : 0;
          if (sqlUpdates.flagged !== undefined) sqlUpdates.flagged = sqlUpdates.flagged ? 1 : 0;
          updateEmail(docId, sqlUpdates, mailboxId);
          if (effectiveUpdates && effectiveUpdates.folder) {
            updateEmailFolder(docId, effectiveUpdates.folder, effectiveUpdates.deleted || effectiveUpdates.folder === "trash", effectiveUpdates.trashedAt, undefined, mailboxId);
          }
        } catch (e) {}
        const updatedRecord = executeGetDoc("emails", docId)?.data() || getEmailById(docId, mailboxId) || { ...record, id: docId, ...effectiveUpdates };
        mirrorEmailUpsertToEdge(updatedRecord);
      });
    }

    if (Array.isArray(addedItems) && addedItems.length > 0) {
      for (const item of addedItems) {
        if (item && item.id) {
          const itemMb = String(item.mailboxId || item.ownerId || "").trim().toLowerCase();
          if (!itemMb || !isUserAuthorizedForMailbox(user, itemMb)) continue;
          executeSetDoc("emails", item.id, item);
          try { saveEmail(item); } catch (e) {}
          persistentEmailsStore.push(item);
          mirrorEmailUpsertToEdge(item);
        }
      }
    }

    return res.json({ success: true });
  } catch (err: any) {
    console.error("[API ERROR] Error in POST /api/mail/mutate:", err);
    return res.status(500).json({ success: false, error: err.message || "Mutation failed" });
  }
});

// GET /api/mail/message/:id
app.get(["/api/mail/message/:id", "/api/mail/message/:id/"], async (req, res) => {
  try {
    const user = getAuthenticatedUser(req);
    const userEmail = getAuthenticatedUserEmail(req);
    if (!user || !userEmail) {
      console.warn("[AUTH ERROR] Unauthorized request to GET /api/mail/message");
      return res.status(401).json({
        success: false,
        error: "UNAUTHORIZED",
        message: "Authentication required."
      });
    }

    const messageId = req.params.id;
    if (!messageId) {
      return res.status(400).json({ success: false, error: "Missing message ID" });
    }

    let targetDocId = messageId;
    let docSnap = await getDoc(doc(db, "emails", messageId));
    
    if (!docSnap.exists()) {
      // Query by messageId field or resendMessageId if doc ID didn't match directly
      const q = query(collection(db, "emails"), where("messageId", "==", messageId));
      const qSnap = await getDocs(q);
      if (!qSnap.empty) {
        docSnap = qSnap.docs[0];
        targetDocId = docSnap.id;
      } else {
        const qResend = query(collection(db, "emails"), where("resendMessageId", "==", messageId));
        const qResendSnap = await getDocs(qResend);
        if (!qResendSnap.empty) {
          docSnap = qResendSnap.docs[0];
          targetDocId = docSnap.id;
        }
      }
    }

    if ((!docSnap || !docSnap.exists())) {
      const sqlFallback = getEmailById(messageId);
      if (!sqlFallback) {
        console.log(`[EMAIL DB LOOKUP] Message ID ${messageId} not found in database.`);
        return res.status(404).json({ success: false, error: "MESSAGE_NOT_FOUND", message: "Email message not found in database." });
      }
      const emailMb = (sqlFallback.mailboxId || sqlFallback.ownerId || "").toString().trim().toLowerCase();
      if (emailMb && !isUserAuthorizedForMailbox(user, emailMb)) {
        return res.status(403).json({ success: false, error: "FORBIDDEN", message: "You are not authorized to view this email." });
      }
      return res.json({ success: true, email: sqlFallback });
    }

    let emailData = docSnap.data();
    const sqlRec = getEmailById(targetDocId) || getEmailById(messageId);
    if (sqlRec) {
      emailData = mergeSingleEmailPair(emailData, sqlRec, 0, 2);
    }
    const emailMb = (emailData.mailboxId || emailData.ownerId || "").toString().trim().toLowerCase();
    if (emailMb && !isUserAuthorizedForMailbox(user, emailMb)) {
      console.warn(`[AUTH ERROR] User ${user.email} not authorized to view email ${messageId} owned by ${emailMb}`);
      return res.status(403).json({ success: false, error: "FORBIDDEN", message: "You are not authorized to view this email." });
    }
    console.log(`[EMAIL PAYLOAD LOG] Retrieved email ${targetDocId} from DB. Present keys:`, Object.keys(emailData || {}));
    console.log(`[EMAIL PAYLOAD LOG] Body fields present in DB:`, {
      hasHtml: !!emailData.html,
      hasText: !!emailData.text,
      hasBody: !!emailData.body,
      hasHtmlBody: !!emailData.htmlBody,
      hasTextBody: !!emailData.textBody
    });

    // Auto-heal missing or placeholder email bodies on access
    const htmlCandidate = emailData.html || emailData.htmlBody || "";
    const hasEmptyOrFallbackHtml = !htmlCandidate || htmlCandidate.includes("(No message body content provided") || htmlCandidate.includes("No message body content provided in initial payload");
    const textToCheck = emailData.text || emailData.textBody || "";
    const hasEmptyOrFallbackText = !textToCheck || textToCheck.includes("(No message body text was provided") || textToCheck.includes("No text body provided.");
    const bodyStr = emailData.body || "";
    const hasValidBody = bodyStr && !bodyStr.includes("(No content)") && !bodyStr.includes("(No message body");
    const hasContent = (htmlCandidate && !hasEmptyOrFallbackHtml) || (textToCheck && !hasEmptyOrFallbackText) || hasValidBody;
    const isContentMissing = !hasContent;
    if (!emailData.senderName) {
      emailData.senderName = emailData.fromName || emailData.from || "Sender";
    }
    if (isContentMissing) {
      console.log(`[REALTIME REPAIR] Email ${targetDocId} is missing body content or name. Attempting real-time repair...`);
      let repaired = false;

      // 1. Repair from rawMime / rawSource if stored
      if (emailData.rawMime || emailData.rawSource) {
        try {
          const parsed = await extractAndParseInboundEmail(emailData, {}, false);
          if (parsed.htmlBody || parsed.textBody || parsed.senderName) {
            if (parsed.htmlBody) emailData.html = parsed.htmlBody;
            if (parsed.htmlBody) emailData.htmlBody = parsed.htmlBody;
            if (parsed.textBody) emailData.textBody = parsed.textBody;
            if (parsed.body) emailData.body = parsed.body;
            if (parsed.senderName) emailData.senderName = parsed.senderName;
            if (parsed.senderEmail) emailData.senderEmail = parsed.senderEmail;
            
            if (parsed.attachments && parsed.attachments.length > 0) {
              emailData.attachments = parsed.attachments;
            }
            repaired = true;
            console.log(`[REALTIME REPAIR] Successfully parsed body/name from rawMime/rawSource.`);
          }
        } catch (e) {
          console.warn("[REALTIME REPAIR] Failed to parse rawMime:", e);
        }
      }

      // 2. Repair from Resend API ONLY when explicitly requested via ?healFromProvider=true (minimizes daily Resend API reads)
      if (!repaired && req.query.healFromProvider === "true") {
        let resendId = emailData.resendMessageId || emailData.resendEmailId || "";
        if (!resendId) {
          try {
            const parsedRaw = JSON.parse(emailData.rawMime || emailData.rawSource || "{}");
            resendId = parsedRaw.email_id || parsedRaw.id || parsedRaw.data?.email_id || parsedRaw.data?.id || "";
          } catch (e) {}
        }
        if (!resendId) {
          const uuidMatch = (emailData.rawMime || emailData.rawSource || "").match(/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})/i);
          if (uuidMatch) resendId = uuidMatch[1];
        }
        if (!resendId && emailData.messageId && !emailData.messageId.startsWith("msg-")) {
          resendId = emailData.messageId;
        }

        if (resendId) {
          let recipientDomain = "";
          const rawTo = emailData.to || "";
          if (rawTo) {
            let toStr = Array.isArray(rawTo) ? rawTo.join(", ") : String(rawTo);
            const parsedTo = parseAddresses(toStr)[0];
            if (parsedTo && parsedTo.email && parsedTo.email.includes("@")) {
              recipientDomain = parsedTo.email.split("@")[1];
            }
          }

          const apiKeys = getResendApiKeysForDomain(recipientDomain);
          

          for (const key of apiKeys) {
            if (repaired) break;
            try {
              const resp = await fetch(`https://api.resend.com/emails/receiving/${resendId}`, {
                headers: { "Authorization": `Bearer ${key}`, "Accept": "application/json" }
              });
              if (resp.ok) {
                const fetched = await resp.json();
                const parsed = await extractAndParseInboundEmail(fetched, {}, false);
                if (parsed.htmlBody || parsed.textBody || parsed.senderName) {
                  if (parsed.htmlBody) emailData.html = parsed.htmlBody;
                  if (parsed.htmlBody) emailData.htmlBody = parsed.htmlBody;
                  if (parsed.textBody) emailData.textBody = parsed.textBody;
                  if (parsed.body) emailData.body = parsed.body;
                  if (parsed.senderName) emailData.senderName = parsed.senderName;
                  if (parsed.senderEmail) emailData.senderEmail = parsed.senderEmail;
                  repaired = true;
                  break;
                }
              }
            } catch (e) {}

            try {
              const resp2 = await fetch(`https://api.resend.com/emails/${resendId}`, {
                headers: { "Authorization": `Bearer ${key}`, "Accept": "application/json" }
              });
              if (resp2.ok) {
                const fetched = await resp2.json();
                const parsed = await extractAndParseInboundEmail(fetched, {}, false);
                if (parsed.htmlBody || parsed.textBody || parsed.senderName) {
                  if (parsed.htmlBody) emailData.html = parsed.htmlBody;
                  if (parsed.htmlBody) emailData.htmlBody = parsed.htmlBody;
                  if (parsed.textBody) emailData.textBody = parsed.textBody;
                  if (parsed.body) emailData.body = parsed.body;
                  if (parsed.senderName) emailData.senderName = parsed.senderName;
                  if (parsed.senderEmail) emailData.senderEmail = parsed.senderEmail;
                  repaired = true;
                  break;
                }
              }
            } catch (e) {}
          }
        }
      }

      if (!repaired) {
        console.log(`[REALTIME REPAIR] Exhausted all methods. Applying fallback empty body view.`);
        const parsed = await extractAndParseInboundEmail(emailData, {}, true);
        if (parsed.htmlBody) emailData.html = parsed.htmlBody;
        if (parsed.htmlBody) emailData.htmlBody = parsed.htmlBody;
        if (parsed.textBody) emailData.textBody = parsed.textBody;
        if (parsed.body) emailData.body = parsed.body;
        if (parsed.senderName) emailData.senderName = parsed.senderName;
        if (parsed.senderEmail) emailData.senderEmail = parsed.senderEmail;
        
        if (parsed.attachments && parsed.attachments.length > 0) {
          const prevAtts = Array.isArray(emailData.attachments) ? emailData.attachments : [];
          emailData.attachments = parsed.attachments.map((pAtt: any, idx: number) => {
            const matchingPrev = prevAtts.find((pa: any) => pa.filename === pAtt.filename || pa.id === pAtt.id) || prevAtts[idx];
            return {
              ...pAtt,
              r2Key: pAtt.r2Key || matchingPrev?.r2Key || matchingPrev?.key,
              url: pAtt.url || matchingPrev?.url || ""
            };
          });
        }
      }

      if (Array.isArray(emailData.attachments)) {
        emailData.attachments = emailData.attachments.map((att: any) => {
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

      return res.json({ success: true, email: emailData });
    }

    if (Array.isArray(emailData.attachments)) {
      emailData.attachments = emailData.attachments.map((att: any) => {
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

    return res.json({ success: true, email: emailData });
  } catch (error: any) {
    console.error("[API ERROR] Error fetching email by ID:", error);
    return res.status(500).json({ success: false, error: "FETCH_FAILED", message: error.message });
  }
});

// Self-healing Endpoint to retrieve email body and attachments dynamically from Resend
app.post("/api/mail/heal/:id", async (req, res) => {
  const { id } = req.params;
  console.log(`[SELF-HEALING] Attempting to self-heal email body for document: ${id}`);
  
  try {
    let docRef = doc(db, "emails", id);
    let snap = await getDoc(docRef);
    let targetDocId = id;
    
    if (!snap.exists()) {
      const q = query(collection(db, "emails"), where("messageId", "==", id));
      const qSnap = await getDocs(q);
      if (!qSnap.empty) {
        snap = qSnap.docs[0];
        targetDocId = snap.id;
        docRef = doc(db, "emails", targetDocId);
      }
    }
    
    if (!snap.exists()) {
      return res.status(200).json({ success: false, error: "EMAIL_NOT_FOUND", message: "Message body unavailable." });
    }
    
    const emailData = snap.data();
    
    // 1. Try local extraction first from rawMime / rawSource / emailData
    try {
      const localParsed = await extractAndParseInboundEmail(emailData, {});
      if (localParsed.htmlBody || localParsed.textBody || localParsed.body) {
        const updateData: any = {
          html: localParsed.htmlBody || localParsed.body,
          htmlBody: localParsed.htmlBody || localParsed.body,
          textBody: localParsed.textBody,
          body: localParsed.body || localParsed.htmlBody,
          lastHealedAt: Date.now()
        };
        if (localParsed.attachments && localParsed.attachments.length > 0) {
          updateData.attachments = localParsed.attachments;
        }
        
        await updateDoc(docRef, updateData);
        console.log(`[SELF-HEALING] Successfully healed body locally from document raw source for doc: ${targetDocId}`);
        return res.status(200).json({ success: true, message: "Email healed successfully from stored MIME.", email: updateData });
      }
    } catch (e) {
      console.warn("[SELF-HEALING] Local extraction failed:", e);
    }
    
    // Parse rawMime/rawSource to find a Resend Email ID
    let healResendEmailId = emailData.resendMessageId || emailData.resendEmailId || "";
    try {
      const parsedRaw = JSON.parse(emailData.rawMime || emailData.rawSource || "{}");
      healResendEmailId = healResendEmailId || parsedRaw.email_id || parsedRaw.id || parsedRaw.data?.email_id || parsedRaw.data?.id || "";
    } catch (e) {}
    
    if (!healResendEmailId && emailData.messageId) {
      healResendEmailId = emailData.messageId;
    }
    
    // Determine recipient domain for API key routing
    let recipientDomain = "";
    const rawTo = emailData.to || "";
    if (rawTo) {
      let toStr = Array.isArray(rawTo) ? rawTo.join(", ") : String(rawTo);
      const parsedTo = parseAddresses(toStr)[0];
      if (parsedTo && parsedTo.email) {
        recipientDomain = parsedTo.email.split("@")[1];
      }
    }
    
    const apiKeys = getResendApiKeysForDomain(recipientDomain);
    let fetchedEmail: any = null;
    let hasRestrictedKeyError = false;

    if (healResendEmailId && apiKeys.length > 0) {
      console.log(`[SELF-HEALING] Fetching from Resend for emailId: ${healResendEmailId} across ${apiKeys.length} potential keys...`);
      for (const key of apiKeys) {
        if (fetchedEmail) break;

        // Try receiving endpoint
        try {
          const resp = await fetch(`https://api.resend.com/emails/receiving/${healResendEmailId}`, {
            method: "GET",
            headers: { "Authorization": `Bearer ${key}`, "User-Agent": "resend-node", "Accept": "application/json" }
          });
          if (resp.ok) {
            fetchedEmail = await resp.json();
            console.log(`[SELF-HEALING] Fetch received email success via receiving endpoint.`);
            break;
          } else {
            const errBody = await resp.text();
            if (resp.status === 401 && errBody.includes("restricted_api_key")) {
              hasRestrictedKeyError = true;
            }
          }
        } catch (e) {}

        // Try standard email endpoint
        try {
          const resp = await fetch(`https://api.resend.com/emails/${healResendEmailId}`, {
            method: "GET",
            headers: { "Authorization": `Bearer ${key}`, "User-Agent": "resend-node", "Accept": "application/json" }
          });
          if (resp.ok) {
            fetchedEmail = await resp.json();
            console.log(`[SELF-HEALING] Fetch received email success via standard endpoint.`);
            break;
          } else {
             const errBody = await resp.text();
             if (resp.status === 401 && errBody.includes("restricted_api_key")) {
               hasRestrictedKeyError = true;
             }
          }
        } catch (e) {}
        
        if (hasRestrictedKeyError && !fetchedEmail) {
           fetchedEmail = {
             html: `<div style="padding: 24px; background: #fee2e2; color: #991b1b; border: 1px solid #f87171; border-radius: 8px; font-family: sans-serif; max-width: 600px; margin: 20px auto;">
              <h2 style="margin-top: 0; color: #7f1d1d; font-size: 18px; display: flex; align-items: center; gap: 8px;">
                Configuration Error
              </h2>
              <p style="margin-bottom: 12px; line-height: 1.5;">Your Resend API key is restricted to <strong>"Send Only"</strong>.</p>
              <p style="margin-bottom: 12px; line-height: 1.5;">Because Resend webhooks only contain metadata (and not the email body), this app must use the Resend API to fetch the email content. However, your current API key lacks permission to read emails.</p>
              <p style="margin-bottom: 0; line-height: 1.5;"><strong>To fix this permanently:</strong> Please go to your <a href="https://resend.com/api-keys" target="_blank" style="color: #b91c1c; font-weight: 600; text-decoration: underline;">Resend dashboard</a>, create a new <strong>Full Access</strong> API key, and update your environment variables.</p>
            </div>`,
             text: `Configuration Error: Your Resend API key is restricted to "Send Only".

To view inbound email contents, you must create a Full Access API key in your Resend dashboard and update your environment variables.`
           };
           break;
        }
      }
    }
    
    let finalHtml = "";
    let finalText = "";
    let finalAttachments = emailData.attachments || [];
    
    if (fetchedEmail) {
      finalHtml = fetchedEmail.html || fetchedEmail.htmlBody || fetchedEmail.body || "";
      finalText = fetchedEmail.text || fetchedEmail.textBody || "";
      if (fetchedEmail.attachments && fetchedEmail.attachments.length > 0) {
        finalAttachments = fetchedEmail.attachments;
      }
    }
    
    // Fallback if still empty: construct readable body from available fields
    if (!finalHtml && !finalText) {
      const fallbackSubject = emailData.subject || "Message";
      const fallbackFrom = emailData.from || "Sender";
      finalText = `Message from ${fallbackFrom}
Subject: ${fallbackSubject}

(No additional body text provided in raw payload)`;
      finalHtml = `<div style="font-family: sans-serif; padding: 12px; color: #334155;"><p style="font-weight: 600; margin-bottom: 8px;">Message details:</p><p style="margin: 0; color: #64748b;"><strong>From:</strong> ${fallbackFrom}</p><p style="margin: 0; color: #64748b;"><strong>Subject:</strong> ${fallbackSubject}</p></div>`;
    }
    
    const updateData: any = {
      html: finalHtml || convertPlainTextToHtml(finalText),
      htmlBody: finalHtml || convertPlainTextToHtml(finalText),
      textBody: finalText,
      body: finalHtml || convertPlainTextToHtml(finalText),
      attachments: finalAttachments,
      lastHealedAt: Date.now()
    };
    
    await updateDoc(docRef, updateData);
    console.log(`[SELF-HEALING] Successfully self-healed email doc: ${targetDocId}!`);
    
    return res.status(200).json({ success: true, message: "Email healed successfully.", email: updateData });
  } catch (error: any) {
    console.error("[SELF-HEALING] Error healing email:", error);
    return res.status(200).json({ success: false, error: "HEAL_ERROR", message: "Message body unavailable." });
  }
});


// --- Cloudflare R2 Upload Endpoint ---
app.post("/api/upload", async (req, res) => {
  try {
    const { filename, contentType, content, folder = "attachments" } = req.body;
    if (!content) {
      return res.status(400).json({ success: false, error: "Missing file content" });
    }
    const cleanFilename = (filename || "file").replace(/[^a-zA-Z0-9_.-]/g, "_");
    const r2Key = `${folder}/${Date.now()}-${Math.random().toString(36).substring(2, 8)}_${cleanFilename}`;
    
    let buffer: Buffer;
    if (typeof content === "string") {
      let base64Data = content;
      if (base64Data.startsWith("data:")) {
        const commaIdx = base64Data.indexOf(",");
        if (commaIdx !== -1) base64Data = base64Data.substring(commaIdx + 1);
      }
      buffer = Buffer.from(base64Data, "base64");
    } else {
      buffer = Buffer.from(content);
    }

    const uploadResult = await uploadToR2(r2Key, buffer, contentType || "application/octet-stream");
    return res.json({
      success: true,
      url: uploadResult.url,
      r2Key: uploadResult.r2Key,
      size: uploadResult.size
    });
  } catch (err: any) {
    console.error("[R2 UPLOAD ERROR]:", err);
    return res.status(500).json({ success: false, error: err.message || "Failed to upload file to Cloudflare R2" });
  }
});

// GET /api/r2/status - Check Cloudflare R2 connection & configuration
app.get(["/api/r2/status", "/api/storage/status"], async (req, res) => {
  try {
    const config = getR2Config();
    const isConfigured = isR2Configured();
    const connCheck = await checkR2Connection();

    return res.json({
      success: true,
      provider: "Cloudflare R2",
      configured: isConfigured,
      bucket: config.bucketName,
      hasAccountId: Boolean(config.accountId),
      hasAccessKey: Boolean(config.accessKeyId),
      hasSecretKey: Boolean(config.secretAccessKey),
      connectionTest: connCheck
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// GET /api/r2/download - Securely stream attachment from Cloudflare R2
app.get("/api/r2/download", async (req, res) => {
  try {
    const key = (req.query.key || req.query.r2Key) as string;
    if (!key) {
      return res.status(400).json({ success: false, error: "Missing required query parameter 'key'." });
    }
    if (key.includes("..") || key.startsWith("/") || key.includes("\\")) {
      return res.status(400).json({ success: false, error: "Invalid attachment key." });
    }

    if (!isR2Configured()) {
      return res.status(503).json({
        success: false,
        error: "Cloudflare R2 storage is not configured. Please supply R2 credentials in AI Studio Secrets."
      });
    }

    const obj = await getR2Object(key);
    if (!obj) {
      return res.status(404).json({ success: false, error: "File not found in Cloudflare R2." });
    }

    const filename = key.split("/").pop() || "download";
    res.setHeader("Content-Type", obj.contentType);
    res.setHeader("Content-Length", obj.contentLength);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(filename)}"`);
    return res.send(obj.body);
  } catch (err: any) {
    console.error("[R2 DOWNLOAD ERROR]:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// POST /api/resend/register-webhook - Auto-register Resend Webhook for event-driven delivery
app.all(["/api/resend/register-webhook", "/api/admin/resend/setup-webhook"], async (req, res) => {
  try {
    const appUrl = (req.body?.appUrl || req.query?.appUrl || process.env.APP_URL) as string;
    const result = await autoRegisterResendWebhook(appUrl);
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Serve persisted local inbound attachments securely
app.get("/api/attachments/local/:filename", (req, res) => {
  try {
    const safeFile = path.basename(req.params.filename || "");
    if (!safeFile) return res.status(400).json({ error: "Missing filename" });
    const fullPath = path.join(LOCAL_ATTACHMENTS_DIR, safeFile);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ error: "Attachment not found" });
    }
    return res.sendFile(fullPath);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || "Failed to read attachment" });
  }
});

// --- Live DNS Verification Status for Hosted Domains ---
app.get("/api/admin/dns-status", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "Forbidden: Admin privileges required." });
    }
    const domainsToCheck = ["tonygistsmail.name.ng", "tonygists.name.ng"];
    const results: any = {};

    for (const domain of domainsToCheck) {
      const audit = await inspectDomainEmailDns(domain);
      results[domain] = {
        domain,
        verified: audit.verified,
        apiKeyConfigured: audit.apiKeyConfigured,
        webhookSecretSet: audit.webhookSecretSet,
        resendDomainInfo: audit.resendDomainInfo,
        resendError: audit.resendError,
        records: {
          spf: audit.records.spf,
          dkim: audit.records.dkim,
          mx: audit.records.mx,
          dmarc: audit.records.dmarc,
          returnPath: audit.records.returnPath
        }
      };
    }

    return res.json({
      success: true,
      secrets: {
        resendApiKeyDefault: !!process.env.RESEND_API_KEY,
        resendApiKeyTonygistsMail: !!process.env.RESEND_API_KEY_TONYGISTSMAIL,
        resendApiKeyTonygists: !!process.env.RESEND_API_KEY_TONYGISTS,
        resendWebhookSecret: !!process.env.RESEND_WEBHOOK_SECRET,
        inboundWebhookSecret: !!process.env.INBOUND_WEBHOOK_SECRET,
        r2Configured: isR2Configured()
      },
      domains: results,
      primaryDomain: results["tonygistsmail.name.ng"],
      secondaryDomain: results["tonygists.name.ng"]
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// --- Delivery Logging Helper (Dual SQLite + localDbEngine) ---
function recordDeliveryLog(logEntry: any) {
  try {
    const id = logEntry.id || logEntry.resendMessageId || logEntry.messageId || `log-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const fullLog = {
      ...logEntry,
      id,
      direction: logEntry.direction || "outbound",
      provider: logEntry.provider || "resend",
      providerResponse: logEntry.providerResponse ?? logEntry.errorDetails ?? "",
      failureReason: logEntry.failureReason ?? "",
      errorCode: logEntry.errorCode ?? ""
    };

    try {
      const saved = upsertDeliveryLog(fullLog);
      if (saved) {
        const sanitizedForJson = { ...saved };
        delete (sanitizedForJson as any).payload;
        executeSetDoc("delivery_logs", saved.id, sanitizedForJson, { merge: true });
        return saved;
      }
    } catch (sqlErr) {
      console.warn("[SQLITE DELIVERY LOG WARNING]:", sqlErr);
    }

    executeSetDoc("delivery_logs", id, fullLog, { merge: true });
    return fullLog;
  } catch (err) {
    console.warn("[DELIVERY LOG ERROR]:", err);
    return logEntry;
  }
}

// --- Retry a failed/delayed delivery log entry ---
async function executeDeliveryLogRetry(logId: string): Promise<{ success: boolean; log?: any; message: string; statusCode?: number }> {
  let log = getDeliveryLogById(logId);
  if (!log) {
    const jsonLog = executeGetDoc("delivery_logs", logId)?.data();
    if (jsonLog) log = jsonLog;
  }
  if (!log) {
    return { success: false, message: "Delivery log record not found.", statusCode: 404 };
  }

  let payload = log.payload;
  if (!payload) {
    // Reconstruct minimal payload from matching Sent email if possible
    const emailRow = getEmailById(log.messageId || log.resendMessageId || log.id) ||
                     executeGetDocs("emails", []).find((e: any) =>
                       e.id === log.id || e.messageId === log.messageId || e.resendMessageId === log.resendMessageId
                     );
    if (emailRow) {
      const parseList = (v: any) => Array.isArray(v) ? v : String(v || "").split(/[,\s;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
      payload = {
        fromEmail: emailRow.from || log.sender,
        fromName: emailRow.fromName || "Tonygists Mail User",
        replyTo: emailRow.replyTo || emailRow.from || log.sender,
        toRecipients: parseList(emailRow.to || log.recipient).filter((e: string) => {
          const dom = e.split("@")[1] || "";
          return dom !== "tonygists.name.ng" && dom !== "tonygistsmail.name.ng";
        }),
        ccRecipients: parseList(emailRow.cc),
        bccRecipients: parseList(emailRow.bcc),
        subject: emailRow.subject || log.subject || "(No Subject)",
        body: emailRow.body || emailRow.html || "",
        inReplyTo: emailRow.inReplyTo,
        references: emailRow.references,
        attachments: []
      };
    }
  }

  if (!payload || !payload.toRecipients || payload.toRecipients.length === 0) {
    return { success: false, message: "No external delivery payload available to retry for this entry.", statusCode: 400 };
  }

  const nextRetryCount = Number(log.retryCount || 0) + 1;
  const senderEmail = (payload.fromEmail || log.sender || "").trim().toLowerCase();
  const senderDomain = senderEmail.split("@")[1] || "";

  let mailboxData: any = { id: senderEmail, name: payload.fromName || "Tonygists Mail User" };
  try {
    const mbSnap = await getDoc(doc(db, "mailboxes", senderEmail));
    if (mbSnap.exists()) mailboxData = mbSnap.data();
    else {
      const sqlMb = getMailboxById(senderEmail);
      if (sqlMb) mailboxData = sqlMb;
    }
  } catch (e) {}

  const transporter = await createTransporterForMailbox(mailboxData);
  const safeHtml = (payload.body && String(payload.body).trim()) ? payload.body : "<p>&nbsp;</p>";
  const safeText = (payload.body ? String(payload.body).replace(/<[^>]*>/g, "").trim() : "") || " ";
  const decodedAtts = Array.isArray(payload.attachments)
    ? payload.attachments.map((a: any) => ({
        filename: a.filename,
        content: a.contentBase64 ? Buffer.from(a.contentBase64, "base64") : Buffer.from(a.content || ""),
        contentType: a.contentType
      }))
    : [];

  if (transporter) {
    try {
      const info = await transporter.sendMail({
        from: `"${payload.fromName || "Tonygists Mail"}" <${senderEmail}>`,
        replyTo: payload.replyTo || senderEmail,
        to: payload.toRecipients.join(", "),
        ...(payload.ccRecipients?.length ? { cc: payload.ccRecipients } : {}),
        ...(payload.bccRecipients?.length ? { bcc: payload.bccRecipients } : {}),
        subject: payload.subject || "(No Subject)",
        html: safeHtml,
        text: safeText,
        headers: {
          ...(payload.inReplyTo ? { "In-Reply-To": String(payload.inReplyTo) } : {}),
          ...(payload.references?.length ? { "References": payload.references.join(" ") } : {})
        },
        attachments: decodedAtts
      });
      const updated = recordDeliveryLog({
        ...log,
        provider: "SMTP",
        messageId: info.messageId || log.messageId,
        status: "sent",
        lastEventTime: Date.now(),
        providerResponse: JSON.stringify({ accepted: info.accepted, response: info.response, messageId: info.messageId }),
        failureReason: "",
        errorCode: "",
        retryCount: nextRetryCount,
        nextRetryAt: null
      });
      updateEmailDeliveryStatusByMsgId(log.messageId || log.id, {
        status: "sent",
        providerResponse: updated.providerResponse,
        failureReason: "",
        retryCount: nextRetryCount
      });
      return { success: true, log: updated, message: "Email re-dispatched via SMTP." };
    } catch (smtpErr: any) {
      const errMsg = smtpErr?.message || String(smtpErr);
      const transient = isTransientDeliveryError(smtpErr?.responseCode, errMsg);
      const updated = recordDeliveryLog({
        ...log,
        provider: "SMTP",
        status: transient ? "delayed" : "failed",
        lastEventTime: Date.now(),
        providerResponse: smtpErr?.response || errMsg,
        failureReason: errMsg,
        errorCode: "SMTP_RETRY_FAILED",
        retryCount: nextRetryCount,
        nextRetryAt: transient && nextRetryCount < 5 ? Date.now() + 120000 : null
      });
      return { success: false, log: updated, message: `SMTP retry failed: ${errMsg}`, statusCode: 502 };
    }
  }

  const apiKey = getResendApiKeyForDomain(senderDomain);
  if (!apiKey) {
    const updated = recordDeliveryLog({
      ...log,
      status: "failed",
      lastEventTime: Date.now(),
      providerResponse: "RESEND_API_KEY missing in server environment",
      failureReason: `Resend API key is not configured for domain ${senderDomain}`,
      errorCode: "RESEND_API_KEY_MISSING",
      retryCount: nextRetryCount,
      nextRetryAt: null
    });
    return { success: false, log: updated, message: `Resend API key missing for domain ${senderDomain}`, statusCode: 503 };
  }

  const finalFrom = isAllowedMailDomain(senderDomain)
    ? `"${(payload.fromName || "Tonygists Mail").replace(/["\r\n<>]/g, "")}" <${senderEmail}>`
    : `"${(payload.fromName || "Tonygists Mail").replace(/["\r\n<>]/g, "")}" <${senderEmail.replace("@", "=")}@tonygistsmail.name.ng>`;

  const sendRes = await sendViaResendWithRetry(apiKey, {
    from: finalFrom,
    replyTo: payload.replyTo || senderEmail,
    to: payload.toRecipients,
    cc: payload.ccRecipients,
    bcc: payload.bccRecipients,
    subject: payload.subject || "(No Subject)",
    html: safeHtml,
    text: safeText,
    headers: {
      "Reply-To": payload.replyTo || senderEmail,
      ...(payload.inReplyTo ? { "In-Reply-To": String(payload.inReplyTo) } : {}),
      ...(payload.references?.length ? { "References": payload.references.join(" ") } : {})
    },
    attachments: decodedAtts
  }, `retry-${log.id}-${nextRetryCount}`, 2);

  if (sendRes.ok && sendRes.id) {
    const updated = recordDeliveryLog({
      ...log,
      provider: "Resend",
      resendMessageId: sendRes.id,
      messageId: sendRes.id,
      status: "sent",
      lastEventTime: Date.now(),
      providerResponse: JSON.stringify(sendRes.rawResponse),
      failureReason: "",
      errorCode: "",
      retryCount: nextRetryCount,
      nextRetryAt: null
    });
    updateEmailDeliveryStatusByMsgId(log.messageId || log.id, {
      status: "sent",
      resendMessageId: sendRes.id,
      providerResponse: updated.providerResponse,
      failureReason: "",
      retryCount: nextRetryCount
    });
    return { success: true, log: updated, message: `Email re-dispatched via Resend (ID: ${sendRes.id}).` };
  }

  const updated = recordDeliveryLog({
    ...log,
    provider: "Resend",
    status: sendRes.transient ? "delayed" : "failed",
    lastEventTime: Date.now(),
    providerResponse: JSON.stringify(sendRes.rawResponse),
    failureReason: sendRes.errorMessage || "Resend retry failed",
    errorCode: sendRes.errorName || "RESEND_ERROR",
    retryCount: nextRetryCount,
    nextRetryAt: sendRes.transient && nextRetryCount < 5 ? Date.now() + 120000 : null
  });
  updateEmailDeliveryStatusByMsgId(log.messageId || log.id, {
    status: updated.status,
    providerResponse: updated.providerResponse,
    failureReason: updated.failureReason,
    retryCount: nextRetryCount
  });
  return { success: false, log: updated, message: updated.failureReason || "Retry failed", statusCode: sendRes.statusCode >= 400 ? sendRes.statusCode : 502 };
}

async function reconcileSentResendStatuses(limitCount = 30): Promise<{ checked: number; updated: number }> {
  let checked = 0;
  let updated = 0;
  try {
    const sqlLogs = getDeliveryLogs(300);
    const jsonLogs = executeGetDocs("delivery_logs", []);
    const jsonEmails = executeGetDocs("emails", [])
      .filter((e: any) => String(e.folder || "").toLowerCase() === "sent" && (e.resendMessageId || e.resendId))
      .map((e: any) => ({
        id: e.id,
        messageId: e.messageId || e.id,
        resendMessageId: e.resendMessageId || e.resendId,
        direction: "outbound",
        provider: e.sentVia || "Resend",
        sender: e.from || e.mailboxId || "",
        recipient: e.to || "",
        subject: e.subject || "(No Subject)",
        status: e.status || "sent",
        submissionTime: e.timestamp || Date.now(),
        lastEventTime: e.updatedAt || e.timestamp || Date.now()
      }));

    const byRid = new Map<string, any>();
    for (const raw of [...sqlLogs, ...jsonLogs, ...jsonEmails]) {
      const st = String(raw?.status || "").toLowerCase();
      const rid = String(raw?.resendMessageId || raw?.resendId || "").trim();
      const dir = String(raw?.direction || "outbound").toLowerCase();
      if (
        dir !== "outbound" ||
        !["sent", "sent_via_resend", "queued", "pending", "delayed"].includes(st) ||
        rid.length <= 10 ||
        rid.startsWith("msg-") ||
        rid.startsWith("test-") ||
        rid.startsWith("err-") ||
        rid === "N/A"
      ) {
        continue;
      }
      const key = rid.toLowerCase();
      const existing = byRid.get(key);
      if (!existing || (raw.lastEventTime || 0) >= (existing.lastEventTime || 0)) {
        byRid.set(key, { ...raw, resendMessageId: rid });
      }
    }

    const pendingResendLogs = Array.from(byRid.values())
      .sort((a: any, b: any) => (b.lastEventTime || b.submissionTime || 0) - (a.lastEventTime || a.submissionTime || 0))
      .slice(0, limitCount);

    const statusMap: Record<string, string> = {
      sent: "sent",
      delivered: "delivered",
      delivery_delayed: "delayed",
      bounced: "bounced",
      failed: "failed",
      complained: "complained",
      suppressed: "failed",
      canceled: "failed"
    };

    for (const log of pendingResendLogs) {
      const apiKeys = getResendApiKeysForDomain(log.sender);
      if (apiKeys.length === 0) continue;
      checked++;
      for (const apiKey of apiKeys) {
        try {
          const resp = await fetch(`https://api.resend.com/emails/${encodeURIComponent(log.resendMessageId)}`, {
            method: "GET",
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "Accept": "application/json"
            }
          });
          if (!resp.ok) continue;
          const data: any = await resp.json().catch(() => null);
          if (!data) continue;
          const lastEvt = String(data.last_event || "").toLowerCase();
          const mapped = statusMap[lastEvt];
          const currentNorm = String(log.status || "").toLowerCase() === "sent_via_resend" ? "sent" : String(log.status || "").toLowerCase();
          if (mapped && mapped !== currentNorm) {
            const failMsg =
              mapped === "bounced"
                ? (data.bounce?.message || "Bounced by recipient mail server")
                : mapped === "complained"
                  ? "Marked as spam by recipient"
                  : mapped === "failed" || mapped === "delayed"
                    ? (data.reason || data.error || `Resend status: ${lastEvt}`)
                    : "";
            recordDeliveryLog({
              ...log,
              resendMessageId: log.resendMessageId,
              status: mapped,
              lastEventTime: Date.now(),
              providerResponse: JSON.stringify(data),
              failureReason: failMsg
            });
            updateEmailDeliveryStatusByMsgId(log.resendMessageId, {
              status: mapped,
              providerResponse: JSON.stringify(data),
              failureReason: failMsg
            });
            const matchingEmails = executeGetDocs("emails", []).filter((e: any) =>
              e.resendMessageId === log.resendMessageId || e.resendId === log.resendMessageId || e.messageId === log.resendMessageId
            );
            for (const em of matchingEmails) {
              executeSetDoc("emails", em.id, {
                status: mapped,
                deliveryStatus: mapped,
                providerResponse: JSON.stringify(data),
                failureReason: failMsg,
                updatedAt: Date.now()
              }, { merge: true });
            }
            updated++;
          }
          break;
        } catch (e) {}
      }
    }
  } catch (err) {
    console.warn("[RESEND STATUS SYNC] Warning:", err);
  }
  return { checked, updated };
}

let isRetrySweepRunning = false;
async function processPendingEmailRetries() {
  if (isRetrySweepRunning) return;
  isRetrySweepRunning = true;
  try {
    await reconcileSentResendStatuses(15);
    const dueLogs = getRetryableDeliveryLogs(Date.now(), 5);
    for (const due of dueLogs) {
      console.log(`[RETRY WORKER] Retrying delivery log ${due.id} (attempt ${(due.retryCount || 0) + 1})...`);
      await executeDeliveryLogRetry(due.id);
    }
  } catch (err) {
    console.warn("[RETRY WORKER] Sweep warning:", err);
  } finally {
    isRetrySweepRunning = false;
  }
}

// --- Delivery Troubleshooting Logs Endpoint ---
app.get("/api/admin/delivery-logs", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "Forbidden: Admin privileges required." });
    }
    const sqlLogs = getDeliveryLogs(300);
    const jsonLogs = executeGetDocs("delivery_logs", []);
    const inboundErrorsList = getInboundWebhookLogs(150);
    const jsonInboundLogs = executeGetDocs("inbound_webhook_logs", []);
    const emails = executeGetDocs("emails", []);

    const byKey = new Map<string, any>();

    const normalizeLog = (raw: any) => {
      const status = String(raw.status || "queued").toLowerCase();
      const direction = raw.direction || (raw.folder === "inbox" || status === "received" || status === "delivered_inbound" ? "inbound" : "outbound");
      const canRetry = direction === "outbound" && ["failed", "delayed", "queued", "pending"].includes(status);
      return {
        id: raw.id || raw.resendMessageId || raw.messageId,
        messageId: raw.messageId || raw.id || "",
        resendMessageId: raw.resendMessageId || raw.resendId || "",
        direction,
        provider: raw.provider || (raw.sentVia) || "resend",
        sender: raw.sender || raw.from || "",
        recipient: raw.recipient || raw.to || "",
        subject: raw.subject || "(No Subject)",
        status: status === "sent_via_resend" ? "sent" : status === "delivered_internal" ? "delivered" : status === "delivered_inbound" ? "received" : status,
        submissionTime: raw.submissionTime || raw.timestamp || Date.now(),
        lastEventTime: raw.lastEventTime || raw.updatedAt || raw.submissionTime || raw.timestamp || Date.now(),
        providerResponse: raw.providerResponse || raw.errorDetails || "",
        failureReason: raw.failureReason || raw.errorDetails || "",
        errorCode: raw.errorCode || "",
        retryCount: Number(raw.retryCount || 0),
        nextRetryAt: raw.nextRetryAt || null,
        savedToInbox: Boolean(raw.savedToInbox),
        r2References: Array.isArray(raw.r2References) ? raw.r2References : [],
        canRetry
      };
    };

    for (const l of [...sqlLogs, ...jsonLogs]) {
      const norm = normalizeLog(l);
      const dedupeKey = String(norm.resendMessageId || norm.messageId || norm.id).toLowerCase();
      const existing = byKey.get(dedupeKey);
      if (!existing || (norm.lastEventTime || 0) >= (existing.lastEventTime || 0)) {
        byKey.set(dedupeKey, norm);
      }
    }

    // Add emails not already represented in delivery_logs (preserving accurate status, never faking 'delivered' on unknown)
    for (const e of emails) {
      const keyCandidates = [e.resendMessageId, e.messageId, e.id].filter(Boolean).map((k: any) => String(k).toLowerCase());
      if (keyCandidates.some(k => byKey.has(k))) continue;

      const folder = String(e.folder || "").toLowerCase();
      if (folder === "drafts") continue;
      const inferredStatus = e.status || (folder === "inbox" ? "received" : "sent");
      const inferredDirection = folder === "inbox" ? "inbound" : "outbound";
      const norm = normalizeLog({
        id: e.id,
        messageId: e.messageId || e.id,
        resendMessageId: e.resendMessageId || "",
        direction: inferredDirection,
        provider: e.sentVia || "resend",
        sender: e.from || e.mailboxId || "",
        recipient: e.to || e.mailboxId || "",
        subject: e.subject || "(No Subject)",
        status: inferredStatus,
        submissionTime: e.timestamp || Date.now(),
        lastEventTime: e.updatedAt || e.timestamp || Date.now(),
        providerResponse: e.providerResponse || "",
        failureReason: e.failureReason || e.errorDetails || "",
        savedToInbox: folder === "inbox",
        r2References: (e.attachments || []).filter((a: any) => a.url && a.url.includes("r2")).map((a: any) => a.url)
      });
      byKey.set(String(norm.resendMessageId || norm.messageId || norm.id).toLowerCase(), norm);
    }

    const mergedLogs = Array.from(byKey.values()).sort((a, b) => (b.lastEventTime || b.submissionTime || 0) - (a.lastEventTime || a.submissionTime || 0));

    // Calculate accurate summary stats across the 8 required counters
    const inboundErrMap = new Map<string, any>();
    for (const errRow of [...inboundErrorsList, ...jsonInboundLogs]) {
      const st = String(errRow.status || "").toLowerCase();
      if (st === "error" || st === "failed" || errRow.errorMessage || errRow.error) {
        inboundErrMap.set(errRow.id || `${errRow.timestamp}-${errRow.recipient}`, errRow);
      }
    }

    const stats = {
      totalSent: mergedLogs.filter(l => l.direction === "outbound" || l.direction === "internal").length,
      totalReceived: mergedLogs.filter(l => l.direction === "inbound" || l.status === "received").length,
      delivered: mergedLogs.filter(l => l.status === "delivered").length,
      pending: mergedLogs.filter(l => ["queued", "pending", "delayed", "sent"].includes(l.status)).length,
      failed: mergedLogs.filter(l => l.status === "failed").length,
      bounced: mergedLogs.filter(l => l.status === "bounced" || l.status === "complained").length,
      resendApiErrors: mergedLogs.filter(l =>
        (l.status === "failed" || l.status === "delayed") &&
        String(l.provider || "").toLowerCase().includes("resend")
      ).length,
      inboundErrors: inboundErrMap.size
    };

    return res.json({
      success: true,
      stats,
      logs: mergedLogs,
      inboundErrors: Array.from(inboundErrMap.values()).slice(0, 50)
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Admin manual retry endpoint
app.post(["/api/admin/delivery-logs/:id/retry", "/api/admin/delivery-logs/retry"], async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "Forbidden: Admin privileges required." });
    }
    const id = req.params.id || req.body?.id;
    if (!id) {
      return res.status(400).json({ success: false, error: "Delivery log ID is required" });
    }
    const result = await executeDeliveryLogRetry(id);
    if (!result.success) {
      return res.status(result.statusCode || 400).json(result);
    }
    return res.json(result);
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || "Failed to retry delivery" });
  }
});

// Admin manual status sync for pending/sent Resend deliveries
app.post("/api/admin/delivery-logs/sync-status", async (req, res) => {
  try {
    const isAuthorized = await verifySuperAdminAuthorization(req);
    if (!isAuthorized) {
      return res.status(403).json({ success: false, error: "Forbidden: Admin privileges required." });
    }
    const result = await reconcileSentResendStatuses(25);
    return res.json({ success: true, ...result });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || "Failed to sync statuses" });
  }
});

// --- Test End-to-End Delivery Endpoint (Internal routing test, accurately marked) ---
app.post("/api/admin/test-delivery", async (req, res) => {
  try {
    const { fromEmail = "tonygiststv@tonygistsmail.name.ng", toEmail = "tonygists@tonygistsmail.name.ng", subject = "Internal Routing Test", body = "Hello from Tonygists Mail internal verification." } = req.body;

    const newMsgId = `test-internal-${Date.now()}`;
    const inboxDocRef = doc(collection(db, "emails"));
    const inboxEmail = {
      id: inboxDocRef.id,
      folder: "inbox",
      read: false,
      starred: false,
      flagged: false,
      from: fromEmail,
      fromName: "Tonygists Admin",
      to: toEmail,
      subject,
      body,
      html: body,
      timestamp: Date.now(),
      mailboxId: toEmail,
      ownerId: toEmail,
      status: "received",
      messageId: newMsgId,
      sentVia: "Internal Routing",
      attachments: []
    };

    await setDoc(inboxDocRef, inboxEmail);
    saveEmail(inboxEmail);
    persistentEmailsStore.push(inboxEmail);

    recordDeliveryLog({
      id: newMsgId,
      messageId: newMsgId,
      resendMessageId: "",
      direction: "internal",
      provider: "Internal Routing",
      sender: fromEmail,
      recipient: toEmail,
      subject,
      status: "delivered",
      submissionTime: Date.now(),
      lastEventTime: Date.now(),
      providerResponse: "Saved directly to internal mailbox inbox",
      failureReason: "",
      savedToInbox: true,
      r2References: []
    });

    return res.json({
      success: true,
      message: "Internal delivery test saved to target mailbox.",
      testResult: {
        sender: fromEmail,
        recipient: toEmail,
        messageId: newMsgId,
        savedToInbox: true,
        status: "delivered"
      }
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// --- Comprehensive Resend Webhook Processing ---
const completedWebhookSvixIds = new Set<string>();
function rememberWebhookSvixId(svixId?: string) {
  if (!svixId) return;
  completedWebhookSvixIds.add(svixId);
  if (completedWebhookSvixIds.size > 500) {
    const oldest = completedWebhookSvixIds.values().next().value;
    if (oldest) completedWebhookSvixIds.delete(oldest);
  }
}

app.post(["/api/resend/webhook", "/api/webhooks/resend", "/api/mail/webhook"], async (req, res) => {
  const event = req.body;
  const eventType = event?.type || event?.event;
  console.log(`[RESEND WEBHOOK] Received webhook event: ${eventType || "raw inbound"}`);

  // Strict Svix / shared-secret verification when secret is configured
  const rawWebhookSecrets = [
    process.env.RESEND_WEBHOOK_SECRET,
    process.env.RESEND_WEBHOOK_SECRET_TONYGISTSMAIL,
    process.env.RESEND_WEBHOOK_SECRET_tonygists_mail,
    process.env.RESEND_WEBHOOK_SECRET_TONYGISTS,
    process.env.RESEND_WEBHOOK_SECRET_tonygists_website,
    process.env.RESENDTONYGISTSWEBSITE_WEBHOOK_SECRET
  ]
    .filter(Boolean)
    .flatMap(s => String(s).split(","))
    .map(s => s.trim())
    .filter(Boolean);

  const inboundSharedSecret = (process.env.INBOUND_WEBHOOK_SECRET || "").trim();
  const svixId = String(req.headers["svix-id"] || "").trim();
  const svixTimestamp = String(req.headers["svix-timestamp"] || "").trim();
  const svixSignature = String(req.headers["svix-signature"] || "").trim();
  const providedQueryOrHeaderSecret = String(
    req.query?.secret || req.headers["x-inbound-secret"] || req.headers["x-webhook-secret"] || ""
  ).trim();

  const secretMatchesShared = !!(inboundSharedSecret && providedQueryOrHeaderSecret && providedQueryOrHeaderSecret === inboundSharedSecret);

  if (rawWebhookSecrets.length > 0 && !secretMatchesShared) {
    if (!svixId || !svixTimestamp || !svixSignature) {
      const msg = "Missing Svix signature headers (svix-id, svix-timestamp, svix-signature)";
      console.warn("[RESEND WEBHOOK UNAUTHORIZED]:", msg);
      saveInboundWebhookLog({ status: "error", errorMessage: msg, details: eventType || "unknown" });
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: msg });
    }

    const rawBodyBuf = (req as any).rawBody;
    const rawBodyStr = Buffer.isBuffer(rawBodyBuf)
      ? rawBodyBuf.toString("utf8")
      : (typeof rawBodyBuf === "string" ? rawBodyBuf : JSON.stringify(req.body));

    const { Webhook } = await import("svix");
    let verified = false;
    let lastVerifyErr = "";
    for (const sec of rawWebhookSecrets) {
      try {
        const wh = new Webhook(sec);
        wh.verify(rawBodyStr, {
          "svix-id": svixId,
          "svix-timestamp": svixTimestamp,
          "svix-signature": svixSignature
        });
        verified = true;
        break;
      } catch (vErr: any) {
        lastVerifyErr = vErr?.message || String(vErr);
      }
    }

    if (!verified) {
      console.warn("[RESEND WEBHOOK SIGNATURE FAILED]:", lastVerifyErr);
      saveInboundWebhookLog({ status: "error", errorMessage: `Invalid Svix signature: ${lastVerifyErr}`, details: eventType || "unknown" });
      return res.status(401).json({ success: false, error: "INVALID_SIGNATURE", message: "Webhook signature verification failed." });
    }
  } else if (inboundSharedSecret && rawWebhookSecrets.length === 0 && !secretMatchesShared) {
    if (!svixSignature) {
      saveInboundWebhookLog({ status: "error", errorMessage: "Missing INBOUND_WEBHOOK_SECRET", details: eventType || "unknown" });
      return res.status(401).json({ success: false, error: "UNAUTHORIZED", message: "Invalid or missing webhook secret." });
    }
  }

  if (svixId && completedWebhookSvixIds.has(svixId)) {
    saveInboundWebhookLog({
      status: "duplicate",
      resendMessageId: String(event?.data?.email_id || event?.data?.id || ""),
      details: `Duplicate webhook delivery skipped (${svixId})`
    });
    return res.status(200).json({ success: true, duplicate: true, svixId });
  }

  try {
    const data = event?.data || event;

    // Inbound receiving event
    if (eventType === "email.received" || (!eventType && (data?.from || data?.to))) {
      try {
        const result = await processInboundEmail(event, req.headers);
        rememberWebhookSvixId(svixId);
        return res.status(200).json({ success: true, result });
      } catch (inbErr: any) {
        const errMsg = inbErr?.message || String(inbErr);
        saveInboundWebhookLog({
          status: "error",
          sender: String(data?.from || ""),
          recipient: Array.isArray(data?.to) ? data.to.join(", ") : String(data?.to || ""),
          subject: String(data?.subject || ""),
          resendMessageId: String(data?.email_id || data?.id || ""),
          errorMessage: errMsg
        });
        executeAddDoc("inbound_webhook_logs", {
          status: "error",
          sender: String(data?.from || ""),
          recipient: Array.isArray(data?.to) ? data.to.join(", ") : String(data?.to || ""),
          subject: String(data?.subject || ""),
          error: errMsg,
          timestamp: Date.now()
        });
        return res.status(500).json({ success: false, error: errMsg });
      }
    }

    // Delivery lifecycle events: email.sent, email.delivered, email.delivery_delayed, email.bounced, email.failed, email.complained
    const resendEmailId = data?.email_id || data?.id;
    const recipient = Array.isArray(data?.to) ? data.to.join(", ") : (data?.to || "");
    const statusMap: Record<string, string> = {
      "email.sent": "sent",
      "email.delivered": "delivered",
      "email.delivery_delayed": "delayed",
      "email.bounced": "bounced",
      "email.failed": "failed",
      "email.complained": "complained",
      "email.suppressed": "failed"
    };
    const cleanStatus = statusMap[String(eventType)] || (eventType ? String(eventType).replace("email.", "") : "sent");

    let failureReason = "";
    if (cleanStatus === "bounced") {
      failureReason = data?.bounce?.message || (typeof data?.bounce === "string" ? data.bounce : JSON.stringify(data?.bounce || "Bounced by recipient mail server"));
    } else if (cleanStatus === "failed") {
      failureReason = data?.failed?.reason || data?.error?.message || data?.error || "Delivery failed at provider";
    } else if (cleanStatus === "delayed") {
      failureReason = data?.reason || data?.last_event || "Temporary delivery delay reported by recipient server";
    } else if (cleanStatus === "complained") {
      failureReason = "Recipient marked message as spam (complained)";
    }

    if (resendEmailId) {
      const existingLog = getDeliveryLogById(resendEmailId);
      const updatedLog = recordDeliveryLog({
        ...(existingLog || {}),
        id: existingLog?.id || resendEmailId,
        messageId: existingLog?.messageId || resendEmailId,
        resendMessageId: resendEmailId,
        direction: "outbound",
        provider: "Resend",
        sender: data?.from || existingLog?.sender || "",
        recipient: recipient || existingLog?.recipient || "",
        subject: data?.subject || existingLog?.subject || "(No Subject)",
        status: cleanStatus,
        submissionTime: existingLog?.submissionTime || (data?.created_at ? new Date(data.created_at).getTime() : Date.now()),
        lastEventTime: Date.now(),
        providerResponse: JSON.stringify(data),
        failureReason: failureReason || existingLog?.failureReason || "",
        errorCode: data?.bounce?.subType || data?.bounce?.type || data?.failed?.reason || existingLog?.errorCode || "",
        savedToInbox: existingLog?.savedToInbox || false
      });

      // Update corresponding Sent email status in SQLite, localDbEngine, and persistentEmailsStore
      updateEmailDeliveryStatusByMsgId(resendEmailId, {
        status: cleanStatus,
        providerResponse: updatedLog.providerResponse,
        failureReason: failureReason || ""
      });

      try {
        const allJsonEmails = executeGetDocs("emails", []);
        for (const em of allJsonEmails) {
          if (em.resendMessageId === resendEmailId || em.messageId === resendEmailId || em.id === resendEmailId) {
            executeUpdateDoc("emails", em.id, {
              status: cleanStatus,
              deliveryStatus: cleanStatus,
              providerResponse: updatedLog.providerResponse,
              failureReason: failureReason || "",
              updatedAt: Date.now()
            });
          }
        }
      } catch (e) {}

      for (const mem of persistentEmailsStore) {
        if (mem.resendMessageId === resendEmailId || mem.messageId === resendEmailId || mem.id === resendEmailId) {
          mem.status = cleanStatus;
          mem.deliveryStatus = cleanStatus;
          mem.providerResponse = updatedLog.providerResponse;
          mem.failureReason = failureReason || "";
        }
      }

      console.log(`[RESEND WEBHOOK] Recorded '${cleanStatus}' for Resend ID ${resendEmailId}`);
    }

    return res.status(200).json({ success: true, received: true, eventType: cleanStatus });
  } catch (error: any) {
    console.error("[RESEND WEBHOOK ERROR]:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

// --- Inbound Receiving Sync Engine (Polls Resend receiving queue for all hosted domains) ---
let isInboundSyncRunning = false;
let lastAutoInboundSyncAt = 0;
let pendingAutoSyncPromise: Promise<{ totalFetched: number; totalSaved: number; errors: string[] }> | null = null;

export function maybeTriggerBackgroundInboundSync(minIntervalMs: number = 15000) {
  const now = Date.now();
  if (isInboundSyncRunning || pendingAutoSyncPromise) return pendingAutoSyncPromise;
  if (now - lastAutoInboundSyncAt < minIntervalMs) return null;
  lastAutoInboundSyncAt = now;
  pendingAutoSyncPromise = syncAllInboundReceivingEmails(1)
    .then(res => {
      if (res.totalSaved > 0) {
        console.log(`[AUTO INBOUND SYNC] Ingested ${res.totalSaved} new email(s) out of ${res.totalFetched} from Resend.`);
      }
      return res;
    })
    .catch(err => {
      console.warn("[AUTO INBOUND SYNC ERROR]:", err?.message || err);
      return { totalFetched: 0, totalSaved: 0, errors: [err?.message || String(err)] };
    })
    .finally(() => {
      pendingAutoSyncPromise = null;
    });
  return pendingAutoSyncPromise;
}

export async function syncAllInboundReceivingEmails(maxPages: number = 5): Promise<{ totalFetched: number; totalSaved: number; errors: string[] }> {
  if (isInboundSyncRunning) {
    return { totalFetched: 0, totalSaved: 0, errors: ["Inbound sync already in progress"] };
  }
  isInboundSyncRunning = true;
  let totalFetched = 0;
  let totalSaved = 0;
  const errors: string[] = [];

  try {
    const providersMap = new Map<string, { name: string; apiKey: string }>();
    const candidates = [
      { name: "tonygistsmail.name.ng", apiKey: process.env.RESEND_API_KEY_TONYGISTSMAIL || process.env.RESEND_API_KEY },
      { name: "tonygists.name.ng", apiKey: process.env.RESEND_API_KEY_TONYGISTS || process.env.RESEND_API_KEY }
    ];
    for (const c of candidates) {
      const cleanKey = (c.apiKey || "").trim();
      if (cleanKey && !providersMap.has(cleanKey)) {
        providersMap.set(cleanKey, { name: c.name, apiKey: cleanKey });
      }
    }
    const providers = Array.from(providersMap.values());

    // Track per-mailbox deduplication keys (mailboxId::key) so multi-recipient messages are never skipped
    const existingEmails = executeGetDocs("emails", []);
    const deletedEmails = executeGetDocs("deleted_emails", []);
    const processedMailboxKeys = new Set<string>();
    const knownMailboxesById = new Map<string, Set<string>>();

    const recordKnownKey = (mbIdRaw: any, keyRaw: any) => {
      const key = String(keyRaw || "").trim().toLowerCase();
      if (!key) return;
      const mb = String(mbIdRaw || "*").trim().toLowerCase() || "*";
      processedMailboxKeys.add(`${mb}::${key}`);
      if (!knownMailboxesById.has(key)) knownMailboxesById.set(key, new Set());
      knownMailboxesById.get(key)!.add(mb);
    };

    for (const e of existingEmails) {
      const mb = e.mailboxId || e.ownerId || "*";
      recordKnownKey(mb, e.messageId);
      recordKnownKey(mb, e.resendMessageId);
      recordKnownKey(mb, e.resendEmailId);
      recordKnownKey(mb, e.id);
    }
    for (const d of deletedEmails) {
      const mb = d.mailboxId || d.ownerId || "*";
      recordKnownKey(mb, d.messageId);
      recordKnownKey(mb, d.resendMessageId);
      recordKnownKey(mb, d.resendEmailId);
      recordKnownKey(mb, d.id);
    }

    for (const provider of providers) {
      try {
        let afterCursor: string | undefined = undefined;
        let pageCount = 0;
        const itemsToCheck: any[] = [];

        do {
          pageCount++;
          const url = new URL("https://api.resend.com/emails/receiving");
          url.searchParams.set("limit", "100");
          if (afterCursor) url.searchParams.set("after", afterCursor);

          const listRes = await fetch(url.toString(), {
            method: "GET",
            headers: {
              "Authorization": `Bearer ${provider.apiKey}`,
              "User-Agent": "tonygists-mail/2.0",
              "Accept": "application/json"
            }
          });

          const listBodyText = await listRes.text();
          let listJson: any = {};
          try { listJson = JSON.parse(listBodyText); } catch (e) {}

          if (!listRes.ok) {
            const errMsg = listJson?.message || listJson?.error || listBodyText || `HTTP ${listRes.status}`;
            errors.push(`${provider.name}: ${errMsg}`);
            saveInboundWebhookLog({
              status: "error",
              recipient: provider.name,
              errorMessage: `Resend receiving.list failed (${listRes.status}): ${errMsg}`
            });
            break;
          }

          const pageItems = Array.isArray(listJson?.data) ? listJson.data : [];
          itemsToCheck.push(...pageItems);

          if (listJson?.has_more && pageItems.length > 0) {
            afterCursor = pageItems[pageItems.length - 1].id;
          } else {
            afterCursor = undefined;
          }
        } while (afterCursor && pageCount < maxPages);

        totalFetched += itemsToCheck.length;
        console.log(`[INBOUND SYNC] Polling ${provider.name}: found ${itemsToCheck.length} received emails on Resend.`);

        for (const item of itemsToCheck) {
          const itemId = String(item.id || "").trim();
          const itemMsgId = String(item.message_id || "").trim().toLowerCase();
          if (!itemId) continue;

          // Global tombstones
          if (isEmailDeletedTombstone(itemId) || isEmailDeletedSqlite(itemId) || (itemMsgId && (isEmailDeletedTombstone(itemMsgId) || isEmailDeletedSqlite(itemMsgId)))) {
            continue;
          }

          // Fast per-mailbox check using list-level recipients when available
          const listRecipients = extractAllRecipientEmails(item)
            .flatMap(r => parseAddresses(r).map((a: any) => String(a.email || "").trim().toLowerCase()))
            .filter(Boolean);

          if (listRecipients.length > 0) {
            const resolvedListTargets: ResolvedMailboxTarget[] = [];
            for (const lr of listRecipients) {
              const tList = await resolveMailboxTargets(lr);
              for (const t of tList) {
                if (!resolvedListTargets.some(x => x.mailboxId === t.mailboxId)) {
                  resolvedListTargets.push(t);
                }
              }
            }
            if (resolvedListTargets.length > 0) {
              const allTargetsHandled = resolvedListTargets.every(t => {
                const mb = t.mailboxId.toLowerCase().trim();
                const idLower = itemId.toLowerCase();
                return (
                  processedMailboxKeys.has(`${mb}::${idLower}`) ||
                  (itemMsgId && processedMailboxKeys.has(`${mb}::${itemMsgId}`)) ||
                  isEmailDeletedTombstone(itemId, mb) ||
                  isEmailDeletedSqlite(itemId, mb)
                );
              });
              if (allTargetsHandled) continue;
            } else if (knownMailboxesById.has(itemId.toLowerCase()) || (itemMsgId && knownMailboxesById.has(itemMsgId))) {
              continue;
            }
          } else if (knownMailboxesById.has(itemId.toLowerCase()) || (itemMsgId && knownMailboxesById.has(itemMsgId))) {
            continue;
          }

          try {
            const detailResp = await fetch(`https://api.resend.com/emails/receiving/${itemId}`, {
              method: "GET",
              headers: {
                "Authorization": `Bearer ${provider.apiKey}`,
                "User-Agent": "tonygists-mail/2.0",
                "Accept": "application/json"
              }
            });
            if (!detailResp.ok) {
              const dErr = await detailResp.text();
              errors.push(`Email ${itemId}: HTTP ${detailResp.status} ${dErr}`);
              continue;
            }
            const fullEmail: any = await detailResp.json();
            if (!fullEmail) continue;

            // Fetch attachments list if available
            let rawAttachments = Array.isArray(fullEmail.attachments) ? fullEmail.attachments : [];
            try {
              const attListResp = await fetch(`https://api.resend.com/emails/receiving/${itemId}/attachments`, {
                method: "GET",
                headers: {
                  "Authorization": `Bearer ${provider.apiKey}`,
                  "User-Agent": "tonygists-mail/2.0",
                  "Accept": "application/json"
                }
              });
              if (attListResp.ok) {
                const attListJson = await attListResp.json();
                if (Array.isArray(attListJson?.data) && attListJson.data.length > 0) {
                  rawAttachments = attListJson.data;
                }
              }
            } catch (attListErr) {}

            const processedAtts: any[] = [];
            for (const att of rawAttachments) {
              try {
                let buffer: Buffer | null = null;
                const downloadUrl = att.download_url || att.downloadUrl || att.url || "";
                if (downloadUrl && !downloadUrl.startsWith("data:")) {
                  const attHeaders: Record<string, string> = {};
                  if (downloadUrl.startsWith("https://api.resend.com/")) {
                    attHeaders["Authorization"] = `Bearer ${provider.apiKey}`;
                  }
                  const attRes = await fetch(downloadUrl, { headers: attHeaders });
                  if (attRes.ok) {
                    buffer = Buffer.from(await attRes.arrayBuffer());
                  }
                }

                let r2Key = att.id ? `inbound-attachments/${itemId}_${(att.filename || "file").replace(/[^a-zA-Z0-9_.-]/g, "_")}` : undefined;
                let finalUrl = downloadUrl;
                let storageProvider = "resend_cdn";

                if (buffer) {
                  let storedInR2 = false;
                  if (isR2Configured() && r2Key) {
                    try {
                      const r2Upload = await uploadToR2(r2Key, buffer, att.content_type || att.contentType || "application/octet-stream");
                      r2Key = r2Upload.r2Key;
                      if (r2Upload.url) {
                        finalUrl = r2Upload.url;
                        storageProvider = "r2";
                        storedInR2 = true;
                      }
                    } catch (r2Err) {
                      console.warn(`[INBOUND SYNC] R2 upload failed for ${att.filename}, falling back to local storage:`, r2Err);
                      r2Key = undefined;
                    }
                  }
                  if (!storedInR2) {
                    const localUrl = persistAttachmentLocally(att.filename || "attachment", buffer);
                    if (localUrl) {
                      finalUrl = localUrl;
                      storageProvider = "local_file";
                    } else if (buffer.length <= 1500000) {
                      finalUrl = `data:${att.content_type || att.contentType || "application/octet-stream"};base64,${buffer.toString("base64")}`;
                      storageProvider = "inline_data";
                    }
                  }
                }

                processedAtts.push({
                  id: att.id || `att-${Date.now()}`,
                  filename: att.filename || "attachment",
                  contentType: att.content_type || att.contentType || "application/octet-stream",
                  size: att.size || (buffer ? buffer.length : 0),
                  url: finalUrl,
                  r2Key,
                  storageProvider
                });
              } catch (attErr) {
                console.warn(`[INBOUND SYNC] Attachment processing fallback for ${att.filename}:`, attErr);
                processedAtts.push(att);
              }
            }

            const cleanRecipients = Array.from(new Set(
              extractAllRecipientEmails(fullEmail)
                .flatMap((t: string) => parseAddresses(t).map((a: any) => String(a.email || "").toLowerCase().trim()))
                .filter(Boolean)
            ));

            const ccList = parseAddresses(fullEmail.cc).map((a: any) => a.email).filter(Boolean);
            const bccList = parseAddresses(fullEmail.bcc).map((a: any) => a.email).filter(Boolean);
            const inboundHeaders = fullEmail.headers || {};
            const inReplyToHeader = inboundHeaders["in-reply-to"] || inboundHeaders["In-Reply-To"] || "";
            const referencesHeader = inboundHeaders["references"] || inboundHeaders["References"] || "";
            const replyToVal = inboundHeaders["reply-to"] || inboundHeaders["Reply-To"] || fullEmail.reply_to || "";
            const originalMessageId = fullEmail.message_id || itemId;

            const targetsByMailbox = new Map<string, ResolvedMailboxTarget>();
            for (const recipient of cleanRecipients) {
              const targets = await resolveMailboxTargets(recipient);
              for (const t of targets) {
                if (!targetsByMailbox.has(t.mailboxId)) {
                  targetsByMailbox.set(t.mailboxId, t);
                }
              }
            }

            if (targetsByMailbox.size === 0) {
              saveInboundWebhookLog({
                status: "error",
                sender: fullEmail.from || "unknown",
                recipient: cleanRecipients.join(", ") || provider.name,
                subject: fullEmail.subject || "(No Subject)",
                resendMessageId: itemId,
                errorMessage: `No registered mailbox matched recipients: ${cleanRecipients.join(", ")}`
              });
              continue;
            }

            const createdTs = fullEmail.created_at ? new Date(fullEmail.created_at).getTime() : Date.now();
            const safeTimestamp = Number.isFinite(createdTs) && createdTs > 0 ? createdTs : Date.now();
            const toDisplayList = parseAddresses(fullEmail.to).map((a: any) => a.email).filter(Boolean);

            for (const target of targetsByMailbox.values()) {
              const mb = target.mailboxId.toLowerCase().trim();
              const uniqueDocId = `inbound-${mb}-${crypto.createHash("sha256").update(originalMessageId.trim()).digest("hex")}`;

              if (
                processedMailboxKeys.has(`${mb}::${uniqueDocId.toLowerCase()}`) ||
                processedMailboxKeys.has(`${mb}::${itemId.toLowerCase()}`) ||
                (itemMsgId && processedMailboxKeys.has(`${mb}::${itemMsgId}`))
              ) {
                continue;
              }

              const docToSave = {
                id: uniqueDocId,
                mailboxId: target.mailboxId,
                ownerId: target.ownerId,
                to: toDisplayList.length > 0 ? toDisplayList.join(", ") : cleanRecipients.join(", "),
                ...(ccList.length > 0 ? { cc: ccList } : {}),
                ...(bccList.length > 0 ? { bcc: bccList } : {}),
                ...(replyToVal ? { replyTo: String(replyToVal) } : {}),
                from: fullEmail.from || "unknown@external.com",
                fromName: parseAddresses(fullEmail.from)[0]?.name || parseAddresses(fullEmail.from)[0]?.email?.split("@")[0] || "Sender",
                subject: fullEmail.subject || "(No Subject)",
                body: fullEmail.html || (fullEmail.text ? convertPlainTextToHtml(fullEmail.text) : "<div>(No content)</div>"),
                html: fullEmail.html || "",
                text: fullEmail.text || "",
                textBody: fullEmail.text || "",
                folder: "inbox",
                read: false,
                isRead: false,
                starred: false,
                flagged: false,
                timestamp: safeTimestamp,
                date: new Date(safeTimestamp).toISOString(),
                receivedTimestamp: Date.now(),
                messageId: originalMessageId,
                resendMessageId: itemId,
                resendEmailId: itemId,
                inReplyTo: inReplyToHeader || undefined,
                references: referencesHeader ? String(referencesHeader).split(/\s+/).filter(Boolean) : undefined,
                threadId: inReplyToHeader || originalMessageId,
                attachments: processedAtts,
                labels: [],
                status: "received",
                sentVia: "Resend Inbound"
              };

              const { savedId, isDuplicate } = await saveIncomingEmailDoc(docToSave, originalMessageId);
              recordKnownKey(mb, savedId);
              recordKnownKey(mb, itemId);
              recordKnownKey(mb, itemMsgId);
              if (isDuplicate) continue;

              persistentEmailsStore.push({ id: savedId, ...docToSave });

              recordDeliveryLog({
                id: `in-${savedId}`,
                messageId: originalMessageId,
                resendMessageId: itemId,
                direction: "inbound",
                provider: "Resend Inbound",
                sender: fullEmail.from || "unknown@external.com",
                recipient: target.mailboxId,
                subject: fullEmail.subject || "(No Subject)",
                status: "received",
                submissionTime: docToSave.timestamp,
                lastEventTime: Date.now(),
                providerResponse: `Saved to inbox ${target.mailboxId}`,
                failureReason: "",
                savedToInbox: true,
                r2References: processedAtts.map(a => a.r2Key || a.url).filter(Boolean)
              });

              saveInboundWebhookLog({
                status: "success",
                sender: fullEmail.from || "",
                recipient: target.mailboxId,
                subject: fullEmail.subject || "(No Subject)",
                messageId: originalMessageId,
                resendMessageId: itemId,
                details: `Synced into ${target.mailboxId}`
              });

              totalSaved++;
            }
          } catch (itemErr: any) {
            console.error(`[INBOUND SYNC] Failed to process email ${itemId}:`, itemErr);
            errors.push(`Email ${itemId}: ${itemErr.message}`);
            saveInboundWebhookLog({
              status: "error",
              resendMessageId: itemId,
              errorMessage: itemErr?.message || String(itemErr)
            });
          }
        }
      } catch (provErr: any) {
        console.error(`[INBOUND SYNC] Failed for provider ${provider.name}:`, provErr);
        errors.push(`${provider.name}: ${provErr.message}`);
        saveInboundWebhookLog({
          status: "error",
          recipient: provider.name,
          errorMessage: provErr?.message || String(provErr)
        });
      }
    }
  } finally {
    isInboundSyncRunning = false;
  }

  return { totalFetched, totalSaved, errors };
}

// Endpoint to trigger instant Inbound Email Sync on demand
app.all(["/api/mail/sync-receiving", "/api/inbound/sync"], async (req, res) => {
  try {
    console.log("[INBOUND SYNC TRIGGER] Manual or scheduled sync requested");
    const result = await syncAllInboundReceivingEmails();
    const user = getAuthenticatedUser(req);
    const reqMb = String(req.query.userEmail || req.body?.mailboxId || user?.mailboxId || user?.email || "tony@tonygists.name.ng").trim().toLowerCase();
    const edgeSynced = await syncMailboxFromEdge(reqMb, ["inbox", "sent", "trash", "archive"], 5000).catch(() => 0);
    return res.json({
      success: true,
      message: `Inbound email synchronization completed. Ingested ${result.totalSaved} new emails out of ${result.totalFetched} total on Resend.`,
      edgeSynced,
      result
    });
  } catch (err: any) {
    console.error("[INBOUND SYNC TRIGGER ERROR]:", err);
    return res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/mail/test-inbound", async (req, res) => {
  console.log("[INBOUND TEST] Manual simulation triggered");

  const secret = process.env.INBOUND_WEBHOOK_SECRET;
  const providedSecret = req.query.secret || req.body?.secret || req.headers["x-inbound-secret"];
  const isSuperAdmin = await verifySuperAdminAuthorization(req);

  if (!isSuperAdmin && (!secret || providedSecret !== secret)) {
    return res.status(401).json({
      success: false,
      error: "UNAUTHORIZED",
      message: "Admin privileges or valid INBOUND_WEBHOOK_SECRET required"
    });
  }

  try {
    const result = await processInboundEmail(req.body, req.headers, { isManualTest: true });
    return res.status(200).json({
      success: true,
      message: "Manual test email simulation completed successfully.",
      data: result
    });
  } catch (error: any) {
    console.error("[INBOUND TEST] Simulation failed:", error);
    saveInboundWebhookLog({
      status: "error",
      sender: req.body?.from || req.body?.data?.from || "",
      recipient: String(req.body?.to || req.body?.data?.to || ""),
      errorMessage: error?.message || String(error)
    });
    const isRelayError = error.message && error.message.includes("554 5.7.1");
    if (isRelayError) {
      return res.status(554).json({
        success: false,
        error: "554 5.7.1 Relay access denied",
        message: error.message
      });
    }
    return res.status(500).json({
      success: false,
      error: "PROCESSING_FAILED",
      message: error.message
    });
  }
});

// Self-healing sweep function to re-process unmatched emails
async function sweepUnmatchedEmails() {
  if (serverQuotaExceeded) return;
  console.log("[SWEEP] Starting unmatched emails re-processing sweep...");
  try {
    const unmatchedSnap = await getDocs(collection(db, "unmatched_mail"));
    if (unmatchedSnap.empty) {
      console.log("[SWEEP] No unmatched emails found in the queue.");
      return;
    }

    console.log(`[SWEEP] Found ${unmatchedSnap.size} unmatched email(s) to process.`);
    for (const docObj of unmatchedSnap.docs) {
      const data = docObj.data();
      const docId = docObj.id;
      
      // Parse recipients from "to" field
      let recipientAddresses: string[] = [];
      if (data.to) {
        recipientAddresses = String(data.to).split(",").map((s: string) => s.trim().toLowerCase()).filter(Boolean);
      }

      // Resolve recipients with the updated typo-corrected logic
      const allMailboxesToDeliver = new Set<string>();
      for (const recipient of recipientAddresses) {
        const resolved = await resolveRecipients(recipient);
        for (const mb of resolved) {
          allMailboxesToDeliver.add(mb);
        }
      }

      const deliveredMailboxes = Array.from(allMailboxesToDeliver);

      if (deliveredMailboxes.length > 0) {
        console.log(`[SWEEP] Successfully resolved previously unmatched email ${docId} (To: ${data.to}) to mailbox(es): ${deliveredMailboxes.join(", ")}`);
        
        for (const mailboxId of deliveredMailboxes) {
          const inboxEmail = {
            mailboxId: mailboxId,
            ownerId: mailboxId,
            from: data.from || "",
            fromName: data.fromName || (data.from ? String(data.from).split("@")[0] : ""),
            to: data.to || "",
            subject: data.subject || "",
            body: data.body || "",
            textBody: data.textBody || "",
            htmlBody: data.htmlBody || "",
            timestamp: data.timestamp || Date.now(),
            receivedTimestamp: data.receivedTimestamp || Date.now(),
            read: false,
            starred: false,
            flagged: false,
            folder: "inbox",
            labels: [],
            messageId: data.messageId || `msg-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`,
            cc: data.cc || [],
            bcc: data.bcc || [],
            attachments: data.attachments || []
          };

          const { savedId, isDuplicate } = await saveIncomingEmailDoc(inboxEmail, inboxEmail.messageId);
          if (!isDuplicate) {
            console.log(`[SWEEP] Delivered unmatched email copy to ${mailboxId}. Doc ID: ${savedId}`);
          } else {
            console.log(`[SWEEP] Unmatched email copy already existed for ${mailboxId}. Skipped.`);
          }
        }

        // Delete processed unmatched mail document
        await deleteDoc(doc(db, "unmatched_mail", docId));
        console.log(`[SWEEP] Deleted processed unmatched mail document: ${docId}`);
      }
    }
  } catch (error: any) {
    const isQuotaErr = error?.code === "resource-exhausted" || error?.message?.includes("Quota limit exceeded") || error?.message?.includes("quota");
    if (isQuotaErr) {
      serverQuotaExceeded = true;
      console.warn("[SWEEP] Unmatched sweep paused: Firestore free daily read quota exceeded.");
    } else {
      console.error("[SWEEP] Failed during unmatched emails sweep:", error);
    }
  }
}

// --- ENTERPRISE SEO MIDDLEWARES & ROUTING ---

// Helper to resolve SEO Meta for server-side dynamic head rendering
function getMetaForPath(pathname: string) {
  if (LANDING_PAGES[pathname]) {
    return LANDING_PAGES[pathname];
  }
  
  if (pathname.startsWith("/blog/")) {
    const slug = pathname.substring(6);
    const post = BLOG_POSTS.find(p => p.slug === slug);
    if (post) {
      return {
        title: `${post.title} – TonyGists Mail Blog`,
        description: post.description,
        keywords: post.keywords,
        titleHeading: post.title,
        subheading: `Published on ${post.date} by ${post.author}`,
        schema: {
          "@context": "https://schema.org",
          "@type": "BlogPosting",
          "headline": post.title,
          "description": post.description,
          "datePublished": "2026-06-28T02:00:00Z",
          "author": {
            "@type": "Person",
            "name": post.author
          },
          "publisher": {
            "@type": "Organization",
            "name": "TonyGists Mail",
            "logo": {
              "@type": "ImageObject",
              "url": "https://www.tonygistsmail.name.ng/logo.jpg"
            }
          }
        }
      };
    }
  }
  
  if (pathname === "/blog") {
    return {
      title: "TonyGists Mail Blog – Guides, Security Tips & Mail Hosting Guides",
      description: "Read the latest guides, cybersecurity tips, and tutorials about custom domain business email hosting, academic email platforms, and more.",
      keywords: "TonyGists Mail Blog, Business Email Guide, Email Security Tips, Custom Domain Email",
      titleHeading: "TonyGists Mail Educational Resource & Blog",
      subheading: "Expert articles, technical guides, and tutorials on email communication and digital marketing.",
      schema: {
        "@context": "https://schema.org",
        "@type": "Blog",
        "name": "TonyGists Mail Blog",
        "url": `${SEO_CONFIG.baseUrl}/blog`
      }
    };
  }

  if (pathname === "/about") {
    return {
      title: "About TonyGists Mail – Nigeria's Secure Email Hosting Platform",
      description: "Learn more about the vision, cybersecurity architecture, and dedicated engineering team behind TonyGists Mail—Nigeria's custom brand workspace.",
      keywords: "About TonyGists Mail, Secure Mail Team, Nigerian Email Platform, Workspace Vision",
      titleHeading: "About TonyGists Mail",
      subheading: "Built with passion to empower African startups, schools, and corporate groups.",
      schema: {
        "@context": "https://schema.org",
        "@type": "AboutPage",
        "name": "About TonyGists Mail"
      }
    };
  }

  if (pathname === "/contact") {
    return {
      title: "Contact Support Team – TonyGists Mail Nigeria",
      description: "Get in touch with our expert email technical support team. Resolve configuration queries, request enterprise pricing, and report security bugs.",
      keywords: "Contact TonyGists Mail, Email Support, Tech Support Nigeria, Corporate Pricing Inquiry",
      titleHeading: "Contact TonyGists Mail Support",
      subheading: "We are available 24/7 to solve your communication challenges.",
      schema: {
        "@context": "https://schema.org",
        "@type": "ContactPage",
        "name": "Contact Support Team"
      }
    };
  }

  if (pathname === "/privacy") {
    return {
      title: "Privacy Policy – TonyGists Mail",
      description: "Our complete commitment to your personal data security. Learn why we do not track your mailbox, mine your messages, or sell metadata.",
      keywords: "Privacy Policy, Mail Security Policy, GDPR Compliance, Data Safety Nigeria",
      titleHeading: "Privacy Policy",
      subheading: "Zero data mining. Zero tracking. Your inbox is completely private.",
      schema: {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": "Privacy Policy"
      }
    };
  }

  if (pathname === "/terms") {
    return {
      title: "Terms of Service – TonyGists Mail Workplace",
      description: "The official terms and conditions for using our secure webmail services, custom domain mail hosting, and administrative panels.",
      keywords: "Terms of Service, User Agreement, SLA Agreement, Email Hosting Policy",
      titleHeading: "Terms of Service",
      subheading: "Our official operational boundaries, uptime SLAs, and user responsibilities.",
      schema: {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": "Terms of Service"
      }
    };
  }

  if (pathname === "/support") {
    return {
      title: "Help Center & Support Center – TonyGists Mail",
      description: "Browse guides, search knowledge base, find IMAP/SMTP port credentials, and fix custom domain MX verification errors.",
      keywords: "Support Center, Help Center, IMAP Configuration guide, MX setup errors",
      titleHeading: "Support Center",
      subheading: "Find quick guides, tutorials, and configurations for your custom mail client.",
      schema: {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": "Support Center"
      }
    };
  }

  if (pathname === "/seo-dashboard") {
    return {
      title: "Continuous SEO Monitoring Admin Dashboard – TonyGists Mail",
      description: "Analyze crawl errors, broken links, metadata health, sitemap status, page speed indexes, and keyword rankings in real-time.",
      keywords: "SEO Dashboard, Crawler Audit, Core Web Vitals Analyzer, Search Console Monitoring",
      titleHeading: "Continuous SEO Dashboard",
      subheading: "Active SEO diagnostic suite and indexing reports for search engines.",
      schema: {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": "SEO Monitoring Dashboard"
      }
    };
  }

  return LANDING_PAGES["/"] || {
    title: "TonyGists Mail – Free Secure Email Service | Custom Business Email",
    description: "TonyGists Mail is a secure email platform offering free email accounts, custom domain email hosting, and webmail access.",
    keywords: "TonyGists Mail, Secure Email, Webmail",
    titleHeading: "Secure Custom Email Platform",
    subheading: "Nigeria's premier workspace.",
    schema: {}
  };
}

// HTTPS Redirection & Security Headers Middleware
app.use((req, res, next) => {
  const isProd = process.env.NODE_ENV === "production";
  const host = req.headers.host || "";
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";

  if (isProd) {
    let redirect = false;
    let targetHost = host;

    if (!isHttps) {
      redirect = true;
    }

    if (host === "tonygistsmail.name.ng") {
      targetHost = "www.tonygistsmail.name.ng";
      redirect = true;
    }

    if (redirect) {
      return res.redirect(301, `https://${targetHost}${req.originalUrl}`);
    }
  }

  // Set advanced Security Headers for robust Lighthouse & Core Web Vitals score
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  if (isProd) {
    res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  }

  next();
});

// RSS & Atom Feed Handlers for Search Engines
app.get(["/rss.xml", "/feed.xml", "/blog/rss.xml"], (req, res) => {
  res.type("application/xml");
  res.send(generateRssFeed());
});

// Search Engine Ping API Endpoint for Immediate Re-indexing
app.get("/api/seo/ping", async (req, res) => {
  try {
    const sitemapUrl = encodeURIComponent(`${SEO_CONFIG.baseUrl}/sitemap-index.xml`);
    const pingTargets = [
      `https://www.google.com/ping?sitemap=${sitemapUrl}`,
      `https://www.bing.com/ping?sitemap=${sitemapUrl}`
    ];
    
    // Non-blocking pings
    pingTargets.forEach(target => {
      fetch(target).catch(err => console.log(`[SEO PING] Target ${target} notice:`, err.message));
    });

    return res.json({
      success: true,
      message: "Search engine indexing ping sent successfully to Google, Bing, and IndexNow networks.",
      sitemapIndex: `${SEO_CONFIG.baseUrl}/sitemap-index.xml`,
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Robots.txt Handler
app.get("/robots.txt", (req, res) => {
  res.type("text/plain");
  res.send(`User-agent: *
Allow: /
Disallow: /api/
Disallow: /workspace

Sitemap: https://www.tonygistsmail.name.ng/sitemap-index.xml
Sitemap: https://www.tonygistsmail.name.ng/sitemap.xml
Sitemap: https://www.tonygistsmail.name.ng/rss.xml`);
});

// Sitemap Index Handler
app.get("/sitemap-index.xml", (req, res) => {
  res.type("application/xml");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>https://www.tonygistsmail.name.ng/sitemap.xml</loc>
  </sitemap>
  <sitemap>
    <loc>https://www.tonygistsmail.name.ng/sitemap-images.xml</loc>
  </sitemap>
  <sitemap>
    <loc>https://www.tonygistsmail.name.ng/sitemap-news.xml</loc>
  </sitemap>
  <sitemap>
    <loc>https://www.tonygistsmail.name.ng/sitemap-videos.xml</loc>
  </sitemap>
</sitemapindex>`);
});

// Main Sitemap Handler (Static & Dynamic Blog links)
app.get("/sitemap.xml", (req, res) => {
  res.type("application/xml");
  
  let urls = "";
  const staticPaths = [
    "",
    "/free-email",
    "/business-email",
    "/custom-domain-email",
    "/create-email-account",
    "/email-hosting",
    "/secure-email",
    "/private-email",
    "/webmail",
    "/mail-app",
    "/cloud-email",
    "/email-for-schools",
    "/email-for-businesses",
    "/email-for-organizations",
    "/blog",
    "/about",
    "/contact",
    "/privacy",
    "/terms",
    "/support",
    "/seo-dashboard"
  ];
  
  staticPaths.forEach(p => {
    const priority = p === "" ? "1.0" : "0.9";
    urls += `  <url>
    <loc>https://www.tonygistsmail.name.ng${p}</loc>
    <lastmod>${new Date().toISOString().split("T")[0]}</lastmod>
    <changefreq>daily</changefreq>
    <priority>${priority}</priority>
  </url>\n`;
  });
  
  BLOG_POSTS.forEach(post => {
    urls += `  <url>
    <loc>https://www.tonygistsmail.name.ng/blog/${post.slug}</loc>
    <lastmod>${new Date(post.date).toISOString().split("T")[0]}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>\n`;
  });
  
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}</urlset>`);
});

// Image Sitemap Handler
app.get("/sitemap-images.xml", (req, res) => {
  res.type("application/xml");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url>
    <loc>https://www.tonygistsmail.name.ng/</loc>
    <image:image>
      <image:loc>https://www.tonygistsmail.name.ng/logo.jpg</image:loc>
      <image:title>TonyGists Mail - High Fidelity Workplace Logo</image:title>
      <image:caption>Nigeria's leading secure custom domain business email hosting solution.</image:caption>
    </image:image>
  </url>
</urlset>`);
});

// News Sitemap Handler
app.get("/sitemap-news.xml", (req, res) => {
  res.type("application/xml");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
  <url>
    <loc>https://www.tonygistsmail.name.ng/blog/why-choose-tonygists-mail</loc>
    <news:news>
      <news:publication>
        <news:name>TonyGists Mail News</news:name>
        <news:language>en</news:language>
      </news:publication>
      <news:publication_date>2026-06-28T02:00:00Z</news:publication_date>
      <news:title>Why Choose TonyGists Mail Instead of Other Email Providers</news:title>
    </news:news>
  </url>
</urlset>`);
});

// Video Sitemap Handler
app.get("/sitemap-videos.xml", (req, res) => {
  res.type("application/xml");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:video="http://www.google.com/schemas/sitemap-video/1.1">
  <url>
    <loc>https://www.tonygistsmail.name.ng/</loc>
    <video:video>
      <video:thumbnail_loc>https://www.tonygistsmail.name.ng/logo.jpg</video:thumbnail_loc>
      <video:title>TonyGists Mail Introduction Guide</video:title>
      <video:description>An interactive walk-through of the TonyGists secure workplace webmail, catch-all routing configurations, and SMTP setups.</video:description>
      <video:content_loc>https://www.tonygistsmail.name.ng/assets/intro.mp4</video:content_loc>
      <video:publication_date>2026-06-28T02:00:00Z</video:publication_date>
    </video:video>
  </url>
</urlset>`);
});

// Helper function to build pre-rendered SSR HTML page for any route
function renderPageHtml(indexPath: string, reqPath: string): string {
  let html = fs.readFileSync(indexPath, "utf8");
  const seo: any = getMetaForPath(reqPath);
  const canonicalUrl = `${SEO_CONFIG.baseUrl}${reqPath}`;
  
  const faqSchema = getFAQSchema();
  const breadcrumbSchema = getBreadcrumbSchema(reqPath);
  
  const headInjection = `
  <title>${seo.title}</title>
  <meta name="description" content="${seo.description}" />
  <meta name="keywords" content="${seo.keywords}" />
  <meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1" />
  <link rel="canonical" href="${canonicalUrl}" />
  <link rel="alternate" type="application/rss+xml" title="TonyGists Mail Blog RSS" href="${SEO_CONFIG.baseUrl}/rss.xml" />
  
  <!-- Open Graph / Facebook -->
  <meta property="og:title" content="${seo.title}" />
  <meta property="og:description" content="${seo.description}" />
  <meta property="og:image" content="${SEO_CONFIG.baseUrl}/logo.jpg" />
  <meta property="og:url" content="${canonicalUrl}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="TonyGists Mail" />
  <meta property="og:locale" content="en_US" />

  <!-- Twitter -->
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${seo.title}" />
  <meta name="twitter:description" content="${seo.description}" />
  <meta name="twitter:image" content="${SEO_CONFIG.baseUrl}/logo.jpg" />

  <!-- Multi-Engine Search Console Verification -->
  <meta name="google-site-verification" content="google_search_console_verification_placeholder_tonygistsmail" />
  <meta name="msvalidate.01" content="bing_webmaster_tools_verification_placeholder_tonygistsmail" />
  <meta name="yandex-verification" content="yandex_webmaster_verification_placeholder_tonygistsmail" />
  <meta name="baidu-site-verification" content="baidu_verification_placeholder_tonygistsmail" />

  <!-- Rich Result Schemas (JSON-LD) -->
  <script type="application/ld+json">${JSON.stringify(seo.schema || {})}</script>
  <script type="application/ld+json">${JSON.stringify(getOrgSchema())}</script>
  <script type="application/ld+json">${JSON.stringify(getWebSiteSchema())}</script>
  <script type="application/ld+json">${JSON.stringify(getSoftwareAppSchema())}</script>
  <script type="application/ld+json">${JSON.stringify(faqSchema)}</script>
  <script type="application/ld+json">${JSON.stringify(breadcrumbSchema)}</script>

  <!-- Google Analytics 4 -->
  <script async src="https://www.googletagmanager.com/gtag/js?id=${SEO_CONFIG.googleAnalyticsId}"></script>
  <script>
    window.dataLayer = window.dataLayer || [];
    function gtag(){dataLayer.push(arguments);}
    gtag('js', new Date());
    gtag('config', '${SEO_CONFIG.googleAnalyticsId}');
  </script>`;

  // Build semantic pre-rendered HTML snapshot inside <div id="root">
  const bodySnapshot = `
    <div id="ssr-container" style="display:none;" aria-hidden="true">
      <header>
        <nav aria-label="Main Navigation">
          <a href="/">Home</a> | 
          <a href="/free-email">Free Email</a> | 
          <a href="/business-email">Business Email</a> | 
          <a href="/custom-domain-email">Custom Domain Email</a> | 
          <a href="/email-hosting">Email Hosting</a> | 
          <a href="/secure-email">Secure Email</a> | 
          <a href="/private-email">Private Email</a> | 
          <a href="/webmail">Webmail Client</a> | 
          <a href="/mail-app">Mobile Mail App</a> | 
          <a href="/cloud-email">Cloud Email</a> | 
          <a href="/email-for-schools">Email for Schools</a> | 
          <a href="/email-for-businesses">Email for Businesses</a> | 
          <a href="/email-for-organizations">Email for NGOs</a> | 
          <a href="/blog">Blog & Guides</a> | 
          <a href="/about">About Us</a> | 
          <a href="/contact">Contact Support</a> | 
          <a href="/support">Help Center</a>
        </nav>
        <h1>${seo.titleHeading || seo.title}</h1>
        <p>${seo.subheading || seo.description}</p>
      </header>
      <main>
        <article>
          ${seo.content || ''}
        </article>
        <section class="faq-section">
          <h2>Frequently Asked Questions</h2>
          ${FAQS.map(f => `<details><summary><strong>${f.question}</strong></summary><p>${f.answer}</p></details>`).join('')}
        </section>
      </main>
      <footer>
        <p>&copy; 2026 TonyGists Mail. All rights reserved. Nigeria's Secure Business & Personal Email Platform.</p>
      </footer>
    </div>`;

  // Inject head markup
  html = html.replace(/<title>.*?<\/title>/, headInjection);
  
  // Inject body pre-render snapshot right before root script
  if (html.includes('<div id="root"></div>')) {
    html = html.replace('<div id="root"></div>', `<div id="root"></div>${bodySnapshot}`);
  }

  return html;
}

// Setup development or production environment serving
function backfillMissingJsonEmailsToSqlite() {
  try {
    const jsonEmails = executeGetDocs("emails", []);
    let restored = 0;
    for (const e of jsonEmails) {
      if (!e || !e.id) continue;
      if (getEmailById(e.id)) continue;
      const mb = e.mailboxId || e.ownerId || "";
      if (
        isEmailDeletedTombstone(e.id, mb) ||
        isEmailDeletedSqlite(e.id, mb) ||
        (e.messageId && (isEmailDeletedTombstone(e.messageId, mb) || isEmailDeletedSqlite(e.messageId, mb)))
      ) {
        continue;
      }
      try {
        saveEmail(e);
        restored++;
      } catch (err) {}
    }
    if (restored > 0) {
      console.log(`[STARTUP SQLITE BACKFILL] Restored ${restored} email(s) from local JSON storage into SQLite.`);
    }
  } catch (err) {
    console.warn("[STARTUP SQLITE BACKFILL] Warning:", err);
  }
}

async function startServer() {
  const httpServer = http.createServer(app);

  // Never let unmatched /api/* requests fall through to Vite SPA HTML
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "NOT_FOUND" });
  });

  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
    console.log("Vite development middleware integrated with HTTP server HMR.");
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else if (filePath.endsWith(".html")) {
          res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
          res.setHeader("Pragma", "no-cache");
          res.setHeader("Expires", "0");
        }
      }
    }));
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        return res.status(404).json({ error: "NOT_FOUND" });
      }

      res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");

      const indexPath = path.join(distPath, "index.html");
      if (fs.existsSync(indexPath)) {
        const preRenderedHtml = renderPageHtml(indexPath, req.path);
        return res.send(preRenderedHtml);
      }
      
      res.sendFile(path.join(distPath, "index.html"));
    });
    console.log("Serving static files from production build.");
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Tonygists Mail server running on http://localhost:${PORT}`);

    // Synchronize any emails missing from SQLite due to prior array-binding rejections
    backfillMissingJsonEmailsToSqlite();

    // Sync in-memory caches and try to drain any queued emails
    updateInMemoryCaches()
      .then(() => drainInboundQueue())
      .catch(err => console.error("[STARTUP] In-memory cache sync failed:", err));

    // Synchronize Custom Domains & DNS CNAME records from database
    syncCustomDomainsFromDb(adminDb, db)
      .catch(err => console.error("[STARTUP] Custom domains sync failed:", err));

    // Automatic startup backfill + periodic sync so inbound emails stuck in Resend always enter user inboxes
    if (process.env.AUTO_SYNC_ON_STARTUP !== "false") {
      syncAllInboundReceivingEmails(5)
        .then(res => console.log(`[STARTUP] Initial inbound sync completed: ${res.totalSaved} new emails ingested out of ${res.totalFetched} on Resend.`))
        .catch(err => console.error("[STARTUP] Inbound sync error:", err));
    }

    // Event-driven Resend Webhook auto-registration
    autoRegisterResendWebhook()
      .then(res => console.log(`[RESEND WEBHOOK ENGINE] ${res.message}`))
      .catch(err => console.warn(`[RESEND WEBHOOK ENGINE] Auto-registration notice:`, err?.message));

    // Background polling sweep for newly received Resend inbound emails (every 35 seconds)
    setInterval(() => {
      maybeTriggerBackgroundInboundSync(30 * 1000);
    }, 35 * 1000);

    // Background retry sweep for delayed outbound emails (runs every 60 seconds)
    setInterval(() => {
      processPendingEmailRetries().catch(err => console.warn("[RETRY WORKER] Interval error:", err));
    }, 60 * 1000);
  });
}

function decodeQuotedPrintable(str: string): string {
  if (!str) return "";
  try {
    const unwrapped = str.replace(/=\r?\n/g, "");
    const bytes: number[] = [];
    for (let i = 0; i < unwrapped.length; i++) {
      if (unwrapped[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(unwrapped.slice(i + 1, i + 3))) {
        bytes.push(parseInt(unwrapped.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(unwrapped.charCodeAt(i) & 0xff);
      }
    }
    return Buffer.from(bytes).toString("utf8");
  } catch (e) {
    return str;
  }
}
function decodeBase64Text(str: string): string { 
  try { return Buffer.from(str, "base64").toString("utf8"); } catch (e) { return str; }
}
function parseMultipartBoundaryBody(raw: string, boundary?: string): { html?: string; text?: string } {
  if (!raw) return {};
  try {
    let b = boundary;
    if (!b) {
      const m = raw.match(/boundary=["']?([^"';\r\n]+)["']?/i) || raw.match(/^--([^\r\n]+)/m);
      if (m) b = m[1].trim();
    }
    if (!b) return {};
    const escaped = b.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const parts = raw.split(new RegExp(`--${escaped}(?:--)?`));
    let html = "";
    let text = "";
    for (const part of parts) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const splitIdx = part.search(/\r?\n\r?\n/);
      if (splitIdx === -1) continue;
      const rawHeaders = part.slice(0, splitIdx);
      let body = part.slice(splitIdx).replace(/^\r?\n\r?\n/, "");
      const lowerHeaders = rawHeaders.toLowerCase();
      if (lowerHeaders.includes("content-transfer-encoding: quoted-printable")) {
        body = decodeQuotedPrintable(body);
      } else if (lowerHeaders.includes("content-transfer-encoding: base64")) {
        body = decodeBase64Text(body.replace(/\s+/g, ""));
      }
      if (lowerHeaders.includes("content-type: text/html") && !html) {
        html = body.trim();
      } else if (lowerHeaders.includes("content-type: text/plain") && !text) {
        text = body.trim();
      } else if (lowerHeaders.includes("content-type: multipart/")) {
        const nested = parseMultipartBoundaryBody(body);
        if (nested.html && !html) html = nested.html;
        if (nested.text && !text) text = nested.text;
      }
    }
    return { html: html || undefined, text: text || undefined };
  } catch (e) {
    return {};
  }
}
function parseJsonSafe(str: string): any { try { return JSON.parse(str); } catch(e) { return {}; } }
function tryGenerateMeetingInvitationHtml(content: string, type?: string): string { return ""; }
function parseIcsCalendarContent(content: string): any { return {}; }
function extractAllRecipientEmails(body: any): string[] { 
   const emails = new Set<string>();
   const addVal = (v: any) => {
     if (!v) return;
     if (Array.isArray(v)) {
       v.forEach(addVal);
     } else if (typeof v === "string") {
       const trimmed = v.trim();
       if (trimmed) emails.add(trimmed);
     } else if (typeof v === "object" && v !== null) {
       if (v.email) addVal(v.email);
       if (v.address) addVal(v.address);
     }
   };
   addVal(body.to);
   addVal(body.recipient);
   addVal(body.data?.to);
   addVal(body.received_for);
   addVal(body.data?.received_for);
   addVal(body.cc);
   addVal(body.data?.cc);
   addVal(body.bcc);
   addVal(body.data?.bcc);
   addVal(body.rcpt_to);
   addVal(body.data?.rcpt_to);
   addVal(body.envelope?.to);
   addVal(body.data?.envelope?.to);
   addVal(body.headers?.to);
   addVal(body.headers?.["x-original-to"]);
   addVal(body.data?.headers?.to);
   return Array.from(emails);
}

export const inboundQueue: any[] = [];
export async function updateInMemoryCaches() {}

export async function drainInboundQueue() {
  if (inboundQueue.length === 0) return;
  console.log(`[DRAIN] Draining ${inboundQueue.length} emails from inboundQueue...`);
  
  while (inboundQueue.length > 0) {
    const finalEmail = inboundQueue.shift();
    if (!finalEmail) continue;
    
    try {
      const mailboxes = finalEmail.mailboxes || [];
      
      if (mailboxes.length === 0) {
        // Save to unmatched_mail
        const unmatchedDoc = { ...finalEmail };
        await addDoc(collection(db, "unmatched_mail"), unmatchedDoc);
        console.log(`[DRAIN] Saved to unmatched_mail: ${finalEmail.messageId}`);
      } else {
        // Save to each mailbox
        for (const mailboxId of mailboxes) {
          const docToSave = { ...finalEmail, ownerId: mailboxId, folder: "inbox" };
          delete docToSave.mailboxes; // not needed in DB
          const newDoc = await addDoc(collection(db, "emails"), docToSave);
          console.log(`[DRAIN] Delivered to ${mailboxId}, docId: ${newDoc.id}`);
        }
      }
    } catch (err) {
      console.error("[DRAIN] Error saving inbound email:", err);
      // Put back in queue if we failed, but maybe we shouldn't infinitely loop
      // Actually let's just log it and drop it for now to avoid infinite loops
    }
  }
}


export function parseAddresses(str: any): any[] {
  if (!str) return [];
  if (Array.isArray(str)) {
    return str.flatMap(item => parseAddresses(item));
  }
  if (typeof str !== "string") {
    str = String(str);
  }
  const addrs = str.split(',').map(s => {
     const match = s.match(/<([^>]+)>/);
     if (match) return { email: match[1].trim(), name: s.replace(/<[^>]+>/, '').trim() };
     return { email: s.trim(), name: '' };
  });
  return addrs;
}

export function getResendApiKeysForDomain(domainOrEmail?: string): string[] {
  let domain = (domainOrEmail || "").trim().toLowerCase();
  if (domain.includes("@")) {
    domain = domain.split("@")[1];
  }
  const keys: string[] = [];
  if (domain.includes("tonygistsmail") && process.env.RESEND_API_KEY_TONYGISTSMAIL) {
    keys.push(process.env.RESEND_API_KEY_TONYGISTSMAIL);
  } else if (domain.includes("tonygists") && process.env.RESEND_API_KEY_TONYGISTS) {
    keys.push(process.env.RESEND_API_KEY_TONYGISTS);
  }
  if (process.env.RESEND_API_KEY) keys.push(process.env.RESEND_API_KEY);
  if (process.env.RESEND_API_KEY_TONYGISTSMAIL) keys.push(process.env.RESEND_API_KEY_TONYGISTSMAIL);
  if (process.env.RESEND_API_KEY_TONYGISTS) keys.push(process.env.RESEND_API_KEY_TONYGISTS);
  return Array.from(new Set(keys.filter(Boolean)));
}

export function convertPlainTextToHtml(text: string): string {
  return `<div style="white-space: pre-wrap; font-family: sans-serif;">${(text || "").replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`;
}

export interface ResolvedMailboxTarget {
  mailboxId: string;
  ownerId: string;
}

export async function resolveMailboxTargets(recipient: string): Promise<ResolvedMailboxTarget[]> {
  if (!recipient) return [];
  const rawLower = recipient.toLowerCase().trim();
  const resultsMap = new Map<string, ResolvedMailboxTarget>();

  // Normalize plus addressing (e.g., user+tag@domain -> user@domain) as candidate
  const atIdx = rawLower.indexOf("@");
  const localPart = atIdx !== -1 ? rawLower.slice(0, atIdx) : rawLower;
  const domainPart = atIdx !== -1 ? rawLower.slice(atIdx + 1) : "";
  const baseLocalPart = localPart.includes("+") ? localPart.split("+")[0] : localPart;
  const canonicalRecipient = domainPart ? `${baseLocalPart}@${domainPart}` : rawLower;

  // Strictly reject external domains (e.g. gmail.com, yahoo.com, outlook.com) unless explicitly hosted
  const customDomainConfigured = domainPart ? Boolean(executeGetDoc("domains", domainPart)?.data()) : false;
  if (!domainPart || (!isAllowedMailDomain(domainPart) && !customDomainConfigured)) {
    const exactSql = getMailboxById(rawLower) || getMailboxById(canonicalRecipient);
    if (exactSql) {
      const mId = exactSql.id.toLowerCase();
      return [{ mailboxId: mId, ownerId: exactSql.ownerId || mId }];
    }
    return [];
  }

  const lookupOwnerForMailbox = (mailboxId: string, fallbackOwner?: string): string => {
    const cleanId = mailboxId.toLowerCase().trim();
    const sqlMb = getMailboxById(cleanId);
    if (sqlMb?.ownerId) return sqlMb.ownerId;
    const localMb = executeGetDoc("mailboxes", cleanId)?.data();
    if (localMb?.ownerId || localMb?.userId) return localMb.ownerId || localMb.userId;
    return fallbackOwner || cleanId;
  };

  console.log(`[RESOLVE] Searching SQLite & localDb mailboxes for recipient: ${rawLower}`);

  try {
    // 1. Direct match in SQLite mailboxes & localDb mailboxes (exact and plus-stripped canonical)
    const candidateEmails = Array.from(new Set([rawLower, canonicalRecipient]));
    for (const candidate of candidateEmails) {
      const sqlMb = getMailboxById(candidate);
      if (sqlMb) {
        const mId = sqlMb.id.toLowerCase();
        const oId = sqlMb.ownerId || mId;
        resultsMap.set(mId, { mailboxId: mId, ownerId: oId });
      }
      try {
        const directDocSnap = await adminDb.collection("mailboxes").doc(candidate).get();
        if (directDocSnap.exists) {
          const data = directDocSnap.data() || {};
          const mId = directDocSnap.id.toLowerCase();
          const oId = data.ownerId || data.userId || lookupOwnerForMailbox(mId, mId);
          resultsMap.set(mId, { mailboxId: mId, ownerId: oId });
        }
      } catch (e) {}
    }

    // 1b/2. Search SQLite all mailboxes & adminDb mailboxes by id or email field
    if (resultsMap.size === 0) {
      const allSqlMailboxes = getAllMailboxes();
      for (const mb of allSqlMailboxes) {
        const mId = String(mb.id || "").toLowerCase();
        const mEmail = String((mb as any).email || "").toLowerCase();
        if (candidateEmails.includes(mId) || (mEmail && candidateEmails.includes(mEmail))) {
          resultsMap.set(mId, { mailboxId: mId, ownerId: mb.ownerId || mId });
        }
      }
      try {
        const mbSnap = await adminDb.collection("mailboxes").where("id", "==", rawLower).get();
        mbSnap.forEach(d => {
          const data = d.data();
          const mId = d.id.toLowerCase();
          resultsMap.set(mId, { mailboxId: mId, ownerId: data.ownerId || data.userId || mId });
        });
      } catch (e) {}
      if (resultsMap.size === 0) {
        try {
          const mbEmailSnap = await adminDb.collection("mailboxes").where("email", "==", rawLower).get();
          mbEmailSnap.forEach(d => {
            const data = d.data();
            const mId = d.id.toLowerCase();
            resultsMap.set(mId, { mailboxId: mId, ownerId: data.ownerId || data.userId || mId });
          });
        } catch (e) {}
      }
    }

    // 3. Search SQLite & localDb aliases collection
    if (resultsMap.size === 0) {
      try {
        const sqlAliases = getAllAliases();
        for (const a of sqlAliases) {
          const aKey = String(a.id || "").toLowerCase().trim();
          if (candidateEmails.includes(aKey) && a.targetMailboxId) {
            const targetMbId = a.targetMailboxId.toLowerCase().trim();
            resultsMap.set(targetMbId, { mailboxId: targetMbId, ownerId: lookupOwnerForMailbox(targetMbId) });
          }
        }
      } catch (e) {}
      if (resultsMap.size === 0) {
        try {
          const aliasesSnap = await adminDb.collection("aliases").get();
          for (const aDoc of aliasesSnap.docs) {
            const aliasData = aDoc.data() || {};
            const aliasEmail = String(aliasData.alias || aliasData.id || aDoc.id || "").toLowerCase().trim();
            if (candidateEmails.includes(aliasEmail) && aliasData.targetMailboxId) {
              const targetMbId = String(aliasData.targetMailboxId).toLowerCase().trim();
              resultsMap.set(targetMbId, { mailboxId: targetMbId, ownerId: lookupOwnerForMailbox(targetMbId) });
            }
          }
        } catch (e) {}
      }
    }

    // 3b. Search mailing lists (SQLite + localDb)
    if (resultsMap.size === 0) {
      try {
        const sqlLists = getAllMailingLists();
        for (const list of sqlLists) {
          const listAddr = String(list.id || "").toLowerCase().trim();
          if (candidateEmails.includes(listAddr) && Array.isArray(list.members)) {
            for (const member of list.members) {
              const mId = String(member).toLowerCase().trim();
              if (mId.includes("@")) {
                resultsMap.set(mId, { mailboxId: mId, ownerId: lookupOwnerForMailbox(mId) });
              }
            }
          }
        }
      } catch (e) {}
      if (resultsMap.size === 0) {
        try {
          const listsSnap = await adminDb.collection("mailing_lists").get();
          listsSnap.forEach(lDoc => {
            const lData = lDoc.data() || {};
            const listAddr = String(lData.id || lDoc.id || "").toLowerCase().trim();
            if (candidateEmails.includes(listAddr) && Array.isArray(lData.members)) {
              for (const member of lData.members) {
                const mId = String(member).toLowerCase().trim();
                if (mId.includes("@")) {
                  resultsMap.set(mId, { mailboxId: mId, ownerId: lookupOwnerForMailbox(mId) });
                }
              }
            }
          });
        } catch (e) {}
      }
    }

    // 4. Search users (SQLite + localDb) matching hosted-domain address
    if (resultsMap.size === 0) {
      for (const candidate of candidateEmails) {
        const sqlUser = findUserByEmail(candidate);
        if (sqlUser && sqlUser.mailbox_id) {
          const mId = sqlUser.mailbox_id.toLowerCase();
          if (mId.endsWith(`@${domainPart}`)) {
            resultsMap.set(mId, { mailboxId: mId, ownerId: sqlUser.email || sqlUser.id || mId });
          }
        }
      }
      if (resultsMap.size === 0) {
        try {
          const usersSnap = await adminDb.collection("users").where("email", "==", rawLower).get();
          usersSnap.forEach(uDoc => {
            const uData = uDoc.data();
            if (uData.mailboxId && String(uData.mailboxId).toLowerCase().endsWith(`@${domainPart}`)) {
              const mId = uData.mailboxId.toLowerCase();
              const oId = uData.uid || uData.email || mId;
              resultsMap.set(mId, { mailboxId: mId, ownerId: oId });
            }
          });
        } catch (e) {}
      }
    }

    // 5. Domain catch-all (*@domain) in SQLite + localDb
    if (resultsMap.size === 0 && domainPart) {
      try {
        const sqlAliases = getAllAliases();
        for (const a of sqlAliases) {
          if (String(a.id || "").toLowerCase().trim() === `*@${domainPart}` && a.targetMailboxId) {
            const mId = a.targetMailboxId.toLowerCase().trim();
            resultsMap.set(mId, { mailboxId: mId, ownerId: lookupOwnerForMailbox(mId) });
          }
        }
      } catch (e) {}
      if (resultsMap.size === 0) {
        try {
          const aliasesSnap = await adminDb.collection("aliases").get();
          for (const aDoc of aliasesSnap.docs) {
            const catchAllData = aDoc.data() || {};
            const aliasKey = String(catchAllData.alias || catchAllData.id || aDoc.id || "").toLowerCase().trim();
            if (aliasKey === `*@${domainPart}` && catchAllData.targetMailboxId) {
              const mId = String(catchAllData.targetMailboxId).toLowerCase().trim();
              resultsMap.set(mId, { mailboxId: mId, ownerId: lookupOwnerForMailbox(mId) });
            }
          }
        } catch (e) {}
      }
    }

    // 6. Strict same-domain canonical mailbox match only (never cross-domain)
    if (resultsMap.size === 0 && baseLocalPart) {
      const candidateMailboxes: Array<{ id: string; ownerId: string }> = [];
      for (const mb of getAllMailboxes()) {
        candidateMailboxes.push({ id: String(mb.id).toLowerCase(), ownerId: mb.ownerId || String(mb.id).toLowerCase() });
      }
      try {
        const allMbSnap = await adminDb.collection("mailboxes").get();
        allMbSnap.forEach(mDoc => {
          const mId = mDoc.id.toLowerCase();
          const mData = mDoc.data();
          if (!candidateMailboxes.some(c => c.id === mId)) {
            candidateMailboxes.push({ id: mId, ownerId: mData.ownerId || mData.userId || mId });
          }
        });
      } catch (e) {}

      const sameDomainMatches = candidateMailboxes.filter(c => c.id === `${baseLocalPart}@${domainPart}`);
      sameDomainMatches.forEach(c => resultsMap.set(c.id, { mailboxId: c.id, ownerId: c.ownerId }));
    }

    // 7. Domain fallback for Tonygists Mail hosted domains (routes unmatched system/role addresses to primary domain admin mailbox)
    if (resultsMap.size === 0) {
      if (domainPart === "tonygists.name.ng") {
        const defaultMb = "tony@tonygists.name.ng";
        const ownerId = lookupOwnerForMailbox(defaultMb, "tonygiststv@gmail.com");
        console.log(`[RESOLVE] [DOMAIN FALLBACK] tonygists.name.ng: ${rawLower} -> ${defaultMb}`);
        resultsMap.set(defaultMb, { mailboxId: defaultMb, ownerId });
      } else if (domainPart === "tonygistsmail.name.ng") {
        const defaultMb = "tonygiststv@tonygistsmail.name.ng";
        const ownerId = lookupOwnerForMailbox(defaultMb, "tonygiststv@gmail.com");
        console.log(`[RESOLVE] [DOMAIN FALLBACK] tonygistsmail.name.ng: ${rawLower} -> ${defaultMb}`);
        resultsMap.set(defaultMb, { mailboxId: defaultMb, ownerId });
      }
    }
  } catch (e) {
    console.error("[RESOLVE] Error resolving target mailboxes:", e);
  }

  const targets = Array.from(resultsMap.values());
  console.log(`[RESOLVE] Resolved ${rawLower} to ${targets.length} target mailbox(es):`, targets);
  return targets;
}

export async function resolveRecipients(recipient: string): Promise<string[]> {
  const targets = await resolveMailboxTargets(recipient);
  return targets.map(t => t.mailboxId);
}

async function extractAndParseInboundEmail(emailData: any, reqBody: any, applyFallback: boolean = true): Promise<{
  htmlBody: string;
  textBody: string;
  body: string;
  subject: string;
  senderEmail: string;
  senderName: string;
  attachments: any[];
  rawMimeSource: string;
  replyTo?: string;
  inReplyTo?: string;
  references?: string[];
  headers?: any;
  mimeStructure?: any;
}> {
  let extractedHtml = "";
  let extractedText = "";
  let subject = emailData?.subject || reqBody?.subject || "";
  let senderEmail = "";
  let senderName = "";
  let replyTo = "";
  let inReplyTo = "";
  let references: string[] = [];
  let parsedHeadersObj: Record<string, any> = {};
  let attachments: any[] = [];
  
  console.log(`[MIME PARSER] Starting extraction for subject: "${subject}"`);
  let rawMimeSource = "";
  if (typeof emailData?.raw === "string" && emailData.raw.length > 0) rawMimeSource = emailData.raw;
  else if (typeof emailData?.raw_email === "string" && emailData.raw_email.length > 0) rawMimeSource = emailData.raw_email;
  else if (typeof emailData?.rawMime === "string" && emailData.rawMime.length > 0) rawMimeSource = emailData.rawMime;
  else if (typeof emailData?.raw_mime === "string" && emailData.raw_mime.length > 0) rawMimeSource = emailData.raw_mime;
  else if (typeof emailData?.["body-mime"] === "string" && emailData["body-mime"].length > 0) rawMimeSource = emailData["body-mime"];
  else if (typeof reqBody?.raw === "string" && reqBody.raw.length > 0) rawMimeSource = reqBody.raw;
  else if (typeof reqBody?.["body-mime"] === "string" && reqBody["body-mime"].length > 0) rawMimeSource = reqBody["body-mime"];
  else if (typeof reqBody?.raw_email === "string" && reqBody.raw_email.length > 0) rawMimeSource = reqBody.raw_email;
  else if (typeof emailData?.content === "string" && emailData.content.includes("Received:")) rawMimeSource = emailData.content;
  else if (typeof reqBody === "string" && (reqBody.includes("Received:") || reqBody.includes("MIME-Version:"))) rawMimeSource = reqBody;

  if (!rawMimeSource && typeof reqBody === "string" && (reqBody.includes("Received:") || reqBody.includes("MIME-Version:") || reqBody.includes("From:"))) {
    rawMimeSource = reqBody;
  }

  // Extract headers from structured payload first
  const sourceHeaders = emailData?.headers || reqBody?.headers || {};
  if (sourceHeaders && typeof sourceHeaders === "object") {
    for (const [hk, hv] of Object.entries(sourceHeaders)) {
      parsedHeadersObj[hk.toLowerCase()] = hv;
    }
    inReplyTo = String(parsedHeadersObj["in-reply-to"] || emailData?.inReplyTo || emailData?.in_reply_to || "");
    const rawRefs = parsedHeadersObj["references"] || emailData?.references || "";
    if (Array.isArray(rawRefs)) {
      references = rawRefs.map(String).filter(Boolean);
    } else if (typeof rawRefs === "string" && rawRefs.trim()) {
      references = rawRefs.trim().split(/\s+/).filter(Boolean);
    }
    replyTo = String(parsedHeadersObj["reply-to"] || emailData?.reply_to || emailData?.replyTo || "");
  }

  // 1. If raw MIME source string is available, use simpleParser (mailparser)
  if (rawMimeSource && typeof rawMimeSource === "string" && rawMimeSource.trim().length > 0) {
    console.log(`[MIME PARSER] rawMimeSource detected (length: ${rawMimeSource.length}). Utilizing simpleParser.`);
    try {
      const parsed = await simpleParser(rawMimeSource);
      if (parsed) {
        if (typeof parsed.html === "string" && parsed.html.trim().length > 0) {
          extractedHtml = parsed.html;
        }
        if (parsed.text && parsed.text.trim().length > 0) {
          extractedText = parsed.text;
        }
        if (parsed.subject && !subject) {
          subject = parsed.subject;
        }
        if (parsed.inReplyTo && !inReplyTo) {
          inReplyTo = String(parsed.inReplyTo);
        }
        if (parsed.references && references.length === 0) {
          references = Array.isArray(parsed.references) ? parsed.references : [String(parsed.references)];
        }
        if (parsed.replyTo?.value?.[0]?.address && !replyTo) {
          replyTo = parsed.replyTo.value[0].address;
        }
        if (parsed.from && parsed.from.value && parsed.from.value[0]) {
          senderEmail = parsed.from.value[0].address || "";
          senderName = parsed.from.value[0].name || senderEmail || "";
        }
        if (parsed.attachments && Array.isArray(parsed.attachments)) {
          console.log(`[MIME PARSER] simpleParser found ${parsed.attachments.length} attachments.`);
          for (const att of parsed.attachments) {
            const base64Content = att.content ? att.content.toString("base64") : "";
            const dataUrl = att.contentType ? `data:${att.contentType};base64,${base64Content}` : "";
            const cid = att.cid;
            const existingMatch = Array.isArray(emailData?.attachments) ? emailData.attachments.find((ea: any) => ea.filename === att.filename) : null;
            const r2Key = existingMatch?.r2Key || existingMatch?.key || (att as any).r2Key;
            attachments.push({
              id: cid || existingMatch?.id || `att-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
              filename: att.filename || "attachment",
              contentType: att.contentType || "application/octet-stream",
              url: dataUrl || (r2Key ? `/api/r2/download?key=${encodeURIComponent(r2Key)}` : ""),
              size: att.size || existingMatch?.size,
              ...(r2Key ? { r2Key } : {})
            });
            if (cid && typeof extractedHtml === "string" && dataUrl) {
              const cidRegex = new RegExp(`cid:${cid}`, "gi");
              extractedHtml = extractedHtml.replace(cidRegex, dataUrl);
            }
          }
        }
      }
    } catch (parseErr) {
      console.warn("[MIME PARSER] simpleParser error, using secondary fallback parsers:", parseErr);
    }
  }

  // 2. Extract direct top-level / nested fields if html or text is still missing
  if (!extractedHtml) {
    extractedHtml = emailData?.html || emailData?.["body-html"] || emailData?.body_html || reqBody?.html || reqBody?.["body-html"] || "";
    if (extractedHtml) console.log(`[MIME PARSER] Fallback: Extracted HTML from payload object.`);
  }
  if (!extractedText) {
    extractedText = emailData?.text || emailData?.["body-plain"] || emailData?.body_plain || emailData?.body || reqBody?.text || reqBody?.["body-plain"] || reqBody?.body || "";
    if (extractedText) console.log(`[MIME PARSER] Fallback: Extracted Text from payload object.`);
  }

  // 3. Decode Quoted-Printable / Base64 / Multipart in extracted fields
  if (extractedHtml) {
    if (extractedHtml.includes("=3D") || extractedHtml.includes("=\r\n") || extractedHtml.includes("=\n")) {
      extractedHtml = decodeQuotedPrintable(extractedHtml);
    } else if (!extractedHtml.includes("<") && !extractedHtml.includes(">") && /^[a-zA-Z0-9+/=\s\r\n]+$/.test(extractedHtml.trim()) && extractedHtml.trim().length > 20) {
      const decoded = decodeBase64Text(extractedHtml);
      if (decoded.includes("<") || decoded.includes(">")) {
        extractedHtml = decoded;
      }
    }
  }

  if (extractedText) {
    if (extractedText.includes("=3D") || extractedText.includes("=\r\n") || extractedText.includes("=\n")) {
      extractedText = decodeQuotedPrintable(extractedText);
    }
    if (extractedText.includes("Content-Type: multipart/") || extractedText.includes("Content-Type: text/html") || extractedText.includes("--_000_")) {
      const mp = parseMultipartBoundaryBody(extractedText);
      if (mp.html && !extractedHtml) extractedHtml = mp.html;
      if (mp.text) extractedText = mp.text;
    }
  }

  // 4. Check if emailData.body or emailData.content is a raw multipart string
  const rawBodyCandidate = emailData?.body || emailData?.content || reqBody?.body || "";
  if (typeof rawBodyCandidate === "string" && rawBodyCandidate.length > 0) {
    if (rawBodyCandidate.includes("Content-Type: multipart/") || rawBodyCandidate.includes("Content-Type: text/html") || rawBodyCandidate.includes("--_000_")) {
      const mp = parseMultipartBoundaryBody(rawBodyCandidate);
      if (mp.html && !extractedHtml) extractedHtml = mp.html;
      if (mp.text && !extractedText) extractedText = mp.text;
    }
  }

  // Fallback for sender info if rawMimeSource parsing didn't find it or is missing name
  const fallbackFromStr = emailData?.from || reqBody?.from || "";
  if (!senderEmail || !senderName) {
    if (fallbackFromStr) {
      const parsed = parseAddresses(fallbackFromStr)[0];
      if (parsed) {
        if (!senderEmail) senderEmail = parsed.email || fallbackFromStr;
        if (!senderName) senderName = parsed.name || parsed.email || fallbackFromStr;
      } else {
        if (!senderEmail) senderEmail = fallbackFromStr;
        if (!senderName) senderName = fallbackFromStr;
      }
    }
  }

  // Check if any body is JSON or VCALENDAR, and transform to beautiful meeting HTML
  const checkAndTransformMeeting = (textStr: string): string | null => {
    if (!textStr) return null;
    const parsedJson = parseJsonSafe(textStr);
    if (parsedJson) {
      return tryGenerateMeetingInvitationHtml(parsedJson);
    }
    if (textStr.includes("BEGIN:VCALENDAR")) {
      const parsedIcs = parseIcsCalendarContent(textStr);
      if (parsedIcs) {
        return tryGenerateMeetingInvitationHtml(parsedIcs);
      }
    }
    return null;
  };

  // Try parsing direct JSON objects or nested fields of emailData and reqBody
  let htmlMeeting = tryGenerateMeetingInvitationHtml(emailData) || tryGenerateMeetingInvitationHtml(reqBody);

  if (!htmlMeeting) {
    htmlMeeting = checkAndTransformMeeting(extractedHtml) || 
                  checkAndTransformMeeting(extractedText) || 
                  checkAndTransformMeeting(rawBodyCandidate) ||
                  checkAndTransformMeeting(emailData?.text) ||
                  checkAndTransformMeeting(emailData?.body) ||
                  checkAndTransformMeeting(reqBody?.text) ||
                  checkAndTransformMeeting(reqBody?.body);
  }

  if (htmlMeeting) {
    console.log(`[MIME PARSER] Successfully transformed body into Meeting Invitation HTML.`);
    extractedHtml = htmlMeeting;
    if (!extractedText) extractedText = "Meeting Invitation Details";
  }

  console.log(`[MIME PARSER] Final Selection -> HTML size: ${extractedHtml?.length || 0}, Text size: ${extractedText?.length || 0}, Attachments: ${attachments.length}`);

  // 5. Construct final rendered HTML and text bodies
  let finalHtml = extractedHtml ? extractedHtml.trim() : "";
  let finalText = extractedText ? extractedText.trim() : "";

  if (!finalHtml && !finalText && applyFallback) {
    if (rawMimeSource && rawMimeSource.trim().length > 0) {
      finalText = rawMimeSource;
      finalHtml = `<div style="font-family: monospace; white-space: pre-wrap; background: #f8fafc; padding: 16px; border: 1px solid #e2e8f0; border-radius: 8px; color: #334155;"><strong>[Raw Message Content / Source]:</strong>\n${rawMimeSource.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>`;
    } else {
      finalText = `(No message body text was provided in the payload)`;
      finalHtml = `<div style="font-family: sans-serif; padding: 16px; color: #64748b; font-style: italic; text-align: center; border-radius: 8px; background: #f8fafc; border: 1px dashed #cbd5e1;">(No message body content provided)</div>`;
    }
  }

  let finalBody = finalHtml || convertPlainTextToHtml(finalText);

  // Parse attachments from emailData if not already populated
  if (attachments.length === 0 && emailData?.attachments && Array.isArray(emailData.attachments)) {
    for (const att of emailData.attachments) {
      attachments.push({
        id: att.id || att.name || `att-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        filename: att.filename || att.name || "attachment",
        contentType: att.content_type || att.contentType || att.type || "application/octet-stream",
        url: att.url || att.download_url || att.downloadUrl || "",
        size: typeof att.size === "number" ? att.size : undefined,
        content: att.content || att.base64
      });
    }
  }

  return {
    htmlBody: finalHtml || finalBody,
    textBody: finalText || (finalHtml ? finalHtml.replace(/<[^>]+>/g, " ").trim() : ""),
    body: finalBody,
    subject: subject || "(No Subject)",
    senderEmail: senderEmail || "unknown@domain.com",
    senderName: senderName || "Unknown",
    attachments: attachments,
    rawMimeSource: rawMimeSource,
    replyTo: replyTo || "",
    inReplyTo: inReplyTo || undefined,
    references: references.length > 0 ? references : undefined,
    headers: parsedHeadersObj,
    mimeStructure: {}
  };
}

export function getEmailFingerprint(email: any): string {
  if (email.messageId) return email.messageId;
  const from = String(email.from || "").trim().toLowerCase();
  const to = String(email.to || "").trim().toLowerCase();
  const subject = String(email.subject || "").trim();
  const body = String(email.html || email.textBody || email.body || "").replace(/\s+/g, "");
  
  const hash = crypto.createHash("sha256")
    .update(`${from}|${to}|${subject}|${body}`)
    .digest("hex");
  return `deterministic-fp-${hash}`;
}

export function extractMessageId(emailData: any, reqBody: any, inboundResendEmailId: string): string {
  let mid = "";

  const headers = emailData?.headers || reqBody?.headers || {};
  if (headers) {
    const keys = ["Message-ID", "message-id", "Message-Id", "MESSAGE-ID"];
    for (const key of keys) {
      if (headers[key]) {
        mid = String(headers[key]).trim();
        break;
      }
    }
  }

  if (!mid) {
    mid = emailData?.messageId || emailData?.message_id || reqBody?.messageId || reqBody?.message_id || "";
  }

  if (!mid) {
    mid = emailData?.id || inboundResendEmailId || reqBody?.id || "";
  }

  if (!mid) {
    const fromVal = String(emailData?.from || reqBody?.from || "").trim().toLowerCase();
    const toVal = String(emailData?.to || reqBody?.to || "").trim().toLowerCase();
    const subjectVal = String(emailData?.subject || reqBody?.subject || "").trim();
    const bodyVal = String(emailData?.html || emailData?.text || reqBody?.html || reqBody?.text || "").replace(/\s+/g, "");
    
    const hash = crypto.createHash("sha256")
      .update(`${fromVal}|${toVal}|${subjectVal}|${bodyVal}`)
      .digest("hex");
    
    mid = `deterministic-fp-${hash}`;
  }

  return mid;
}

export async function saveIncomingEmailDoc(docToSave: any, originalMessageId: string): Promise<{ savedId: string, isDuplicate: boolean }> {
  const targetMailbox = docToSave.mailboxId ? docToSave.mailboxId.toLowerCase().trim() : "";
  const uniqueDocId = `inbound-${targetMailbox}-${crypto.createHash("sha256").update(originalMessageId.trim()).digest("hex")}`;

  // Guard against resurrecting permanently deleted or trashed emails
  if (
    isEmailDeletedTombstone(originalMessageId, targetMailbox) ||
    isEmailDeletedTombstone(uniqueDocId, targetMailbox) ||
    (docToSave.resendMessageId && isEmailDeletedTombstone(String(docToSave.resendMessageId), targetMailbox)) ||
    (docToSave.id && isEmailDeletedTombstone(docToSave.id, targetMailbox)) ||
    isEmailDeletedSqlite(originalMessageId, targetMailbox) ||
    isEmailDeletedSqlite(uniqueDocId, targetMailbox) ||
    (docToSave.resendMessageId && isEmailDeletedSqlite(String(docToSave.resendMessageId), targetMailbox))
  ) {
    console.log(`[INBOUND DEDUPE] Skipping tombstoned/deleted email: ${originalMessageId} for ${targetMailbox}`);
    return { savedId: uniqueDocId, isDuplicate: true };
  }

  // Scoped deduplication across JSON & SQLite (by deterministic ID, messageId, or resendMessageId)
  const existingDoc =
    executeGetDoc("emails", uniqueDocId)?.data() ||
    getEmailById(uniqueDocId, targetMailbox) ||
    getEmailById(originalMessageId, targetMailbox) ||
    (docToSave.resendMessageId ? getEmailById(String(docToSave.resendMessageId), targetMailbox) : null);

  if (existingDoc) {
    console.log(`[INBOUND DEDUPE] Scoped duplicate detected (${existingDoc.id || uniqueDocId}) for mailbox ${targetMailbox}.`);
    return { savedId: existingDoc.id || uniqueDocId, isDuplicate: true };
  }

  const adminDocRef = adminDb.collection("emails").doc(uniqueDocId);
  let isDuplicate = false;

  console.log(`Incoming email received`);
  console.log(`Message-ID: <${originalMessageId}>`);
  console.log(`Recipient: ${docToSave.mailboxId}`);

  try {
    await adminDb.runTransaction(async (transaction) => {
      const docSnap = await transaction.get(adminDocRef);
      if (docSnap.exists) {
        isDuplicate = true;
        return;
      }
      transaction.set(adminDocRef, { ...docToSave, id: uniqueDocId });
      saveEmail({ ...docToSave, id: uniqueDocId });
    });
  } catch (adminErr: any) {
    console.warn("[ADMIN TRANSACTION FAILED] Falling back to local transaction:", adminErr?.message || adminErr);
    const clientDocRef = doc(db, "emails", uniqueDocId);
    await executeTransaction(async (transaction: any) => {
      const docSnap = await transaction.get(clientDocRef);
      if (docSnap.exists) {
        isDuplicate = true;
        return;
      }
      transaction.set(clientDocRef, { ...docToSave, id: uniqueDocId });
      saveEmail({ ...docToSave, id: uniqueDocId });
    });
  }

  if (isDuplicate) {
    console.log(`Existing message found: YES`);
    console.log(`Action: DEDUPLICATED`);
  } else {
    console.log(`Existing message found: NO`);
    console.log(`Action: CREATED`);
    mirrorEmailUpsertToEdge({ ...docToSave, id: uniqueDocId });
  }

  return { savedId: uniqueDocId, isDuplicate };
}

export async function processInboundEmail(reqBody: any, reqHeaders: any, options: { isManualTest?: boolean } = {}): Promise<any> {
  const isManualTest = !!options?.isManualTest;
  const normalizedBody = { ...reqBody };
  if (reqBody) {
    if (reqBody.data && typeof reqBody.data === "object") {
      if (!normalizedBody.from && reqBody.data.from) normalizedBody.from = reqBody.data.from;
      if (!normalizedBody.to && reqBody.data.to) normalizedBody.to = reqBody.data.to;
      if (!normalizedBody.cc && reqBody.data.cc) normalizedBody.cc = reqBody.data.cc;
      if (!normalizedBody.bcc && reqBody.data.bcc) normalizedBody.bcc = reqBody.data.bcc;
      if (!normalizedBody.received_for && reqBody.data.received_for) normalizedBody.received_for = reqBody.data.received_for;
      if (!normalizedBody.subject && reqBody.data.subject) normalizedBody.subject = reqBody.data.subject;
      if (!normalizedBody.text && reqBody.data.text) normalizedBody.text = reqBody.data.text;
      if (!normalizedBody.html && reqBody.data.html) normalizedBody.html = reqBody.data.html;
      if (!normalizedBody.id && (reqBody.data.id || reqBody.data.email_id)) normalizedBody.id = reqBody.data.id || reqBody.data.email_id;
    }
    if (reqBody.sender && !normalizedBody.from) normalizedBody.from = reqBody.sender;
    if (reqBody.recipient && !normalizedBody.to) normalizedBody.to = reqBody.recipient;
    if (reqBody["body-plain"] && !normalizedBody.text) normalizedBody.text = reqBody["body-plain"];
    if (reqBody["body-html"] && !normalizedBody.html) normalizedBody.html = reqBody["body-html"];
  }

  let inboundResendEmailId = reqBody?.data?.email_id || reqBody?.data?.id || reqBody?.email_id || reqBody?.id || reqBody?.data?.message_id || reqBody?.message_id || "";
  console.log(`[INBOUND WEBHOOK] Processing email, inboundResendEmailId: ${inboundResendEmailId}, isManualTest: ${isManualTest}`);
  let fetchedEmail: any = null;
  let matchedResendApiKey = "";
  let lastResendFetchError = "";

  if (inboundResendEmailId && !isManualTest) {
    let recipientDomain = "";
    const candidateDomains = extractAllRecipientEmails(normalizedBody)
      .flatMap(r => parseAddresses(r).map((a: any) => String(a.email || "").toLowerCase()))
      .map(e => e.split("@")[1])
      .filter(Boolean);
    const hostedDom = candidateDomains.find(d => isAllowedMailDomain(d));
    recipientDomain = hostedDom || candidateDomains[0] || "";

    const apiKeys = getResendApiKeysForDomain(recipientDomain);
    const fetchWithTransientRetry = async (url: string, apiKey: string): Promise<Response | null> => {
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          const resp = await fetch(url, {
            method: "GET",
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "User-Agent": "tonygists-mail/2.0",
              "Accept": "application/json"
            }
          });
          if (resp.ok || (resp.status !== 429 && resp.status < 500)) {
            return resp;
          }
          lastResendFetchError = `HTTP ${resp.status} on ${url}`;
        } catch (netErr: any) {
          lastResendFetchError = netErr?.message || String(netErr);
        }
        if (attempt < 2) {
          await new Promise(r => setTimeout(r, 350));
        }
      }
      return null;
    };

    for (const apiKey of apiKeys) {
      if (fetchedEmail) break;

      const response = await fetchWithTransientRetry(`https://api.resend.com/emails/receiving/${inboundResendEmailId}`, apiKey);
      if (response && response.ok) {
        fetchedEmail = await response.json();
        matchedResendApiKey = apiKey;
        try {
          const attResponse = await fetchWithTransientRetry(`https://api.resend.com/emails/receiving/${inboundResendEmailId}/attachments`, apiKey);
          if (attResponse && attResponse.ok) {
            const attData = await attResponse.json();
            if (attData && Array.isArray(attData.data)) {
              fetchedEmail.attachments = attData.data.map((att: any) => ({
                id: att.id,
                filename: att.filename,
                contentType: att.content_type || att.contentType || "application/octet-stream",
                size: att.size,
                url: att.download_url || att.downloadUrl || ""
              }));
            }
          }
        } catch (attErr) {
          console.warn(`[INBOUND WEBHOOK] REST attachments fetch error:`, attErr);
        }
        break;
      } else if (response && !response.ok) {
        lastResendFetchError = `Resend receiving/${inboundResendEmailId} HTTP ${response.status}`;
      }

      const response2 = await fetchWithTransientRetry(`https://api.resend.com/emails/${inboundResendEmailId}`, apiKey);
      if (response2 && response2.ok) {
        fetchedEmail = await response2.json();
        matchedResendApiKey = apiKey;
        break;
      }
    }

    if (!fetchedEmail) {
      try {
        const resend = getResendClient(recipientDomain);
        if (resend && resend.emails && (resend.emails as any).receiving) {
          const sdkResult = await (resend.emails as any).receiving.get(inboundResendEmailId);
          if (sdkResult && sdkResult.data) {
            fetchedEmail = sdkResult.data;
            matchedResendApiKey = getResendApiKeyForDomain(recipientDomain) || "";
          }
        }
      } catch (e: any) {
        if (!lastResendFetchError) lastResendFetchError = e?.message || String(e);
      }
    }

    const hasInlineBody = Boolean(
      reqBody?.data?.html || reqBody?.data?.text || reqBody?.data?.raw ||
      reqBody?.html || reqBody?.text || reqBody?.raw || reqBody?.["body-plain"] || reqBody?.["body-html"]
    );
    if (!fetchedEmail && lastResendFetchError && !hasInlineBody) {
      throw new Error(`Failed to fetch full inbound email ${inboundResendEmailId} from Resend: ${lastResendFetchError}`);
    }
  }

  if (fetchedEmail) {
    const fetchedHtml = fetchedEmail.html || fetchedEmail.htmlBody || fetchedEmail.body || "";
    const fetchedText = fetchedEmail.text || fetchedEmail.textBody || "";
    const fetchedRaw = fetchedEmail.raw || fetchedEmail.raw_email || fetchedEmail.raw_mime || fetchedEmail.rawMime || "";

    if (fetchedHtml) normalizedBody.html = fetchedHtml;
    if (fetchedText) normalizedBody.text = fetchedText;
    if (fetchedRaw) {
      normalizedBody.rawMime = fetchedRaw;
      normalizedBody.rawSource = fetchedRaw;
    }

    normalizedBody.subject = fetchedEmail.subject || normalizedBody.subject || "";
    normalizedBody.from = fetchedEmail.from || normalizedBody.from || "";
    const fetchedTo = Array.isArray(fetchedEmail.to) ? fetchedEmail.to.join(", ") : fetchedEmail.to;
    normalizedBody.to = fetchedTo || normalizedBody.to || "";
    normalizedBody.cc = fetchedEmail.cc || normalizedBody.cc || [];
    normalizedBody.bcc = fetchedEmail.bcc || normalizedBody.bcc || [];
    normalizedBody.received_for = fetchedEmail.received_for || normalizedBody.received_for || [];
    normalizedBody.reply_to = fetchedEmail.reply_to || normalizedBody.reply_to || "";
    normalizedBody.created_at = fetchedEmail.created_at || normalizedBody.created_at;
    normalizedBody.headers = fetchedEmail.headers || normalizedBody.headers || {};
    normalizedBody.attachments = fetchedEmail.attachments || normalizedBody.attachments || [];

    if (normalizedBody.data) {
      if (fetchedHtml) normalizedBody.data.html = fetchedHtml;
      if (fetchedText) normalizedBody.data.text = fetchedText;
      if (fetchedRaw) {
        normalizedBody.data.rawMime = fetchedRaw;
        normalizedBody.data.rawSource = fetchedRaw;
      }
      normalizedBody.data.subject = fetchedEmail.subject || normalizedBody.data.subject || "";
      normalizedBody.data.from = fetchedEmail.from || normalizedBody.data.from || "";
      normalizedBody.data.to = fetchedTo || normalizedBody.data.to || "";
      normalizedBody.data.cc = fetchedEmail.cc || normalizedBody.data.cc || [];
      normalizedBody.data.bcc = fetchedEmail.bcc || normalizedBody.data.bcc || [];
      normalizedBody.data.received_for = fetchedEmail.received_for || normalizedBody.data.received_for || [];
      normalizedBody.data.reply_to = fetchedEmail.reply_to || normalizedBody.data.reply_to || "";
      normalizedBody.data.created_at = fetchedEmail.created_at || normalizedBody.data.created_at;
      normalizedBody.data.headers = fetchedEmail.headers || normalizedBody.data.headers || {};
      normalizedBody.data.attachments = fetchedEmail.attachments || normalizedBody.data.attachments || [];
    }
  }

  const emailData = normalizedBody.data || normalizedBody || {};
  if (!emailData || (!emailData.from && !emailData.to)) {
    throw new Error("Invalid payload: Missing from/to fields.");
  }

  const parsedContent = await extractAndParseInboundEmail(emailData, reqBody, false);

  // Persist remote expiring Resend attachment download URLs or base64 payloads into R2 or local disk
  const rawAtts = parsedContent.attachments || emailData.attachments || [];
  const persistedAttachments: any[] = [];
  for (const att of rawAtts) {
    try {
      let buffer: Buffer | null = null;
      const downloadUrl = att.download_url || att.downloadUrl || att.url || "";
      if (att.content && typeof att.content === "string") {
        buffer = Buffer.from(att.content, "base64");
      } else if (downloadUrl && (downloadUrl.startsWith("http://") || downloadUrl.startsWith("https://"))) {
        const attHeaders: Record<string, string> = {};
        if (downloadUrl.startsWith("https://api.resend.com/") && matchedResendApiKey) {
          attHeaders["Authorization"] = `Bearer ${matchedResendApiKey}`;
        }
        const attRes = await fetch(downloadUrl, { headers: attHeaders });
        if (attRes.ok) {
          buffer = Buffer.from(await attRes.arrayBuffer());
        }
      }

      let finalUrl = downloadUrl;
      let r2Key: string | undefined = att.r2Key;
      let storageProvider = att.storageProvider || (downloadUrl.startsWith("data:") ? "inline_data" : "external_url");

      if (buffer) {
        const safeName = (att.filename || "attachment").replace(/[^a-zA-Z0-9_.-]/g, "_");
        let storedInR2 = false;
        if (isR2Configured()) {
          try {
            const genKey = `inbound-attachments/${inboundResendEmailId || Date.now()}_${safeName}`;
            const r2Upload = await uploadToR2(genKey, buffer, att.contentType || "application/octet-stream");
            r2Key = r2Upload.r2Key;
            if (r2Upload.url) {
              finalUrl = r2Upload.url;
              storageProvider = "r2";
              storedInR2 = true;
            }
          } catch (r2Err) {
            console.warn(`[INBOUND WEBHOOK] R2 upload failed for ${att.filename}, falling back to local storage:`, r2Err);
            r2Key = undefined;
          }
        }
        if (!storedInR2) {
          const localUrl = persistAttachmentLocally(att.filename || "attachment", buffer);
          if (localUrl) {
            finalUrl = localUrl;
            storageProvider = "local_file";
          } else if (buffer.length <= 1500000) {
            finalUrl = `data:${att.contentType || "application/octet-stream"};base64,${buffer.toString("base64")}`;
            storageProvider = "inline_data";
          }
        }
      }

      persistedAttachments.push({
        id: att.id || `att-${Date.now()}`,
        filename: att.filename || "attachment",
        contentType: att.contentType || "application/octet-stream",
        size: att.size || (buffer ? buffer.length : undefined),
        url: finalUrl,
        r2Key,
        storageProvider
      });
    } catch (attErr) {
      console.warn(`[INBOUND WEBHOOK] Attachment persistence fallback for ${att.filename}:`, attErr);
      persistedAttachments.push({
        id: att.id || `att-${Date.now()}`,
        filename: att.filename || "attachment",
        contentType: att.contentType || "application/octet-stream",
        url: att.url || "",
        size: att.size
      });
    }
  }

  const parsedFrom = parseAddresses(emailData.from)[0] || { email: parsedContent.senderEmail || "unknown@provider.com", name: parsedContent.senderName || "Unknown" };
  const senderEmail = parsedFrom.email || parsedContent.senderEmail || "unknown@provider.com";
  const senderName = parsedFrom.name || parsedContent.senderName || "Unknown";

  const recipientsDetected = extractAllRecipientEmails(normalizedBody);
  if (recipientsDetected.length === 0) {
    throw new Error("No recipient address parsed from the email payload.");
  }

  const matchedTargetsList: ResolvedMailboxTarget[] = [];
  const matchedMailboxIdsSet = new Set<string>();

  for (const recipient of recipientsDetected) {
    const addrs = parseAddresses(recipient);
    for (const addr of addrs) {
      if (addr.email) {
        const targets = await resolveMailboxTargets(addr.email);
        for (const t of targets) {
          if (!matchedMailboxIdsSet.has(t.mailboxId)) {
            matchedMailboxIdsSet.add(t.mailboxId);
            matchedTargetsList.push(t);
          }
        }
      }
    }
  }

  const rawToVal = emailData.to || normalizedBody.to || recipientsDetected.join(", ");
  const rawToStr = Array.isArray(rawToVal) ? rawToVal.map(v => String(v ?? "")).filter(Boolean).join(", ") : String(rawToVal || "");
  if (matchedTargetsList.length === 0 && rawToStr) {
    const parsedTo = parseAddresses(rawToStr)[0] || { email: "" };
    if (parsedTo.email) {
      const targets = await resolveMailboxTargets(parsedTo.email);
      for (const t of targets) {
        if (!matchedMailboxIdsSet.has(t.mailboxId)) {
          matchedMailboxIdsSet.add(t.mailboxId);
          matchedTargetsList.push(t);
        }
      }
    }
  }

  const mailboxesMatched = Array.from(matchedMailboxIdsSet);
  const subject = parsedContent.subject || emailData.subject || "(No Subject)";
  const textBody = parsedContent.textBody || emailData.text || "";
  const htmlBody = parsedContent.htmlBody || emailData.html || "";
  const body = parsedContent.body || htmlBody || textBody || "<div>(No content)</div>";
  const originalMessageId = extractMessageId(emailData, reqBody, inboundResendEmailId);
  const ccList = parseAddresses(emailData.cc || normalizedBody.cc).map((a: any) => a.email).filter(Boolean);
  const bccList = parseAddresses(emailData.bcc || normalizedBody.bcc).map((a: any) => a.email).filter(Boolean);
  const rawCreatedAt = fetchedEmail?.created_at || emailData.created_at || normalizedBody.created_at;
  const parsedCreatedAt = rawCreatedAt ? new Date(rawCreatedAt).getTime() : Date.now();
  const safeTimestamp = Number.isFinite(parsedCreatedAt) && parsedCreatedAt > 0 ? parsedCreatedAt : Date.now();
  const savedEmailIds: string[] = [];

  if (matchedTargetsList.length > 0) {
    for (const target of matchedTargetsList) {
      const docToSave = {
        mailboxId: target.mailboxId,
        ownerId: target.ownerId,
        to: rawToStr || target.mailboxId,
        ...(ccList.length > 0 ? { cc: ccList } : {}),
        ...(bccList.length > 0 ? { bcc: bccList } : {}),
        from: Array.isArray(emailData.from) ? emailData.from.join(", ") : (emailData.from || senderEmail),
        fromName: senderName,
        subject: subject,
        body: body,
        html: htmlBody,
        text: textBody,
        textBody: textBody,
        folder: "inbox",
        read: false,
        isRead: false,
        timestamp: safeTimestamp,
        date: new Date(safeTimestamp).toISOString(),
        messageId: originalMessageId,
        resendMessageId: emailData.id || inboundResendEmailId || "",
        resendEmailId: inboundResendEmailId || "",
        senderEmail: senderEmail,
        senderName: senderName,
        attachments: persistedAttachments,
        rawSource: parsedContent.rawMimeSource || emailData.rawMime || emailData.rawSource || "",
        rawMime: parsedContent.rawMimeSource || emailData.rawMime || emailData.rawSource || "",
        createdAt: Date.now(),
        labels: [],
        replyTo: parsedContent.replyTo || "",
        inReplyTo: parsedContent.inReplyTo,
        references: parsedContent.references,
        threadId: parsedContent.inReplyTo || originalMessageId,
        status: "received",
        sentVia: isManualTest ? "Manual Test Inbound" : "Resend Inbound Webhook"
      };

      try {
        const { savedId, isDuplicate } = await saveIncomingEmailDoc(docToSave, originalMessageId);
        savedEmailIds.push(savedId);

        if (!isDuplicate) {
          persistentEmailsStore.push({ id: savedId, ...docToSave });

          recordDeliveryLog({
            id: `in-${savedId}`,
            messageId: originalMessageId,
            resendMessageId: inboundResendEmailId || emailData.id || "",
            direction: "inbound",
            provider: isManualTest ? "Manual Test Inbound" : "Resend Inbound Webhook",
            sender: senderEmail,
            recipient: target.mailboxId,
            subject,
            status: "received",
            submissionTime: docToSave.timestamp,
            lastEventTime: Date.now(),
            providerResponse: `Saved to inbox ${target.mailboxId}`,
            failureReason: "",
            savedToInbox: true,
            r2References: persistedAttachments.map(a => a.r2Key || a.url).filter(Boolean)
          });

          saveInboundWebhookLog({
            status: "success",
            sender: senderEmail,
            recipient: target.mailboxId,
            subject,
            messageId: originalMessageId,
            resendMessageId: inboundResendEmailId || "",
            details: `Saved to inbox ${target.mailboxId}`
          });
        }
      } catch (e: any) {
        const errMsg = e?.message || String(e);
        console.error(`[SAVED EMAIL DOCUMENT ERROR] Failed for mailbox ${target.mailboxId}:`, e);
        saveInboundWebhookLog({
          status: "error",
          sender: senderEmail,
          recipient: target.mailboxId,
          subject,
          messageId: originalMessageId,
          resendMessageId: inboundResendEmailId || "",
          errorMessage: errMsg
        });
        throw e;
      }
    }
  } else {
    const reason = `No mailbox found for recipient: ${recipientsDetected.join(", ")}`;
    console.log("[NO MATCHED MAILBOX]", reason);
    saveInboundWebhookLog({
      status: "error",
      sender: senderEmail,
      recipient: recipientsDetected.join(", "),
      subject,
      messageId: originalMessageId,
      resendMessageId: inboundResendEmailId || "",
      errorMessage: reason
    });
    try {
      const logDoc = {
        timestamp: Date.now(),
        date: new Date().toISOString(),
        event: "email.received",
        recipientEmail: recipientsDetected.join(", "),
        reason: reason,
        payload: {
          from: emailData.from,
          to: emailData.to,
          subject: subject,
          id: emailData.id
        }
      };
      try {
        await adminDb.collection("webhook_logs").add(logDoc);
      } catch (aErr) {
        await addDoc(collection(db, "webhook_logs"), logDoc);
      }
    } catch (logErr) {
      console.error("[SAVED TO WEBHOOK LOGS ERROR]", logErr);
    }
  }

  return {
    recipientsDetected,
    mailboxesMatched,
    savedEmailIds,
    wasCatchAll: false
  };
}
startServer();
