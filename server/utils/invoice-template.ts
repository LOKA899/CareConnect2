import { storage } from "../storage";
import { pool } from "../db";

/**
 * Single source of truth for invoice template branding & copy.
 *
 * Stored in `platform_settings` under category="invoice_template":
 *   - Global defaults: `invoice_template.<field>`
 *   - Country overrides: `invoice_template.<CC>.<field>` (e.g. HU, IR)
 *
 * Automatically falls back to the legacy `invoice_templates` table if no
 * `platform_settings` row exists yet for a country so existing admin saves
 * are never lost.
 */

export interface InvoiceTemplate {
  companyName: string;
  tagline: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  email: string;
  phone: string;
  website: string;
  taxId: string;
  logoUrl: string;
  brandColorHex: string;
  accentColorHex: string;
  footerText: string;
  paymentInstructions: string;
  termsText: string;
}

export const DEFAULT_INVOICE_TEMPLATE: InvoiceTemplate = {
  companyName: "Golden Life Health",
  tagline: "Healthcare Booking Platform & Care Network",
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "",
  email: "billing@goldenlife.health",
  phone: "",
  website: "goldenlife.health",
  taxId: "",
  logoUrl: "",
  brandColorHex: "#0F766E",
  accentColorHex: "#1E293B",
  footerText: "Thank you for choosing Golden Life Health. For billing questions, contact billing@goldenlife.health.",
  paymentInstructions: "Please complete payment by the due date shown above.",
  termsText: "Payment is due within 7 days of the invoice date unless otherwise agreed.",
};

const KEY_PREFIX = "invoice_template.";
const CATEGORY = "invoice_template";

function normalizeCountryCode(cc?: string | null): string | null {
  const clean = String(cc || "").trim().toUpperCase();
  if (clean === "HU" || clean === "IR") return clean;
  return null;
}

export async function loadInvoiceTemplate(countryCode?: string | null): Promise<InvoiceTemplate> {
  const cc = normalizeCountryCode(countryCode);
  const out: InvoiceTemplate = { ...DEFAULT_INVOICE_TEMPLATE };
  const hasKey = new Set<string>();

  try {
    const rows = await storage.getPlatformSettingsByCategory(CATEGORY);

    // 1. Apply global settings first
    for (const row of rows) {
      if (!row.key.startsWith(KEY_PREFIX)) continue;
      const rest = row.key.slice(KEY_PREFIX.length);
      if (rest.includes(".")) continue;
      const field = rest as keyof InvoiceTemplate;
      if (field in DEFAULT_INVOICE_TEMPLATE) {
        out[field] = row.value ?? "";
        hasKey.add(field);
      }
    }

    // 2. Apply country-specific overrides when present
    if (cc) {
      const ccPrefix = `${KEY_PREFIX}${cc}.`;
      for (const row of rows) {
        if (!row.key.startsWith(ccPrefix)) continue;
        const field = row.key.slice(ccPrefix.length) as keyof InvoiceTemplate;
        if (field in DEFAULT_INVOICE_TEMPLATE && row.value != null && row.value !== "") {
          out[field] = row.value;
          hasKey.add(field);
        }
      }
    }

    // 3. One-way legacy fallback for countries saved earlier in `invoice_templates`
    if (cc && !hasKey.has("companyName")) {
      const legacy = await pool
        .query(
          `SELECT logo_url, company_name, company_address, tax_id, footer_text, color_scheme
             FROM invoice_templates
            WHERE country_code = $1
            ORDER BY is_default DESC
            LIMIT 1`,
          [cc],
        )
        .catch(() => ({ rows: [] as any[] }));
      const l = legacy.rows[0];
      if (l) {
        if (l.company_name && !hasKey.has("companyName")) out.companyName = l.company_name;
        if (l.company_address && !hasKey.has("addressLine1")) out.addressLine1 = l.company_address;
        if (l.tax_id && !hasKey.has("taxId")) out.taxId = l.tax_id;
        if (l.footer_text && !hasKey.has("footerText")) out.footerText = l.footer_text;
        if (l.logo_url && !hasKey.has("logoUrl")) out.logoUrl = l.logo_url;
        const cs = l.color_scheme;
        if (cs && typeof cs === "object") {
          if (cs.primary && !hasKey.has("brandColorHex")) out.brandColorHex = String(cs.primary);
          if (cs.accent && !hasKey.has("accentColorHex")) out.accentColorHex = String(cs.accent);
        }
      }
    }

    return out;
  } catch (err) {
    console.warn("[invoice-template] load failed, using defaults:", err);
    return out;
  }
}

export async function saveInvoiceTemplate(
  patch: Partial<InvoiceTemplate>,
  countryCode?: string | null,
): Promise<InvoiceTemplate> {
  const cc = normalizeCountryCode(countryCode);
  const prefix = cc ? `${KEY_PREFIX}${cc}.` : KEY_PREFIX;

  for (const [field, value] of Object.entries(patch)) {
    if (!(field in DEFAULT_INVOICE_TEMPLATE)) continue;
    const key = prefix + field;
    const stringValue = value == null ? "" : String(value).trim();
    const existing = await storage.getPlatformSetting(key);
    if (existing) {
      await storage.updatePlatformSetting(key, stringValue);
    } else {
      await storage.createPlatformSetting({
        key,
        value: stringValue,
        category: CATEGORY,
      } as any);
    }
  }

  return loadInvoiceTemplate(cc);
}

/** Convert "#RRGGBB" → [r,g,b] tuple. Falls back to the supplied default. */
export function hexToRgb(hex: string | null | undefined, fallback: [number, number, number]): [number, number, number] {
  if (!hex) return fallback;
  const m = String(hex).trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
