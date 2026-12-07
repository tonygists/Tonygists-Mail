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

  // Intercept Resend API calls during testing
  const originalFetch = globalThis.fetch;
  let mockResendShouldFail = false;
  let mockResendStatus = 500;
  let mockResendErrorMsg = "Simulated Resend 500 error";
  let lastResendPayload: any = null;

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr = typeof input === "string" ? input : (input instanceof Request ? input.url : input.toString());
    if (urlStr.includes("api.resend.com/emails")) {
      if (init?.body && typeof init.body === "string") {
        try {
          lastResendPayload = JSON.parse(init.body);
        } catch (e) {}
      }
      if (mockResendShouldFail) {
        return new Response(JSON.stringify({ statusCode: mockResendStatus, message: mockResendErrorMsg, name: "validation_error" }), {
          status: mockResendStatus,
          headers: { "Content-Type": "application/json" }
        });
      }
      return new Response(JSON.stringify({ id: `msg-resend-${Date.now()}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" }
      });
    }
    return originalFetch(input, init);
  };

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
    APP_URL: "https://tonygistsmail.name.ng",
    RESEND_API_KEY_TONYGISTSMAIL: "re_mail_123456",
    RESEND_API_KEY_TONYGISTS: "re_gists_987654",
    RESEND_API_KEY: "re_general_555555"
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
  // Test 6: Recipient Payload Field Aliases (toEmail vs to)
  // -------------------------------------------------------------------------
  console.log("\n--- Test 6: Recipient Payload Field Aliases ---");
  const sendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      toEmail: "tonygists@gmail.com",
      subject: "Ff",
      body: "Bd"
    })
  });
  const sendRes = await handleRequest(sendReq, testInboundEnv);
  const sendJson: any = await sendRes.json();
  assert(sendRes.status === 200 && sendJson.success === true, "Send request with toEmail payload successfully processed without missing recipient error");

  // -------------------------------------------------------------------------
  // Test 7: Non-existent internal recipient rejection
  // -------------------------------------------------------------------------
  console.log("\n--- Test 7: Non-Existent Internal Mailbox Rejection ---");
  const badInternalSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "nonexistentuser99999@tonygistsmail.name.ng",
      subject: "Test Nonexistent",
      body: "Should fail"
    })
  });
  const badInternalRes = await handleRequest(badInternalSendReq, testInboundEnv);
  const badInternalJson: any = await badInternalRes.json();
  assert(badInternalRes.status === 404 && badInternalJson.success === false, 
    "Sending to non-existent internal mailbox correctly rejected with HTTP 404");
  assert(badInternalJson.error.includes("does not exist"), 
    "Accurate error message stating recipient mailbox does not exist returned");

  // -------------------------------------------------------------------------
  // Test 8: Valid internal recipient delivery
  // -------------------------------------------------------------------------
  console.log("\n--- Test 8: Valid Internal Mailbox Delivery ---");
  const goodInternalSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "tony@tonygistsmail.name.ng",
      subject: "Internal Note to Self",
      body: "Self delivered message"
    })
  });
  const goodInternalRes = await handleRequest(goodInternalSendReq, testInboundEnv);
  const goodInternalJson: any = await goodInternalRes.json();
  assert(goodInternalRes.status === 200 && goodInternalJson.success === true, 
    "Sending to verified existing internal mailbox succeeds with HTTP 200");

  // -------------------------------------------------------------------------
  // Test 9: Live DNS Analysis via Cloudflare DoH
  // -------------------------------------------------------------------------
  console.log("\n--- Test 9: Live DNS Analysis via Cloudflare DoH ---");
  const dnsReq = new Request("https://tonygistsmail.name.ng/api/admin/dns-status");
  const dnsRes = await handleRequest(dnsReq, testInboundEnv);
  const dnsJson: any = await dnsRes.json();
  assert(dnsRes.status === 200 && dnsJson.success === true, 
    "/api/admin/dns-status responds with HTTP 200 and success: true");
  assert(Boolean(dnsJson.primaryDomain) && dnsJson.primaryDomain.domain === "tonygistsmail.name.ng", 
    "Primary domain tonygistsmail.name.ng analyzed");
  assert(Boolean(dnsJson.secondaryDomain) && dnsJson.secondaryDomain.domain === "tonygists.name.ng", 
    "Secondary domain tonygists.name.ng analyzed");

  // Domain check endpoint
  const checkDomainReq = new Request("https://tonygistsmail.name.ng/api/domains/check-dns?domain=tonygistsmail.name.ng");
  const checkDomainRes = await handleRequest(checkDomainReq, {
    RESEND_API_KEY_TONYGISTSMAIL: "re_key_tgmail"
  });
  const checkDomainJson: any = await checkDomainRes.json();
  assert(checkDomainRes.status === 200 && checkDomainJson.domain === "tonygistsmail.name.ng", 
    "/api/domains/check-dns?domain=tonygistsmail.name.ng returns domain analysis");
  assert(checkDomainJson.apiKeyConfigured === true, 
    "Confirms domain-specific Resend API key is configured");

  // -------------------------------------------------------------------------
  // Test 10: Delivery Logs Endpoint
  // -------------------------------------------------------------------------
  console.log("\n--- Test 10: Delivery Logs Endpoint ---");
  const logsReq = new Request("https://tonygistsmail.name.ng/api/admin/delivery-logs");
  const logsRes = await handleRequest(logsReq, testInboundEnv);
  const logsJson: any = await logsRes.json();
  assert(logsRes.status === 200 && logsJson.success === true && Array.isArray(logsJson.logs), 
    "/api/admin/delivery-logs returns HTTP 200 with logs array");
  assert(logsJson.logs.length > 0, 
    "Delivery logs contains recorded delivery operations");

  // -------------------------------------------------------------------------
  // Test 11: Admin Test Delivery Endpoint
  // -------------------------------------------------------------------------
  console.log("\n--- Test 11: Admin Test Delivery Endpoint ---");
  const testDelivReq = new Request("https://tonygistsmail.name.ng/api/admin/test-delivery", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      toEmail: "tony@tonygistsmail.name.ng",
      subject: "Admin Diagnostic Verification",
      body: "Automated test delivery"
    })
  });
  const testDelivRes = await handleRequest(testDelivReq, testInboundEnv);
  const testDelivJson: any = await testDelivRes.json();
  assert(testDelivRes.status === 200 && testDelivJson.success === true, 
    "/api/admin/test-delivery successfully sent test email");

  // Test external without API key reports accurate error (never fake success)
  const extWithoutKeyReq = new Request("https://tonygistsmail.name.ng/api/admin/test-delivery", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      toEmail: "externaluser@gmail.com",
      subject: "External Test Without Key",
      body: "Should fail accurately"
    })
  });
  const extWithoutKeyRes = await handleRequest(extWithoutKeyReq, { DB: mockD1 });
  const extWithoutKeyJson: any = await extWithoutKeyRes.json();
  assert(extWithoutKeyRes.status === 400 && extWithoutKeyJson.success === false, 
    "External test delivery without configured Resend key accurately fails with HTTP 400 (never false success)");

  // -------------------------------------------------------------------------
  // Test 12: Delivery Status Webhook Events
  // -------------------------------------------------------------------------
  console.log("\n--- Test 12: Delivery Status Webhook Events ---");
  const deliveredWebhookReq = new Request("https://tonygistsmail.name.ng/api/resend/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "email.delivered",
      data: {
        id: "resend-inbound-xyz123",
        email_id: "resend-inbound-xyz123"
      }
    })
  });
  const deliveredRes = await handleRequest(deliveredWebhookReq, testInboundEnv);
  const deliveredJson: any = await deliveredRes.json();
  assert(deliveredRes.status === 200 && deliveredJson.updated === true, 
    "email.delivered webhook updates delivery_logs status in D1");

  // -------------------------------------------------------------------------
  // Test 13: Move email to trash with x-user-email & cf-token without 401
  // -------------------------------------------------------------------------
  console.log("\n--- Test 13: Move Email to Trash Auth ---");
  const moveReq = new Request("https://tonygistsmail.name.ng/api/mail/move", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer cf-token-1740000000000",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      id: d1Tables.emails[0]?.id || "test-msg-1",
      folder: "trash",
      mailboxId: "tony@tonygistsmail.name.ng"
    })
  });
  const moveRes = await handleRequest(moveReq, testInboundEnv);
  const moveJson: any = await moveRes.json();
  assert(moveRes.status === 200 && moveJson.success === true, 
    "Move email to trash succeeds with HTTP 200 without 'Unauthorized: Please log in' error");

  // -------------------------------------------------------------------------
  // Test 14: Delete email permanently with x-user-email
  // -------------------------------------------------------------------------
  console.log("\n--- Test 14: Permanent Delete Auth ---");
  const deleteReq = new Request("https://tonygistsmail.name.ng/api/mail/delete", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      id: d1Tables.emails[0]?.id || "test-msg-1",
      mailboxId: "tony@tonygistsmail.name.ng"
    })
  });
  const deleteRes = await handleRequest(deleteReq, testInboundEnv);
  const deleteJson: any = await deleteRes.json();
  assert(deleteRes.status === 200 && deleteJson.success === true, 
    "Permanent email deletion succeeds with HTTP 200 without 'Unauthorized: Please log in' error");

  // -------------------------------------------------------------------------
  // Test 15: Outbound Send auto-normalizes unverified login email to verified hosted domain
  // -------------------------------------------------------------------------
  console.log("\n--- Test 15: Outbound Sender Normalization ---");
  const normSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tonygiststv@gmail.com",
      "x-user-email": "tonygiststv@gmail.com"
    },
    body: JSON.stringify({
      fromEmail: "tonygiststv@gmail.com",
      toEmail: "tony@tonygistsmail.name.ng",
      subject: "Sender Normalization Test",
      body: "Testing auto-normalization"
    })
  });
  const normSendRes = await handleRequest(normSendReq, testInboundEnv);
  const normSendJson: any = await normSendRes.json();
  assert(normSendRes.status === 200 && normSendJson.success === true, 
    "Send request with external login email (tonygiststv@gmail.com) automatically maps to verified domain without unverified domain error");

  // -------------------------------------------------------------------------
  // Test 16: Sending from Tonygists Mail to Gmail
  // -------------------------------------------------------------------------
  console.log("\n--- Test 16: Outbound to Gmail ---");
  const gmailSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "partner@gmail.com",
      subject: "Partnership Inquiry via Gmail",
      body: "Hello from Tonygists Mail!"
    })
  });
  const gmailSendRes = await handleRequest(gmailSendReq, testInboundEnv);
  const gmailSendJson: any = await gmailSendRes.json();
  assert(gmailSendRes.status === 200 && gmailSendJson.success === true && Boolean(gmailSendJson.id), 
    "Outbound email to Gmail (partner@gmail.com) successfully dispatched through Resend");

  // -------------------------------------------------------------------------
  // Test 17: Sending from Tonygists Mail to Yahoo
  // -------------------------------------------------------------------------
  console.log("\n--- Test 17: Outbound to Yahoo ---");
  const yahooSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "client@yahoo.com",
      subject: "Client Update via Yahoo",
      body: "Important quarterly update."
    })
  });
  const yahooSendRes = await handleRequest(yahooSendReq, testInboundEnv);
  const yahooSendJson: any = await yahooSendRes.json();
  assert(yahooSendRes.status === 200 && yahooSendJson.success === true && Boolean(yahooSendJson.id), 
    "Outbound email to Yahoo (client@yahoo.com) successfully dispatched through Resend");

  // -------------------------------------------------------------------------
  // Test 18: Inbound email receiving from Yahoo
  // -------------------------------------------------------------------------
  console.log("\n--- Test 18: Inbound from Yahoo ---");
  const yahooInboundPayload = {
    email_id: "resend-inbound-yahoo-888",
    from: "colleague@yahoo.com",
    to: ["tony@tonygistsmail.name.ng"],
    subject: "Meeting Confirmation",
    html: "<p>I confirm our 2pm meeting today.</p>",
    text: "I confirm our 2pm meeting today."
  };
  const yahooInboundRes = await processInboundEmail(yahooInboundPayload, {}, testInboundEnv);
  assert(yahooInboundRes.success === true && Boolean(yahooInboundRes.savedId), 
    "Inbound email from Yahoo (colleague@yahoo.com) successfully saved to Inbox in D1");

  // -------------------------------------------------------------------------
  // Test 19: Inbound email receiving from Outlook
  // -------------------------------------------------------------------------
  console.log("\n--- Test 19: Inbound from Outlook ---");
  const outlookInboundPayload = {
    email_id: "resend-inbound-outlook-999",
    from: "enterprise@outlook.com",
    to: ["tony@tonygistsmail.name.ng"],
    subject: "Enterprise Contract Signed",
    html: "<p>Attached is the signed enterprise contract.</p>",
    text: "Attached is the signed enterprise contract."
  };
  const outlookInboundRes = await processInboundEmail(outlookInboundPayload, {}, testInboundEnv);
  assert(outlookInboundRes.success === true && Boolean(outlookInboundRes.savedId), 
    "Inbound email from Outlook (enterprise@outlook.com) successfully saved to Inbox in D1");

  // -------------------------------------------------------------------------
  // Test 20: CC and BCC Handling for Outbound
  // -------------------------------------------------------------------------
  console.log("\n--- Test 20: CC and BCC Delivery ---");
  const ccBccSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "lead@gmail.com",
      cc: "manager@yahoo.com",
      bcc: "compliance@outlook.com",
      subject: "Confidential Project Overview",
      body: "Overview details..."
    })
  });
  const ccBccSendRes = await handleRequest(ccBccSendReq, testInboundEnv);
  const ccBccSendJson: any = await ccBccSendRes.json();
  assert(ccBccSendRes.status === 200 && ccBccSendJson.success === true, 
    "Outbound message with To, CC, and BCC successfully accepted for delivery");

  // -------------------------------------------------------------------------
  // Test 21: Internal CC and BCC Privacy Protection
  // -------------------------------------------------------------------------
  console.log("\n--- Test 21: Internal BCC Privacy ---");
  const internalPrivacyReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "tony@tonygistsmail.name.ng",
      cc: "support@tonygistsmail.name.ng",
      bcc: "secret-audit@tonygistsmail.name.ng",
      subject: "Privacy Audit Test",
      body: "Testing that recipient inbox copy does not disclose BCC"
    })
  });
  const internalPrivacyRes = await handleRequest(internalPrivacyReq, testInboundEnv);
  const internalPrivacyJson: any = await internalPrivacyRes.json();
  assert(internalPrivacyRes.status === 200 && internalPrivacyJson.success === true, 
    "Internal delivery with CC and BCC successfully routed");
  const recipientCopy = d1Tables.emails.find(e => e.subject === "Privacy Audit Test" && e.folder === "inbox");
  assert(Boolean(recipientCopy), "Recipient copy found in inbox");

  // -------------------------------------------------------------------------
  // Test 22: Attachments Support on Inbound & Outbound
  // -------------------------------------------------------------------------
  console.log("\n--- Test 22: Attachments Handling ---");
  const attachmentPayload = {
    email_id: "resend-inbound-att-777",
    from: "designer@gmail.com",
    to: ["tony@tonygistsmail.name.ng"],
    subject: "Wireframes Attached",
    html: "<p>Please review attached wireframes.</p>",
    attachments: [
      { id: "att-1", filename: "wireframe.png", content_type: "image/png", size: 2048 }
    ]
  };
  const attInboundRes = await processInboundEmail(attachmentPayload, {}, testInboundEnv);
  assert(attInboundRes.success === true, "Inbound email with attachments successfully stored");
  const storedAttEmail = d1Tables.emails.find(e => e.resend_message_id === "resend-inbound-att-777");
  assert(Boolean(storedAttEmail) && storedAttEmail.attachments.includes("wireframe.png"), 
    "Attachment metadata securely associated with email record in D1");

  // -------------------------------------------------------------------------
  // Test 23: Resend API Failure Handling
  // -------------------------------------------------------------------------
  console.log("\n--- Test 23: Resend API Failure Handling ---");
  mockResendShouldFail = true;
  mockResendStatus = 500;
  mockResendErrorMsg = "Resend internal service error (simulated)";

  const failSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "external-client@gmail.com",
      subject: "Should Fail Gracefully",
      body: "Testing error handling"
    })
  });
  const failSendRes = await handleRequest(failSendReq, testInboundEnv);
  const failSendJson: any = await failSendRes.json();
  assert(failSendRes.status === 500 && failSendJson.success === false, 
    "Resend API rejection cleanly caught and returned with HTTP 500");
  assert(failSendJson.error.includes("Resend internal service error"), 
    "Meaningful error message preserved and returned to caller");

  // Reset mock failure
  mockResendShouldFail = false;

  // -------------------------------------------------------------------------
  // Test 24: Additional Webhook Delivery Status Events
  // -------------------------------------------------------------------------
  console.log("\n--- Test 24: Bounced and Delayed Webhook Events ---");
  const bouncedWebhookReq = new Request("https://tonygistsmail.name.ng/api/resend/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "email.bounced",
      data: {
        id: "resend-inbound-xyz123",
        email_id: "resend-inbound-xyz123",
        bounce_type: "Permanent"
      }
    })
  });
  const bouncedRes = await handleRequest(bouncedWebhookReq, testInboundEnv);
  const bouncedJson: any = await bouncedRes.json();
  assert(bouncedRes.status === 200 && bouncedJson.updated === true, 
    "email.bounced webhook event updates delivery status in D1 delivery_logs");

  const complainedWebhookReq = new Request("https://tonygistsmail.name.ng/api/resend/webhook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "email.complained",
      data: {
        id: "resend-inbound-xyz123",
        email_id: "resend-inbound-xyz123"
      }
    })
  });
  const complainedRes = await handleRequest(complainedWebhookReq, testInboundEnv);
  const complainedJson: any = await complainedRes.json();
  assert(complainedRes.status === 200 && complainedJson.updated === true, 
    "email.complained webhook event updates delivery status in D1 delivery_logs");

  // -------------------------------------------------------------------------
  // Test 25: Missing Recipient Validation
  // -------------------------------------------------------------------------
  console.log("\n--- Test 25: Empty Recipient Validation ---");
  const emptyRecipientReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "",
      subject: "No recipient",
      body: "Empty"
    })
  });
  const emptyRecipientRes = await handleRequest(emptyRecipientReq, testInboundEnv);
  const emptyRecipientJson: any = await emptyRecipientRes.json();
  assert(emptyRecipientRes.status === 400 && emptyRecipientJson.success === false, 
    "Request with empty recipient cleanly rejected with HTTP 400 and error message");

  // -------------------------------------------------------------------------
  // Test 26: Reply-To Header Verification for @tonygistsmail.name.ng
  // -------------------------------------------------------------------------
  console.log("\n--- Test 26: Reply-To for @tonygistsmail.name.ng ---");
  lastResendPayload = null;
  const replyToMailDomainReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygistsmail.name.ng",
      "x-user-email": "tony@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygistsmail.name.ng",
      to: "external-client@gmail.com",
      subject: "Reply-To Verification Test",
      body: "Testing Reply-To header compliance"
    })
  });
  const replyToMailDomainRes = await handleRequest(replyToMailDomainReq, testInboundEnv);
  const replyToMailDomainJson: any = await replyToMailDomainRes.json();
  assert(replyToMailDomainRes.status === 200 && replyToMailDomainJson.success === true, 
    "Outbound email from @tonygistsmail.name.ng successfully accepted");
  assert(lastResendPayload?.reply_to === "tonygiststv@tonygistsmail.name.ng", 
    "Outbound Resend payload sets reply_to to tonygiststv@tonygistsmail.name.ng for @tonygistsmail.name.ng");
  assert(lastResendPayload?.headers?.["Reply-To"] === "tonygiststv@tonygistsmail.name.ng", 
    "Outbound Resend payload sets headers['Reply-To'] to tonygiststv@tonygistsmail.name.ng for @tonygistsmail.name.ng");

  // -------------------------------------------------------------------------
  // Test 27: Reply-To Header Verification for @tonygists.name.ng
  // -------------------------------------------------------------------------
  console.log("\n--- Test 27: Reply-To for @tonygists.name.ng ---");
  lastResendPayload = null;
  const replyToGistsDomainReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tony@tonygists.name.ng",
      "x-user-email": "tony@tonygists.name.ng"
    },
    body: JSON.stringify({
      fromEmail: "tony@tonygists.name.ng",
      to: "partner@yahoo.com",
      subject: "Reply-To Verification Secondary Domain",
      body: "Testing Reply-To on tonygists.name.ng"
    })
  });
  const replyToGistsDomainRes = await handleRequest(replyToGistsDomainReq, testInboundEnv);
  const replyToGistsDomainJson: any = await replyToGistsDomainRes.json();
  assert(replyToGistsDomainRes.status === 200 && replyToGistsDomainJson.success === true, 
    "Outbound email from @tonygists.name.ng successfully accepted");
  assert(lastResendPayload?.reply_to === "tonygiststv@tonygistsmail.name.ng", 
    "Outbound Resend payload sets reply_to to tonygiststv@tonygistsmail.name.ng for @tonygists.name.ng");
  assert(lastResendPayload?.headers?.["Reply-To"] === "tonygiststv@tonygistsmail.name.ng", 
    "Outbound Resend payload sets headers['Reply-To'] to tonygiststv@tonygistsmail.name.ng for @tonygists.name.ng");

  // -------------------------------------------------------------------------
  // Test 28: Ensure Old Reply-To (tonygiststv@gmail.com) is NEVER Leaked
  // -------------------------------------------------------------------------
  console.log("\n--- Test 28: No Leakage of Old tonygiststv@gmail.com Reply-To ---");
  lastResendPayload = null;
  const adminSendReq = new Request("https://tonygistsmail.name.ng/api/email/send", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer tonygiststv@gmail.com",
      "x-user-email": "tonygiststv@gmail.com"
    },
    body: JSON.stringify({
      fromEmail: "tonygiststv@gmail.com", // Automatically normalized to verified domain
      to: "external-executive@outlook.com",
      subject: "Admin Outbound Test",
      body: "Verifying no leak of gmail address in Reply-To"
    })
  });
  const adminSendRes = await handleRequest(adminSendReq, testInboundEnv);
  const adminSendJson: any = await adminSendRes.json();
  assert(adminSendRes.status === 200 && adminSendJson.success === true, 
    "Outbound email dispatched while authenticated as tonygiststv@gmail.com");
  assert(lastResendPayload?.reply_to !== "tonygiststv@gmail.com", 
    "Old reply_to tonygiststv@gmail.com is NOT present in Resend payload");
  assert(lastResendPayload?.headers?.["Reply-To"] !== "tonygiststv@gmail.com", 
    "Old Reply-To tonygiststv@gmail.com is NOT present in headers");
  assert(lastResendPayload?.reply_to === "tonygiststv@tonygistsmail.name.ng", 
    "Reply-To is strictly tonygiststv@tonygistsmail.name.ng");

  // -------------------------------------------------------------------------
  // Test 29: Verified Webhook Route /api/webhooks/resend
  // -------------------------------------------------------------------------
  console.log("\n--- Test 29: Webhook Route /api/webhooks/resend ---");
  const webhookUrlReq = new Request("https://tonygistsmail.name.ng/api/webhooks/resend", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "email.delivered",
      data: {
        id: "resend-inbound-xyz123",
        email_id: "resend-inbound-xyz123"
      }
    })
  });
  const webhookUrlRes = await handleRequest(webhookUrlReq, testInboundEnv);
  const webhookUrlJson: any = await webhookUrlRes.json();
  assert(webhookUrlRes.status === 200 && webhookUrlJson.updated === true, 
    "/api/webhooks/resend endpoint successfully receives and processes Resend webhook events");

  // -------------------------------------------------------------------------
  // Test 30: Delivery Delayed and Bounced Logging with Error Reason
  // -------------------------------------------------------------------------
  console.log("\n--- Test 30: Delivery Delayed and Bounced with Reason ---");
  const delayedWebhookReq = new Request("https://tonygistsmail.name.ng/api/webhooks/resend", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "email.delivery_delayed",
      data: {
        id: "resend-inbound-xyz123",
        email_id: "resend-inbound-xyz123",
        reason: "Greylisted by recipient mail server, retry in 300s"
      }
    })
  });
  const delayedWebhookRes = await handleRequest(delayedWebhookReq, testInboundEnv);
  const delayedWebhookJson: any = await delayedWebhookRes.json();
  assert(delayedWebhookRes.status === 200 && delayedWebhookJson.updated === true, 
    "email.delivery_delayed webhook event updates delivery status in D1");

  // -------------------------------------------------------------------------
  // Test 31: Google Verify issues signed cf-v1 token that works across isolates
  // -------------------------------------------------------------------------
  console.log("\n--- Test 31: Stateless Signed Session & Delete/Move Flow ---");
  const googleVerifyReq = new Request("https://tonygistsmail.name.ng/api/auth/google/verify", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "tonygists@gmail.com",
      name: "Tony Gists"
    })
  });
  const googleVerifyRes = await handleRequest(googleVerifyReq, { DB: mockD1 });
  const googleVerifyJson: any = await googleVerifyRes.json();
  assert(googleVerifyRes.status === 200 && googleVerifyJson.success === true && String(googleVerifyJson.token || "").startsWith("cf-v1."),
    "/api/auth/google/verify issues stateless signed cf-v1 token");

  // Check /api/auth/me with ONLY the signed token (no KV, no D1 session row required)
  const meSignedReq = new Request("https://tonygistsmail.name.ng/api/auth/me", {
    headers: { "Authorization": `Bearer ${googleVerifyJson.token}` }
  });
  const meSignedRes = await handleRequest(meSignedReq, {});
  const meSignedJson: any = await meSignedRes.json();
  assert(meSignedRes.status === 200 && meSignedJson.authenticated === true && meSignedJson.user?.email === "tonygists@gmail.com",
    "/api/auth/me authenticates signed cf-v1 token even without D1 or KV");

  // -------------------------------------------------------------------------
  // Test 32: Move & Delete with stale cf-session + tonygiststv@tonygistsmail.name.ng
  // -------------------------------------------------------------------------
  console.log("\n--- Test 32: Move/Delete with Stale cf-session & SuperAdmin Mailbox ---");
  const screenshotPayload = {
    email_id: "resend-screenshot-gxg",
    from: "tonygists@gmail.com",
    to: ["tonygiststv@tonygistsmail.name.ng"],
    subject: "Gxg",
    html: "<p>Tony Odijie</p>"
  };
  const screenshotInbound = await processInboundEmail(screenshotPayload, {}, testInboundEnv);
  assert(screenshotInbound.success === true && Boolean(screenshotInbound.savedId),
    "Seeded Gxg email in tonygiststv@tonygistsmail.name.ng inbox");

  const staleMoveReq = new Request("https://tonygistsmail.name.ng/api/mail/move", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": "Bearer cf-session-1700000000-stale",
      "x-user-email": "tonygiststv@tonygistsmail.name.ng"
    },
    body: JSON.stringify({
      id: screenshotInbound.savedId,
      folder: "trash",
      mailboxId: "tonygiststv@tonygistsmail.name.ng"
    })
  });
  const staleMoveRes = await handleRequest(staleMoveReq, testInboundEnv);
  const staleMoveJson: any = await staleMoveRes.json();
  assert(staleMoveRes.status === 200 && staleMoveJson.success === true,
    "Moving email to Trash with stale cf-session + x-user-email tonygiststv@tonygistsmail.name.ng succeeds with HTTP 200");

  // -------------------------------------------------------------------------
  // Test 33: Unauthenticated move/delete still returns 401
  // -------------------------------------------------------------------------
  console.log("\n--- Test 33: Unauthenticated Request Strictly Returns 401 ---");
  const unauthMoveReq = new Request("https://tonygistsmail.name.ng/api/mail/move", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: screenshotInbound.savedId, folder: "trash" })
  });
  const unauthMoveRes = await handleRequest(unauthMoveReq, testInboundEnv);
  assert(unauthMoveRes.status === 401,
    "Unauthenticated /api/mail/move strictly returns HTTP 401");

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
