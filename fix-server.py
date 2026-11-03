import re

with open('server.ts', 'r') as f:
    lines = f.readlines()

# Replace from line 2858 to the line containing "[INBOUND TEST] Manual simulation triggered"
start_idx = -1
end_idx = -1
for i, line in enumerate(lines):
    if "let hasRestrictedKeyError = false;" in line and start_idx == -1:
        start_idx = i
    if "[INBOUND TEST] Manual simulation" in line:
        end_idx = i
        break

if start_idx != -1 and end_idx != -1:
    print(f"Replacing lines {start_idx} to {end_idx}")
    
    replacement = """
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
          emailData.attachments = parsed.attachments;
        }
      }
      
      return res.json({ success: true, email: emailData });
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
             text: `Configuration Error: Your Resend API key is restricted to "Send Only".\n\nTo view inbound email contents, you must create a Full Access API key in your Resend dashboard and update your environment variables.`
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
      finalText = `Message from ${fallbackFrom}\nSubject: ${fallbackSubject}\n\n(No additional body text provided in raw payload)`;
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

// Manual Test Endpoint for Inbound Mail simulation
app.post("/api/mail/test-inbound", async (req, res) => {
"""

    lines = lines[:start_idx] + [replacement] + lines[end_idx-1:]
    with open('server.ts', 'w') as f:
        f.writelines(lines)
    print("Patched successfully!")
else:
    print("Could not find start or end indices!")
