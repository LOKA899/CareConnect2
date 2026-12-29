import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { readFileSync } from "fs";
import { DEFAULT_INVOICE_TEMPLATE, hexToRgb, type InvoiceTemplate } from "./invoice-template";
import { CURRENCY_CONFIGS, formatCurrencyAmount, normalizeCurrencyCode } from "@shared/currency";
import { formatLocalizedDate, localizeInvoiceMedicalTerm, normalizeLang, t, type Lang } from "../services/i18n";
import { localizeClinicName, localizeDisplayName, localizePersonName, localizePlace } from "@shared/display-localization";
import { formatPdfLine, hasRtlCharacters, wrapAndFormatPdfLines } from "./pdf-bidi";
import { isValidHttpsImageUrl } from "./site-branding";

export type InvoiceDocumentKind =
  | "service_invoice"
  | "platform_fee_invoice"
  | "commission_invoice"
  | "payment_receipt";

type CurrencyConfig = {
  code: string;
  locale: string;
  symbol: string;
  fractionDigits: number;
};

// Cached in-memory font data so PDF downloads never block on disk I/O.
let cachedFontRegular: string | null | undefined;
let cachedFontBold: string | null | undefined;

function loadUnicodeFonts(): { regular: string; bold: string } | null {
  if (cachedFontRegular !== undefined && cachedFontBold !== undefined) {
    return cachedFontRegular && cachedFontBold
      ? { regular: cachedFontRegular, bold: cachedFontBold }
      : null;
  }
  const candidates = [
    ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"],
    ["/usr/share/fonts/dejavu/DejaVuSans.ttf", "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf"],
  ];
  for (const [regPath, boldPath] of candidates) {
    try {
      cachedFontRegular = readFileSync(regPath).toString("base64");
      cachedFontBold = readFileSync(boldPath).toString("base64");
      return { regular: cachedFontRegular, bold: cachedFontBold };
    } catch {
      // try next path
    }
  }
  cachedFontRegular = null;
  cachedFontBold = null;
  console.warn("[invoice-gen] DejaVuSans font unavailable; falling back to built-in helvetica");
  return null;
}

function getCurrency(code: string | null | undefined): CurrencyConfig {
  const normalized = normalizeCurrencyCode(code);
  return { code: normalized, ...CURRENCY_CONFIGS[normalized] };
}

function sanitizePdfCurrencyText(text: string): string {
  return String(text ?? "")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCurrencyCode(invoice: any, provider: any, lang: Lang): string {
  const explicit =
    invoice?.currency
    || invoice?.bookingCurrency
    || invoice?.booking_currency
    || invoice?.displayCurrency
    || invoice?.display_currency
    || provider?.currency;
  if (explicit) return normalizeCurrencyCode(explicit);
  const cc = String(
    invoice?.countryCode || invoice?.country_code || provider?.countryCode || provider?.country_code || "",
  ).toUpperCase();
  if (cc === "IR") return "IRR";
  if (cc === "HU") return "HUF";
  if (lang === "fa") return "IRR";
  if (lang === "hu") return "HUF";
  return "USD";
}

function resolveDocumentKind(invoice: any, explicit?: InvoiceDocumentKind): InvoiceDocumentKind {
  const raw = explicit || invoice?.documentKind || invoice?.invoiceType || invoice?.invoice_type || "service_invoice";
  if (
    raw === "service_invoice"
    || raw === "platform_fee_invoice"
    || raw === "commission_invoice"
    || raw === "payment_receipt"
  ) {
    return raw;
  }
  return "service_invoice";
}

function makeFormatter(code: string | null | undefined) {
  const cfg = getCurrency(code);
  return (value: any): string => {
    const n = Number(value || 0);
    return sanitizePdfCurrencyText(formatCurrencyAmount(Number.isFinite(n) ? n : 0, cfg.code));
  };
}

function formatDate(d: any, locale = "en-US"): string {
  if (!d) return "—";
  const lang: Lang = locale.startsWith("fa") ? "fa" : locale.startsWith("hu") ? "hu" : "en";
  return formatLocalizedDate(d, lang, { year: "numeric", month: "short", day: "numeric" });
}

function formatPaymentMethod(raw: string | null | undefined, lang: Lang): string {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  const map: Record<string, { en: string; hu: string; fa: string }> = {
    card: { en: "Card", hu: "Kártya", fa: "کارت بانکی" },
    stripe: { en: "Card", hu: "Kártya", fa: "کارت بانکی" },
    wallet: { en: "Wallet", hu: "Pénztárca", fa: "کیف پول" },
    cash: { en: "Cash", hu: "Készpénz", fa: "نقدی" },
    bank_transfer: { en: "Bank transfer", hu: "Banki átutalás", fa: "انتقال بانکی" },
    package: { en: "Package", hu: "Csomag", fa: "پکیج" },
  };
  return map[s]?.[lang] || s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function configurePdfLanguage(doc: any): string {
  const fonts = loadUnicodeFonts();
  if (fonts) {
    doc.addFileToVFS("DejaVuSans.ttf", fonts.regular);
    doc.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", fonts.bold);
    doc.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
    doc.setR2L(false);
    return "DejaVuSans";
  }
  return "helvetica";
}

type RGB = [number, number, number];

const DEFAULT_BRAND: RGB = [15, 118, 110]; // Clinical teal
const DEFAULT_ACCENT: RGB = [30, 41, 59]; // Deep slate
const TEXT: RGB = [15, 23, 42];
const MUTED: RGB = [71, 85, 105];
const SUBTLE: RGB = [100, 116, 139];
const LINE: RGB = [226, 232, 240];
const SURFACE: RGB = [248, 250, 252];
const SURFACE_ALT: RGB = [241, 245, 249];
const AMBER_BG: RGB = [254, 243, 199];
const AMBER_BORDER: RGB = [245, 158, 11];
const AMBER_TEXT: RGB = [146, 64, 14];
const GREEN: RGB = [22, 101, 52];
const GREEN_BG: RGB = [236, 253, 245];
const BLUE: RGB = [29, 78, 216];
const BLUE_BG: RGB = [239, 246, 255];

async function resolveLogoData(
  logoUrl: string | null | undefined,
): Promise<{ dataUrl: string; format: "PNG" | "JPEG" } | null> {
  const raw = (logoUrl || "").trim();
  if (!raw) return null;

  if (raw.startsWith("data:")) {
    const m = raw.match(/^data:image\/(png|jpeg|jpg);base64,/i);
    if (!m) return null;
    if (raw.length > 2 * 1024 * 1024) return null;
    const fmt = m[1].toLowerCase() === "png" ? "PNG" : "JPEG";
    return { dataUrl: raw, format: fmt };
  }

  // SSRF guard: only public https:// URLs with short fetch timeout.
  if (!isValidHttpsImageUrl(raw)) return null;
  try {
    const res = await fetch(raw, { signal: AbortSignal.timeout(3500) });
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    let format: "PNG" | "JPEG";
    if (ct.includes("png")) format = "PNG";
    else if (ct.includes("jpeg") || ct.includes("jpg")) format = "JPEG";
    else return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength === 0 || buf.byteLength > 2 * 1024 * 1024) return null;
    const mime = format === "PNG" ? "image/png" : "image/jpeg";
    return { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, format };
  } catch {
    return null;
  }
}

function statusColors(status: string, lang: Lang): { fill: RGB; border: RGB; text: RGB; label: string } {
  const s = (status || "due").toLowerCase();
  if (s === "paid") {
    return { fill: [236, 253, 245], border: [167, 243, 208], text: [22, 101, 52], label: t("invoice.status.paid", lang) };
  }
  if (s === "overdue") {
    return { fill: [254, 242, 242], border: [254, 202, 202], text: [153, 27, 27], label: t("invoice.status.overdue", lang) };
  }
  if (s === "refunded") {
    return { fill: [241, 245, 249], border: [203, 213, 225], text: [51, 65, 85], label: t("invoice.status.refunded", lang) };
  }
  if (s === "cancelled" || s === "canceled" || s === "void") {
    return {
      fill: [241, 245, 249],
      border: [203, 213, 225],
      text: [71, 85, 105],
      label: t(`invoice.status.${s === "canceled" ? "cancelled" : s}`, lang),
    };
  }
  return { fill: [255, 251, 235], border: [253, 230, 138], text: [146, 64, 14], label: t("invoice.status.due", lang) };
}

function buildProviderLegalAddress(provider: any, lang: Lang): string {
  const perm = [
    provider?.permanentAddressLine1,
    provider?.permanentAddressLine2,
    [provider?.permanentPostalCode, provider?.permanentCity].filter(Boolean).join(" "),
    provider?.permanentStateRegion,
    provider?.permanentCountry,
  ].filter(Boolean);
  if (perm.length) return perm.map((p) => localizePlace(String(p), lang)).join(", ");
  const fallback = [
    provider?.businessAddress || provider?.clinicFormattedAddress || provider?.address,
    [provider?.zipCode || provider?.clinicPostalCode, provider?.city].filter(Boolean).join(" "),
    provider?.country,
  ].filter(Boolean);
  return fallback.map((p) => localizePlace(String(p), lang)).join(", ");
}

function buildProviderDisplayName(provider: any, invoice: any, lang: Lang): string {
  const raw =
    invoice?.sellerName && invoice?.issuerType === "provider"
      ? invoice.sellerName
      : provider?.clinicName
        || provider?.businessName
        || [provider?.firstName, provider?.lastName].filter(Boolean).join(" ").trim()
        || [provider?.user?.firstName, provider?.user?.lastName].filter(Boolean).join(" ").trim();
  return raw
    ? localizeDisplayName(String(raw), lang)
    : provider?.email || provider?.user?.email || t("invoice.provider_fallback", lang);
}

function buildPlatformAddress(tpl: InvoiceTemplate, lang: Lang): string {
  return [tpl.addressLine1, tpl.addressLine2, tpl.city, tpl.state, tpl.postalCode, tpl.country]
    .filter(Boolean)
    .map((b) => localizePlace(String(b), lang))
    .join(", ");
}

export interface GenerateInvoiceOptions {
  template?: Partial<InvoiceTemplate>;
  lang?: Lang | string | null;
  documentKind?: InvoiceDocumentKind;
}

// ── Golden Life default fallback emblem (pure vector, never blank) ──────────
function drawFallbackBrandMark(doc: any, x: number, y: number, size: number, brand: RGB, accent: RGB) {
  doc.setFillColor(...brand);
  doc.roundedRect(x, y, size, size, 2.5, 2.5, "F");
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.75);
  // Minimal medical heartbeat + circle mark
  const midY = y + size * 0.54;
  doc.line(x + size * 0.16, midY, x + size * 0.34, midY);
  doc.line(x + size * 0.34, midY, x + size * 0.43, y + size * 0.3);
  doc.line(x + size * 0.43, y + size * 0.3, x + size * 0.54, y + size * 0.74);
  doc.line(x + size * 0.54, y + size * 0.74, x + size * 0.63, midY);
  doc.line(x + size * 0.63, midY, x + size * 0.84, midY);
  doc.setDrawColor(...accent);
  doc.setLineWidth(0.2);
  doc.roundedRect(x, y, size, size, 2.5, 2.5, "S");
}

