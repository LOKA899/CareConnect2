import sharp from "sharp";
import { storage } from "../storage";
import { loadInvoiceTemplate, saveInvoiceTemplate } from "./invoice-template";

export type FooterCertificateCountry = "ALL" | "HU" | "IR";

export interface FooterCertificate {
  id: string;
  label: string;
  imageUrl: string;
  linkUrl: string;
  countryCode: FooterCertificateCountry;
  isActive: boolean;
  sortOrder: number;
}

export interface FooterCertificatePublic {
  id: string;
  label: string;
  imageUrl: string;
  linkUrl: string | null;
  countryCode: FooterCertificateCountry;
  sortOrder: number;
}

export interface SiteBranding {
  faviconUrl: string;
  logoUrl: string;
  authLogoUrl: string;
  useSiteLogoForAuth: boolean;
  invoiceLogoUrl: string;
  useSiteLogoForInvoices: boolean;
  footerCertificates: FooterCertificate[];
  updatedAt: string;
}

export interface SiteBrandingPublic {
  faviconUrl: string;
  icon48Url: string;
  icon180Url: string;
  icon192Url: string;
  icon512Url: string;
  manifestUrl: string;
  hasCustomFavicon: boolean;
  logoUrl: string | null;
  authLogoUrl: string | null;
  useSiteLogoForAuth: boolean;
  invoiceLogoUrl: string | null;
  useSiteLogoForInvoices: boolean;
  footerCertificates: FooterCertificatePublic[];
  updatedAt: string;
}

export const DEFAULT_SITE_BRANDING: SiteBranding = {
  faviconUrl: "",
  logoUrl: "",
  authLogoUrl: "",
  useSiteLogoForAuth: true,
  invoiceLogoUrl: "",
  useSiteLogoForInvoices: true,
  footerCertificates: [],
  updatedAt: "",
};

const CATEGORY = "site_branding";
const KEY_PREFIX = "site_branding.";

const MAX_FAVICON_BYTES = 512 * 1024; // 512 KB
const MAX_LOGO_BYTES = 1024 * 1024; // 1 MB

const FAVICON_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const SITE_LOGO_MIMES = new Set(["image/png", "image/jpeg", "image/webp"]);
const INVOICE_LOGO_MIMES = new Set(["image/png", "image/jpeg"]);

// Simple in-memory cache so public asset endpoints respond fast and keep working
// cleanly if the database is temporarily unavailable (e.g., offline dev preview).
let memoryCache: SiteBranding | null = null;
const iconPngCache = new Map<string, Buffer>();
const ALLOWED_ICON_SIZES = new Set([48, 96, 180, 192, 512]);

function isPrivateOrLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "::" ||
    host === "0.0.0.0" ||
    host.startsWith("::ffff:") ||
    host.startsWith("0:0:0:0:0:ffff:") ||
    host.startsWith("fe80:") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function matchesMagicBytes(buf: Buffer, mime: string): boolean {
  if (buf.length < 4) return false;
  if (mime === "image/png") {
    return (
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    );
  }
  if (mime === "image/jpeg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (mime === "image/webp") {
    return (
      buf.length >= 12 &&
      buf.toString("ascii", 0, 4) === "RIFF" &&
      buf.toString("ascii", 8, 12) === "WEBP"
    );
  }
  if (mime === "image/x-icon" || mime === "image/vnd.microsoft.icon") {
    // ICO header: 00 00 01 00 (or CUR 00 00 02 00)
    return buf[0] === 0x00 && buf[1] === 0x00 && (buf[2] === 0x01 || buf[2] === 0x02) && buf[3] === 0x00;
  }
  return false;
}

