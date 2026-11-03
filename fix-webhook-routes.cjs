const fs = require('fs');
let code = fs.readFileSync('server.ts', 'utf8');

const webhookRoutes = `
app.post("/api/mail/webhook", async (req, res) => {
  console.log("[INBOUND WEBHOOK] Received webhook on /api/mail/webhook");
  try {
    const result = await processInboundEmail(req.body, req.headers);
    return res.status(200).json({ success: true, result });
  } catch (error) {
    console.error("[INBOUND WEBHOOK] Error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
});

app.post("/api/webhooks/resend", async (req, res) => {
  console.log("[INBOUND WEBHOOK] Received webhook on /api/webhooks/resend");
  try {
    const result = await processInboundEmail(req.body, req.headers);
    return res.status(200).json({ success: true, result });
  } catch (error) {
    console.error("[INBOUND WEBHOOK] Error:", error);
    return res.status(500).json({ success: false, error: error.message });
  }
});
`;

code = code.replace(/app\.post\("\/api\/mail\/test-inbound"/, webhookRoutes + '\napp.post("/api/mail/test-inbound"');
fs.writeFileSync('server.ts', code, 'utf8');
