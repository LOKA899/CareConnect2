/**
 * WhatsApp channel adapter — Twilio WhatsApp Business API.
 *
 * Required env vars:
 *   TWILIO_ACCOUNT_SID
 *   TWILIO_AUTH_TOKEN
 *   TWILIO_WHATSAPP_FROM (e.g. "whatsapp:+14155238886" — Twilio sandbox or your registered number)
 *
 * If credentials are not present this adapter logs a warning and returns
 * "skipped" so the rest of the notification fan-out still works.
 */
const E164_RE = /^\+[1-9]\d{6,14}$/;
const TWILIO_TIMEOUT_MS = 10_000;

function getTwilioWhatsAppConfig() {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim() || "";
  const token = process.env.TWILIO_AUTH_TOKEN?.trim() || "";
  const rawFrom = process.env.TWILIO_WHATSAPP_FROM?.trim() || "";
  const from = rawFrom && !rawFrom.startsWith("whatsapp:") ? `whatsapp:${rawFrom}` : rawFrom;
  return { sid, token, from };
}

export interface WhatsAppPayload {
  to: string; // E.164 number; will be prefixed with `whatsapp:`
  body: string;
}

export interface WhatsAppResult {
  status: "sent" | "skipped" | "failed";
  externalId?: string;
  error?: string;
}

export function isWhatsAppConfigured() {
  const { sid, token, from } = getTwilioWhatsAppConfig();
  return !!(sid && token && from);
}

export async function sendWhatsApp(p: WhatsAppPayload): Promise<WhatsAppResult> {
  if (!isWhatsAppConfigured()) {
    console.warn("[whatsapp] Twilio WhatsApp creds not set — skipping WA to", p.to);
    return { status: "skipped", error: "TWILIO_WHATSAPP_FROM (or SID/TOKEN) missing" };
  }
  const rawTo = String(p.to || "").trim().replace(/^whatsapp:/, "");
  if (!E164_RE.test(rawTo)) {
    return { status: "skipped", error: "Invalid E.164 WhatsApp recipient phone number" };
  }

  const { sid, token, from } = getTwilioWhatsAppConfig();
  try {
    const to = `whatsapp:${rawTo}`;
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
      },
      body: new URLSearchParams({ To: to, From: from, Body: p.body }).toString(),
      signal: AbortSignal.timeout(TWILIO_TIMEOUT_MS),
    });
    const json: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      console.error("[whatsapp] Twilio error:", json);
      return { status: "failed", error: json?.message || `HTTP ${resp.status}` };
    }
    return { status: "sent", externalId: json?.sid };
  } catch (e: any) {
    console.error("[whatsapp] send failed:", e?.message || e);
    return { status: "failed", error: e?.message || String(e) };
  }
}
