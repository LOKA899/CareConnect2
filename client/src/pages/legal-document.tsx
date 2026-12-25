import { useRoute } from "wouter";
import { LegalDocumentPage } from "@/components/legal/LegalDocumentPage";

export default function LegalDocumentRoute() {
  const [, params] = useRoute("/legal/:slug");
  const slug = (params?.slug || "").trim();
  const formattedTitle = slug
    ? slug
        .split(/[_-]+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")
    : "Legal Document";

  return (
    <LegalDocumentPage
      slug={slug}
      fallbackTitle={formattedTitle}
      breadcrumbLabel={formattedTitle}
    />
  );
}
