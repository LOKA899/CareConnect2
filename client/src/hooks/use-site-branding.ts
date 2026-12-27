import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";

export interface PublicSiteBranding {
  faviconUrl: string;
  logoUrl: string | null;
  authLogoUrl: string | null;
  useSiteLogoForAuth: boolean;
  invoiceLogoUrl: string | null;
  useSiteLogoForInvoices: boolean;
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

function upsertHeadLink(rel: string, href: string) {
  let link = document.querySelector<HTMLLinkElement>(`link[rel="${rel}"]`);
  if (!link) {
    link = document.createElement("link");
    link.rel = rel;
    document.head.appendChild(link);
  }
  if (link.getAttribute("href") !== href) {
    link.setAttribute("href", href);
  }
}

/**
 * Keeps the browser tab favicon and apple-touch-icon synchronized with the
 * admin-uploaded branding assets without requiring a manual page reload.
 */
export function SiteBrandingHeadSync() {
  const { data } = useSiteBranding();

  useEffect(() => {
    const href = data?.faviconUrl || "/api/branding/favicon";
    upsertHeadLink("icon", href);
    upsertHeadLink("shortcut icon", href);
    upsertHeadLink("apple-touch-icon", href);
  }, [data?.faviconUrl]);

  return null;
}
