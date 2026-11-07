import { 
  selectResendApiKey, 
  verifySvixSignature, 
  processInboundEmail, 
  formatD1EmailRow, 
  isUserAuthorizedForMailbox,
  handleRequest,
  Env 
} from "./worker/index";

async function runTests() {
  console.log("=== TONYGISTS MAIL DELIVERY SYSTEM VERIFICATION ===");
  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, msg: string) {
    if (condition) {
      console.log(`✅ [PASS] ${msg}`);
      passed++;
    } else {
      console.error(`❌ [FAIL] ${msg}`);
      failed++;
    }
  }

  // -------------------------------------------------------------------------
  // Test 1: Resend API Key Selection per Domain
  // -------------------------------------------------------------------------
  console.log("\n--- Test 1: API Key Selection ---");
  const mockEnv: Env = {
    RESEND_API_KEY_TONYGISTSMAIL: "re_mail_123456",
    RESEND_API_KEY_TONYGISTS: "re_gists_987654",
    RESEND_API_KEY: "re_general_555555"
  };

  const key1 = selectResendApiKey("tony@tonygistsmail.name.ng", mockEnv);
  assert(key1.apiKey === "re_mail_123456" && key1.keySource === "RESEND_API_KEY_TONYGISTSMAIL", 
    "@tonygistsmail.name.ng selects RESEND_API_KEY_TONYGISTSMAIL");

  const key2 = selectResendApiKey("info@tonygists.name.ng", mockEnv);
  assert(key2.apiKey === "re_gists_987654" && key2.keySource === "RESEND_API_KEY_TONYGISTS", 
    "@tonygists.name.ng selects RESEND_API_KEY_TONYGISTS");

  const key3 = selectResendApiKey("admin@otherdomain.com", mockEnv);
  assert(key3.apiKey === "re_general_555555" && key3.keySource === "RESEND_API_KEY", 
    "External/custom domain selects general RESEND_API_KEY fallback");

  const key4 = selectResendApiKey("tony@tonygistsmail.name.ng", { RESEND_API_KEY: "re_only_fallback" });
  assert(key4.apiKey === "re_only_fallback" && key4.keySource === "RESEND_API_KEY", 
    "Falls back to RESEND_API_KEY if domain key is not configured");

  const keyEmpty = selectResendApiKey("tony@tonygistsmail.name.ng", {});
  assert(keyEmpty.apiKey === null && keyEmpty.keySource === "NONE", 
    "Returns null if no keys configured");

  // -------------------------------------------------------------------------
  // Test 2: Svix Webhook Signature Verification
  // -------------------------------------------------------------------------
  console.log("\n--- Test 2: Svix Signature Verification ---");
  const secret = "whsec_MfKQ9r8GKYqrTwjmtGtFlKfkoIHAcGtA=";
  const rawBody = JSON.stringify({ type: "email.received", data: { email_id: "test-inbound-123" } });
  const svixId = "msg_p5j2N7G";
  const svixTimestamp = Math.floor(Date.now() / 1000).toString();

  // Create valid signature
  const cleanSecret = secret.slice(6);
  const keyBytes = Buffer.from(cleanSecret, "base64");
  const cryptoKey = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const toSign = `${svixId}.${svixTimestamp}.${rawBody}`;
  const sigBuf = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(toSign));
  const base64Sig = Buffer.from(sigBuf).toString("base64");
  const validSvixSigHeader = `v1,${base64Sig}`;

  const validHeaders = new Headers({
    "svix-id": svixId,
    "svix-timestamp": svixTimestamp,
    "svix-signature": validSvixSigHeader
  });

  const validResult = await verifySvixSignature(rawBody, validHeaders, secret);
  assert(validResult === true, "Valid Svix signature verified successfully");

  const invalidHeaders = new Headers({
    "svix-id": svixId,
    "svix-timestamp": svixTimestamp,
    "svix-signature": "v1,invalidBase64Sig=="
  });
  const invalidResult = await verifySvixSignature(rawBody, invalidHeaders, secret);
  assert(invalidResult === false, "Invalid Svix signature correctly rejected");

  // -------------------------------------------------------------------------
  // Test 3: Inbound Processing & Mailbox Isolation
  // -------------------------------------------------------------------------
  console.log("\n--- Test 3: Inbound Email Processing & Mailbox Isolation ---");

  // Simulated D1 database mock
  const d1Tables: Record<string, any[]> = {
    emails: [],
    deleted_emails: [],
    delivery_logs: [],
    users: [{ id: "tony@tonygistsmail.name.ng", email: "tony@tonygistsmail.name.ng" }]
  };

  const mockD1: any = {
    prepare(query: string) {
      return {
        _params: [] as any[],
        bind(...args: any[]) {
          this._params = args;
          return this;
        },
        async first() {
          if (query.includes("FROM emails WHERE (resend_message_id = ?")) {
            const [resendId, msgId, mb] = this._params;
            return d1Tables.emails.find(e => (e.resend_message_id === resendId || e.message_id === msgId) && e.mailbox_id.toLowerCase() === mb.toLowerCase()) || null;
          }
          if (query.includes("FROM deleted_emails")) {
            const [resendId, msgId, mb] = this._params;
            return d1Tables.deleted_emails.find(d => (d.resend_message_id === resendId || d.message_id === msgId) && d.mailbox_id.toLowerCase() === mb.toLowerCase()) || null;
          }
          if (query.includes("SELECT COUNT(*) as count FROM users")) {
            return { count: d1Tables.users.length };
          }
          if (query.includes("SELECT COUNT(*) as count FROM emails")) {
            return { count: d1Tables.emails.length };
          }
          return null;
        },
        async all() {
          if (query.includes("FROM emails WHERE (LOWER(mailbox_id) = ?")) {
            const [mb1, mb2, folder] = this._params;
            const target = (mb1 || "").toLowerCase();
            const results = d1Tables.emails.filter(e => {
              const matchesMb = (e.mailbox_id || "").toLowerCase() === target || (e.owner_id || "").toLowerCase() === target;
              if (!matchesMb) return false;
              if (folder) return (e.folder || "inbox").toLowerCase() === folder.toLowerCase();
              return true;
            });
            return { results };
          }
          return { results: [] };
        },
        async run() {
          if (query.includes("INSERT INTO emails")) {
            const [id, from_addr, from_name, to_addr, subject, body, timestamp, read, folder, owner_id, mailbox_id, resend_message_id, message_id, attachments] = this._params;
            d1Tables.emails.push({
              id, from_addr, from_name, to_addr, subject, body, timestamp, read, folder, owner_id, mailbox_id, resend_message_id, message_id, attachments
            });
          }
          if (query.includes("INSERT OR REPLACE INTO delivery_logs")) {
            const [id, message_id, resend_message_id, sender, recipient, subject, status] = this._params;
            d1Tables.delivery_logs.push({ id, message_id, resend_message_id, sender, recipient, subject, status });
          }
          return { success: true };
        }
      };
    }
  };

  const testInboundEnv: Env = {
    DB: mockD1,
    APP_URL: "https://tonygistsmail.name.ng"
  };

  const inboundPayload = {
    type: "email.received",
    data: {
      email_id: "resend-inbound-xyz123",
      from: "external-client@gmail.com",
      to: ["tony@tonygistsmail.name.ng"],
      subject: "Important Business Proposal",
      html: "<p>Hello Tony, here is the proposal.</p>",
      text: "Hello Tony, here is the proposal."
    }
  };

  const res1 = await processInboundEmail(inboundPayload.data, {}, testInboundEnv);
  assert(res1.success === true && Boolean(res1.savedId), "Inbound email successfully processed and stored");
  assert(d1Tables.emails.length === 1, "D1 emails table received exactly 1 email record");
  assert(d1Tables.emails[0].mailbox_id === "tony@tonygistsmail.name.ng", "Email record assigned strictly to recipient mailbox");
  assert(d1Tables.emails[0].owner_id === "tony@tonygistsmail.name.ng", "Owner ID set strictly to recipient");

  // Deduplication Test
  const resDup = await processInboundEmail(inboundPayload.data, {}, testInboundEnv);
  assert(resDup.isDuplicate === true, "Subsequent receipt of same message detected as duplicate");
  assert(d1Tables.emails.length === 1, "Duplicate email was not inserted into D1 emails table");

  // Multi-recipient isolation test
  const multiPayload = {
    email_id: "resend-multi-456",
    from: "client@yahoo.com",
    to: ["tony@tonygistsmail.name.ng", "support@tonygistsmail.name.ng"],
    subject: "Shared announcement",
    html: "<p>Announcement for both mailboxes</p>"
  };

  const multiRes = await processInboundEmail(multiPayload, {}, testInboundEnv);
  assert(multiRes.success === true, "Multi-recipient inbound email processed");
  assert(d1Tables.emails.length === 3, "Created 2 separate, independent records for both recipients (total now 3)");
  const supportEmail = d1Tables.emails.find(e => e.mailbox_id === "support@tonygistsmail.name.ng");
  assert(Boolean(supportEmail) && supportEmail.owner_id === "support@tonygistsmail.name.ng", 
    "support@ mailbox received its own independent copy with isolated owner_id");

  // -------------------------------------------------------------------------
  // Test 4: Diagnostics Endpoint
  // -------------------------------------------------------------------------
  console.log("\n--- Test 4: Diagnostics Endpoint ---");
  const diagReq = new Request("https://tonygistsmail.name.ng/api/admin/diagnostics");
  const diagRes = await handleRequest(diagReq, {
    DB: mockD1,
    RESEND_API_KEY_TONYGISTSMAIL: "re_live_test",
    RESEND_WEBHOOK_SECRET: "whsec_test"
  });
  const diagJson: any = await diagRes.json();
  assert(diagRes.status === 200 && diagJson.success === true, "Diagnostics endpoint returns HTTP 200 with success: true");
  assert(diagJson.database.status === "connected", "Diagnostics confirms Cloudflare D1 connection status");
  assert(diagJson.database.databaseId === "65d8f7cf-2503-4521-bb47-9320b1cf4c15", "Diagnostics reports official production D1 UUID");
  assert(diagJson.diagnostics.smtp.passed === true, "Diagnostics confirms SMTP/Resend status");
  assert(diagJson.webhook.status === "secured", "Diagnostics confirms webhook signature security active");

  // -------------------------------------------------------------------------
  // Test 5: Mailbox Authorization & Isolation Check
  // -------------------------------------------------------------------------
  console.log("\n--- Test 5: Mailbox Authorization Enforcement ---");
  const userTony = { email: "tony@tonygistsmail.name.ng", mailbox_id: "tony@tonygistsmail.name.ng", role: "user" };
  const userSupport = { email: "support@tonygistsmail.name.ng", mailbox_id: "support@tonygistsmail.name.ng", role: "user" };
  const superAdmin = { email: "tonygiststv@gmail.com", mailbox_id: "admin@tonygistsmail.name.ng", role: "super_admin" };

  assert(isUserAuthorizedForMailbox(userTony, "tony@tonygistsmail.name.ng") === true, "Tony authorized for Tony mailbox");
  assert(isUserAuthorizedForMailbox(userTony, "support@tonygistsmail.name.ng") === false, "Tony FORBIDDEN from Support mailbox");
  assert(isUserAuthorizedForMailbox(userSupport, "tony@tonygistsmail.name.ng") === false, "Support FORBIDDEN from Tony mailbox");
  assert(isUserAuthorizedForMailbox(superAdmin, "support@tonygistsmail.name.ng") === true, "Super Admin authorized to access any mailbox");

  console.log(`\n========================================`);
  console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
  console.log(`========================================`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch(err => {
  console.error("Test execution fatal error:", err);
  process.exit(1);
});
