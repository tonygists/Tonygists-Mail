const fs = require('fs');

let code = fs.readFileSync('server.ts', 'utf8');

const target = `
        // 1. Try receiving endpoint
        try {
          const response = await fetch(\`https://api.resend.com/emails/receiving/\${inboundResendEmailId}\`, {
            method: "GET",
            headers: {
              "Authorization": \`Bearer \${apiKey}\`,
              "User-Agent": "resend-node",
              "Accept": "application/json"
            }
          });
          
          if (response.ok) {
            fetchedEmail = await response.json();
            console.log(\`[INBOUND WEBHOOK] Successfully fetched received email details via REST receiving endpoint. HTML length: \${fetchedEmail?.html?.length || 0}\`);
            
            // Fetch attachments from Resend via REST receiving attachments endpoint
            try {
              const attResponse = await fetch(\`https://api.resend.com/emails/receiving/\${inboundResendEmailId}/attachments\`, {
                method: "GET",
                headers: {
                  "Authorization": \`Bearer \${apiKey}\`,
                  "User-Agent": "resend-node",
                  "Accept": "application/json"
                }
              });
              if (attResponse.ok) {
                const attData = await attResponse.json();
                if (attData && Array.isArray(attData.data)) {
                  console.log(\`[INBOUND WEBHOOK] Fetched \${attData.data.length} attachments via REST.\`);
                  fetchedEmail.attachments = attData.data.map((att: any) => ({
                    id: att.id,
                    filename: att.filename,
                    contentType: att.content_type || att.contentType || "application/octet-stream",
                    size: att.size,
                    url: att.download_url || att.downloadUrl || ""
                  }));
                }
              }
            } catch (attErr: any) {
              console.warn(\`[INBOUND WEBHOOK] REST attachments fetch error:\`, attErr);
            }
            break;
          }
        } catch (e) {}

        // 2. Try standard emails endpoint
        try {
          const response2 = await fetch(\`https://api.resend.com/emails/\${inboundResendEmailId}\`, {
            method: "GET",
            headers: {
              "Authorization": \`Bearer \${apiKey}\`,
              "User-Agent": "resend-node",
              "Accept": "application/json"
            }
          });
          
          if (response2.ok) {
            fetchedEmail = await response2.json();
            console.log(\`[INBOUND WEBHOOK] Successfully fetched email details via standard REST endpoint. HTML length: \${fetchedEmail?.html?.length || 0}\`);
            break;
          }
        } catch (e) {}
      }

      // 3. Fallback to SDK if REST calls didn't fetch
      if (!fetchedEmail) {`;

const replacement = `
        let hasRestrictedKeyError = false;

        // 1. Try receiving endpoint
        try {
          const response = await fetch(\`https://api.resend.com/emails/receiving/\${inboundResendEmailId}\`, {
            method: "GET",
            headers: {
              "Authorization": \`Bearer \${apiKey}\`,
              "User-Agent": "resend-node",
              "Accept": "application/json"
            }
          });
          
          if (response.ok) {
            fetchedEmail = await response.json();
            console.log(\`[INBOUND WEBHOOK] Successfully fetched received email details via REST receiving endpoint. HTML length: \${fetchedEmail?.html?.length || 0}\`);
            
            // Fetch attachments from Resend via REST receiving attachments endpoint
            try {
              const attResponse = await fetch(\`https://api.resend.com/emails/receiving/\${inboundResendEmailId}/attachments\`, {
                method: "GET",
                headers: {
                  "Authorization": \`Bearer \${apiKey}\`,
                  "User-Agent": "resend-node",
                  "Accept": "application/json"
                }
              });
              if (attResponse.ok) {
                const attData = await attResponse.json();
                if (attData && Array.isArray(attData.data)) {
                  console.log(\`[INBOUND WEBHOOK] Fetched \${attData.data.length} attachments via REST.\`);
                  fetchedEmail.attachments = attData.data.map((att: any) => ({
                    id: att.id,
                    filename: att.filename,
                    contentType: att.content_type || att.contentType || "application/octet-stream",
                    size: att.size,
                    url: att.download_url || att.downloadUrl || ""
                  }));
                }
              }
            } catch (attErr: any) {
              console.warn(\`[INBOUND WEBHOOK] REST attachments fetch error:\`, attErr);
            }
            break;
          } else {
            const errBody = await response.text();
            if (response.status === 401 && errBody.includes("restricted_api_key")) {
              hasRestrictedKeyError = true;
            }
          }
        } catch (e) {}

        // 2. Try standard emails endpoint
        try {
          const response2 = await fetch(\`https://api.resend.com/emails/\${inboundResendEmailId}\`, {
            method: "GET",
            headers: {
              "Authorization": \`Bearer \${apiKey}\`,
              "User-Agent": "resend-node",
              "Accept": "application/json"
            }
          });
          
          if (response2.ok) {
            fetchedEmail = await response2.json();
            console.log(\`[INBOUND WEBHOOK] Successfully fetched email details via standard REST endpoint. HTML length: \${fetchedEmail?.html?.length || 0}\`);
            break;
          } else {
            const errBody = await response2.text();
            if (response2.status === 401 && errBody.includes("restricted_api_key")) {
              hasRestrictedKeyError = true;
            }
          }
        } catch (e) {}

        if (hasRestrictedKeyError && !fetchedEmail) {
          console.error(\`[INBOUND WEBHOOK] Resend API key is restricted to send-only. Cannot fetch email body for \${inboundResendEmailId}\`);
          fetchedEmail = {
            html: \`<div style="padding: 24px; background: #fee2e2; color: #991b1b; border: 1px solid #f87171; border-radius: 8px; font-family: sans-serif; max-width: 600px; margin: 20px auto;">
              <h2 style="margin-top: 0; color: #7f1d1d; font-size: 18px; display: flex; align-items: center; gap: 8px;">
                Configuration Error
              </h2>
              <p style="margin-bottom: 12px; line-height: 1.5;">Your Resend API key is restricted to <strong>"Send Only"</strong>.</p>
              <p style="margin-bottom: 12px; line-height: 1.5;">Because Resend webhooks only contain metadata (and not the email body), this app must use the Resend API to fetch the email content. However, your current API key lacks permission to read emails.</p>
              <p style="margin-bottom: 0; line-height: 1.5;"><strong>To fix this permanently:</strong> Please go to your <a href="https://resend.com/api-keys" target="_blank" style="color: #b91c1c; font-weight: 600; text-decoration: underline;">Resend dashboard</a>, create a new <strong>Full Access</strong> API key, and update your environment variables.</p>
            </div>\`,
            text: \`Configuration Error: Your Resend API key is restricted to "Send Only".\\n\\nTo view inbound email contents, you must create a Full Access API key in your Resend dashboard and update your environment variables.\`,
            subject: reqBody?.subject || reqBody?.data?.subject || "Restricted API Key Error",
            from: reqBody?.from || reqBody?.data?.from || "error@system"
          };
          break; // We have injected the error, stop trying other keys
        }
      }

      // 3. Fallback to SDK if REST calls didn't fetch
      if (!fetchedEmail) {`;

if (code.includes(target)) {
  code = code.replace(target, replacement);
  fs.writeFileSync('server.ts', code, 'utf8');
  console.log("Successfully patched processInboundEmail");
} else {
  console.log("Target string not found!");
  // Write the target to a file so we can see why it didn't match
  fs.writeFileSync('target_search.txt', target);
}
