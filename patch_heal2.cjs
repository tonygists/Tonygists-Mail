const fs = require('fs');
let code = fs.readFileSync('server.ts', 'utf8');

const regex = /for \(const key of apiKeys\) \{[\s\S]*?if \(fetchedEmail\) break;[\s\S]*?\/\/ Try receiving endpoint[\s\S]*?try \{[\s\S]*?const resp = await fetch\(\`https:\/\/api\.resend\.com\/emails\/receiving\/\$\{healResendEmailId\}\`, \{[\s\S]*?method: "GET",[\s\S]*?headers: \{ "Authorization": \`Bearer \$\{key\}\`, "User-Agent": "resend-node", "Accept": "application\/json" \}[\s\S]*?\}\);[\s\S]*?if \(resp\.ok\) \{[\s\S]*?fetchedEmail = await resp\.json\(\);[\s\S]*?console\.log\(\`\[SELF-HEALING\] Fetch received email success via receiving endpoint\.\`\);[\s\S]*?break;[\s\S]*?\}[\s\S]*?\} catch \(e\) \{\}[\s\S]*?\/\/ Try standard email endpoint[\s\S]*?try \{[\s\S]*?const resp = await fetch\(\`https:\/\/api\.resend\.com\/emails\/\$\{healResendEmailId\}\`, \{[\s\S]*?method: "GET",[\s\S]*?headers: \{ "Authorization": \`Bearer \$\{key\}\`, "User-Agent": "resend-node", "Accept": "application\/json" \}[\s\S]*?\}\);[\s\S]*?if \(resp\.ok\) \{[\s\S]*?fetchedEmail = await resp\.json\(\);[\s\S]*?console\.log\(\`\[SELF-HEALING\] Fetch received email success via standard endpoint\.\`\);[\s\S]*?break;[\s\S]*?\}[\s\S]*?\} catch \(e\) \{\}[\s\S]*?\}/;

const replacement = `
      let hasRestrictedKeyError = false;
      for (const key of apiKeys) {
        if (fetchedEmail) break;

        // Try receiving endpoint
        try {
          const resp = await fetch(\`https://api.resend.com/emails/receiving/\${healResendEmailId}\`, {
            method: "GET",
            headers: { "Authorization": \`Bearer \${key}\`, "User-Agent": "resend-node", "Accept": "application/json" }
          });
          if (resp.ok) {
            fetchedEmail = await resp.json();
            console.log(\`[SELF-HEALING] Fetch received email success via receiving endpoint.\`);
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
          const resp = await fetch(\`https://api.resend.com/emails/\${healResendEmailId}\`, {
            method: "GET",
            headers: { "Authorization": \`Bearer \${key}\`, "User-Agent": "resend-node", "Accept": "application/json" }
          });
          if (resp.ok) {
            fetchedEmail = await resp.json();
            console.log(\`[SELF-HEALING] Fetch received email success via standard endpoint.\`);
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
             html: \`<div style="padding: 24px; background: #fee2e2; color: #991b1b; border: 1px solid #f87171; border-radius: 8px; font-family: sans-serif; max-width: 600px; margin: 20px auto;">
              <h2 style="margin-top: 0; color: #7f1d1d; font-size: 18px; display: flex; align-items: center; gap: 8px;">
                Configuration Error
              </h2>
              <p style="margin-bottom: 12px; line-height: 1.5;">Your Resend API key is restricted to <strong>"Send Only"</strong>.</p>
              <p style="margin-bottom: 12px; line-height: 1.5;">Because Resend webhooks only contain metadata (and not the email body), this app must use the Resend API to fetch the email content. However, your current API key lacks permission to read emails.</p>
              <p style="margin-bottom: 0; line-height: 1.5;"><strong>To fix this permanently:</strong> Please go to your <a href="https://resend.com/api-keys" target="_blank" style="color: #b91c1c; font-weight: 600; text-decoration: underline;">Resend dashboard</a>, create a new <strong>Full Access</strong> API key, and update your environment variables.</p>
            </div>\`,
             text: \`Configuration Error: Your Resend API key is restricted to "Send Only".\\n\\nTo view inbound email contents, you must create a Full Access API key in your Resend dashboard and update your environment variables.\`
           };
           break;
        }
      }`;

if (regex.test(code)) {
  code = code.replace(regex, replacement);
  fs.writeFileSync('server.ts', code, 'utf8');
  console.log("Successfully patched heal endpoint with regex");
} else {
  console.log("Regex didn't match!");
}
