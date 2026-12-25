import { Fragment, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/datetime";
import { localizeLegalDocTitle } from "@shared/legal-compliance";
import {
  CheckCircle2,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  ShieldCheck,
} from "lucide-react";

export interface PublicLegalDocument {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  doc_type: string;
  target_roles: string[];
  country_code?: string | null;
  public_route?: string | null;
  resolved_public_path?: string | null;
  is_required: boolean;
  requires_reacceptance: boolean;
  status: string;
  current_version_id: string | null;
  current_version: string | null;
  current_content: string | null;
  effective_date: string | null;
  published_at: string | null;
}

export interface LegalConsentModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  doc: PublicLegalDocument | null;
  isLoading?: boolean;
  fallbackTitle: string;
  fallbackText?: string;
  fallbackRoute?: string;
  isStandaloneDeclaration?: boolean;
  accepted: boolean;
  onAccept?: () => void;
}

function isSafeHref(rawUrl: string): boolean {
  const url = rawUrl.trim();
  if (url.startsWith("/") && !url.startsWith("//")) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

/**
 * Safe inline formatter supporting **bold**, *italic*, and [label](url) links.
 * Never uses dangerouslySetInnerHTML.
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const pattern = /(\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*\n]+)\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(
        <Fragment key={`${keyPrefix}-t-${idx++}`}>
          {text.slice(lastIndex, match.index)}
        </Fragment>
      );
    }

    if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const href = match[3];
      if (isSafeHref(href)) {
        tokens.push(
          <a
            key={`${keyPrefix}-a-${idx++}`}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2 hover:text-primary/80"
          >
            {label}
          </a>
        );
      } else {
        tokens.push(<Fragment key={`${keyPrefix}-l-${idx++}`}>{label}</Fragment>);
      }
    } else if (match[4] !== undefined) {
      tokens.push(
        <strong key={`${keyPrefix}-b-${idx++}`} className="font-semibold text-foreground">
          {match[4]}
        </strong>
      );
    } else if (match[5] !== undefined) {
      tokens.push(
        <em key={`${keyPrefix}-i-${idx++}`} className="italic">
          {match[5]}
        </em>
      );
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    tokens.push(
      <Fragment key={`${keyPrefix}-e-${idx++}`}>{text.slice(lastIndex)}</Fragment>
    );
  }

  return tokens;
}

/**
 * Safe block renderer supporting Markdown (#/##/### headings, bullet/numbered lists,
 * paragraphs) as well as plain-text numbered section headings (e.g. "1. Platform Role")
 * and Unicode bullet lines ("• ...") authored in Admin → Legal & Compliance.
 */
export function SafeLegalContent({ content }: { content: string }) {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();

    if (!line) {
      i++;
      continue;
    }

    // Markdown headings
    const mdHeading = line.match(/^(#{1,3})\s+(.+)$/);
    if (mdHeading) {
      const level = mdHeading[1].length;
      const text = mdHeading[2].trim();
      if (level === 1) {
        blocks.push(
          <h3 key={`b-${blockKey++}`} className="text-base font-bold text-foreground pt-2 first:pt-0">
            {renderInline(text, `h1-${blockKey}`)}
          </h3>
        );
      } else if (level === 2) {
        blocks.push(
          <h4 key={`b-${blockKey++}`} className="text-sm font-semibold text-foreground pt-2 first:pt-0">
            {renderInline(text, `h2-${blockKey}`)}
          </h4>
        );
      } else {
        blocks.push(
          <h5 key={`b-${blockKey++}`} className="text-sm font-medium text-foreground pt-1.5 first:pt-0">
            {renderInline(text, `h3-${blockKey}`)}
          </h5>
        );
      }
      i++;
      continue;
    }

    // Bullet lists (- , * , • )
    if (/^([-*•])\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^([-*•])\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^([-*•])\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`b-${blockKey++}`} className="list-disc ps-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item, `ul-${blockKey}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    // Plain numbered section headings like "1. Platform Role & Medical Disclaimer"
    if (/^\d+\.\s+[A-Z\p{L}]/u.test(line) && line.length <= 120 && !/[.!?]$/.test(line)) {
      blocks.push(
        <h4 key={`b-${blockKey++}`} className="text-sm font-semibold text-foreground pt-2 first:pt-0">
          {renderInline(line, `sec-${blockKey}`)}
        </h4>
      );
      i++;
      continue;
    }

    // Ordered list items when multiple consecutive numbered lines end as sentences
    if (/^\d+\.\s+/.test(line)) {
      const startIndex = i;
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      if (items.length === 1) {
        blocks.push(
          <p key={`b-${blockKey++}`} className="text-sm text-muted-foreground leading-relaxed">
            {renderInline(lines[startIndex].trim(), `op-${blockKey}`)}
          </p>
        );
      } else {
        blocks.push(
          <ol key={`b-${blockKey++}`} className="list-decimal ps-5 space-y-1.5 text-sm text-muted-foreground leading-relaxed">
            {items.map((item, idx) => (
              <li key={idx}>{renderInline(item, `ol-${blockKey}-${idx}`)}</li>
            ))}
          </ol>
        );
      }
      continue;
    }

    // Regular paragraph (merge consecutive non-blank, non-structural lines)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length) {
      const next = lines[i].trim();
      if (
        !next ||
        /^(#{1,3})\s+/.test(next) ||
        /^([-*•])\s+/.test(next) ||
        /^\d+\.\s+/.test(next)
      ) {
        break;
      }
      paraLines.push(next);
      i++;
    }
    blocks.push(
      <p key={`b-${blockKey++}`} className="text-sm text-muted-foreground leading-relaxed">
        {renderInline(paraLines.join(" "), `p-${blockKey}`)}
      </p>
    );
  }

  return <div className="space-y-3">{blocks}</div>;
}

export function LegalConsentModal({
  open,
  onOpenChange,
  doc,
  isLoading = false,
  fallbackTitle,
  fallbackText,
  fallbackRoute,
  isStandaloneDeclaration = false,
  accepted,
  onAccept,
}: LegalConsentModalProps) {
  const { t, i18n } = useTranslation();
  const isRtl = i18n.dir() === "rtl";

  const hasPublishedContent = Boolean(doc?.current_content && doc.current_content.trim().length > 0);
  const title = (doc ? localizeLegalDocTitle(doc, i18n.resolvedLanguage || i18n.language) : "") || fallbackTitle;
  const formattedEffectiveDate = doc?.effective_date
    ? formatDate(doc.effective_date)
    : doc?.published_at
      ? formatDate(doc.published_at)
      : null;

  const isPlaceholderDesc =
    doc?.description?.toLowerCase().includes("placeholder — legal content");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        dir={isRtl ? "rtl" : "ltr"}
        className="max-w-2xl max-h-[85vh] flex flex-col gap-0 p-0 overflow-hidden"
        data-testid="legal-consent-modal"
      >
        <DialogHeader className="px-6 pt-6 pb-4 border-b bg-muted/20 text-start">
          <div className="flex items-start justify-between gap-3 pe-6">
            <div className="flex items-start gap-3 min-w-0">
              <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <FileText className="h-4.5 w-4.5" />
              </div>
              <div className="min-w-0">
                <DialogTitle className="text-lg font-semibold leading-snug">
                  {title}
                </DialogTitle>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  {doc?.current_version && (
                    <Badge variant="secondary" className="text-[11px] font-medium">
                      {t("legal_modal.version_label", { version: doc.current_version })}
                    </Badge>
                  )}
                  {formattedEffectiveDate && (
                    <span className="text-xs text-muted-foreground">
                      {t("legal_modal.effective_date", { date: formattedEffectiveDate })}
                    </span>
                  )}
                  {doc?.country_code && (
                    <Badge variant="outline" className="text-[11px]">
                      {doc.country_code}
                    </Badge>
                  )}
                  {accepted && (
                    <Badge
                      variant="outline"
                      className="text-[11px] border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                    >
                      <CheckCircle2 className="h-3 w-3 me-1" />
                      {t("legal_modal.accepted_badge")}
                    </Badge>
                  )}
                </div>
              </div>
            </div>
          </div>
          {doc?.description && !isPlaceholderDesc ? (
            <DialogDescription className="pt-2 text-xs text-muted-foreground text-start">
              {doc.description}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">{title}</DialogDescription>
          )}
        </DialogHeader>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
          {isLoading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-12 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin text-primary" />
              <span className="text-sm">{t("legal_modal.loading_document")}</span>
            </div>
          ) : hasPublishedContent ? (
            <SafeLegalContent content={doc!.current_content!} />
          ) : (
            <div className="space-y-4">
              {!isStandaloneDeclaration && (
                <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300">
                  <Info className="h-4 w-4 shrink-0 mt-0.5" />
                  <p className="leading-relaxed">
                    {t("legal_modal.not_published_notice")}
                  </p>
                </div>
              )}
              {isStandaloneDeclaration && (
                <div className="flex items-start gap-2.5 rounded-lg border bg-muted/40 p-3.5 text-xs text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5 text-primary" />
                  <p className="leading-relaxed">
                    {t("legal_modal.standalone_declaration_note")}
                  </p>
                </div>
              )}
              {fallbackText && (
                <div className="rounded-lg border bg-card p-4">
                  <p className="text-sm text-foreground leading-relaxed whitespace-pre-line">
                    {fallbackText}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="px-6 py-4 border-t bg-muted/20 flex flex-row flex-wrap items-center justify-between gap-2 sm:justify-between">
          <div className="flex items-center gap-2">
            {fallbackRoute && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                asChild
                className="text-xs"
                data-testid="legal-modal-open-full-page"
              >
                <a href={fallbackRoute} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-3.5 w-3.5 me-1.5" />
                  {t("legal_modal.open_full_page")}
                </a>
              </Button>
            )}
          </div>
          <div className="flex items-center gap-2 ms-auto">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onOpenChange(false)}
              data-testid="legal-modal-close"
            >
              {t("legal_modal.close")}
            </Button>
            {onAccept && (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  onAccept();
                  onOpenChange(false);
                }}
                data-testid="legal-modal-accept"
              >
                <CheckCircle2 className="h-3.5 w-3.5 me-1.5" />
                {t("legal_modal.accept_and_close")}
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
