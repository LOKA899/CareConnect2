import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";

export type FooterCertificateCountry = "ALL" | "HU" | "IR";

export interface FooterCertificatePublic {
  id: string;
  label: string;
  imageUrl: string;
  linkUrl: string | null;
  countryCode: FooterCertificateCountry;
  sortOrder: number;
}

export interface PublicSiteBranding {
  faviconUrl: string;
  icon48Url?: string;
  icon180Url?: string;
  icon192Url?: string;
  icon512Url?: string;
  manifestUrl?: string;
  hasCustomFavicon?: boolean;
  logoUrl: string | null;
  authLogoUrl: string | null;
  useSiteLogoForAuth: boolean;
  invoiceLogoUrl: string | null;
  useSiteLogoForInvoices: boolean;
  footerCertificates?: FooterCertificatePublic[];
  updatedAt: string;
}

export const BRANDING_QUERY_KEY = ["/api/branding"] as const;

export function useSiteBranding() {
  return useQuery<PublicSiteBranding>({
    queryKey: BRANDING_QUERY_KEY,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

function upsertHeadLink(rel: string, href: string, attrs?: Record<string, string>) {
  const selector = attrs?.sizes
    ? `link[rel="${rel}"][sizes="${attrs.sizes}"]`
    : `link[rel="${rel}"]`;
  let link = document.querySelector<HTMLLinkElement>(selector);
  if (!link) {
    link = document.createElement("link");
    link.rel = rel;
    document.head.appendChild(link);
  }
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (link.getAttribute(k) !== v) link.setAttribute(k, v);
    }
  }
  if (link.getAttribute("href") !== href) {
    link.setAttribute("href", href);
  }
}

/**
 * Keeps the browser tab favicon, apple-touch-icon, and web app manifest
 * synchronized with the admin-uploaded branding assets.
 */
export function SiteBrandingHeadSync() {
  const { data } = useSiteBranding();

  useEffect(() => {
    if (!data) return;
    const faviconHref = data.faviconUrl || "/api/branding/favicon";
    const icon48Href = data.icon48Url || "/api/branding/icon/48.png";
    const icon180Href = data.icon180Url || "/apple-touch-icon.png";
    const icon192Href = data.icon192Url || "/api/branding/icon/192.png";
    const manifestHref = data.manifestUrl || "/site.webmanifest";

    upsertHeadLink("icon", icon48Href, { type: "image/png", sizes: "48x48" });
    upsertHeadLink("icon", icon192Href, { type: "image/png", sizes: "192x192" });
    upsertHeadLink("shortcut icon", faviconHref);
    upsertHeadLink("apple-touch-icon", icon180Href, { sizes: "180x180" });
    upsertHeadLink("manifest", manifestHref);
  }, [data]);

  return null;
}
