import type { Express, Response } from "express";
import { z } from "zod";
import { authenticateToken, requireAdmin, type AuthRequest } from "../../middleware/auth";
import {
  DEFAULT_FAVICON_SVG,
  type FooterCertificate,
  canGenerateRasterIcons,
  getEffectiveAuthLogo,
  getEffectiveInvoiceLogo,
  isValidHttpsImageUrl,
  loadSiteBranding,
  parseDataUrlToBuffer,
  renderBrandingIconPng,
  saveSiteBranding,
  toPublicSiteBranding,
  validateBrandingAsset,
  validateFooterCertificates,
} from "../../utils/site-branding";

function sendBrandingAsset(
  res: Response,
  rawUrl: string,
  fallback: { kind: "svg"; body: string } | { kind: "not-found" },
) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "public, max-age=300");

  if (!rawUrl) {
    if (fallback.kind === "svg") {
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.status(200).send(fallback.body);
      return;
    }
    res.status(404).end();
    return;
  }

  if (rawUrl.startsWith("data:")) {
    const parsed = parseDataUrlToBuffer(rawUrl);
    if (!parsed) {
      res.status(404).end();
      return;
    }
    res.setHeader("Content-Type", parsed.mime);
    res.status(200).send(parsed.buffer);
    return;
  }

  if (isValidHttpsImageUrl(rawUrl)) {
    res.redirect(302, rawUrl);
    return;
  }

  if (fallback.kind === "svg") {
    res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
    res.status(200).send(fallback.body);
    return;
  }
  res.status(404).end();
}

