import { Resend } from "resend";

export interface WebhookRegistrationResult {
  success: boolean;
  message: string;
  webhookId?: string;
  endpoint?: string;
  events?: string[];
  alreadyRegistered?: boolean;
  details?: Array<{
    keyLabel: string;
    success: boolean;
    webhookId?: string;
    alreadyRegistered?: boolean;
    updatedEvents?: boolean;
    message: string;
  }>;
}

const REQUIRED_RESEND_WEBHOOK_EVENTS = [
  "email.received",
  "email.sent",
  "email.delivered",
  "email.delivery_delayed",
  "email.bounced",
  "email.complained",
  "email.failed"
];

export async function autoRegisterResendWebhook(customAppUrl?: string): Promise<WebhookRegistrationResult> {
  const candidateKeys: Array<{ label: string; key: string }> = [];
  const seen = new Set<string>();
  const addKey = (label: string, val?: string) => {
    const clean = (val || "").trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      candidateKeys.push({ label, key: clean });
    }
  };

  addKey("TONYGISTSMAIL", process.env.RESEND_API_KEY_TONYGISTSMAIL);
  addKey("TONYGISTS", process.env.RESEND_API_KEY_TONYGISTS);
  addKey("DEFAULT", process.env.RESEND_API_KEY);

  if (candidateKeys.length === 0) {
    return {
      success: false,
      message: "No Resend API keys (RESEND_API_KEY, RESEND_API_KEY_TONYGISTSMAIL, RESEND_API_KEY_TONYGISTS) are configured in environment / AI Studio Secrets."
    };
  }

  const isEphemeralPreview = (u: string) => u.includes(".run.app") || u.includes("localhost") || u.includes("127.0.0.1");
  const customDomainHost = (process.env.CUSTOM_DOMAIN || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const configuredAppUrl = (customAppUrl || (customDomainHost ? `https://${customDomainHost}` : "") || process.env.APP_URL || "").trim().replace(/\/+$/, "");

  if (!configuredAppUrl) {
    return {
      success: false,
      message: "APP_URL or CUSTOM_DOMAIN is not defined. Cannot determine public webhook endpoint."
    };
  }

  if (!customAppUrl && !customDomainHost && isEphemeralPreview(configuredAppUrl) && process.env.ALLOW_EPHEMERAL_WEBHOOK_URL !== "true") {
    return {
      success: true,
      message: `Skipped automatic Resend webhook registration for ephemeral dev URL (${configuredAppUrl}). Production webhooks remain preserved.`
    };
  }

  const appUrl = configuredAppUrl;
  const targetEndpoint = `${appUrl}/api/resend/webhook`;
  const acceptedEndpoints = new Set([
    `${appUrl}/api/resend/webhook`,
    `${appUrl}/api/webhooks/resend`,
    `${appUrl}/api/mail/webhook`
  ]);
  const details: NonNullable<WebhookRegistrationResult["details"]> = [];
  let anySuccess = false;
  let primaryWebhookId: string | undefined;
  let primaryAlreadyRegistered = false;

  for (const { label, key } of candidateKeys) {
    try {
      console.log(`[RESEND WEBHOOK SETUP] (${label}) Checking webhooks for endpoint '${targetEndpoint}'...`);
      const listRes = await fetch("https://api.resend.com/webhooks", {
        method: "GET",
        headers: {
          "Authorization": `Bearer ${key}`,
          "Content-Type": "application/json",
          "User-Agent": "tonygists-mail-server"
        }
      });

      if (listRes.ok) {
        const listData = await listRes.json();
        const existingWebhooks = listData.data || listData || [];
        const match = Array.isArray(existingWebhooks)
          ? existingWebhooks.find((wh: any) => acceptedEndpoints.has(String(wh.endpoint || wh.url || "").replace(/\/+$/, "")))
          : null;

        if (match) {
          const currentEvents: string[] = Array.isArray(match.events) ? match.events : [];
          const missingEvents = REQUIRED_RESEND_WEBHOOK_EVENTS.filter(ev => !currentEvents.includes(ev));
          let updatedEvents = false;

          if (missingEvents.length > 0 && match.id) {
            try {
              const patchRes = await fetch(`https://api.resend.com/webhooks/${match.id}`, {
                method: "PATCH",
                headers: {
                  "Authorization": `Bearer ${key}`,
                  "Content-Type": "application/json",
                  "User-Agent": "tonygists-mail-server"
                },
                body: JSON.stringify({
                  endpoint: match.endpoint || match.url || targetEndpoint,
                  events: Array.from(new Set([...currentEvents, ...REQUIRED_RESEND_WEBHOOK_EVENTS]))
                })
              });
              updatedEvents = patchRes.ok;
            } catch (patchErr) {}
          }

          anySuccess = true;
          primaryWebhookId = primaryWebhookId || match.id;
          primaryAlreadyRegistered = true;
          details.push({
            keyLabel: label,
            success: true,
            webhookId: match.id,
            alreadyRegistered: true,
            updatedEvents,
            message: updatedEvents
              ? `Webhook ${match.id} updated with full event list`
              : `Webhook ${match.id} already registered (${match.endpoint || match.url})`
          });
          continue;
        }
      }

      console.log(`[RESEND WEBHOOK SETUP] (${label}) Registering new Resend webhook for '${targetEndpoint}'...`);
      const createRes = await fetch("https://api.resend.com/webhooks", {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${key}`,
          "Content-Type": "application/json",
          "User-Agent": "tonygists-mail-server"
        },
        body: JSON.stringify({
          endpoint: targetEndpoint,
          events: REQUIRED_RESEND_WEBHOOK_EVENTS
        })
      });

      const createData = await createRes.json();
      if (!createRes.ok) {
        const errMsg = createData.message || createData.error || `HTTP ${createRes.status} from Resend Webhooks API`;
        console.warn(`[RESEND WEBHOOK SETUP NOTICE] (${label}) Resend returned ${createRes.status}: ${errMsg}`);
        details.push({
          keyLabel: label,
          success: false,
          message: errMsg
        });
        continue;
      }

      const newId = createData.id || createData.data?.id;
      const newSecret = createData.secret || createData.signing_secret || createData.data?.secret;
      if (newSecret && !process.env.RESEND_WEBHOOK_SECRET) {
        console.log(`[RESEND WEBHOOK SETUP] (${label}) Webhook ${newId} created. Add its signing secret from Resend Dashboard to RESEND_WEBHOOK_SECRET.`);
      }
      anySuccess = true;
      primaryWebhookId = primaryWebhookId || newId;
      details.push({
        keyLabel: label,
        success: true,
        webhookId: newId,
        alreadyRegistered: false,
        message: `Registered new webhook ${newId}`
      });
    } catch (err: any) {
      details.push({
        keyLabel: label,
        success: false,
        message: err?.message || "Network error connecting to Resend Webhooks API"
      });
    }
  }

  return {
    success: anySuccess,
    message: anySuccess
      ? `Resend webhook verified/configured for ${targetEndpoint} (${details.filter(d => d.success).length}/${details.length} API key(s))`
      : details.map(d => `${d.keyLabel}: ${d.message}`).join(" | "),
    webhookId: primaryWebhookId,
    endpoint: targetEndpoint,
    events: REQUIRED_RESEND_WEBHOOK_EVENTS,
    alreadyRegistered: primaryAlreadyRegistered,
    details
  };
}