export function isValidHttpsImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return false;
    if (!parsed.hostname || isPrivateOrLoopbackHostname(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function parseDataUrlToBuffer(
  raw: string,
): { buffer: Buffer; mime: string } | null {
  const m = raw.match(/^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/i);
  if (!m) return null;
  const mime = m[1].toLowerCase();
  const base64 = m[2];
  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length) return null;
  return { buffer, mime };
}

export function validateBrandingAsset(
  rawInput: unknown,
  kind: "favicon" | "logo" | "authLogo" | "invoiceLogo",
): { ok: true; value: string } | { ok: false; message: string } {
  if (rawInput == null) return { ok: true, value: "" };
  if (typeof rawInput !== "string") {
    return { ok: false, message: `Invalid ${kind} value.` };
  }
  const value = rawInput.trim();
  if (!value) return { ok: true, value: "" };

  const allowedMimes =
    kind === "favicon"
      ? FAVICON_MIMES
      : kind === "logo" || kind === "authLogo"
        ? SITE_LOGO_MIMES
        : INVOICE_LOGO_MIMES;
  const maxBytes = kind === "favicon" ? MAX_FAVICON_BYTES : MAX_LOGO_BYTES;
  const label =
    kind === "favicon"
      ? "Favicon"
      : kind === "logo"
        ? "Site logo"
        : kind === "authLogo"
          ? "Login & auth logo"
          : "Invoice logo";
  const formatHint =
    kind === "favicon"
      ? "PNG, ICO, JPEG, or WebP"
      : kind === "logo" || kind === "authLogo"
        ? "PNG, JPEG, or WebP"
        : "PNG or JPEG";

  if (value.startsWith("data:")) {
    const parsed = parseDataUrlToBuffer(value);
    if (!parsed) {
      return { ok: false, message: `${label} must be a valid base64 image (${formatHint}).` };
    }
    const normalizedMime =
      parsed.mime === "image/jpg" ? "image/jpeg" : parsed.mime;
    if (!allowedMimes.has(normalizedMime)) {
      return { ok: false, message: `${label} supports ${formatHint} only.` };
    }
    if (parsed.buffer.byteLength > maxBytes) {
      const limitLabel = maxBytes >= 1024 * 1024 ? "1 MB" : `${Math.round(maxBytes / 1024)} KB`;
      return { ok: false, message: `${label} must be ${limitLabel} or smaller.` };
    }
    if (!matchesMagicBytes(parsed.buffer, normalizedMime)) {
      return { ok: false, message: `${label} file contents do not match its image type.` };
    }
    return {
      ok: true,
      value: `data:${normalizedMime};base64,${parsed.buffer.toString("base64")}`,
    };
  }

  if (value.length > 2048 || !isValidHttpsImageUrl(value)) {
    return {
      ok: false,
      message: `${label} URL must be a valid public https:// link.`,
    };
  }

  return { ok: true, value };
}

const MAX_FOOTER_CERTIFICATES = 20;
const ALLOWED_CERT_COUNTRIES = new Set<FooterCertificateCountry>(["ALL", "HU", "IR"]);

function sanitizeCertId(raw: unknown, fallbackIndex: number): string {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 64);
  return cleaned || `cert-${Date.now()}-${fallbackIndex}`;
}

function parseStoredFooterCertificates(raw: string): FooterCertificate[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item) => item && typeof item === "object" && typeof item.imageUrl === "string" && item.imageUrl.trim())
      .slice(0, MAX_FOOTER_CERTIFICATES)
      .map((item, idx) => {
        const cc = String(item.countryCode ?? "ALL").trim().toUpperCase() as FooterCertificateCountry;
        return {
          id: sanitizeCertId(item.id, idx),
          label: String(item.label ?? "").trim().slice(0, 120),
          imageUrl: String(item.imageUrl ?? "").trim(),
          linkUrl: String(item.linkUrl ?? "").trim(),
          countryCode: ALLOWED_CERT_COUNTRIES.has(cc) ? cc : "ALL",
          isActive: item.isActive !== false,
          sortOrder: Number.isFinite(Number(item.sortOrder)) ? Number(item.sortOrder) : idx,
        };
      })
      .sort((a, b) => a.sortOrder - b.sortOrder);
  } catch {
    return [];
  }
}

