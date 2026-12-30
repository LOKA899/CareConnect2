import { t, type Lang } from "../i18n";

export interface DetailRow { label: string; value: string; labelKey?: string }

export function renderEvent(opts: {
  lang: Lang;
  headingKey: string;
  heading?: string;
  introKey?: string;
  intro?: string;
  variables?: Record<string, unknown>;
  details?: DetailRow[];
  cta?: { label: string; url?: string };
  notes?: string[];
  rtl?: boolean;
}): string {
  const isRtl = opts.rtl ?? opts.lang === "fa";
  const dir = isRtl ? "rtl" : "ltr";
  const align = isRtl ? "right" : "left";
  const fontStack = isRtl
    ? `Tahoma, Vazirmatn, "Segoe UI", Arial, sans-serif`
    : `-apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif`;
  const heading = opts.heading ?? t(opts.headingKey, opts.lang, opts.variables);
  const intro = opts.intro ?? (opts.introKey ? t(opts.introKey, opts.lang, opts.variables) : "");
  const cardStyles = `background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;border:1px solid #e2e8f0;direction:${dir};text-align:${align};`;
  const footerStyles = `color:#64748b;font-size:12px;margin-top:24px;line-height:1.7;direction:${dir};text-align:${align};`;
  const details = (opts.details || [])
    .map(
      (d) =>
        `<p dir="${dir}" style="margin:6px 0;direction:${dir};text-align:${align};font-family:${fontStack};line-height:1.7;"><strong>${escapeHtml(d.label)}:</strong> <bdi style="unicode-bidi:embed;">${escapeHtml(d.value)}</bdi></p>`,
    )
    .join("");
  const safeCtaUrl = opts.cta?.url ? sanitizeEmailCtaUrl(opts.cta.url) : null;
  const cta = opts.cta
    ? safeCtaUrl
      ? `<p dir="${dir}" style="margin:20px 0;direction:${dir};text-align:${align};"><a href="${escapeHtml(safeCtaUrl)}" style="display:inline-block;background:#0f766e;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-family:${fontStack};">${escapeHtml(opts.cta.label)}</a></p>`
      : `<p dir="${dir}" style="margin:20px 0;direction:${dir};text-align:${align};font-family:${fontStack};line-height:1.7;">${escapeHtml(opts.cta.label)}</p>`
    : "";
  const notes = (opts.notes || [])
    .map(
      (note) =>
        `<p dir="${dir}" style="margin:12px 0;direction:${dir};text-align:${align};font-family:${fontStack};line-height:1.7;">${escapeHtml(note)}</p>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${opts.lang}" dir="${dir}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body dir="${dir}" style="margin:0;padding:0;background:#ffffff;color:#0f172a;font-family:${fontStack};direction:${dir};text-align:${align};">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" dir="${dir}" align="${align}" style="width:100%;border-collapse:collapse;direction:${dir};text-align:${align};background:#ffffff;">
    <tr>
      <td dir="${dir}" align="center" style="padding:24px 16px;direction:${dir};">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" dir="${dir}" align="${align}" style="max-width:600px;width:100%;border-collapse:collapse;direction:${dir};text-align:${align};">
          <tr>
            <td dir="${dir}" align="${align}" style="direction:${dir};text-align:${align};font-family:${fontStack};color:#0f172a;">
              <h2 dir="${dir}" style="margin:0 0 12px 0;direction:${dir};text-align:${align};font-family:${fontStack};line-height:1.5;">${escapeHtml(heading)}</h2>
              ${intro ? `<p dir="${dir}" style="margin:0 0 14px 0;direction:${dir};text-align:${align};font-family:${fontStack};line-height:1.7;">${escapeHtml(intro)}</p>` : ""}
              ${details ? `<div dir="${dir}" style="${cardStyles}">${details}</div>` : ""}
              ${cta}
              ${notes}
              <div dir="${dir}" style="${footerStyles}">
                ${escapeHtml(t("footer.signature", opts.lang))}<br>
                <em>${escapeHtml(t("footer.automated", opts.lang))}</em>
              </div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeEmailCtaUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
