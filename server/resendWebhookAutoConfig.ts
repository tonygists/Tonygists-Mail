import { Resend } from "resend";

export interface WebhookRegistrationResult {
  success: boolean;
  message: string;
  webhookId?: string;
  signingSecret?: string;
  endpoint?: string;
  events?: string[];
  alreadyRegistered?: boolean;
}

export async function autoRegisterResendWebhook(customAppUrl?: string): Promise<WebhookRegistrationResult> {
  const apiKey = (
    process.env.RESEND_API_KEY_TONYGISTSMAIL ||
    process.env.RESEND_API_KEY_TONYGISTS ||
    process.env.RESEND_API_KEY ||
    ""
  ).trim();

  if (!apiKey) {
    return {
      success: false,
      message: "RESEND_API_KEY is not configured in AI Studio Secrets."
    };
  }

  const appUrl = (
    customAppUrl ||
    (process.env.CUSTOM_DOMAIN ? `https://${process.env.CUSTOM_DOMAIN}` : "") ||
    process.env.APP_URL ||
    ""
  ).replace(/\/+$/, "");

  if (!appUrl) {
    return {
      success: false,
      message: "APP_URL or CUSTOM_DOMAIN is not defined. Cannot determine public webhook endpoint."
    };
  }

  const targetEndpoint = `${appUrl}/api/resend/webhook`;
  const events = ["email.received", "email.delivered", "email.bounced", "email.complained", "email.delivery_delayed"];

  try {
    console.log(`[RESEND WEBHOOK SETUP] Checking existing webhooks for endpoint '${targetEndpoint}'...`);
    const listRes = await fetch("https://api.resend.com/webhooks", {
      method: "GET",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "tonygists-mail-cloudflare"
      }
    });

    if (listRes.ok) {
      const listData = await listRes.json();
      const existingWebhooks = listData.data || listData || [];
      const match = Array.isArray(existingWebhooks) 
        ? existingWebhooks.find((wh: any) => wh.endpoint === targetEndpoint || wh.url === targetEndpoint)
        : null;

      if (match) {
        console.log(`[RESEND WEBHOOK SETUP] Webhook already registered with ID: ${match.id}`);
        return {
          success: true,
          message: `Resend webhook is already registered and active for ${targetEndpoint}`,
          webhookId: match.id,
          endpoint: targetEndpoint,
          events: match.events || events,
          alreadyRegistered: true
        };
      }
    }

    console.log(`[RESEND WEBHOOK SETUP] Registering new Resend webhook for '${targetEndpoint}'...`);
    const createRes = await fetch("https://api.resend.com/webhooks", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "User-Agent": "tonygists-mail-cloudflare"
      },
      body: JSON.stringify({
        endpoint: targetEndpoint,
        events: events
      })
    });

    const createData = await createRes.json();
    if (!createRes.ok) {
      console.warn(`[RESEND WEBHOOK SETUP NOTICE] Resend returned status ${createRes.status}:`, createData);
      return {
        success: false,
        message: createData.message || createData.error || "Failed to register webhook on Resend API"
      };
    }

    console.log(`[RESEND WEBHOOK SETUP] Successfully registered webhook with ID: ${createData.id || createData.data?.id}`);
    return {
      success: true,
      message: `Successfully registered Resend inbound webhook for ${targetEndpoint}`,
      webhookId: createData.id || createData.data?.id,
      signingSecret: createData.secret || createData.signing_secret || createData.data?.secret,
      endpoint: targetEndpoint,
      events
    };
  } catch (err: any) {
    console.error("[RESEND WEBHOOK SETUP ERROR]:", err);
    return {
      success: false,
      message: err.message || "Unexpected network error connecting to Resend Webhooks API"
    };
  }
}