export function validateFooterCertificates(
  rawInput: unknown,
): { ok: true; value: FooterCertificate[] } | { ok: false; message: string } {
  if (!Array.isArray(rawInput)) {
    return { ok: false, message: "Footer certificates must be a list." };
  }
  if (rawInput.length > MAX_FOOTER_CERTIFICATES) {
    return { ok: false, message: `You can add up to ${MAX_FOOTER_CERTIFICATES} footer certificates.` };
  }

  const seenIds = new Set<string>();
  const out: FooterCertificate[] = [];

  for (let i = 0; i < rawInput.length; i++) {
    const item = rawInput[i] as Record<string, unknown>;
    if (!item || typeof item !== "object") {
      return { ok: false, message: `Certificate #${i + 1} is invalid.` };
    }

    const label = String(item.label ?? "").trim().slice(0, 120);
    const displayName = label || `Certificate #${i + 1}`;

    const imgCheck = validateBrandingAsset(item.imageUrl, "logo");
    if (!imgCheck.ok) {
      return { ok: false, message: `${displayName}: ${imgCheck.message}` };
    }
    if (!imgCheck.value) {
      return { ok: false, message: `${displayName} needs an image uploaded or a valid https:// URL.` };
    }

    const rawLink = String(item.linkUrl ?? "").trim();
    let linkUrl = "";
    if (rawLink) {
      if (rawLink.length > 2048 || !isValidHttpsImageUrl(rawLink)) {
        return { ok: false, message: `${displayName}: verification link must be a valid public https:// URL.` };
      }
      linkUrl = rawLink;
    }

    const rawCountry = String(item.countryCode ?? "ALL").trim().toUpperCase() as FooterCertificateCountry;
    if (!ALLOWED_CERT_COUNTRIES.has(rawCountry)) {
      return { ok: false, message: `${displayName}: country must be ALL, HU, or IR.` };
    }

    let id = sanitizeCertId(item.id, i);
    while (seenIds.has(id)) {
      id = `${id.slice(0, 56)}-${i}`;
    }
    seenIds.add(id);

    out.push({
      id,
      label,
      imageUrl: imgCheck.value,
      linkUrl,
      countryCode: rawCountry,
      isActive: item.isActive !== false,
      sortOrder: Number.isFinite(Number(item.sortOrder)) ? Number(item.sortOrder) : i,
    });
  }

  out.sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    ok: true,
    value: out.map((item, idx) => ({ ...item, sortOrder: idx })),
  };
}

export async function loadSiteBranding(): Promise<SiteBranding> {
  if (memoryCache) return { ...memoryCache };
  try {
    const rows = await storage.getPlatformSettingsByCategory(CATEGORY);
    const out: SiteBranding = { ...DEFAULT_SITE_BRANDING };
    for (const row of rows) {
      if (!row.key.startsWith(KEY_PREFIX)) continue;
      const field = row.key.slice(KEY_PREFIX.length);
      const val = row.value ?? "";
      if (field === "faviconUrl") out.faviconUrl = val;
      else if (field === "logoUrl") out.logoUrl = val;
      else if (field === "authLogoUrl") out.authLogoUrl = val;
      else if (field === "useSiteLogoForAuth") out.useSiteLogoForAuth = val !== "false";
      else if (field === "invoiceLogoUrl") out.invoiceLogoUrl = val;
      else if (field === "useSiteLogoForInvoices") out.useSiteLogoForInvoices = val !== "false";
      else if (field === "footerCertificates") out.footerCertificates = parseStoredFooterCertificates(val);
      else if (field === "updatedAt") out.updatedAt = val;
    }

    // Seed initial invoice logo from existing invoice template setting if unset
    if (!out.invoiceLogoUrl) {
      const invTpl = await loadInvoiceTemplate();
      if (invTpl.logoUrl) {
        out.invoiceLogoUrl = invTpl.logoUrl;
        out.useSiteLogoForInvoices = false;
      }
    }

    memoryCache = { ...out };
    return out;
  } catch (err) {
    console.warn("[site-branding] load failed, using defaults:", err);
    return { ...DEFAULT_SITE_BRANDING };
  }
}

export function getEffectiveAuthLogo(branding: SiteBranding): string {
  if (branding.useSiteLogoForAuth && branding.logoUrl) {
    return branding.logoUrl;
  }
  return branding.authLogoUrl || "";
}

export function getEffectiveInvoiceLogo(branding: SiteBranding): string {
  if (branding.useSiteLogoForInvoices && branding.logoUrl) {
    return branding.logoUrl;
  }
  return branding.invoiceLogoUrl || "";
}

export function toPublicSiteBranding(branding: SiteBranding): SiteBrandingPublic {
  const version = branding.updatedAt ? `?v=${encodeURIComponent(branding.updatedAt)}` : "";
  const effectiveAuthLogo = getEffectiveAuthLogo(branding);
  const effectiveInvLogo = getEffectiveInvoiceLogo(branding);
  return {
    faviconUrl: `/api/branding/favicon${version}`,
    icon48Url: `/api/branding/icon/48.png${version}`,
    icon180Url: `/api/branding/icon/180.png${version}`,
    icon192Url: `/api/branding/icon/192.png${version}`,
    icon512Url: `/api/branding/icon/512.png${version}`,
    manifestUrl: `/site.webmanifest${version}`,
    hasCustomFavicon: Boolean(branding.faviconUrl),
    logoUrl: branding.logoUrl ? `/api/branding/logo${version}` : null,
    authLogoUrl: effectiveAuthLogo ? `/api/branding/auth-logo${version}` : null,
    useSiteLogoForAuth: branding.useSiteLogoForAuth,
    invoiceLogoUrl: effectiveInvLogo ? `/api/branding/invoice-logo${version}` : null,
    useSiteLogoForInvoices: branding.useSiteLogoForInvoices,
    footerCertificates: (branding.footerCertificates || [])
      .filter((c) => c.isActive && c.imageUrl)
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((c) => ({
        id: c.id,
        label: c.label,
        imageUrl: `/api/branding/footer-certificate/${encodeURIComponent(c.id)}${version}`,
        linkUrl: c.linkUrl || null,
        countryCode: c.countryCode,
        sortOrder: c.sortOrder,
      })),
    updatedAt: branding.updatedAt,
  };
}

