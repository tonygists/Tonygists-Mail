/**
 * Tonygists Mail — Cloudflare Worker API & Static Asset Server
 * Runs on Cloudflare Edge Runtime with native D1, R2, KV, and ASSETS bindings.
 */

export interface Env {
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  DB?: any; // D1Database
  ATTACHMENTS_BUCKET?: any; // R2Bucket
  MAIL_KV?: any; // KVNamespace
  APP_URL?: string;
  CUSTOM_DOMAIN?: string;
  RESEND_API_KEY?: string;
  RESEND_API_KEY_TONYGISTSMAIL?: string;
  RESEND_API_KEY_TONYGISTS?: string;
  RESEND_WEBHOOK_SECRET?: string;
  INBOUND_WEBHOOK_SECRET?: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  ALLOWED_MAIL_DOMAINS?: string;
}

function jsonResponse(data: any, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, svix-id, svix-timestamp, svix-signature",
      ...headers
    }
  });
}

function corsPreflightResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, svix-id, svix-timestamp, svix-signature",
      "Access-Control-Max-Age": "86400"
    }
  });
}

export default {
  async fetch(request: Request, env: Env, ctx: any): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method.toUpperCase();

    if (method === "OPTIONS") {
      return corsPreflightResponse();
    }

    // --------------------------------------------------------------------------
    // 1. Health Check Endpoint
    // --------------------------------------------------------------------------
    if (path === "/api/health" || path === "/api/healthcheck") {
      return jsonResponse({
        status: "ok",
        platform: "Cloudflare Workers",
        timestamp: Date.now(),
        d1Configured: Boolean(env.DB),
        r2Configured: Boolean(env.ATTACHMENTS_BUCKET || (env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY)),
        kvConfigured: Boolean(env.MAIL_KV),
        resendConfigured: Boolean(env.RESEND_API_KEY || env.RESEND_API_KEY_TONYGISTSMAIL),
        appUrl: env.APP_URL || `https://${url.host}`,
        customDomain: env.CUSTOM_DOMAIN || "tonygistsmail.name.ng"
      });
    }

    // --------------------------------------------------------------------------
    // 2. Cloudflare R2 Storage Status & Downloads
    // --------------------------------------------------------------------------
    if (path === "/api/r2/status" || path === "/api/storage/status") {
      const hasR2Binding = Boolean(env.ATTACHMENTS_BUCKET);
      const hasS3Creds = Boolean(env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY);
      return jsonResponse({
        success: true,
        provider: "Cloudflare R2",
        configured: hasR2Binding || hasS3Creds,
        nativeBinding: hasR2Binding,
        s3Credentials: hasS3Creds,
        bucket: env.R2_BUCKET_NAME || "tonygists-mail-attachments"
      });
    }

    if (path === "/api/r2/download") {
      const key = url.searchParams.get("key") || url.searchParams.get("r2Key");
      if (!key) {
        return jsonResponse({ success: false, error: "Missing required parameter 'key'" }, 400);
      }

      if (env.ATTACHMENTS_BUCKET) {
        try {
          const object = await env.ATTACHMENTS_BUCKET.get(key);
          if (!object) {
            return jsonResponse({ success: false, error: "File not found in Cloudflare R2" }, 404);
          }
          const headers = new Headers();
          object.writeHttpMetadata(headers);
          headers.set("etag", object.httpEtag);
          const filename = key.split("/").pop() || "download";
          headers.set("Content-Disposition", `inline; filename="${encodeURIComponent(filename)}"`);
          return new Response(object.body, { headers });
        } catch (err: any) {
          return jsonResponse({ success: false, error: `R2 retrieval error: ${err.message}` }, 500);
        }
      }

      return jsonResponse({ success: false, error: "Cloudflare R2 ATTACHMENTS_BUCKET binding is not configured." }, 503);
    }

    // --------------------------------------------------------------------------
    // 3. Resend Inbound & Delivery Webhooks
    // --------------------------------------------------------------------------
    if (path === "/api/resend/webhook" || path === "/api/webhooks/resend" || path === "/api/mail/webhook") {
      if (method !== "POST") {
        return jsonResponse({ success: false, error: "Method not allowed" }, 405);
      }

      try {
        const rawBody = await request.text();
        const svixId = request.headers.get("svix-id");
        const svixTimestamp = request.headers.get("svix-timestamp");
        const svixSignature = request.headers.get("svix-signature");

        // Idempotency check via KV
        if (env.MAIL_KV && svixId) {
          const processed = await env.MAIL_KV.get(`webhook:${svixId}`);
          if (processed) {
            console.log(`[CF WORKER WEBHOOK] Duplicate event ${svixId} already processed. Skipping.`);
            return jsonResponse({ success: true, duplicate: true, message: "Event already processed" });
          }
          await env.MAIL_KV.put(`webhook:${svixId}`, "1", { expirationTtl: 86400 * 7 });
        }

        let event: any = {};
        try {
          event = JSON.parse(rawBody);
        } catch (e) {
          return jsonResponse({ success: false, error: "Invalid JSON body" }, 400);
        }

        const eventType = event.type || event.event;
        const data = event.data || event;
        const apiKey = env.RESEND_API_KEY_TONYGISTSMAIL || env.RESEND_API_KEY_TONYGISTS || env.RESEND_API_KEY || "";

        if (eventType === "email.received" || (!eventType && (data.from || data.to))) {
          const emailId = data.email_id || data.id || `cf-${Date.now()}`;
          let fullEmail = data;

          // If webhook contains only stub/metadata, retrieve full body via Resend API
          if (apiKey && emailId && (!data.html && !data.text)) {
            try {
              const res = await fetch(`https://api.resend.com/emails/receiving/${emailId}`, {
                headers: { "Authorization": `Bearer ${apiKey}`, "User-Agent": "tonygists-mail-cloudflare" }
              });
              if (res.ok) {
                fullEmail = await res.json();
              }
            } catch (fetchErr) {
              console.warn("[CF WORKER] Failed to fetch full inbound email:", fetchErr);
            }
          }

          // Process attachments into R2
          const processedAttachments: any[] = [];
          if (fullEmail.attachments && Array.isArray(fullEmail.attachments) && env.ATTACHMENTS_BUCKET) {
            for (const att of fullEmail.attachments) {
              try {
                let attBuffer: ArrayBuffer | null = null;
                if (att.download_url) {
                  const attRes = await fetch(att.download_url);
                  if (attRes.ok) attBuffer = await attRes.arrayBuffer();
                }
                const r2Key = `inbound-attachments/${emailId}_${(att.filename || "file").replace(/[^a-zA-Z0-9_.-]/g, "_")}`;
                if (attBuffer) {
                  await env.ATTACHMENTS_BUCKET.put(r2Key, attBuffer, {
                    httpMetadata: { contentType: att.content_type || "application/octet-stream" }
                  });
                  processedAttachments.push({
                    id: att.id,
                    filename: att.filename,
                    contentType: att.content_type || "application/octet-stream",
                    size: att.size || attBuffer.byteLength,
                    r2Key,
                    url: `/api/r2/download?key=${encodeURIComponent(r2Key)}`
                  });
                }
              } catch (attErr) {
                console.warn("[CF WORKER] Attachment R2 upload error:", attErr);
              }
            }
          }

          // Persist to D1 Database if available
          if (env.DB) {
            try {
              const recipient = Array.isArray(fullEmail.to) ? fullEmail.to[0] : (fullEmail.to || "");
              const cleanRecipient = recipient.toLowerCase().trim();
              const messageId = fullEmail.message_id || emailId;

              // Check if tombstoned
              const tombstoneCheck = await env.DB.prepare(
                "SELECT id FROM deleted_emails WHERE id = ? OR message_id = ? OR resend_message_id = ? LIMIT 1"
              ).bind(emailId, messageId, emailId).first();

              if (!tombstoneCheck) {
                await env.DB.prepare(`
                  INSERT OR REPLACE INTO emails (
                    id, from_addr, from_name, to_addr, subject, body, timestamp,
                    folder, read, starred, flagged, owner_id, mailbox_id,
                    message_id, resend_message_id, attachments, deleted
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).bind(
                  `inbound-${emailId}`,
                  fullEmail.from || "unknown@external.com",
                  (fullEmail.from || "").split("@")[0],
                  cleanRecipient,
                  fullEmail.subject || "(No Subject)",
                  fullEmail.html || fullEmail.text || "",
                  Date.now(),
                  "inbox",
                  0, 0, 0,
                  cleanRecipient,
                  cleanRecipient,
                  messageId,
                  emailId,
                  JSON.stringify(processedAttachments),
                  0
                ).run();
              }
            } catch (dbErr: any) {
              console.error("[CF WORKER] D1 email insert error:", dbErr);
            }
          }

          return jsonResponse({ success: true, processed: true, emailId });
        }

        // Delivery lifecycle event
        return jsonResponse({ success: true, received: true, eventType });
      } catch (err: any) {
        return jsonResponse({ success: false, error: err.message }, 500);
      }
    }

    // --------------------------------------------------------------------------
    // 4. Outgoing Email via Resend
    // --------------------------------------------------------------------------
    if (path === "/api/mail/send" && method === "POST") {
      try {
        const body: any = await request.json();
        const apiKey = env.RESEND_API_KEY_TONYGISTSMAIL || env.RESEND_API_KEY_TONYGISTS || env.RESEND_API_KEY;
        if (!apiKey) {
          return jsonResponse({ success: false, error: "RESEND_API_KEY is not configured" }, 500);
        }

        const res = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            "User-Agent": "tonygists-mail-cloudflare"
          },
          body: JSON.stringify({
            from: body.from || "Tony Gists <tonygiststv@tonygistsmail.name.ng>",
            to: Array.isArray(body.to) ? body.to : [body.to],
            cc: body.cc,
            bcc: body.bcc,
            subject: body.subject || "(No Subject)",
            html: body.html || body.body || "",
            text: body.text || "",
            attachments: body.attachments
          })
        });

        const data: any = await res.json();
        if (!res.ok) {
          return jsonResponse({ success: false, error: data.message || "Failed to send email via Resend" }, res.status);
        }

        if (env.DB) {
          try {
            await env.DB.prepare(`
              INSERT INTO emails (id, from_addr, to_addr, subject, body, timestamp, folder, read, mailbox_id, owner_id)
              VALUES (?, ?, ?, ?, ?, ?, 'sent', 1, ?, ?)
            `).bind(
              data.id || `sent-${Date.now()}`,
              body.from,
              Array.isArray(body.to) ? body.to.join(", ") : body.to,
              body.subject,
              body.html || body.body,
              Date.now(),
              body.from,
              body.from
            ).run();
          } catch (e) {}
        }

        return jsonResponse({ success: true, id: data.id });
      } catch (err: any) {
        return jsonResponse({ success: false, error: err.message }, 500);
      }
    }

    // --------------------------------------------------------------------------
    // 5. Inbound Auto-Registration Endpoint
    // --------------------------------------------------------------------------
    if (path === "/api/resend/register-webhook" || path === "/api/admin/resend/setup-webhook") {
      const apiKey = env.RESEND_API_KEY_TONYGISTSMAIL || env.RESEND_API_KEY_TONYGISTS || env.RESEND_API_KEY;
      if (!apiKey) {
        return jsonResponse({ success: false, message: "RESEND_API_KEY is not configured in secrets" }, 400);
      }
      const targetAppUrl = env.CUSTOM_DOMAIN ? `https://${env.CUSTOM_DOMAIN}` : (env.APP_URL || `https://${url.host}`);
      const endpoint = `${targetAppUrl}/api/resend/webhook`;

      try {
        const createRes = await fetch("https://api.resend.com/webhooks", {
          method: "POST",
          headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            endpoint,
            events: ["email.received", "email.delivered", "email.bounced", "email.complained"]
          })
        });
        const resData: any = await createRes.json();
        return jsonResponse({
          success: createRes.ok,
          message: createRes.ok ? `Successfully registered Resend webhook for ${endpoint}` : resData.message,
          data: resData
        });
      } catch (err: any) {
        return jsonResponse({ success: false, error: err.message }, 500);
      }
    }

    // --------------------------------------------------------------------------
    // 6. Database Queries via Cloudflare D1
    // --------------------------------------------------------------------------
    if (path === "/api/mail/inbox" && env.DB) {
      try {
        const userEmail = (url.searchParams.get("userEmail") || "tonygiststv@tonygistsmail.name.ng").toLowerCase().trim();
        const results = await env.DB.prepare(`
          SELECT * FROM emails 
          WHERE (mailbox_id = ? OR owner_id = ? OR to_addr LIKE ?) 
            AND folder = 'inbox' 
            AND deleted = 0 
            AND trashed_at IS NULL
          ORDER BY timestamp DESC
          LIMIT 50
        `).bind(userEmail, userEmail, `%${userEmail}%`).all();

        return jsonResponse({ success: true, count: results.results?.length || 0, emails: results.results || [] });
      } catch (err: any) {
        return jsonResponse({ success: false, error: err.message }, 500);
      }
    }

    // --------------------------------------------------------------------------
    // 7. Static Asset Serving (Frontend SPA)
    // --------------------------------------------------------------------------
    if (env.ASSETS) {
      return await env.ASSETS.fetch(request);
    }

    return jsonResponse({
      status: "ok",
      message: "Tonygists Mail Cloudflare Worker is active. Deploy static assets to serve the frontend."
    });
  }
};
