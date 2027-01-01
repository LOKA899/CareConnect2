/**
 * SMS channel adapter — Twilio.
 *
 * Required env vars:
 *   TWILIO_ACCOUNT_SID
 *   TWILIO_AUTH_TOKEN
 *   TWILIO_FROM_NUMBER (E.164, e.g. +14155551234) — OR TWILIO_MESSAGING_SERVICE_SID
 *
 * If credentials are not present this adapter logs a warning and returns
 * "skipped" so the rest of the notification fan-out still works.
 */
const E164_RE = /^\+[1-9]\d{6,14}$/;
const TWILIO_TIMEOUT_MS = 10_000;

function getTwilioSmsConfig() {
  const sid = process.env.TWILIO_ACCOUNT_SID?.trim() || "";
  const token = process.env.TWILIO_AUTH_TOKEN?.trim() || "";
  const from = process.env.TWILIO_FROM_NUMBER?.trim() || "";
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID?.trim() || "";
  return { sid, token, from, messagingServiceSid };
}

export interface SmsPayload {
  to: string; // E.164
  body: string;
}

export interface SmsResult {
  status: "sent" | "skipped" | "failed";
  externalId?: string;
  error?: string;
}

export function isSmsConfigured() {
  const { sid, token, from, messagingServiceSid } = getTwilioSmsConfig();
  return !!(sid && token && (from || messagingServiceSid));
}

export async function sendSms(p: SmsPayload): Promise<SmsResult> {
  if (!isSmsConfigured()) {
    console.warn("[sms] Twilio creds not set — skipping SMS to", p.to);
    return { status: "skipped", error: "TWILIO_* env vars missing" };
  }
  const to = String(p.to || "").trim();
  if (!E164_RE.test(to)) {
    return { status: "skipped", error: "Invalid E.164 recipient phone number" };
  }

  const { sid, token, from, messagingServiceSid } = getTwilioSmsConfig();
  const params = new URLSearchParams({ To: to, Body: p.body });
  if (from) {
    params.set("From", from);
  } else if (messagingServiceSid) {
    params.set("MessagingServiceSid", messagingServiceSid);
  }

  try {
    const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"),
      },
      body: params.toString(),
      signal: AbortSignal.timeout(TWILIO_TIMEOUT_MS),
    });
    const json: any = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      console.error("[sms] Twilio error:", json);
      return { status: "failed", error: json?.message || `HTTP ${resp.status}` };
    }
    return { status: "sent", externalId: json?.sid };
  } catch (e: any) {
    console.error("[sms] send failed:", e?.message || e);
    return { status: "failed", error: e?.message || String(e) };
  }
}