/**
 * Extracts an embedded PNG image from an ICO container when present, so admins
 * who uploaded a modern PNG-backed .ico still get crisp resized app icons.
 */
function extractEmbeddedPngFromIco(buf: Buffer): Buffer | null {
  if (buf.length < 22) return null;
  if (buf[0] !== 0x00 || buf[1] !== 0x00 || buf[2] !== 0x01 || buf[3] !== 0x00) return null;
  const count = buf.readUInt16LE(4);
  let best: Buffer | null = null;
  let bestSize = 0;
  for (let i = 0; i < count; i++) {
    const entryOffset = 6 + i * 16;
    if (entryOffset + 16 > buf.length) break;
    const size = buf.readUInt32LE(entryOffset + 8);
    const dataOffset = buf.readUInt32LE(entryOffset + 12);
    if (dataOffset + size > buf.length || size < 8) continue;
    const slice = buf.subarray(dataOffset, dataOffset + size);
    const isPng =
      slice[0] === 0x89 && slice[1] === 0x50 && slice[2] === 0x4e && slice[3] === 0x47;
    if (isPng && size > bestSize) {
      bestSize = size;
      best = slice;
    }
  }
  return best;
}

export function canGenerateRasterIcons(branding: SiteBranding): boolean {
  if (!branding.faviconUrl) return true; // default SVG is rasterizable
  if (!branding.faviconUrl.startsWith("data:")) return false; // external https URL
  const parsed = parseDataUrlToBuffer(branding.faviconUrl);
  if (!parsed) return false;
  if (
    parsed.mime === "image/png" ||
    parsed.mime === "image/jpeg" ||
    parsed.mime === "image/webp"
  ) {
    return true;
  }
  if (parsed.mime === "image/x-icon" || parsed.mime === "image/vnd.microsoft.icon") {
    return Boolean(extractEmbeddedPngFromIco(parsed.buffer));
  }
  return false;
}

/**
 * Generates an exact square PNG icon at the requested size from the admin's
 * uploaded favicon (or built-in default SVG if unset).
 * When `maskable` is true, fits the artwork inside a safe zone on an opaque white
 * canvas so Android adaptive icons and iOS home-screen icons never crop or turn black.
 */
