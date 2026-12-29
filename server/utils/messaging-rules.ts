/**
 * Persists and caches admin-managed SMS & WhatsApp notification rules and
 * custom message templates inside `platform_settings` (category: messaging_rules).
 */
import { storage } from "../storage";
import {
  MESSAGING_EVENT_CATALOG,
  type EventMessagingRule,
  type LocalizedMessagingTemplates,
  type MessagingEventKey,
  type MessagingLang,
  type MessagingRulesConfig,
  buildDefaultMessagingRules,
  renderMessagingTemplate,
} from "@shared/messaging-rules";

const CATEGORY = "messaging_rules";
const KEY = "messaging_rules.config";
const MAX_TEMPLATE_LENGTH = 1000;

let memoryCache: MessagingRulesConfig | null = null;

function sanitizeTemplateMap(raw: unknown): LocalizedMessagingTemplates {
  if (!raw || typeof raw !== "object") return {};
  const obj = raw as Record<string, unknown>;
  const out: LocalizedMessagingTemplates = {};
  for (const lang of ["en", "hu", "fa"] as MessagingLang[]) {
    const val = typeof obj[lang] === "string" ? obj[lang].trim() : "";
    if (val) out[lang] = val.slice(0, MAX_TEMPLATE_LENGTH);
  }
  return out;
}

function mergeWithDefaults(raw: unknown): MessagingRulesConfig {
  const defaults = buildDefaultMessagingRules();
  if (!raw || typeof raw !== "object") return defaults;

  const obj = raw as Record<string, unknown>;
  const rawEvents = (obj.events && typeof obj.events === "object"
    ? obj.events
    : {}) as Record<string, unknown>;

  for (const item of MESSAGING_EVENT_CATALOG) {
    const incoming = rawEvents[item.key];
    if (!incoming || typeof incoming !== "object") continue;
    const ev = incoming as Record<string, unknown>;
    defaults.events[item.key] = {
      smsEnabled: typeof ev.smsEnabled === "boolean" ? ev.smsEnabled : item.defaultSms,
      whatsappEnabled: typeof ev.whatsappEnabled === "boolean" ? ev.whatsappEnabled : item.defaultWhatsapp,
      smsTemplates: sanitizeTemplateMap(ev.smsTemplates),
      whatsappTemplates: sanitizeTemplateMap(ev.whatsappTemplates),
    };
  }

  return {
    smsEnabled: typeof obj.smsEnabled === "boolean" ? obj.smsEnabled : true,
    whatsappEnabled: typeof obj.whatsappEnabled === "boolean" ? obj.whatsappEnabled : true,
    events: defaults.events,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
  };
}

export async function loadMessagingRules(): Promise<MessagingRulesConfig> {
  if (memoryCache) return memoryCache;
  try {
    const row = await storage.getPlatformSetting(KEY);
    if (!row?.value) {
      const defaults = buildDefaultMessagingRules();
      memoryCache = defaults;
      return defaults;
    }
    const parsed = JSON.parse(row.value);
    const merged = mergeWithDefaults(parsed);
    memoryCache = merged;
    return merged;
  } catch (err) {
    console.warn("[messaging-rules] load failed, using defaults:", err);
    return buildDefaultMessagingRules();
  }
}

export async function saveMessagingRules(
  rawInput: unknown,
): Promise<{ ok: true; value: MessagingRulesConfig } | { ok: false; message: string }> {
  if (!rawInput || typeof rawInput !== "object") {
    return { ok: false, message: "Invalid messaging rules payload." };
  }
  const merged = mergeWithDefaults(rawInput);
  merged.updatedAt = new Date().toISOString();
  memoryCache = merged;

  try {
    const serialized = JSON.stringify(merged);
    const existing = await storage.getPlatformSetting(KEY);
    if (existing) {
      await storage.updatePlatformSetting(KEY, serialized);
    } else {
      await storage.createPlatformSetting({
        key: KEY,
        value: serialized,
        category: CATEGORY,
      } as any);
    }
  } catch (err) {
    console.warn("[messaging-rules] DB save failed; kept in memory cache:", err);
  }

  return { ok: true, value: merged };
}

export function getEventRule(
  config: MessagingRulesConfig,
  eventKey: string,
): EventMessagingRule | null {
  if (!(eventKey in config.events)) return null;
  return config.events[eventKey as MessagingEventKey];
}

/**
 * Resolves the outbound SMS or WhatsApp body using admin-configured templates
 * when set for the recipient's language, falling back to `fallbackText`.
 */
export function resolveMessagingText(opts: {
  config: MessagingRulesConfig;
  eventKey: string;
  channel: "sms" | "whatsapp";
  lang: MessagingLang;
  vars: Record<string, unknown>;
  fallbackText: string;
}): string {
  const rule = getEventRule(opts.config, opts.eventKey);
  if (!rule) return opts.fallbackText;

  const map = opts.channel === "whatsapp" ? rule.whatsappTemplates : rule.smsTemplates;
  const tpl =
    (map?.[opts.lang] && map[opts.lang]!.trim()) ||
    (opts.channel === "whatsapp" && rule.smsTemplates?.[opts.lang]?.trim()) ||
    "";

  if (!tpl) return opts.fallbackText;
  const rendered = renderMessagingTemplate(tpl, opts.vars);
  return rendered || opts.fallbackText;
}