export function registerAdminBrandingRoutes(app: Express): void {
  // ── Public endpoints (browser tab favicon, header/footer logo, invoice logo) ──
  app.get("/api/branding", async (_req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      res.setHeader("Cache-Control", "no-store");
      res.json(toPublicSiteBranding(branding));
    } catch (err: any) {
      res.status(500).json({ message: err?.message || "Failed to load site branding" });
    }
  });

  app.get("/api/branding/favicon", async (_req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      sendBrandingAsset(res, branding.faviconUrl, { kind: "svg", body: DEFAULT_FAVICON_SVG });
    } catch {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Content-Type", "image/svg+xml; charset=utf-8");
      res.status(200).send(DEFAULT_FAVICON_SVG);
    }
  });

  app.get("/api/branding/logo", async (_req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      sendBrandingAsset(res, branding.logoUrl, { kind: "not-found" });
    } catch {
      res.status(404).end();
    }
  });

  app.get("/api/branding/auth-logo", async (_req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      sendBrandingAsset(res, getEffectiveAuthLogo(branding), { kind: "not-found" });
    } catch {
      res.status(404).end();
    }
  });

  app.get("/api/branding/invoice-logo", async (_req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      sendBrandingAsset(res, getEffectiveInvoiceLogo(branding), { kind: "not-found" });
    } catch {
      res.status(404).end();
    }
  });

  app.get("/api/branding/footer-certificate/:id", async (req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      const targetId = String(req.params.id || "");
      const cert = (branding.footerCertificates || []).find((c) => c.id === targetId);
      if (!cert || !cert.isActive || !cert.imageUrl) {
        res.status(404).end();
        return;
      }
      sendBrandingAsset(res, cert.imageUrl, { kind: "not-found" });
    } catch {
      res.status(404).end();
    }
  });

  const sendIconPng = async (
    req: { query?: Record<string, unknown> },
    res: Response,
    size: number,
    options?: { maskable?: boolean },
  ) => {
    try {
      const branding = await loadSiteBranding();
      const maskable =
        options?.maskable === true ||
        req.query?.maskable === "1" ||
        req.query?.maskable === "true";
      const hasVersion = Boolean(req.query?.v);

      const png = await renderBrandingIconPng(branding, size, { maskable });
      res.setHeader("X-Content-Type-Options", "nosniff");
      if (png) {
        res.setHeader(
          "Cache-Control",
          hasVersion ? "public, max-age=31536000, immutable" : "no-cache, must-revalidate",
        );
        res.setHeader("Content-Type", "image/png");
        res.status(200).send(png);
        return;
      }

      // Fall back to the original uploaded favicon (e.g. external HTTPS URL or legacy ICO)
      sendBrandingAsset(res, branding.faviconUrl, { kind: "svg", body: DEFAULT_FAVICON_SVG });
    } catch {
      res.status(404).end();
    }
  };

  app.get("/api/branding/icon/:file", async (req, res: Response) => {
    const match = String(req.params.file || "").match(/^(48|96|180|192|512)\.png$/);
    if (!match) {
      res.status(404).end();
      return;
    }
    const size = Number(match[1]);
    await sendIconPng(req, res, size);
  });

  // Dynamically override legacy root icon paths so browsers, iOS home screen,
  // desktop shortcuts, and push notifications always get the admin-configured icon.
  app.get("/icon-192.png", async (req, res: Response) => {
    await sendIconPng(req, res, 192);
  });

  app.get("/icon-512.png", async (req, res: Response) => {
    await sendIconPng(req, res, 512);
  });

  app.get("/apple-touch-icon.png", async (req, res: Response) => {
    // Opaque white background prevents iOS from rendering transparent corners black
    await sendIconPng(req, res, 180, { maskable: true });
  });

  app.get("/apple-touch-icon-precomposed.png", async (req, res: Response) => {
    await sendIconPng(req, res, 180, { maskable: true });
  });

  app.get("/favicon.ico", async (req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      if (branding.faviconUrl?.startsWith("data:image/x-icon") || branding.faviconUrl?.startsWith("data:image/vnd.microsoft.icon")) {
        sendBrandingAsset(res, branding.faviconUrl, { kind: "svg", body: DEFAULT_FAVICON_SVG });
        return;
      }
      await sendIconPng(req, res, 48);
    } catch {
      res.status(404).end();
    }
  });

  app.get("/site.webmanifest", async (_req, res: Response) => {
    try {
      const branding = await loadSiteBranding();
      const pub = toPublicSiteBranding(branding);
      const versionSep = pub.icon192Url.includes("?") ? "&" : "?";

      let icons: Array<{ src: string; sizes: string; type: string; purpose?: string }>;
      if (canGenerateRasterIcons(branding)) {
        icons = [
          { src: pub.icon192Url, sizes: "192x192", type: "image/png", purpose: "any" },
          { src: pub.icon512Url, sizes: "512x512", type: "image/png", purpose: "any" },
          { src: `${pub.icon192Url}${versionSep}maskable=1`, sizes: "192x192", type: "image/png", purpose: "maskable" },
          { src: `${pub.icon512Url}${versionSep}maskable=1`, sizes: "512x512", type: "image/png", purpose: "maskable" },
        ];
      } else {
        let iconType = "image/png";
        if (branding.faviconUrl?.startsWith("data:")) {
          const parsed = parseDataUrlToBuffer(branding.faviconUrl);
          if (parsed?.mime) iconType = parsed.mime;
        } else if (/\.svg(\?|$)/i.test(branding.faviconUrl || "")) {
          iconType = "image/svg+xml";
        } else if (/\.webp(\?|$)/i.test(branding.faviconUrl || "")) {
          iconType = "image/webp";
        } else if (/\.ico(\?|$)/i.test(branding.faviconUrl || "")) {
          iconType = "image/x-icon";
        } else if (/\.jpe?g(\?|$)/i.test(branding.faviconUrl || "")) {
          iconType = "image/jpeg";
        }
        icons = [
          { src: pub.faviconUrl, sizes: "any", type: iconType, purpose: "any" },
        ];
      }

      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
      res.json({
        id: "/",
        name: "GoldenLife",
        short_name: "GoldenLife",
        start_url: "/",
        scope: "/",
        icons,
        theme_color: "#6366f1",
        background_color: "#ffffff",
        display: "standalone",
      });
    } catch {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
      res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
      res.json({
        id: "/",
        name: "GoldenLife",
        short_name: "GoldenLife",
        start_url: "/",
        scope: "/",
        icons: [
          { src: "/api/branding/icon/192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/api/branding/icon/512.png", sizes: "512x512", type: "image/png", purpose: "any" },
        ],
        theme_color: "#6366f1",
        background_color: "#ffffff",
        display: "standalone",
      });
    }
  });

  // ── Admin endpoints (protected by authenticateToken + requireAdmin) ──
  app.get(
    "/api/admin/branding",
    authenticateToken,
    requireAdmin,
    async (_req: AuthRequest, res: Response) => {
      try {
        const branding = await loadSiteBranding();
        res.json({
          ...branding,
          effectiveAuthLogoUrl: getEffectiveAuthLogo(branding),
          effectiveInvoiceLogoUrl: getEffectiveInvoiceLogo(branding),
          public: toPublicSiteBranding(branding),
        });
      } catch (err: any) {
        res.status(500).json({ message: err?.message || "Failed to load branding settings" });
      }
    },
  );

  app.put(
    "/api/admin/branding",
    authenticateToken,
    requireAdmin,
    async (req: AuthRequest, res: Response) => {
      try {
        const schema = z.object({
          faviconUrl: z.string().nullable().optional(),
          logoUrl: z.string().nullable().optional(),
          authLogoUrl: z.string().nullable().optional(),
          useSiteLogoForAuth: z.boolean().optional(),
          invoiceLogoUrl: z.string().nullable().optional(),
          useSiteLogoForInvoices: z.boolean().optional(),
          footerCertificates: z.array(z.any()).optional(),
        });
        const parsed = schema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(400).json({
            message: parsed.error.errors?.[0]?.message || "Invalid branding payload",
          });
        }

        const patch: {
          faviconUrl?: string;
          logoUrl?: string;
          authLogoUrl?: string;
          useSiteLogoForAuth?: boolean;
          invoiceLogoUrl?: string;
          useSiteLogoForInvoices?: boolean;
          footerCertificates?: FooterCertificate[];
        } = {};

        if (parsed.data.faviconUrl !== undefined) {
          const check = validateBrandingAsset(parsed.data.faviconUrl, "favicon");
          if (!check.ok) return res.status(400).json({ message: check.message });
          patch.faviconUrl = check.value;
        }

        if (parsed.data.logoUrl !== undefined) {
          const check = validateBrandingAsset(parsed.data.logoUrl, "logo");
          if (!check.ok) return res.status(400).json({ message: check.message });
          patch.logoUrl = check.value;
        }

        if (parsed.data.authLogoUrl !== undefined) {
          const check = validateBrandingAsset(parsed.data.authLogoUrl, "authLogo");
          if (!check.ok) return res.status(400).json({ message: check.message });
          patch.authLogoUrl = check.value;
        }

        if (parsed.data.useSiteLogoForAuth !== undefined) {
          patch.useSiteLogoForAuth = parsed.data.useSiteLogoForAuth;
        }

        if (parsed.data.invoiceLogoUrl !== undefined) {
          const check = validateBrandingAsset(parsed.data.invoiceLogoUrl, "invoiceLogo");
          if (!check.ok) return res.status(400).json({ message: check.message });
          patch.invoiceLogoUrl = check.value;
        }

        if (parsed.data.useSiteLogoForInvoices !== undefined) {
          patch.useSiteLogoForInvoices = parsed.data.useSiteLogoForInvoices;
        }

        if (parsed.data.footerCertificates !== undefined) {
          const check = validateFooterCertificates(parsed.data.footerCertificates);
          if (!check.ok) return res.status(400).json({ message: check.message });
          patch.footerCertificates = check.value;
        }

        const saved = await saveSiteBranding(patch);
        res.json({
          ...saved,
          effectiveAuthLogoUrl: getEffectiveAuthLogo(saved),
          effectiveInvoiceLogoUrl: getEffectiveInvoiceLogo(saved),
          public: toPublicSiteBranding(saved),
        });
      } catch (err: any) {
        res.status(500).json({ message: err?.message || "Failed to save branding settings" });
      }
    },
  );
}