export async function renderBrandingIconPng(
  branding: SiteBranding,
  size: number,
  options?: { maskable?: boolean },
): Promise<Buffer | null> {
  if (!ALLOWED_ICON_SIZES.has(size)) return null;
  const maskable = Boolean(options?.maskable);
  const cacheKey = `${branding.updatedAt || "default"}:${size}:${maskable ? "m" : "a"}`;
  const cached = iconPngCache.get(cacheKey);
  if (cached) return cached;

  let sourceBuffer: Buffer | null = null;
  if (!branding.faviconUrl) {
    sourceBuffer = Buffer.from(DEFAULT_FAVICON_SVG, "utf8");
  } else if (branding.faviconUrl.startsWith("data:")) {
    const parsed = parseDataUrlToBuffer(branding.faviconUrl);
    if (!parsed) return null;
    if (
      parsed.mime === "image/png" ||
      parsed.mime === "image/jpeg" ||
      parsed.mime === "image/webp"
    ) {
      sourceBuffer = parsed.buffer;
    } else if (parsed.mime === "image/x-icon" || parsed.mime === "image/vnd.microsoft.icon") {
      sourceBuffer = extractEmbeddedPngFromIco(parsed.buffer);
    }
  } else {
    // External https:// URL — avoid outbound fetch/SSRF from icon route
    return null;
  }

  if (!sourceBuffer) return null;

  try {
    let pngBuffer: Buffer;
    if (maskable) {
      const innerSize = Math.round(size * 0.78);
      const resized = await sharp(sourceBuffer)
        .resize(innerSize, innerSize, {
          fit: "contain",
          background: { r: 255, g: 255, b: 255, alpha: 0 },
        })
        .png()
        .toBuffer();

      pngBuffer = await sharp({
        create: {
          width: size,
          height: size,
          channels: 4,
          background: { r: 255, g: 255, b: 255, alpha: 1 },
        },
      })
        .composite([{ input: resized, gravity: "center" }])
        .png({ compressionLevel: 9 })
        .toBuffer();
    } else {
      pngBuffer = await sharp(sourceBuffer)
        .resize(size, size, {
          fit: "contain",
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png({ compressionLevel: 9 })
        .toBuffer();
    }

    if (iconPngCache.size > 40) {
      iconPngCache.clear();
    }
    iconPngCache.set(cacheKey, pngBuffer);
    return pngBuffer;
  } catch (err) {
    console.warn(`[site-branding] failed to render ${size}px icon:`, err);
    return null;
  }
}

async function upsertSetting(key: string, value: string): Promise<void> {
  const existing = await storage.getPlatformSetting(key);
  if (existing) {
    await storage.updatePlatformSetting(key, value);
  } else {
    await storage.createPlatformSetting({
      key,
      value,
      category: CATEGORY,
    } as any);
  }
}

export async function saveSiteBranding(
  patch: Partial<
    Pick<
      SiteBranding,
      | "faviconUrl"
      | "logoUrl"
      | "authLogoUrl"
      | "useSiteLogoForAuth"
      | "invoiceLogoUrl"
      | "useSiteLogoForInvoices"
      | "footerCertificates"
    >
  >,
): Promise<SiteBranding> {
  const current = await loadSiteBranding();
  const next: SiteBranding = {
    faviconUrl: patch.faviconUrl !== undefined ? patch.faviconUrl : current.faviconUrl,
    logoUrl: patch.logoUrl !== undefined ? patch.logoUrl : current.logoUrl,
    authLogoUrl: patch.authLogoUrl !== undefined ? patch.authLogoUrl : current.authLogoUrl,
    useSiteLogoForAuth:
      patch.useSiteLogoForAuth !== undefined
        ? patch.useSiteLogoForAuth
        : current.useSiteLogoForAuth,
    invoiceLogoUrl:
      patch.invoiceLogoUrl !== undefined ? patch.invoiceLogoUrl : current.invoiceLogoUrl,
    useSiteLogoForInvoices:
      patch.useSiteLogoForInvoices !== undefined
        ? patch.useSiteLogoForInvoices
        : current.useSiteLogoForInvoices,
    footerCertificates:
      patch.footerCertificates !== undefined
        ? patch.footerCertificates
        : current.footerCertificates,
    updatedAt: new Date().toISOString(),
  };

  memoryCache = { ...next };
  iconPngCache.clear();

  // Persist to platform_settings when database is reachable
  try {
    await Promise.all([
      upsertSetting(`${KEY_PREFIX}faviconUrl`, next.faviconUrl),
      upsertSetting(`${KEY_PREFIX}logoUrl`, next.logoUrl),
      upsertSetting(`${KEY_PREFIX}authLogoUrl`, next.authLogoUrl),
      upsertSetting(`${KEY_PREFIX}useSiteLogoForAuth`, next.useSiteLogoForAuth ? "true" : "false"),
      upsertSetting(`${KEY_PREFIX}invoiceLogoUrl`, next.invoiceLogoUrl),
      upsertSetting(`${KEY_PREFIX}useSiteLogoForInvoices`, next.useSiteLogoForInvoices ? "true" : "false"),
      upsertSetting(`${KEY_PREFIX}footerCertificates`, JSON.stringify(next.footerCertificates)),
      upsertSetting(`${KEY_PREFIX}updatedAt`, next.updatedAt),
    ]);
  } catch (err) {
    console.warn("[site-branding] DB save failed; kept in memory cache:", err);
  }

  // Keep invoice PDF template logo in sync automatically
  try {
    const effectiveInvoiceLogo = getEffectiveInvoiceLogo(next);
    await saveInvoiceTemplate({ logoUrl: effectiveInvoiceLogo });
  } catch (err) {
    console.warn("[site-branding] failed to sync invoice_template.logoUrl:", err);
  }

  return next;
}

// Built-in default favicon SVG served when admins haven't uploaded a custom one.
export const DEFAULT_FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#3b82f6"/>
      <stop offset="50%" stop-color="#6366f1"/>
      <stop offset="100%" stop-color="#9333ea"/>
    </linearGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#g)"/>
  <path d="M12 34h10l5-12 8 22 6-14 4 4h7" fill="none" stroke="#fff" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;