async function resolveEffectivePlatformLogo(tplLogoUrl: string | null | undefined): Promise<{ dataUrl: string; format: "PNG" | "JPEG" } | null> {
  const direct = await resolveLogoData(tplLogoUrl);
  if (direct) return direct;
  try {
    const { loadSiteBranding, getEffectiveInvoiceLogo } = await import("./site-branding");
    const branding = await loadSiteBranding();
    const effective = getEffectiveInvoiceLogo(branding) || branding.logoUrl || "";
    if (!effective) return null;
    return await resolveLogoData(effective);
  } catch {
    return null;
  }
}

export async function generateInvoicePDF(
  invoice: any,
  patient: any,
  provider: any,
  items: any[],
  options: GenerateInvoiceOptions = {},
) {
  const doc = new jsPDF({ unit: "mm", format: "a4" }) as any;
  const pageW = doc.internal.pageSize.getWidth(); // 210mm
  const pageH = doc.internal.pageSize.getHeight(); // 297mm
  const M = 15;
  const contentW = pageW - 2 * M; // 180mm
  const FOOTER_RESERVE = 26;

  const tpl: InvoiceTemplate = { ...DEFAULT_INVOICE_TEMPLATE, ...(options.template || {}) };
  const docKind = resolveDocumentKind(invoice, options.documentKind);
  const isServiceInvoice = docKind === "service_invoice";
  const isPlatformFeeInvoice = docKind === "platform_fee_invoice";
  const isCommissionInvoice = docKind === "commission_invoice";
  const isReceipt = docKind === "payment_receipt";

  const lang = normalizeLang(
    options.lang
      || invoice?.languagePreference
      || invoice?.language
      || patient?.languagePreference
      || patient?.language_preference,
  );
  const currencyCode = resolveCurrencyCode(invoice, provider, lang);
  const fmt = makeFormatter(currencyCode);
  const cfg = getCurrency(currencyCode);
  const isRtl = lang === "fa";
  const tx = (key: string, variables?: Record<string, unknown>) => t(key, lang, variables);
  const dateLocale = lang === "fa" ? "fa-IR-u-ca-persian" : lang === "hu" ? "hu-HU" : "en-US";
  const pdfFont = configurePdfLanguage(doc);

  const BRAND_RGB = hexToRgb(tpl.brandColorHex, DEFAULT_BRAND);
  const ACCENT_RGB = hexToRgb(tpl.accentColorHex, DEFAULT_ACCENT);
  const BRAND_DARK: RGB = [
    Math.max(0, Math.round(BRAND_RGB[0] * 0.78)),
    Math.max(0, Math.round(BRAND_RGB[1] * 0.78)),
    Math.max(0, Math.round(BRAND_RGB[2] * 0.78)),
  ];
  const BRAND_TINT: RGB = [
    Math.round(255 * 0.92 + BRAND_RGB[0] * 0.08),
    Math.round(255 * 0.92 + BRAND_RGB[1] * 0.08),
    Math.round(255 * 0.92 + BRAND_RGB[2] * 0.08),
  ];
  const primaryBand = isReceipt ? ACCENT_RGB : BRAND_RGB;
  const secondaryBand = isReceipt ? BRAND_RGB : ACCENT_RGB;
  const BORDER: RGB = [203, 213, 225]; // Crisp invoice rule slate-300

  const pdfLines = (s: string, maxW: number): string[] =>
    doc.splitTextToSize(String(s ?? ""), Math.max(10, maxW)) as string[];

  const bidiOpts = (text: string | string[], extra: Record<string, any> = {}) => {
    const sample = Array.isArray(text) ? text.join(" ") : String(text ?? "");
    const containsRtl = hasRtlCharacters(sample);
    if (isRtl && containsRtl) {
      return {
        isInputVisual: false,
        isOutputVisual: true,
        isInputRtl: true,
        isOutputRtl: false,
        isSymmetricSwapping: true,
        ...extra,
      };
    }
    return {
      isInputVisual: false,
      isOutputVisual: true,
      isInputRtl: false,
      isOutputRtl: false,
      isSymmetricSwapping: false,
      ...extra,
    };
  };

  const drawText = (
    text: string | string[],
    x: number,
    y: number,
    extra: Record<string, any> = {},
  ) => doc.text(text, x, y, bidiOpts(text, extra));

  const drawTopBand = () => {
    doc.setFillColor(...primaryBand);
    doc.rect(0, 0, pageW, 4.5, "F");
    doc.setFillColor(...secondaryBand);
    doc.rect(0, 4.5, pageW, 1.2, "F");
  };

  drawTopBand();

  // Resolve localized entity copy
  const normCmp = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const rawPlatformName = (tpl.companyName || "").trim();
  const normalizedPlatformName =
    !rawPlatformName || normCmp(rawPlatformName) === "golden life"
      ? "Golden Life Health"
      : rawPlatformName;
  const platformName = localizeClinicName(normalizedPlatformName, lang) || normalizedPlatformName;
  const providerDisplayName = buildProviderDisplayName(provider, invoice, lang);
  const providerTaxId = String(
    invoice?.sellerTaxId && isServiceInvoice ? invoice.sellerTaxId : provider?.taxId || provider?.tax_id || "",
  ).trim();
  const providerRegNo = String(provider?.clinicRegistrationNumber || provider?.clinic_registration_number || "").trim();
  const providerLicenseNo = String(provider?.licenseNumber || provider?.license_number || "").trim();
  const providerLegalAddress = String(
    (invoice?.sellerAddress && isServiceInvoice ? invoice.sellerAddress : "") || buildProviderLegalAddress(provider, lang),
  ).trim();
  const platformTaxId = String(
    tpl.taxId || (invoice?.issuerType === "platform" ? invoice?.sellerTaxId || "" : ""),
  ).trim();
  const platformAddress = String(
    (invoice?.issuerType === "platform" && invoice?.sellerAddress ? invoice.sellerAddress : "") || buildPlatformAddress(tpl, lang),
  ).trim();

  const knownDefaultInstructions = new Set([
    normCmp(DEFAULT_INVOICE_TEMPLATE.paymentInstructions),
    "please complete payment by the due date shown above",
    "please complete payment by the due date.",
  ]);
  const rawInstructions = (tpl.paymentInstructions || "").trim();
  const resolvedInstructions =
    !rawInstructions || knownDefaultInstructions.has(normCmp(rawInstructions))
      ? tx("invoice.default_payment_instructions")
      : rawInstructions;

  const knownDefaultTerms = new Set([
    normCmp(DEFAULT_INVOICE_TEMPLATE.termsText),
    "payment is due within 7 days of the invoice date unless otherwise agreed.",
    "payment is due within 7 days of the invoice date unless otherwise agreed",
  ]);
  const rawTerms = (tpl.termsText || "").trim();
  const resolvedTerms =
    !rawTerms || knownDefaultTerms.has(normCmp(rawTerms))
      ? tx("invoice.default_terms_text")
      : rawTerms;

  // ── 1. MASTHEAD: ALWAYS SHOWS GOLDEN LIFE HEALTH LOGO + NAME ───────────────
  const logoData = await resolveEffectivePlatformLogo(tpl.logoUrl);
  const headerTopY = 12;
  const startAlign = isRtl ? "right" : "left";
  const endAlign = isRtl ? "left" : "right";
  const endAnchorX = isRtl ? M : pageW - M;

  const LOGO_BOX = 17;
  let renderedLogoW = LOGO_BOX;
  let renderedLogoH = LOGO_BOX;
  const logoX = isRtl ? pageW - M - LOGO_BOX : M;

  if (logoData) {
    try {
      const props = doc.getImageProperties?.(logoData.dataUrl);
      if (props && props.width > 0 && props.height > 0) {
        const aspect = props.width / props.height;
        if (aspect > 1.05) {
          renderedLogoW = Math.min(28, LOGO_BOX * aspect);
          renderedLogoH = renderedLogoW / aspect;
        } else if (aspect < 0.95) {
          renderedLogoH = LOGO_BOX;
          renderedLogoW = renderedLogoH * aspect;
        }
      }
      const imgX = isRtl ? pageW - M - renderedLogoW : M;
      const imgY = headerTopY + (LOGO_BOX - renderedLogoH) / 2;
      doc.addImage(logoData.dataUrl, logoData.format, imgX, imgY, renderedLogoW, renderedLogoH);
    } catch (err) {
      console.warn("[invoice-gen] failed to render logo:", err);
      drawFallbackBrandMark(doc, logoX, headerTopY, LOGO_BOX, BRAND_RGB, ACCENT_RGB);
      renderedLogoW = LOGO_BOX;
    }
  } else {
    drawFallbackBrandMark(doc, logoX, headerTopY, LOGO_BOX, BRAND_RGB, ACCENT_RGB);
  }

  const brandTextX = isRtl ? pageW - M - renderedLogoW - 4.5 : M + renderedLogoW + 4.5;
  const rightColW = 60;
  const brandMaxW = contentW - rightColW - renderedLogoW - 8;

  doc.setFont(pdfFont, "bold");
  let brandTitleSize = 17.5;
  doc.setFontSize(brandTitleSize);
  doc.setTextColor(...ACCENT_RGB);
  while (brandTitleSize > 12 && doc.getTextWidth(platformName) > brandMaxW) {
    brandTitleSize -= 0.5;
    doc.setFontSize(brandTitleSize);
  }
  const brandTitleLines = pdfLines(platformName, brandMaxW).slice(0, 1);
  let brandY = headerTopY + 6.2;
  drawText(brandTitleLines, brandTextX, brandY, { align: startAlign });
  brandY += 4.7;

  const platformSubtitle = isReceipt
    ? tx("invoice.receipt_not_tax_invoice")
    : (tpl.tagline || "").trim() && !tpl.tagline.toLowerCase().includes("quality healthcare")
      ? tpl.tagline.trim()
      : (lang === "hu"
          ? "Egészségügyi foglalási platform"
          : lang === "fa"
            ? "پلتفرم رزرو خدمات درمانی"
            : "Healthcare Booking Platform & Care Network");

  doc.setFont(pdfFont, "normal");
  doc.setFontSize(7.9);
  doc.setTextColor(...BRAND_DARK);
  const subLines = pdfLines(platformSubtitle, brandMaxW).slice(0, 2);
  drawText(subLines, brandTextX, brandY, { align: startAlign });
  brandY += subLines.length * 3.5 + 0.6;

  doc.setFontSize(7.1);
  doc.setTextColor(...MUTED);
  const contactHeader = [tpl.website, tpl.email, tpl.phone].filter(Boolean).join("  ·  ");
  if (contactHeader) {
    const contactLines = pdfLines(contactHeader, brandMaxW).slice(0, 2);
    drawText(contactLines, brandTextX, brandY, { align: startAlign });
    brandY += contactLines.length * 3.3 + 0.3;
  }
  const platformIdLine = [
    platformTaxId ? `${tx("invoice.tax_id")}: ${platformTaxId}` : null,
    platformAddress || null,
  ].filter(Boolean).join("  ·  ");
  if (platformIdLine) {
    const idLines = pdfLines(platformIdLine, brandMaxW).slice(0, 2);
    drawText(idLines, brandTextX, brandY, { align: startAlign });
    brandY += idLines.length * 3.3 + 0.3;
  }

  // Right/end masthead: bold document type + invoice number + status pill
  const docTitleKey = isServiceInvoice
    ? "invoice.title_service"
    : isPlatformFeeInvoice
      ? "invoice.title_platform_fee"
      : isCommissionInvoice
        ? "invoice.title_commission"
        : "invoice.title_receipt";
  const docTitleText = tx(docTitleKey).toLocaleUpperCase(dateLocale);
  doc.setFont(pdfFont, "bold");
  let docTitleSize = 14.5;
  doc.setFontSize(docTitleSize);
  doc.setTextColor(...(isReceipt ? ACCENT_RGB : BRAND_DARK));
  while (docTitleSize > 9.5 && doc.getTextWidth(docTitleText) > rightColW) {
    docTitleSize -= 0.5;
    doc.setFontSize(docTitleSize);
  }
  let rightY = headerTopY + 6;
  drawText(docTitleText, endAnchorX, rightY, { align: endAlign });
  rightY += 5.4;

  doc.setFont(pdfFont, "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(...TEXT);
  drawText(`#${invoice.invoiceNumber || "—"}`, endAnchorX, rightY, { align: endAlign });
  rightY += 4.3;

  const status = statusColors(invoice.status, lang);
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(7.6);
  const badgeW = Math.max(24, Math.ceil(doc.getTextWidth(status.label) + 9));
  const badgeH = 5.8;
  const badgeX = isRtl ? M : pageW - M - badgeW;
  doc.setFillColor(...status.fill);
  doc.setDrawColor(...status.border);
  doc.setLineWidth(0.3);
  doc.roundedRect(badgeX, rightY, badgeW, badgeH, 1.2, 1.2, "FD");
  doc.setTextColor(...status.text);
  drawText(status.label, badgeX + badgeW / 2, rightY + 4, { align: "center" });
  rightY += badgeH;

  let cursorY = Math.max(brandY, rightY, headerTopY + LOGO_BOX) + 4.5;

  // Solid structured header rule
  doc.setDrawColor(...BRAND_RGB);
  doc.setLineWidth(0.6);
  doc.line(M, cursorY, pageW - M, cursorY);
  cursorY += 4.5;

  // Intermediary sub-banner on service invoices (preserves legal issuer clarity!)
  if (isServiceInvoice) {
    const notice = tx("invoice.issued_on_behalf", { platformName, providerName: providerDisplayName });
    const noticeLines = pdfLines(notice, contentW - 8).slice(0, 2);
    const h = Math.max(7.2, noticeLines.length * 3.7 + 3.2);
    doc.setFillColor(...BRAND_TINT);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.2);
    doc.rect(M, cursorY, contentW, h, "FD");
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(7.7);
    doc.setTextColor(...BRAND_DARK);
    drawText(noticeLines, isRtl ? pageW - M - 4 : M + 4, cursorY + 4.7, { align: startAlign });
    cursorY += h + 4.5;
  } else if (isReceipt) {
    const noticeLines = pdfLines(tx("invoice.receipt_not_tax_invoice"), contentW - 10);
    const bannerH = Math.max(8, noticeLines.length * 3.8 + 3.8);
    doc.setFillColor(...AMBER_BG);
    doc.setDrawColor(...AMBER_BORDER);
    doc.setLineWidth(0.25);
    doc.rect(M, cursorY, contentW, bannerH, "FD");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(8);
    doc.setTextColor(...AMBER_TEXT);
    drawText(noticeLines, pageW / 2, cursorY + bannerH / 2 + 1.2 - (noticeLines.length - 1) * 1.9, { align: "center" });
    cursorY += bannerH + 4.5;
  }

  // ── 2. STRUCTURED INVOICE METADATA GRID (BORDERED TABLE) ───────────────────
  const issueDateStr = formatDate(invoice.issueDate || invoice.issuedAt || new Date(), dateLocale);
  const dueDateStr = formatDate(invoice.dueDate || invoice.issueDate || new Date(), dateLocale);
  const serviceDateStr = invoice.serviceDate || invoice.appointmentDate
    ? formatDate(invoice.serviceDate || invoice.appointmentDate, dateLocale)
    : issueDateStr;
  const paymentMethodLabel = formatPaymentMethod(invoice.paymentMethod || invoice.payment_method, lang) || "—";

  const safeSymbol = cfg.code === "IRR" ? "" : cfg.symbol;
  const metaCols: Array<{ label: string; value: string; weight: number }> = [
    { label: tx("label.issue_date"), value: issueDateStr, weight: 0.2 },
    { label: lang === "hu" ? "Teljesítés" : lang === "fa" ? "تاریخ خدمت" : "Service Date", value: serviceDateStr, weight: 0.2 },
    { label: tx("label.due_date"), value: dueDateStr, weight: 0.2 },
    { label: tx("label.payment_method"), value: paymentMethodLabel, weight: 0.22 },
    { label: lang === "hu" ? "Pénznem" : lang === "fa" ? "واحد پول" : "Currency", value: safeSymbol ? `${cfg.code} (${safeSymbol})` : cfg.code, weight: 0.18 },
  ];
  const metaH = 14;
  doc.setFillColor(...SURFACE);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.25);
  doc.rect(M, cursorY, contentW, metaH, "FD");

  const metaWeightSum = metaCols.reduce((s, c) => s + c.weight, 0) || 1;
  let metaCursorX = isRtl ? pageW - M : M;
  metaCols.forEach((col, idx) => {
    const colW = (contentW * col.weight) / metaWeightSum;
    const cellStart = isRtl ? metaCursorX - colW : metaCursorX;
    if (idx > 0) {
      const divX = isRtl ? metaCursorX : cellStart;
      doc.setDrawColor(...BORDER);
      doc.setLineWidth(0.2);
      doc.line(divX, cursorY, divX, cursorY + metaH);
    }
    const textX = isRtl ? metaCursorX - 3.5 : cellStart + 3.5;
    const maxW = Math.max(12, colW - 7);
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(6.5);
    doc.setTextColor(...SUBTLE);
    const lbl = isRtl ? col.label : col.label.toLocaleUpperCase(dateLocale);
    drawText(pdfLines(lbl, maxW).slice(0, 1), textX, cursorY + 4.8, { align: startAlign });

    doc.setFont(pdfFont, "bold");
    let vSize = 8.4;
    doc.setFontSize(vSize);
    doc.setTextColor(...TEXT);
    while (vSize > 6.5 && doc.getTextWidth(col.value) > maxW) {
      vSize -= 0.4;
      doc.setFontSize(vSize);
    }
    drawText(col.value, textX, cursorY + 10.3, { align: startAlign });
    metaCursorX = isRtl ? metaCursorX - colW : metaCursorX + colW;
  });
  cursorY += metaH + 5;

  // ── 3. CLASSIC FRAMED PARTY BOXES (BILL TO | ISSUER / SELLER) ──────────────
  const panelGap = 5;
  const colW = (contentW - panelGap) / 2;
  const leftPanelX = isRtl ? M + colW + panelGap : M;
  const rightPanelX = isRtl ? M : M + colW + panelGap;
  const panelPad = 4.5;
  const headerBarH = 6.5;
  const innerW = colW - panelPad * 2;

  const rawPatientName = [patient?.firstName, patient?.lastName].filter(Boolean).join(" ").trim();
  const patientName = rawPatientName
    ? localizePersonName(rawPatientName, lang)
    : patient?.email || tx("label.member");
  const patientLines = [
    patient?.email ? String(patient.email) : "",
    patient?.phone ? String(patient.phone) : "",
    patient?.address ? localizePlace(String(patient.address), lang) : "",
    [patient?.zipCode, patient?.city ? localizePlace(String(patient.city), lang) : ""].filter(Boolean).join(" "),
  ].filter(Boolean);

  const providerLines = [
    providerTaxId ? `${tx("invoice.tax_id")}: ${providerTaxId}` : "",
    providerLicenseNo ? `${tx("label.license")}: ${providerLicenseNo}` : "",
    providerRegNo ? `${tx("invoice.registration_no")}: ${providerRegNo}` : "",
    providerLegalAddress,
    provider?.email || provider?.user?.email || "",
    provider?.phone || provider?.user?.phone || "",
  ].filter(Boolean);

  const platformLines = [
    platformTaxId ? `${tx("invoice.tax_id")}: ${platformTaxId}` : "",
    platformAddress,
    tpl.email || "",
    tpl.phone || "",
    tpl.website || "",
  ].filter(Boolean);

  const billToSpec = isCommissionInvoice
    ? { heading: tx("invoice.buyer_provider_label"), name: providerDisplayName, lines: providerLines }
    : { heading: tx("label.bill_to_member"), name: patientName, lines: patientLines };

  const sellerSpec = isCommissionInvoice || isPlatformFeeInvoice
    ? { heading: tx("invoice.seller_label"), name: platformName, lines: platformLines }
    : {
        heading: isServiceInvoice ? tx("invoice.seller_label") : tx("label.provider"),
        name: providerDisplayName,
        lines: providerLines,
      };

  const measureParty = (spec: { heading: string; name: string; lines: string[] }) => {
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(9.8);
    const nameLines = pdfLines(spec.name, innerW).slice(0, 2);
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(8);
    const detailLines: string[] = [];
    for (const line of spec.lines) {
      detailLines.push(...pdfLines(line, innerW).slice(0, 2));
    }
    const h = headerBarH + 4.5 + nameLines.length * 4.4 + 1.2 + detailLines.length * 3.8 + 4;
    return { nameLines, detailLines, h };
  };

  const leftMeasured = measureParty(billToSpec);
  const rightMeasured = measureParty(sellerSpec);
  const partyBoxH = Math.max(33, leftMeasured.h, rightMeasured.h);

  const drawParty = (
    boxX: number,
    heading: string,
    measured: { nameLines: string[]; detailLines: string[] },
  ) => {
    // Outer crisp box
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(boxX, cursorY, colW, partyBoxH, "FD");
    // Tinted header bar with crisp border
    doc.setFillColor(...SURFACE_ALT);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(boxX, cursorY, colW, headerBarH, "FD");

    const textX = isRtl ? boxX + colW - panelPad : boxX + panelPad;
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(6.9);
    doc.setTextColor(...ACCENT_RGB);
    drawText(isRtl ? heading : heading.toLocaleUpperCase(dateLocale), textX, cursorY + 4.3, { align: startAlign });

    doc.setFont(pdfFont, "bold");
    doc.setFontSize(9.8);
    doc.setTextColor(...TEXT);
    let cy = cursorY + headerBarH + 5.2;
    drawText(measured.nameLines, textX, cy, { align: startAlign });
    cy += measured.nameLines.length * 4.4 + 1;

    doc.setFont(pdfFont, "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    for (const dl of measured.detailLines) {
      drawText(dl, textX, cy, { align: startAlign });
      cy += 3.8;
    }
  };

  drawParty(leftPanelX, billToSpec.heading, leftMeasured);
  drawParty(rightPanelX, sellerSpec.heading, rightMeasured);
  cursorY += partyBoxH + 4.5;

  // ── 4. APPOINTMENT / LINKED DOCUMENT REFERENCE BAR ─────────────────────────
  const linkedRefs: string[] = [];
  if (isReceipt) {
    if (invoice.linkedServiceInvoiceNumber) {
      linkedRefs.push(`${tx("invoice.linked_service_invoice")}: #${invoice.linkedServiceInvoiceNumber}`);
    }
    if (invoice.linkedPlatformInvoiceNumber) {
      linkedRefs.push(`${tx("invoice.linked_platform_invoice")}: #${invoice.linkedPlatformInvoiceNumber}`);
    }
  }
  const refParts = [
    invoice.appointmentNumber ? `${tx("label.reference")}: ${invoice.appointmentNumber}` : null,
    invoice.appointmentDate ? formatDate(invoice.appointmentDate, dateLocale) : null,
    invoice.visitType
      ? tx(
          invoice.visitType === "home"
            ? "label.home_visit"
            : invoice.visitType === "clinic"
              ? "label.clinic_visit"
              : "label.online_consultation",
        )
      : null,
    ...linkedRefs,
  ].filter(Boolean).join("   ·   ");

  if (refParts) {
    const refLines = pdfLines(refParts, contentW - 8);
    const refH = Math.max(8.5, 4.2 + refLines.length * 3.8);
    const refTextX = isRtl ? pageW - M - 4 : M + 4;
    doc.setFillColor(...SURFACE);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.2);
    doc.rect(M, cursorY, contentW, refH, "FD");
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(8);
    doc.setTextColor(...TEXT);
    drawText(refLines, refTextX, cursorY + refH / 2 + 1.2 - (refLines.length - 1) * 1.9, { align: startAlign });
    cursorY += refH + 5;
  }

  // ── 5. TOTALS COMPUTATION ──────────────────────────────────────────────────
  const rawSubtotal = Number(invoice.subtotal || 0);
  const tax = Number(invoice.taxAmount || 0);
  const fallbackTaxRate = Number(invoice.taxRate ?? invoice.vatRate ?? 0);
  const serviceTaxRate = Number(
    invoice.serviceTaxRate ?? (isServiceInvoice && fallbackTaxRate > 0 ? fallbackTaxRate : 0),
  );
  const serviceTax = Number(invoice.serviceTaxAmount ?? 0);
  const platformTaxRate = Number(
    invoice.platformTaxRate ?? (isPlatformFeeInvoice && fallbackTaxRate > 0 ? fallbackTaxRate : 0),
  );
  const platformTax = Number(invoice.platformTaxAmount ?? 0);
  const commissionTaxRate = Number(
    invoice.commissionTaxRate ?? (isCommissionInvoice && fallbackTaxRate > 0 ? fallbackTaxRate : 0),
  );
  const platformFee = Number(invoice.platformFee || 0);
  const paymentSurcharge = Number(invoice.paymentSurcharge || 0);
  const promoDiscount = Number(invoice.promoDiscount ?? invoice.discount ?? 0);
  const pkgDiscount = Number(invoice.packageDiscountAmount || 0);
  const totalDiscount = promoDiscount + pkgDiscount;
  const promoCode = invoice.promoCode || null;
  const membershipLabel = invoice.membershipLabel || null;
  const total = Number(invoice.totalAmount || 0);

  const explicitServiceSubtotal = Number(invoice.serviceSubtotal);
  const hasExplicitServiceSubtotal =
    Number.isFinite(explicitServiceSubtotal) && explicitServiceSubtotal > 0;
  const subtotalIncludesFeeAndDiscounts =
    isReceipt
    && Math.abs(rawSubtotal + tax - total) <= 1
    && (platformFee > 0 || paymentSurcharge !== 0 || totalDiscount > 0);

  const itemsSum = items.reduce((acc, it) => acc + Number(it.totalPrice ?? 0), 0);
  const serviceItemsMatchTotal =
    isServiceInvoice
    && items.length > 0
    && itemsSum > 0
    && Math.abs(itemsSum - totalDiscount + (serviceTax || tax) - total) <= 1;

  const displaySubtotal =
    isServiceInvoice
      ? serviceItemsMatchTotal
        ? itemsSum
        : hasExplicitServiceSubtotal
          ? explicitServiceSubtotal + pkgDiscount
          : rawSubtotal
      : isReceipt
        ? hasExplicitServiceSubtotal
          ? Math.max(0, explicitServiceSubtotal + pkgDiscount - Math.max(0, paymentSurcharge))
          : subtotalIncludesFeeAndDiscounts
            ? Math.max(0, rawSubtotal - platformFee - paymentSurcharge + totalDiscount)
            : rawSubtotal
        : rawSubtotal;

  // Determine per-line tax rate display when a single uniform tax applies
  const uniformTaxRate = isServiceInvoice
    ? serviceTaxRate
    : isPlatformFeeInvoice
      ? platformTaxRate
      : isCommissionInvoice
        ? commissionTaxRate
        : 0;
  const taxColLabel = lang === "hu" ? "ÁFA" : lang === "fa" ? "مالیات" : "Tax";

  // ── 6. CLASSIC BORDERED INVOICE LINE-ITEMS TABLE ───────────────────────────
  const sourceItems = items.length
    ? items
    : [{ description: tx("invoice.healthcare_service"), quantity: 1, unitPrice: displaySubtotal, totalPrice: displaySubtotal }];

  const fmtCell = (val: string, maxW?: number): string | string[] => {
    if (!isRtl) return val;
    if (maxW && maxW > 0) return wrapAndFormatPdfLines(doc, val, maxW, "rtl");
    return formatPdfLine(doc, val, "rtl");
  };

  const descColW = contentW - (10 + 19 + 29 + 18 + 33) - 7; // matches fixed col widths minus cell padding

  const bodyRows = sourceItems.map((item, idx) => {
    const rawDesc = String(item.description || "").trim();
    const localizedDesc = rawDesc
      ? (isServiceInvoice || isReceipt ? localizeInvoiceMedicalTerm(rawDesc, lang) : rawDesc)
      : tx("invoice.healthcare_service");
    const qtyNum = Math.max(1, Number(item.quantity ?? 1) || 1);
    const rawItemTotal = Number(item.totalPrice ?? 0);
    const usePreTax =
      (isServiceInvoice || isReceipt)
      && sourceItems.length === 1
      && total > 0
      && Math.abs(rawItemTotal - total) <= 1
      && displaySubtotal > 0
      && displaySubtotal < total;
    const itemTotal = usePreTax ? displaySubtotal : rawItemTotal;
    const itemUnit = usePreTax ? displaySubtotal / qtyNum : Number(item.unitPrice ?? itemTotal);
    const itemTaxRate = Number(item.taxRate ?? item.vatRate ?? uniformTaxRate ?? 0);
    const taxCell = itemTaxRate > 0 ? `${String(itemTaxRate).replace(/\s*[%٪]\s*$/g, "")}%` : "—";
    const rowNum = String(idx + 1);
    return isRtl
      ? [
          formatPdfLine(doc, fmt(itemTotal), "rtl"),
          taxCell,
          formatPdfLine(doc, fmt(itemUnit), "rtl"),
          String(qtyNum),
          wrapAndFormatPdfLines(doc, localizedDesc, descColW, "rtl").join("\n"),
          rowNum,
        ]
      : [rowNum, localizedDesc, String(qtyNum), fmt(itemUnit), taxCell, fmt(itemTotal)];
  });

  const headRow = isRtl
    ? [[
        fmtCell(tx("label.total")),
        fmtCell(taxColLabel),
        fmtCell(tx("label.unit_price")),
        fmtCell(tx("label.quantity")),
        fmtCell(tx("label.description")),
        "#",
      ]]
    : [["#", tx("label.description"), tx("label.quantity"), tx("label.unit_price"), taxColLabel, tx("label.total")]];

  autoTable(doc, {
    startY: cursorY,
    head: headRow,
    body: bodyRows,
    theme: "grid",
    margin: { left: M, right: M, bottom: FOOTER_RESERVE },
    styles: {
      font: pdfFont,
      fontSize: 8.5,
      cellPadding: { top: 4.5, bottom: 4.5, left: 3.5, right: 3.5 },
      textColor: TEXT as any,
      lineColor: BORDER as any,
      lineWidth: 0.2,
      valign: "middle",
    },
    headStyles: {
      fillColor: ACCENT_RGB as any,
      textColor: [255, 255, 255] as any,
      fontStyle: "bold",
      fontSize: 7.9,
      cellPadding: { top: 3.8, bottom: 3.8, left: 3.2, right: 3.2 },
      lineColor: ACCENT_RGB as any,
      lineWidth: 0.2,
    },
    alternateRowStyles: {
      fillColor: [249, 250, 251] as any,
    },
    columnStyles: isRtl
      ? {
          0: { halign: "left", cellWidth: 33, fontStyle: "bold" },
          1: { halign: "center", cellWidth: 18 },
          2: { halign: "left", cellWidth: 29 },
          3: { halign: "center", cellWidth: 19 },
          4: { halign: "right", cellWidth: "auto" },
          5: { halign: "center", cellWidth: 10, textColor: SUBTLE as any },
        }
      : {
          0: { halign: "center", cellWidth: 10, textColor: SUBTLE as any },
          1: { cellWidth: "auto" },
          2: { halign: "center", cellWidth: 19 },
          3: { halign: "right", cellWidth: 29 },
          4: { halign: "center", cellWidth: 18 },
          5: { halign: "right", cellWidth: 33, fontStyle: "bold" },
        },
    didParseCell: (data: any) => {
      if (data.section === "head") {
        if (!isRtl) {
          if (data.column.index === 0 || data.column.index === 2 || data.column.index === 4) data.cell.styles.halign = "center";
          else if (data.column.index === 3 || data.column.index === 5) data.cell.styles.halign = "right";
          else data.cell.styles.halign = "left";
        } else {
          if (data.column.index === 0 || data.column.index === 2) data.cell.styles.halign = "left";
          else if (data.column.index === 1 || data.column.index === 3 || data.column.index === 5) data.cell.styles.halign = "center";
          else data.cell.styles.halign = "right";
        }
      }
    },
    didDrawPage: () => {
      drawTopBand();
    },
  });

  // ── 7. PAGE-BREAK GUARD BEFORE SUMMARY / PAYMENT / TERMS ───────────────────
  let totalsTopY = ((doc as any).lastAutoTable?.finalY || cursorY + 24) + 6;
  const estSummaryRows = isReceipt ? 7 : isServiceInvoice ? 4 : 3;
  const estBottomHeight = Math.max(58, estSummaryRows * 7.2 + 34);
  if (totalsTopY + estBottomHeight > pageH - FOOTER_RESERVE) {
    doc.addPage();
    drawTopBand();
    totalsTopY = 20;
  }

  // ── 8. BOTTOM 2-COLUMN GRID: PAYMENT & STAMP (START) | SUMMARY BOX (END) ───
  const totalsW = 84;
  const payW = contentW - totalsW - 6;
  const totalsX = isRtl ? M : pageW - M - totalsW;
  const payX = isRtl ? pageW - M - payW : M;

  const isPaid = (invoice.status || "").toLowerCase() === "paid";

  // Right/end bordered Summary Box
  const summaryRows: Array<{
    label: string;
    value: string;
    color?: RGB;
    valueColor?: RGB;
    background?: RGB;
    bold?: boolean;
    dividerBefore?: boolean;
  }> = [{ label: tx("invoice.subtotal"), value: fmt(displaySubtotal) }];

  if (isServiceInvoice) {
    if (promoDiscount > 0) {
      summaryRows.push({
        label: promoCode ? `${tx("invoice.promo_discount")} (${promoCode})` : tx("invoice.promo_discount"),
        value: `-${fmt(promoDiscount)}`,
        color: GREEN,
        valueColor: GREEN,
        background: GREEN_BG,
        bold: true,
      });
    }
    if (pkgDiscount > 0) {
      summaryRows.push({
        label: membershipLabel || tx("invoice.member_discount"),
        value: `-${fmt(pkgDiscount)}`,
        color: GREEN,
        valueColor: GREEN,
        background: GREEN_BG,
        bold: true,
      });
    }
    summaryRows.push({
      label: tx("invoice.service_tax", { rate: String(serviceTaxRate).replace(/\s*[%٪]\s*$/g, "") }),
      value: fmt(serviceTax || tax),
    });
  } else if (isPlatformFeeInvoice) {
    summaryRows.push({
      label: tx("invoice.platform_tax", { rate: String(platformTaxRate).replace(/\s*[%٪]\s*$/g, "") }),
      value: fmt(platformTax || tax),
    });
  } else if (isCommissionInvoice) {
    summaryRows.push({
      label: commissionTaxRate > 0
        ? `${tx("invoice.total_tax")} (${String(commissionTaxRate).replace(/\s*[%٪]\s*$/g, "")}%)`
        : tx("invoice.total_tax"),
      value: fmt(tax),
    });
  } else {
    if (platformFee > 0) summaryRows.push({ label: tx("invoice.platform_fee"), value: fmt(platformFee) });
    if (paymentSurcharge !== 0) {
      summaryRows.push({
        label: paymentSurcharge > 0 ? tx("label.payment_surcharge") : tx("label.payment_discount"),
        value: paymentSurcharge > 0 ? fmt(paymentSurcharge) : `-${fmt(Math.abs(paymentSurcharge))}`,
      });
    }
    if (promoDiscount > 0) {
      summaryRows.push({
        label: promoCode ? `${tx("invoice.promo_discount")} (${promoCode})` : tx("invoice.promo_discount"),
        value: `-${fmt(promoDiscount)}`,
        color: GREEN,
        valueColor: GREEN,
        background: GREEN_BG,
        bold: true,
      });
    }
    if (pkgDiscount > 0) {
      summaryRows.push({
        label: membershipLabel || tx("invoice.member_discount"),
        value: `-${fmt(pkgDiscount)}`,
        color: GREEN,
        valueColor: GREEN,
        background: GREEN_BG,
        bold: true,
      });
    }
    const walletUsed = Number(invoice.walletAmountUsed || 0);
    if (walletUsed > 0) {
      summaryRows.push({
        label: tx("invoice.wallet_credits"),
        value: `-${fmt(walletUsed)}`,
        color: BLUE,
        valueColor: BLUE,
        background: BLUE_BG,
        bold: true,
      });
    }
    summaryRows.push({
      label: tx("invoice.service_tax", { rate: String(serviceTaxRate).replace(/\s*[%٪]\s*$/g, "") }),
      value: fmt(serviceTax),
    });
    summaryRows.push({
      label: tx("invoice.platform_tax", { rate: String(platformTaxRate).replace(/\s*[%٪]\s*$/g, "") }),
      value: fmt(platformTax),
    });
    summaryRows.push({
      label: tx("invoice.total_tax"),
      value: fmt(tax),
      color: TEXT,
      valueColor: TEXT,
      bold: true,
      dividerBefore: true,
    });
  }

  // Measure summary rows
  const measuredRows = summaryRows.map((r) => {
    const labelLines = pdfLines(r.label, totalsW - 38);
    const h = Math.max(7, labelLines.length * 3.8 + 3);
    return { ...r, labelLines, h };
  });
  const totalBarH = 11.5;
  const summaryBoxH = measuredRows.reduce((sum, r) => sum + r.h, 0) + totalBarH;

  // Draw outer summary frame
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(...BORDER);
  doc.setLineWidth(0.25);
  doc.rect(totalsX, totalsTopY, totalsW, summaryBoxH, "FD");

  let rowTopY = totalsTopY;
  measuredRows.forEach((r, idx) => {
    if (r.background) {
      doc.setFillColor(...r.background);
      doc.rect(totalsX + 0.2, rowTopY + 0.1, totalsW - 0.4, r.h - 0.2, "F");
    }
    if (idx > 0) {
      doc.setDrawColor(...(r.dividerBefore ? BORDER : LINE));
      doc.setLineWidth(r.dividerBefore ? 0.3 : 0.18);
      doc.line(totalsX, rowTopY, totalsX + totalsW, rowTopY);
    }
    const textBaseline = rowTopY + (r.h - (r.labelLines.length - 1) * 3.8) / 2 + 1.2;
    doc.setFont(pdfFont, r.bold ? "bold" : "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...(r.color ?? MUTED));
    const labelX = isRtl ? totalsX + totalsW - 4 : totalsX + 4;
    const valueX = isRtl ? totalsX + 4 : totalsX + totalsW - 4;
    doc.text(r.labelLines, labelX, textBaseline, bidiOpts(r.labelLines, { align: startAlign }));
    doc.setTextColor(...(r.valueColor ?? TEXT));
    drawText(r.value, valueX, rowTopY + r.h / 2 + 1.2, { align: endAlign });
    rowTopY += r.h;
  });

  // Grand Total bar docked flush at bottom of summary frame
  const totalLabel = isPaid ? tx("invoice.total_paid") : tx("invoice.total_due");
  doc.setFillColor(...primaryBand);
  doc.rect(totalsX, rowTopY, totalsW, totalBarH, "F");
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(9.2);
  doc.setTextColor(255, 255, 255);
  drawText(totalLabel.toLocaleUpperCase(dateLocale), isRtl ? totalsX + totalsW - 4 : totalsX + 4, rowTopY + 7.2, { align: startAlign });
  doc.setFontSize(11.8);
  drawText(fmt(total), isRtl ? totalsX + 4 : totalsX + totalsW - 4, rowTopY + 7.5, { align: endAlign });

  if ((isServiceInvoice || isReceipt) && totalDiscount > 0) {
    const savingsY = totalsTopY + summaryBoxH + 3;
    const savingsLines = pdfLines(tx("invoice.saved", { amount: fmt(totalDiscount) }), totalsW - 6);
    const savingsH = Math.max(7.8, savingsLines.length * 3.8 + 3);
    doc.setFillColor(...GREEN_BG);
    doc.setDrawColor(167, 243, 208);
    doc.setLineWidth(0.2);
    doc.rect(totalsX, savingsY, totalsW, savingsH, "FD");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(8);
    doc.setTextColor(...GREEN);
    drawText(savingsLines, totalsX + totalsW / 2, savingsY + savingsH / 2 + 1.1 - (savingsLines.length - 1) * 1.9, {
      align: "center",
    });
  }

  // Left/start Payment Details + Official Status Stamp + Terms
  const payTextX = isRtl ? payX + payW - 4.5 : payX + 4.5;
  const payInnerW = payW - 9;
  const payHeadH = 6.5;
  let payBoxH = 26;

  if (isCommissionInvoice) {
    const l1 = pdfLines(tx("invoice.deducted_from_payout"), payInnerW);
    const l2 = pdfLines(tx("invoice.intermediary_note", { platformName }), payInnerW);
    payBoxH = payHeadH + 4.5 + l1.length * 4 + 1.5 + l2.length * 3.8 + 4;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(payX, totalsTopY, payW, payBoxH, "FD");
    doc.setFillColor(...SURFACE_ALT);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(payX, totalsTopY, payW, payHeadH, "FD");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(6.9);
    doc.setTextColor(...ACCENT_RGB);
    drawText(isRtl ? tx("invoice.payment_instructions") : tx("invoice.payment_instructions").toLocaleUpperCase(dateLocale), payTextX, totalsTopY + 4.3, { align: startAlign });
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(8.4);
    doc.setTextColor(...ACCENT_RGB);
    drawText(l1, payTextX, totalsTopY + payHeadH + 5, { align: startAlign });
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(7.8);
    doc.setTextColor(...MUTED);
    drawText(l2, payTextX, totalsTopY + payHeadH + 5 + l1.length * 4 + 1.5, { align: startAlign });
  } else if (isPaid) {
    const stampText = status.label.toLocaleUpperCase(dateLocale);
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(7.8);
    const stampW = Math.max(21, Math.min(34, Math.ceil(doc.getTextWidth(stampText) + 8)));
    const stampH = 8.8;
    const thanks = `${tx("invoice.payment_thanks_1")} ${tx("invoice.payment_thanks_2")}`;
    const thanksLines = pdfLines(thanks, Math.max(28, payInnerW - stampW - 4));
    const methodText = paymentMethodLabel !== "—" ? `${tx("label.payment_method")}: ${paymentMethodLabel}` : "";
    const methodLines = methodText ? pdfLines(methodText, payInnerW) : [];
    payBoxH = Math.max(
      29,
      payHeadH + 5.5 + thanksLines.length * 3.9 + (methodLines.length ? 2 + methodLines.length * 3.9 : 0) + 4,
    );
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(payX, totalsTopY, payW, payBoxH, "FD");
    doc.setFillColor(...GREEN_BG);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(payX, totalsTopY, payW, payHeadH, "FD");
    doc.setDrawColor(167, 243, 208);
    doc.setLineWidth(0.25);
    doc.line(payX + 0.15, totalsTopY + payHeadH, payX + payW - 0.15, totalsTopY + payHeadH);

    doc.setFont(pdfFont, "bold");
    doc.setFontSize(6.9);
    doc.setTextColor(...GREEN);
    drawText(isRtl ? tx("invoice.payment_received") : tx("invoice.payment_received").toLocaleUpperCase(dateLocale), payTextX, totalsTopY + 4.3, { align: startAlign });

    // Classic double-bordered PAID stamp inside the payment confirmation box
    const stampX = isRtl ? payX + 4 : payX + payW - stampW - 4;
    const stampY = totalsTopY + payHeadH + 5;
    doc.setDrawColor(...GREEN);
    doc.setLineWidth(0.55);
    doc.rect(stampX, stampY, stampW, stampH, "S");
    doc.setLineWidth(0.2);
    doc.rect(stampX + 0.8, stampY + 0.8, stampW - 1.6, stampH - 1.6, "S");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(7.8);
    doc.setTextColor(...GREEN);
    drawText(stampText, stampX + stampW / 2, stampY + 5.6, { align: "center" });

    doc.setFont(pdfFont, "normal");
    doc.setFontSize(7.9);
    doc.setTextColor(...MUTED);
    drawText(thanksLines, payTextX, totalsTopY + payHeadH + 6, { align: startAlign });
    if (methodLines.length) {
      doc.setFont(pdfFont, "bold");
      doc.setFontSize(7.8);
      doc.setTextColor(...TEXT);
      drawText(methodLines, payTextX, totalsTopY + payHeadH + 6 + thanksLines.length * 3.9 + 2, {
        align: startAlign,
      });
    }
  } else {
    const dueByLines = pdfLines(tx("invoice.payment_due_by", { date: dueDateStr }), payInnerW);
    const instrLines = pdfLines(resolvedInstructions, payInnerW);
    payBoxH = payHeadH + 5 + dueByLines.length * 4 + (instrLines.length ? 1.5 + instrLines.length * 3.9 : 0) + 4;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(payX, totalsTopY, payW, payBoxH, "FD");
    doc.setFillColor(...SURFACE_ALT);
    doc.setDrawColor(...BORDER);
    doc.setLineWidth(0.25);
    doc.rect(payX, totalsTopY, payW, payHeadH, "FD");

    doc.setFont(pdfFont, "bold");
    doc.setFontSize(6.9);
    doc.setTextColor(...ACCENT_RGB);
    drawText(isRtl ? tx("invoice.payment_instructions") : tx("invoice.payment_instructions").toLocaleUpperCase(dateLocale), payTextX, totalsTopY + 4.3, { align: startAlign });

    doc.setFont(pdfFont, "bold");
    doc.setFontSize(8.1);
    doc.setTextColor(...TEXT);
    drawText(dueByLines, payTextX, totalsTopY + payHeadH + 5.2, { align: startAlign });
    if (instrLines.length) {
      doc.setFont(pdfFont, "normal");
      doc.setFontSize(7.8);
      doc.setTextColor(...MUTED);
      drawText(instrLines, payTextX, totalsTopY + payHeadH + 5.2 + dueByLines.length * 4 + 1.2, { align: startAlign });
    }
  }

  // Terms & Conditions below payment box
  if (resolvedTerms && !isReceipt) {
    const termsY = totalsTopY + payBoxH + 6;
    if (termsY + 14 < pageH - FOOTER_RESERVE) {
      const termsLines = pdfLines(resolvedTerms, payW).slice(0, 3);
      doc.setFont(pdfFont, "bold");
      doc.setFontSize(7);
      doc.setTextColor(...SUBTLE);
      const termsLabel = lang === "hu" ? "FIZETÉSI FELTÉTELEK" : lang === "fa" ? "شرایط پرداخت" : "TERMS & CONDITIONS";
      drawText(termsLabel, isRtl ? payX + payW : payX, termsY, { align: startAlign });
      doc.setFont(pdfFont, "normal");
      doc.setFontSize(7.6);
      doc.setTextColor(...MUTED);
      drawText(termsLines, isRtl ? payX + payW : payX, termsY + 4, { align: startAlign });
    }
  }

  // Subtle electronic document verification line above footer
  const authNoteY = pageH - 30.5;
  const bottomEndY = Math.max(totalsTopY + summaryBoxH, totalsTopY + payBoxH + (resolvedTerms ? 18 : 4));
  if (bottomEndY < authNoteY - 6) {
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(7.2);
    doc.setTextColor(...SUBTLE);
    const elecNote =
      lang === "hu"
        ? `Ez a dokumentum elektronikusan készült a ${platformName} rendszerében, aláírás és bélyegző nélkül is érvényes.`
        : lang === "fa"
          ? `این سند به‌صورت الکترونیکی توسط ${platformName} صادر شده و بدون نیاز به مهر و امضا معتبر است.`
          : `This is an electronically generated document issued through ${platformName}. No signature is required.`;
    drawText(elecNote, pageW / 2, authNoteY, { align: "center" });
  }

  // ── 9. FOOTER ON EVERY PAGE (WITH PAGE NUMBERS) ────────────────────────────
  const totalPages = doc.getNumberOfPages();
  const footerDisclosure = isServiceInvoice
    ? `${tx("invoice.issued_on_behalf", { platformName, providerName: providerDisplayName })} · ${tx("invoice.intermediary_note", { platformName })}`
    : isReceipt
      ? `${tx("invoice.receipt_not_tax_invoice")} · ${tx("invoice.intermediary_note", { platformName })}`
      : (tpl.footerText || "").trim() && !tpl.footerText.toLowerCase().includes("thank you for choosing")
        ? tpl.footerText.trim()
        : tx("invoice.default_footer_text", {
            companyName: platformName,
            email: tpl.email || DEFAULT_INVOICE_TEMPLATE.email,
          });
  const contactFooter = [tpl.website, tpl.email, tpl.phone].filter(Boolean).join(" · ");

  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...BRAND_RGB);
    doc.setLineWidth(0.4);
    doc.line(M, pageH - 23.2, pageW - M, pageH - 23.2);

    doc.setFont(pdfFont, "normal");
    doc.setFontSize(6.5);
    doc.setTextColor(...MUTED);
    const contactRightMax = 76;
    const contactLines = contactFooter ? pdfLines(contactFooter, contactRightMax).slice(0, 2) : [];
    const rightFooterW = contactLines.length
      ? Math.min(contactRightMax, Math.max(...contactLines.map((l) => Math.ceil(doc.getTextWidth(l) + 4))))
      : 0;
    const leftFooterW = Math.max(60, contentW - rightFooterW - 8);
    const footerLines = pdfLines(footerDisclosure, leftFooterW).slice(0, 3);
    const footerY = pageH - 18.6;
    drawText(footerLines, isRtl ? pageW - M : M, footerY, { align: startAlign, lineHeightFactor: 1.25 });

    if (contactLines.length) {
      drawText(contactLines, isRtl ? M : pageW - M, footerY, { align: endAlign, lineHeightFactor: 1.25 });
    }

    doc.setFontSize(6.5);
    doc.setTextColor(...SUBTLE);
    const metaFooter = tx("invoice.generated", {
      date: formatDate(invoice.issueDate || invoice.issuedAt || new Date(), dateLocale),
      number: invoice.invoiceNumber || "",
      currency: safeSymbol ? `${safeSymbol} (${cfg.code})` : cfg.code,
    });
    const pageTag =
      lang === "fa"
        ? `صفحه ${p} از ${totalPages}`
        : lang === "hu"
          ? `${p}/${totalPages}. oldal`
          : `Page ${p} of ${totalPages}`;
    drawText(`${platformName}  ·  ${metaFooter}  ·  ${pageTag}`, pageW / 2, pageH - 6.6, { align: "center" });
  }

  return Buffer.from(doc.output("arraybuffer"));
}
