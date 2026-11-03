import fetch from "node-fetch";

async function runEmailSystemTests() {
  console.log("==================================================");
  console.log("TONYGISTS MAIL EMAIL SYSTEM AUDIT & TEST SUITE");
  console.log("==================================================");

  const baseUrl = "http://localhost:3000";
  let passedCount = 0;
  let failedCount = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      passedCount++;
    } else {
      console.error(`[FAIL] ${testName}${detail ? `: ${detail}` : ""}`);
      failedCount++;
    }
  }

  try {
    // Test 1: Health check
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert(healthRes.status === 200, "1. Server health check (/api/health)");

    // Test 2: Execute automated backend test suite
    const testRunnerRes = await fetch(`${baseUrl}/api/mail/run-tests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" }
    });
    const testRunnerData: any = await testRunnerRes.json();
    assert(
      testRunnerRes.status === 200 && testRunnerData.success && testRunnerData.results?.overallSuccess,
      "2. Automated Backend Storage & Delivery Verification Test",
      JSON.stringify(testRunnerData)
    );

    // Test 3: Send an email via POST /api/mail/send
    const sendTimestamp = Date.now();
    const testSubject = `Audit System Test Message ${sendTimestamp}`;
    const sendPayload = {
      fromEmail: "tony@tonygistsmail.name.ng",
      fromName: "Tony System Tester",
      toEmail: "tonygiststv@gmail.com",
      subject: testSubject,
      body: "<p>Testing complete delivery, sent folder copy, inbox copy, and metadata retention.</p>",
      attachments: [{
        filename: "audit_report.txt",
        url: "data:text/plain;base64,VG9ueWdpc3RzIE1haWwgQXVkaXQgUGFzc2Vk",
        contentType: "text/plain"
      }],
      loggedInUserEmail: "tony@tonygistsmail.name.ng"
    };

    const sendRes = await fetch(`${baseUrl}/api/mail/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sendPayload)
    });
    const sendData: any = await sendRes.json();
    assert(
      sendRes.status === 200 && sendData.success === true && !!sendData.messageId,
      "3. POST /api/mail/send email delivery execution",
      JSON.stringify(sendData)
    );

    // Test 4: Verify GET /api/mail/sent retrieves the sent email
    const sentRes = await fetch(`${baseUrl}/api/mail/sent?userEmail=tony@tonygistsmail.name.ng`);
    const sentData: any = await sentRes.json();
    const foundSent = Array.isArray(sentData.emails) && sentData.emails.some((e: any) => e.subject === testSubject);
    assert(
      sentRes.status === 200 && sentData.success && foundSent,
      "4. GET /api/mail/sent retrieves sent email for sender",
      `Count: ${sentData.count || 0}`
    );

    // Test 5: Verify GET /api/mail/inbox retrieves the delivered email for recipient
    const inboxRes = await fetch(`${baseUrl}/api/mail/inbox?userEmail=tonygiststv@gmail.com`);
    const inboxData: any = await inboxRes.json();
    const foundInbox = Array.isArray(inboxData.emails) && inboxData.emails.some((e: any) => e.subject === testSubject);
    assert(
      inboxRes.status === 200 && inboxData.success && foundInbox,
      "5. GET /api/mail/inbox retrieves delivered email for recipient",
      `Count: ${inboxData.count || 0}`
    );

    // Test 6: Verify unauthorized access to /api/mail/inbox is blocked
    const unauthInboxRes = await fetch(`${baseUrl}/api/mail/inbox`);
    assert(
      unauthInboxRes.status === 401,
      "6. Authentication boundary - /api/mail/inbox rejects unauthenticated requests"
    );

    // Test 7: Verify unauthorized access to /api/mail/sent is blocked
    const unauthSentRes = await fetch(`${baseUrl}/api/mail/sent`);
    assert(
      unauthSentRes.status === 401,
      "7. Authentication boundary - /api/mail/sent rejects unauthenticated requests"
    );

    // Test 8: Verify CC and BCC email delivery and field preservation
    const ccBccTimestamp = Date.now();
    const ccBccSubject = `CC and BCC Audit Test Message ${ccBccTimestamp}`;
    const ccBccPayload = {
      fromEmail: "tony@tonygistsmail.name.ng",
      fromName: "Tony CC Tester",
      toEmail: "tonygiststv@gmail.com",
      ccEmail: "cc_user@tonygistsmail.name.ng",
      bccEmail: "bcc_user@tonygistsmail.name.ng",
      subject: ccBccSubject,
      body: "<p>Testing CC and BCC delivery and header retention.</p>",
      loggedInUserEmail: "tony@tonygistsmail.name.ng"
    };

    const ccBccRes = await fetch(`${baseUrl}/api/mail/send`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(ccBccPayload)
    });
    const ccBccData: any = await ccBccRes.json();
    
    // Check CC recipient inbox
    const ccInboxRes = await fetch(`${baseUrl}/api/mail/inbox?userEmail=cc_user@tonygistsmail.name.ng`);
    const ccInboxData: any = await ccInboxRes.json();
    const foundCcInbox = Array.isArray(ccInboxData.emails) && ccInboxData.emails.some((e: any) => e.subject === ccBccSubject && Array.isArray(e.cc) && e.cc.includes("cc_user@tonygistsmail.name.ng"));

    // Check BCC recipient inbox
    const bccInboxRes = await fetch(`${baseUrl}/api/mail/inbox?userEmail=bcc_user@tonygistsmail.name.ng`);
    const bccInboxData: any = await bccInboxRes.json();
    const foundBccInbox = Array.isArray(bccInboxData.emails) && bccInboxData.emails.some((e: any) => e.subject === ccBccSubject);

    assert(
      ccBccRes.status === 200 && ccBccData.success && foundCcInbox && foundBccInbox,
      "8. CC & BCC delivery execution and field preservation to all recipients",
      `CC found: ${foundCcInbox}, BCC found: ${foundBccInbox}`
    );

    console.log("==================================================");
    console.log(`TEST SUMMARY: ${passedCount} PASSED, ${failedCount} FAILED`);
    console.log("==================================================");

    if (failedCount > 0) {
      process.exit(1);
    } else {
      process.exit(0);
    }
  } catch (err) {
    console.error("Fatal exception during test execution:", err);
    process.exit(1);
  }
}

runEmailSystemTests();
