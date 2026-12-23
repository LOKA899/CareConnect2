import { jsPDF } from "jspdf";
import { autoTable } from "jspdf-autotable";
import { readFileSync } from "fs";
import { DEFAULT_INVOICE_TEMPLATE, hexToRgb, type InvoiceTemplate } from "./invoice-template";
import { CURRENCY_CONFIGS, formatCurrencyAmount, normalizeCurrencyCode } from "@shared/currency";
import { formatLocalizedDate, localizeInvoiceMedicalTerm, normalizeLang, t, type Lang } from "../services/i18n";
import { localizeClinicName, localizeDisplayName, localizePersonName, localizePlace } from "@shared/display-localization";
import { hasRtlCharacters } from "./pdf-bidi";

type CurrencyConfig = {
  code: string;
  locale: string;
  symbol: string;
  fractionDigits: number;
};

function getCurrency(code: string | null | undefined): CurrencyConfig {
  const normalized = normalizeCurrencyCode(code);
  return { code: normalized, ...CURRENCY_CONFIGS[normalized] };
}

function sanitizePdfCurrencyText(text: string): string {
  // Strip invisible bidi marks (LRM/RLM) and replace NBSP with regular space
  // so jsPDF font glyph lookup and bidi reordering handle IRR/HUF cleanly.
  return String(text ?? "")
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCurrencyCode(
  invoice: any,
  provider: any,
  lang: Lang,
): string {
  const explicit =
    invoice?.currency
    || invoice?.bookingCurrency
    || invoice?.booking_currency
    || invoice?.displayCurrency
    || invoice?.display_currency
    || provider?.currency;
  if (explicit) return normalizeCurrencyCode(explicit);
  const cc = String(invoice?.countryCode || invoice?.country_code || provider?.countryCode || provider?.country_code || "").toUpperCase();
  if (cc === "IR") return "IRR";
  if (cc === "HU") return "HUF";
  if (lang === "fa") return "IRR";
  if (lang === "hu") return "HUF";
  return "USD";
}

function makeFormatter(code: string | null | undefined) {
  const cfg = getCurrency(code);
  return (value: any): string => {
    const n = Number(value || 0);
    const formatted = formatCurrencyAmount(Number.isFinite(n) ? n : 0, cfg.code);
    return sanitizePdfCurrencyText(formatted);
  };
}

function formatDate(d: any, locale = "en-US"): string {
  if (!d) return "—";
  const lang: Lang = locale.startsWith("fa") ? "fa" : locale.startsWith("hu") ? "hu" : "en";
  return formatLocalizedDate(d, lang, { year: "numeric", month: "short", day: "numeric" });
}

function configurePdfLanguage(doc: any, _lang: Lang, _currencyCode: string): string {
  try {
    const regular = readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf").toString("base64");
    const bold = readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf").toString("base64");
    doc.addFileToVFS("DejaVuSans.ttf", regular);
    doc.addFont("DejaVuSans.ttf", "DejaVuSans", "normal");
    doc.addFileToVFS("DejaVuSans-Bold.ttf", bold);
    doc.addFont("DejaVuSans-Bold.ttf", "DejaVuSans", "bold");
    doc.setR2L(false);
    return "DejaVuSans";
  } catch (error) {
    console.warn("[invoice-gen] Unicode font unavailable; falling back to built-in PDF font", error);
    return "helvetica";
  }
}

type RGB = [number, number, number];

// Golden Life palette — warm gold + deep navy
const BRAND: RGB = [201, 162, 39];        // gold
const ACCENT: RGB = [30, 41, 59];         // slate-800 (deep navy)
const TEXT: RGB = [17, 24, 39];           // gray-900
const MUTED: RGB = [107, 114, 128];       // gray-500
const SUBTLE: RGB = [156, 163, 175];      // gray-400
const LINE: RGB = [229, 231, 235];        // gray-200
const BG_SOFT: RGB = [250, 247, 237];     // soft cream

/**
 * Convert an admin-supplied logo URL into a data URL + image format that
 * jsPDF can embed via `addImage`. Supports:
 *   - data:image/(png|jpeg|jpg);base64,…  (returned as-is, parsed for format)
 *   - http(s)://…                          (fetched server-side; png/jpeg only)
 * Returns null on any failure so the PDF still renders without a logo.
 */
async function resolveLogoData(
  logoUrl: string | null | undefined,
): Promise<{ dataUrl: string; format: "PNG" | "JPEG" } | null> {
  const raw = (logoUrl || "").trim();
  if (!raw) return null;

  if (raw.startsWith("data:")) {
    const m = raw.match(/^data:image\/(png|jpeg|jpg)(;base64)?,/i);
    if (!m) return null;
    const fmt = m[1].toLowerCase() === "png" ? "PNG" : "JPEG";
    return { dataUrl: raw, format: fmt as "PNG" | "JPEG" };
  }

  if (!/^https?:\/\//i.test(raw)) return null;
  try {
    const res = await fetch(raw);
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    let format: "PNG" | "JPEG";
    if (ct.includes("png")) format = "PNG";
    else if (ct.includes("jpeg") || ct.includes("jpg")) format = "JPEG";
    else return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > 3 * 1024 * 1024) return null;
    const mime = format === "PNG" ? "image/png" : "image/jpeg";
    return { dataUrl: `data:${mime};base64,${buf.toString("base64")}`, format };
  } catch {
    return null;
  }
}

function statusColors(status: string, lang: Lang): { fill: RGB; text: RGB; label: string } {
  const s = (status || "due").toLowerCase();
  if (s === "paid") {
    return { fill: [220, 252, 231], text: [22, 101, 52], label: t("invoice.status.paid", lang) };
  }
  if (s === "overdue") {
    return { fill: [254, 226, 226], text: [153, 27, 27], label: t("invoice.status.overdue", lang) };
  }
  if (s === "refunded") {
    return { fill: [243, 244, 246], text: [55, 65, 81], label: t("invoice.status.refunded", lang) };
  }
  if (s === "cancelled" || s === "canceled" || s === "void") {
    return {
      fill: [243, 244, 246],
      text: [55, 65, 81],
      label: t(`invoice.status.${s === "canceled" ? "cancelled" : s}`, lang),
    };
  }
  return { fill: [254, 243, 199], text: [146, 64, 14], label: t("invoice.status.due", lang) };
}

export interface GenerateInvoiceOptions {
  template?: Partial<InvoiceTemplate>;
  lang?: Lang | string | null;
}

export async function generateInvoicePDF(
  invoice: any,
  patient: any,
  provider: any,
  items: any[],
  options: GenerateInvoiceOptions = {},
) {
  const doc = new jsPDF({ unit: "mm", format: "a4" }) as any;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const M = 18; // page margin

  // Merge template overrides with defaults so callers may pass a partial.
  const tpl: InvoiceTemplate = { ...DEFAULT_INVOICE_TEMPLATE, ...(options.template || {}) };

  const lang = normalizeLang(
    options.lang
      || invoice?.languagePreference
      || invoice?.language
      || patient?.languagePreference
      || patient?.language_preference,
  );
  // Resolve currency: invoice > booking > display > provider > countryCode > lang default
  const currencyCode = resolveCurrencyCode(invoice, provider, lang);
  const fmt = makeFormatter(currencyCode);
  const cfg = getCurrency(currencyCode);
  const isRtl = lang === "fa";
  const invoiceText = (key: string, variables?: Record<string, unknown>) => t(key, lang, variables);
  const dateLocale = lang === "fa" ? "fa-IR-u-ca-persian" : lang === "hu" ? "hu-HU" : "en-US";
  const pdfFont = configurePdfLanguage(doc, lang, currencyCode);

  // IMPORTANT: jsPDF v4 runs its own Arabic shaper & UAX #9 bidi engine inside
  // `doc.text(...)` via the `preProcessText` event. Passing manually-reversed
  // visual strings into `doc.text(...)` double-reverses Persian text backwards.
  // Always pass logical-order strings to `doc.text(...)` with explicit bidi flags!
  const pdfText = (s: string) => String(s ?? "");
  const pdfLines = (s: string, maxW: number) =>
    doc.splitTextToSize(String(s ?? ""), maxW) as string[];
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

  // Localize unmodified English template defaults when generating hu/fa invoices,
  // while preserving custom admin-configured template strings.
  const normCmp = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
  const rawCompanyName = (tpl.companyName || "Golden Life").trim();
  const resolvedCompanyName = localizeClinicName(rawCompanyName, lang) || rawCompanyName;
  const rawTagline = (tpl.tagline || "").trim();
  const knownDefaultTaglines = new Set([
    normCmp(DEFAULT_INVOICE_TEMPLATE.tagline),
    "quality healthcare delivered",
    "quality healthcare delivered.",
    "quality health care",
    "healthcare platform",
  ]);
  const resolvedTagline =
    !rawTagline || knownDefaultTaglines.has(normCmp(rawTagline))
      ? invoiceText("invoice.default_tagline")
      : rawTagline;
  const rawInstructions = (tpl.paymentInstructions || "").trim();
  const knownDefaultInstructions = new Set([
    normCmp(DEFAULT_INVOICE_TEMPLATE.paymentInstructions),
    "please complete payment by the due date shown above",
    "please complete payment by the due date.",
  ]);
  const resolvedInstructions =
    !rawInstructions || knownDefaultInstructions.has(normCmp(rawInstructions))
      ? invoiceText("invoice.default_payment_instructions")
      : rawInstructions;
  const rawFooter = (tpl.footerText || "").trim();
  const knownDefaultFooters = new Set([
    normCmp(DEFAULT_INVOICE_TEMPLATE.footerText),
    "thank you for choosing our services.",
    "thank you for choosing our services",
    "thank you for choosing golden life.",
    "thank you for choosing goldenlife.",
  ]);
  const resolvedFooterText = !rawFooter
    ? `${resolvedCompanyName} · ${invoiceText("invoice.platform_footer")}`
    : knownDefaultFooters.has(normCmp(rawFooter))
      ? invoiceText("invoice.default_footer_text", {
          companyName: resolvedCompanyName,
          email: tpl.email || DEFAULT_INVOICE_TEMPLATE.email,
        })
      : rawFooter;

  // Resolve brand colors from template (with defaults).
  const BRAND_RGB = hexToRgb(tpl.brandColorHex, BRAND);
  const ACCENT_RGB = hexToRgb(tpl.accentColorHex, ACCENT);
  const BRAND_DARK_RGB: RGB = [
    Math.max(0, Math.round(BRAND_RGB[0] * 0.78)),
    Math.max(0, Math.round(BRAND_RGB[1] * 0.78)),
    Math.max(0, Math.round(BRAND_RGB[2] * 0.78)),
  ];

  // ---------- TOP BRAND BAND ----------
  doc.setFillColor(...BRAND_RGB);
  doc.rect(0, 0, pageW, 8, "F");
  doc.setFillColor(...ACCENT_RGB);
  doc.rect(0, 8, pageW, 1.5, "F");

  // ---------- LOGO (optional) ----------
  const logoData = await resolveLogoData(tpl.logoUrl);
  const LOGO_BOX = 16;
  const logoY = 14;
  let brandAnchorX = isRtl ? pageW - M : M;
  if (logoData) {
    try {
      const logoX = isRtl ? pageW - M - LOGO_BOX : M;
      doc.addImage(logoData.dataUrl, logoData.format, logoX, logoY, LOGO_BOX, LOGO_BOX);
      brandAnchorX = isRtl ? logoX - 4 : M + LOGO_BOX + 4;
    } catch (err) {
      console.warn("[invoice-gen] failed to render logo:", err);
    }
  }

  // ---------- HEADER ----------
  const brandAlign = isRtl ? "right" : "left";
  const invAlign = isRtl ? "left" : "right";
  const invAnchorX = isRtl ? M : pageW - M;

  doc.setFont(pdfFont, "bold");
  doc.setFontSize(20);
  doc.setTextColor(...ACCENT_RGB);
  drawText(pdfText(resolvedCompanyName), brandAnchorX, 24, { align: brandAlign });

  doc.setFont(pdfFont, "normal");
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  if (resolvedTagline) {
    drawText(pdfText(resolvedTagline), brandAnchorX, 29, { align: brandAlign });
  }
  const contactBits = [tpl.website, tpl.email, tpl.phone].filter(Boolean).join("  ·  ");
  if (contactBits) {
    drawText(pdfText(contactBits), brandAnchorX, 34, { align: brandAlign });
  }

  // INVOICE title
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(28);
  doc.setTextColor(...BRAND_DARK_RGB);
  drawText(pdfText(invoiceText("invoice.title")), invAnchorX, 24, { align: invAlign });

  doc.setFont(pdfFont, "normal");
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  drawText(pdfText(`#${invoice.invoiceNumber || ""}`), invAnchorX, 30, { align: invAlign });

  // Status pill — size dynamically to fit Hungarian/Persian labels
  const status = statusColors(invoice.status, lang);
  const statusVis = pdfText(status.label);
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(9);
  const pillW = Math.max(26, Math.ceil(doc.getTextWidth(statusVis) + 8));
  const pillH = 7;
  const pillX = isRtl ? M : pageW - M - pillW;
  const pillY = 33;
  doc.setFillColor(...status.fill);
  doc.roundedRect(pillX, pillY, pillW, pillH, 3.5, 3.5, "F");
  doc.setTextColor(...status.text);
  drawText(statusVis, pillX + pillW / 2, pillY + 4.8, { align: "center" });

  // Header divider
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(M, 46, pageW - M, 46);

  // ---------- META PANEL ----------
  const metaY = 54;
  const metaItems: Array<{ label: string; value: string; weight: number }> = [
    { label: invoiceText("label.issue_date"), value: formatDate(invoice.issueDate || new Date(), dateLocale), weight: 0.22 },
    { label: invoiceText("label.due_date"), value: formatDate(invoice.dueDate, dateLocale), weight: 0.22 },
    {
      label: invoiceText("label.invoice_number"),
      value: invoice.invoiceNumber || "—",
      weight: invoice.appointmentNumber ? 0.36 : 0.56,
    },
    ...(invoice.appointmentNumber
      ? [{ label: invoiceText("label.appointment_reference"), value: String(invoice.appointmentNumber), weight: 0.20 }]
      : []),
  ];
  const metaTotalW = pageW - 2 * M;
  const weightSum = metaItems.reduce((sum, item) => sum + item.weight, 0) || 1;
  let metaCursor = isRtl ? pageW - M : M;
  metaItems.forEach((m) => {
    const colW = (metaTotalW * m.weight) / weightSum;
    const x = metaCursor;
    metaCursor = isRtl ? metaCursor - colW : metaCursor + colW;
    const align = isRtl ? "right" : "left";
    const maxTextW = Math.max(12, colW - 4);
    const labelStr = isRtl ? m.label : m.label.toLocaleUpperCase(dateLocale);
    doc.setFont(pdfFont, "normal");
    let labelFontSize = 8;
    doc.setFontSize(labelFontSize);
    doc.setTextColor(...SUBTLE);
    const labelVis = pdfText(labelStr);
    while (labelFontSize > 6.5 && doc.getTextWidth(labelVis) > maxTextW) {
      labelFontSize -= 0.5;
      doc.setFontSize(labelFontSize);
    }
    doc.text(labelVis, x, metaY, bidiOpts(labelVis, { align }));

    doc.setFont(pdfFont, "bold");
    let valFontSize = 10.5;
    doc.setFontSize(valFontSize);
    doc.setTextColor(...TEXT);
    const valVis = pdfText(String(m.value));
    while (valFontSize > 7 && doc.getTextWidth(valVis) > maxTextW) {
      valFontSize -= 0.5;
      doc.setFontSize(valFontSize);
    }
    drawText(valVis, x, metaY + 5.5, { align });
  });

  // ---------- BILL TO / FROM ----------
  const bfY = metaY + 18;
  const colWidth = (pageW - 2 * M - 6) / 2;
  const billX = isRtl ? M + colWidth + 6 : M;
  const fromX = isRtl ? M : M + colWidth + 6;
  const panelAlign = isRtl ? "right" : "left";
  const billTextX = isRtl ? billX + colWidth - 4 : billX + 4;
  const fromTextX = isRtl ? fromX + colWidth - 4 : fromX + 4;

  // Bill To panel
  doc.setFillColor(...BG_SOFT);
  doc.roundedRect(billX, bfY, colWidth, 42, 2, 2, "F");
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(8);
  doc.setTextColor(...BRAND_DARK_RGB);
  drawText(pdfText(invoiceText("label.bill_to_member")), billTextX, bfY + 6, { align: panelAlign });

  doc.setFont(pdfFont, "bold");
  doc.setFontSize(11);
  doc.setTextColor(...TEXT);
  const rawPatientName = [patient?.firstName, patient?.lastName].filter(Boolean).join(" ").trim();
  const patientName = rawPatientName
    ? localizePersonName(rawPatientName, lang)
    : patient?.email || invoiceText("label.member");
  const patientNameLines = pdfLines(patientName, colWidth - 8);
  drawText(patientNameLines, billTextX, bfY + 13, { align: panelAlign });

  doc.setFont(pdfFont, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  let pY = bfY + 18.5 + Math.max(0, patientNameLines.length - 1) * 4;
  const patientLine = (value: string) => {
    const lines = pdfLines(value, colWidth - 8);
    const room = Math.max(0, Math.floor((bfY + 41 - pY) / 3.8));
    const visibleLines = lines.slice(0, room);
    if (visibleLines.length) {
      drawText(visibleLines, billTextX, pY, { align: panelAlign });
      pY += visibleLines.length * 3.8;
    }
  };
  if (patient?.email) patientLine(String(patient.email));
  if (patient?.phone) patientLine(String(patient.phone));
  if (patient?.address) patientLine(localizePlace(String(patient.address), lang));
  const cityLine = [patient?.zipCode, patient?.city ? localizePlace(String(patient.city), lang) : ""].filter(Boolean).join(" ");
  if (cityLine) patientLine(cityLine);

  // Provider panel
  doc.setFillColor(...BG_SOFT);
  doc.roundedRect(fromX, bfY, colWidth, 42, 2, 2, "F");
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(8);
  doc.setTextColor(...BRAND_DARK_RGB);
  const providerHeading = isRtl ? invoiceText("label.provider") : invoiceText("label.provider").toLocaleUpperCase(dateLocale);
  drawText(pdfText(providerHeading), fromTextX, bfY + 6, { align: panelAlign });

  doc.setFont(pdfFont, "bold");
  doc.setFontSize(11);
  doc.setTextColor(...TEXT);
  const rawProviderName = provider?.businessName
    || provider?.clinicName
    || [provider?.firstName, provider?.lastName].filter(Boolean).join(" ").trim()
    || [provider?.user?.firstName, provider?.user?.lastName].filter(Boolean).join(" ").trim();
  const providerName = rawProviderName
    ? localizeDisplayName(String(rawProviderName), lang)
    : provider?.email
      || provider?.user?.email
      || invoiceText("invoice.provider_fallback");
  const providerNameLines = pdfLines(String(providerName), colWidth - 8);
  drawText(providerNameLines, fromTextX, bfY + 13, { align: panelAlign });

  doc.setFont(pdfFont, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED);
  let fY = bfY + 18.5 + Math.max(0, providerNameLines.length - 1) * 4;
  const providerLine = (value: string) => {
    const lines = pdfLines(value, colWidth - 8);
    const room = Math.max(0, Math.floor((bfY + 41 - fY) / 3.8));
    const visibleLines = lines.slice(0, room);
    if (visibleLines.length) {
      drawText(visibleLines, fromTextX, fY, { align: panelAlign });
      fY += visibleLines.length * 3.8;
    }
  };
  const providerEmail = provider?.email || provider?.user?.email;
  const providerPhone = provider?.phone || provider?.user?.phone;
  if (providerEmail) providerLine(String(providerEmail));
  if (providerPhone) providerLine(String(providerPhone));
  if (provider?.licenseNumber) {
    providerLine(`${invoiceText("label.license")}: ${provider.licenseNumber}`);
  }
  if (provider?.address) providerLine(localizePlace(String(provider.address), lang));
  const provCityLine = [provider?.zipCode, provider?.city ? localizePlace(String(provider.city), lang) : ""].filter(Boolean).join(" ");
  if (provCityLine) providerLine(provCityLine);

  // ---------- APPOINTMENT REF ROW ----------
  let appointmentRefY = bfY + 48;
  if (invoice.appointmentDate || invoice.appointmentNumber || invoice.visitType) {
    const refParts = [
      invoice.appointmentNumber ? `${invoiceText("label.reference")} ${invoice.appointmentNumber}` : null,
      invoice.appointmentDate ? formatDate(invoice.appointmentDate, dateLocale) : null,
      invoice.visitType
        ? invoiceText(
            invoice.visitType === "home"
              ? "label.home_visit"
              : invoice.visitType === "clinic"
                ? "label.clinic_visit"
                : "label.online_consultation",
          )
        : null,
    ].filter(Boolean).join("   ·   ");
    const refLines = pdfLines(refParts, pageW - 2 * M - 8);
    const refBoxH = Math.max(10, 6 + refLines.length * 4);
    const refTextX = isRtl ? pageW - M - 4 : M + 4;
    const refAlign = isRtl ? "right" : "left";
    doc.setFillColor(248, 250, 252);
    doc.roundedRect(M, appointmentRefY, pageW - 2 * M, refBoxH, 2, 2, "F");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(8);
    doc.setTextColor(...SUBTLE);
    drawText(pdfText(invoiceText("label.appointment")), refTextX, appointmentRefY + 4, { align: refAlign });
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(...TEXT);
    if (refLines.length) drawText(refLines, refTextX, appointmentRefY + 8.5, { align: refAlign });
    appointmentRefY += refBoxH + 2;
  } else {
    appointmentRefY = bfY + 48;
  }

  // Pre-compute invoice totals before rendering the items table so a single
  // line item originally stored at the tax-inclusive total displays its clean
  // pre-tax, pre-platform-fee service price — matching the Subtotal row below.
  const rawSubtotal = Number(invoice.subtotal || 0);
  const tax = Number(invoice.taxAmount || 0);
  const serviceTaxRate = Number(invoice.serviceTaxRate ?? 0);
  const serviceTax = Number(invoice.serviceTaxAmount ?? 0);
  const platformTaxRate = Number(invoice.platformTaxRate ?? 0);
  const platformTax = Number(invoice.platformTaxAmount ?? 0);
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
  // Historical invoices store `subtotal = total - tax` (which already includes
  // `platformFee`, `paymentSurcharge`, and net discounts). Back those out so
  // every row adds up cleanly without double-counting the platform fee.
  const subtotalIncludesFeeAndDiscounts =
    Math.abs((rawSubtotal + tax) - total) <= 1 && (platformFee > 0 || paymentSurcharge !== 0 || totalDiscount > 0);
  const displaySubtotal = hasExplicitServiceSubtotal
    ? explicitServiceSubtotal + pkgDiscount
    : subtotalIncludesFeeAndDiscounts
      ? Math.max(0, rawSubtotal - platformFee - paymentSurcharge + totalDiscount)
      : rawSubtotal;

  // ---------- ITEMS TABLE ----------
  const tableStartY = appointmentRefY + 4;

  const localizedRows = items.map((item) => {
    const rawDesc = String(item.description || "").trim();
    const localizedDesc = rawDesc
      ? localizeInvoiceMedicalTerm(rawDesc, lang)
      : invoiceText("invoice.healthcare_service");
    const qtyNum = Math.max(1, Number(item.quantity ?? 1) || 1);
    const qty = String(item.quantity ?? 1);
    const rawItemTotal = Number(item.totalPrice ?? 0);
    const usePreTaxServicePrice =
      items.length === 1
      && total > 0
      && Math.abs(rawItemTotal - total) <= 1
      && displaySubtotal > 0
      && displaySubtotal < total;
    const itemTotal = usePreTaxServicePrice ? displaySubtotal : rawItemTotal;
    const itemUnit = usePreTaxServicePrice
      ? displaySubtotal / qtyNum
      : Number(item.unitPrice ?? itemTotal);
    const unit = fmt(itemUnit);
    const totalVal = fmt(itemTotal);
    return isRtl
      ? [totalVal, unit, qty, localizedDesc]
      : [localizedDesc, qty, unit, totalVal];
  });

  const headRow = isRtl
    ? [[
        invoiceText("label.total"),
        invoiceText("label.unit_price"),
        invoiceText("label.quantity"),
        invoiceText("label.description"),
      ]]
    : [[
        invoiceText("label.description"),
        invoiceText("label.quantity"),
        invoiceText("label.unit_price"),
        invoiceText("label.total"),
      ]];

  autoTable(doc, {
    startY: tableStartY,
    head: headRow,
    body: localizedRows,
    theme: "plain",
    margin: { left: M, right: M },
    styles: {
      font: pdfFont,
      fontSize: 10,
      cellPadding: { top: 3.5, bottom: 3.5, left: 4, right: 4 },
      textColor: TEXT as any,
      lineWidth: 0,
    },
    headStyles: {
      fillColor: ACCENT as any,
      textColor: [255, 255, 255] as any,
      fontStyle: "bold",
      fontSize: 9,
      cellPadding: { top: 4, bottom: 4, left: 4, right: 4 },
    },
    alternateRowStyles: {
      fillColor: [252, 250, 245] as any,
    },
    columnStyles: isRtl
      ? {
          0: { halign: "left", cellWidth: 34, fontStyle: "bold" },
          1: { halign: "left", cellWidth: 34 },
          2: { halign: "center", cellWidth: 21 },
          3: { halign: "right", cellWidth: "auto" },
        }
      : {
          0: { cellWidth: "auto" },
          1: { halign: "center", cellWidth: 21 },
          2: { halign: "right", cellWidth: 34 },
          3: { halign: "right", cellWidth: 34, fontStyle: "bold" },
        },
    didParseCell: (data: any) => {
      if (!isRtl) return;
      // Keep cell text in logical order: jsPDF v4 runs its own Arabic shaper &
      // UAX #9 bidi engine inside doc.text(...). Manually shaping/reversing here
      // double-reverses Persian headers and service names.
      if (data.section === "head") {
        if (data.column.index === 0 || data.column.index === 1) data.cell.styles.halign = "left";
        else if (data.column.index === 2) data.cell.styles.halign = "center";
        else data.cell.styles.halign = "right";
      }
    },
    didDrawPage: () => {
      // Re-draw the brand strip on each page
      doc.setFillColor(...BRAND_RGB);
      doc.rect(0, 0, pageW, 8, "F");
      doc.setFillColor(...ACCENT_RGB);
      doc.rect(0, 8, pageW, 1.5, "F");
    },
  });

  const finalY = (doc as any).lastAutoTable?.finalY || tableStartY + 30;

  // Subtle bottom border for the table
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(M, finalY + 0.5, pageW - M, finalY + 0.5);

  // ---------- TOTALS & PAYMENT PANEL ----------
  const totalsY = finalY + 6;
  const totalsW = 84;
  const payW = pageW - 2 * M - totalsW - 6;
  const totalsX = isRtl ? M : pageW - M - totalsW;
  const payX = isRtl ? pageW - M - payW : M;

  let rowY = totalsY + 5;
  const GREEN: RGB = [22, 101, 52];
  const GREEN_BG: RGB = [220, 252, 231];

  const drawTotalsRow = (
    label: string,
    value: string,
    opts: { color?: RGB; valueColor?: RGB; background?: RGB; bold?: boolean } = {},
  ) => {
    const labelLines = pdfLines(label, totalsW - 42);
    const rowHeight = Math.max(7, labelLines.length * 4.2 + 3);
    if (opts.background) {
      doc.setFillColor(...opts.background);
      doc.roundedRect(totalsX, rowY - 4, totalsW, rowHeight, 1, 1, "F");
    }
    doc.setFont(pdfFont, opts.bold ? "bold" : "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...(opts.color ?? MUTED));
    const labelX = isRtl ? totalsX + totalsW - 4 : totalsX + 4;
    const valueX = isRtl ? totalsX + 4 : totalsX + totalsW - 4;
    doc.text(labelLines, labelX, rowY, bidiOpts(labelLines, { align: isRtl ? "right" : "left" }));
    doc.setTextColor(...(opts.valueColor ?? TEXT));
    drawText(
      pdfText(value),
      valueX,
      rowY + Math.max(0, (labelLines.length - 1) * 2.1),
      { align: isRtl ? "left" : "right" },
    );
    rowY += rowHeight + 1;
  };

  drawTotalsRow(invoiceText("invoice.subtotal"), fmt(displaySubtotal));

  if (platformFee > 0) {
    drawTotalsRow(invoiceText("invoice.platform_fee"), fmt(platformFee));
  }

  if (paymentSurcharge !== 0) {
    const pmLabel = paymentSurcharge > 0
      ? invoiceText("label.payment_surcharge")
      : invoiceText("label.payment_discount");
    const pmValue = paymentSurcharge > 0 ? fmt(paymentSurcharge) : `-${fmt(Math.abs(paymentSurcharge))}`;
    drawTotalsRow(pmLabel, pmValue);
  }

  if (promoDiscount > 0) {
    const promoLabel = promoCode
      ? `${invoiceText("invoice.promo_discount")} (${promoCode})`
      : invoiceText("invoice.promo_discount");
    drawTotalsRow(promoLabel, `-${fmt(promoDiscount)}`, {
      color: GREEN,
      valueColor: GREEN,
      background: GREEN_BG,
      bold: true,
    });
  }

  if (pkgDiscount > 0) {
    const pkgLabel = membershipLabel || invoiceText("invoice.member_discount");
    drawTotalsRow(pkgLabel, `-${fmt(pkgDiscount)}`, {
      color: GREEN,
      valueColor: GREEN,
      background: GREEN_BG,
      bold: true,
    });
  }

  const walletUsed = Number((invoice as any).walletAmountUsed || 0);
  if (walletUsed > 0) {
    const BLUE_BG: RGB = [219, 234, 254];
    const BLUE: RGB = [29, 78, 216];
    drawTotalsRow(invoiceText("invoice.wallet_credits"), `-${fmt(walletUsed)}`, {
      color: BLUE,
      valueColor: BLUE,
      background: BLUE_BG,
      bold: true,
    });
  }

  drawTotalsRow(invoiceText("invoice.service_tax", { rate: String(serviceTaxRate).replace(/\s*[%٪]\s*$/g, "") }), fmt(serviceTax));
  drawTotalsRow(invoiceText("invoice.platform_tax", { rate: String(platformTaxRate).replace(/\s*[%٪]\s*$/g, "") }), fmt(platformTax));
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.25);
  doc.line(totalsX + 4, rowY - 4.2, totalsX + totalsW - 4, rowY - 4.2);
  drawTotalsRow(invoiceText("invoice.total_tax"), fmt(tax), { color: TEXT, valueColor: TEXT, bold: true });

  // Total — highlighted bar (gold)
  const totalBarY = rowY + 1;
  const totalLabel = (invoice.status || "").toLowerCase() === "paid"
    ? invoiceText("invoice.total_paid")
    : invoiceText("invoice.total_due");
  const totalLabelLines = pdfLines(totalLabel, totalsW - 38);
  const totalBarH = Math.max(12, totalLabelLines.length * 4.4 + 4);
  doc.setFillColor(...BRAND_RGB);
  doc.roundedRect(totalsX, totalBarY, totalsW, totalBarH, 2, 2, "F");
  doc.setFont(pdfFont, "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  drawText(
    totalLabelLines,
    isRtl ? totalsX + totalsW - 4 : totalsX + 4,
    totalLabelLines.length === 1 ? totalBarY + totalBarH / 2 + 1.4 : totalBarY + 5,
    { align: isRtl ? "right" : "left" },
  );
  doc.setFontSize(13);
  drawText(
    pdfText(fmt(total)),
    isRtl ? totalsX + 4 : totalsX + totalsW - 4,
    totalBarY + totalBarH / 2 + 1.8,
    { align: isRtl ? "left" : "right" },
  );

  // "You saved X!" callout below total bar when discounts were applied
  if (totalDiscount > 0) {
    const savingsY = totalBarY + totalBarH + 3;
    const savingsLines = pdfLines(
      invoiceText("invoice.saved", { amount: fmt(totalDiscount) }),
      totalsW - 8,
    );
    const savingsH = Math.max(10, savingsLines.length * 4 + 4);
    doc.setFillColor(...GREEN_BG);
    doc.roundedRect(totalsX, savingsY, totalsW, savingsH, 2, 2, "F");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(9);
    doc.setTextColor(...GREEN);
    drawText(
      savingsLines,
      totalsX + totalsW / 2,
      savingsY + savingsH / 2 + 1.5,
      { align: "center" },
    );
  }

  // Payment status / instructions panel
  const isPaid = (invoice.status || "").toLowerCase() === "paid";
  const payAlign = isRtl ? "right" : "left";
  if (isPaid) {
    const payTextX = isRtl ? payX + payW - 4 : payX + 4;
    doc.setFillColor(220, 252, 231);
    doc.roundedRect(payX, totalsY, payW, 24, 2, 2, "F");
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(11);
    doc.setTextColor(22, 101, 52);
    drawText(pdfText(invoiceText("invoice.payment_received")), payTextX, totalsY + 8, { align: payAlign });
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    drawText(pdfText(invoiceText("invoice.payment_thanks_1")), payTextX, totalsY + 14, { align: payAlign });
    drawText(pdfText(invoiceText("invoice.payment_thanks_2")), payTextX, totalsY + 18.5, { align: payAlign });
  } else {
    const payTextX = isRtl ? payX + payW : payX;
    doc.setFont(pdfFont, "bold");
    doc.setFontSize(10);
    doc.setTextColor(...TEXT);
    drawText(pdfText(invoiceText("invoice.payment_instructions")), payTextX, totalsY + 5, { align: payAlign });
    doc.setFont(pdfFont, "normal");
    doc.setFontSize(9);
    doc.setTextColor(...MUTED);
    drawText(
      pdfText(invoiceText("invoice.payment_due_by", { date: formatDate(invoice.dueDate, dateLocale) })),
      payTextX,
      totalsY + 11,
      { align: payAlign },
    );
    if (resolvedInstructions) {
      const wrapped = pdfLines(resolvedInstructions, payW - 2);
      wrapped.slice(0, 2).forEach((line, i) => {
        drawText(line, payTextX, totalsY + 16 + i * 4.5, { align: payAlign });
      });
    }
  }

  // ---------- FOOTER ----------
  const footerLineY = pageH - 6.5;
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(M, pageH - 21, pageW - M, pageH - 21);

  doc.setFont(pdfFont, "normal");
  doc.setFontSize(7.2);
  doc.setTextColor(...MUTED);
  const contactFooter = [tpl.website, tpl.email].filter(Boolean).join(" · ");
  const rightFooterW = contactFooter ? Math.min(64, Math.ceil(doc.getTextWidth(contactFooter) + 4)) : 0;
  const leftFooterMaxW = Math.max(60, pageW - 2 * M - rightFooterW - 6);
  const footerLines = pdfLines(resolvedFooterText, leftFooterMaxW).slice(0, 2);
  const footerTextY = footerLines.length > 1 ? pageH - 16.5 : pageH - 14;
  drawText(
    footerLines.length ? footerLines : pdfText(resolvedFooterText),
    isRtl ? pageW - M : M,
    footerTextY,
    { align: isRtl ? "right" : "left", lineHeightFactor: 1.25 },
  );

  if (contactFooter) {
    const contactFitted = pdfLines(contactFooter, Math.max(40, rightFooterW))[0] || pdfText(contactFooter);
    drawText(contactFitted, isRtl ? M : pageW - M, footerTextY, { align: isRtl ? "left" : "right" });
  }

  doc.setTextColor(...SUBTLE);
  doc.setFontSize(7);
  drawText(
    pdfText(
      invoiceText("invoice.generated", {
        date: formatDate(new Date(), dateLocale),
        number: invoice.invoiceNumber || "",
        currency: cfg.symbol ? `${cfg.symbol} (${cfg.code})` : cfg.code,
      }),
    ),
    pageW / 2,
    footerLineY,
    { align: "center" },
  );

  return Buffer.from(doc.output("arraybuffer"));
}
