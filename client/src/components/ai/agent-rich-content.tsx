import React from "react";

/**
 * Safe, zero-dependency React JSX renderer for structured agent responses.
 * Supports headings, bold/italic, inline code, bullet/ordered lists,
 * horizontal rules, and responsive GFM tables with tabular numerals.
 * Never uses dangerouslySetInnerHTML.
 */

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${i++}`} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${i++}`}
          className="px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 font-mono text-[0.85em] text-slate-800 dark:text-slate-200 tabular-nums"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`${keyPrefix}-i-${i++}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("-")) return false;
  return /^\|?[\s:\-|]+\|?$/.test(trimmed) && trimmed.replace(/[|\s:-]/g, "").length === 0;
}

function parseTableRow(line: string): string[] {
  let clean = line.trim();
  if (clean.startsWith("|")) clean = clean.slice(1);
  if (clean.endsWith("|")) clean = clean.slice(0, -1);
  return clean.split("|").map((cell) => cell.trim());
}

export function AgentRichContent({ text, isRtl }: { text: string; isRtl?: boolean }) {
  if (!text) return null;

  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let idx = 0;

  while (idx < lines.length) {
    const raw = lines[idx];
    const line = raw.trim();

    if (!line) {
      idx += 1;
      continue;
    }

    // Horizontal rule
    if (/^[-*_]{3,}$/.test(line)) {
      blocks.push(<hr key={`hr-${idx}`} className="my-2.5 border-border/70" />);
      idx += 1;
      continue;
    }

    // Markdown table: header + separator + rows
    if (
      line.includes("|") &&
      idx + 1 < lines.length &&
      lines[idx + 1].trim().includes("|") &&
      isTableSeparator(lines[idx + 1])
    ) {
      const headers = parseTableRow(line);
      idx += 2;
      const rows: string[][] = [];
      while (idx < lines.length && lines[idx].trim().includes("|") && lines[idx].trim() !== "") {
        rows.push(parseTableRow(lines[idx]));
        idx += 1;
      }
      blocks.push(
        <div
          key={`tbl-${idx}`}
          className="my-2 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950"
        >
          <table className={`w-full border-collapse text-xs ${isRtl ? "text-right" : "text-left"}`}>
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70">
                {headers.map((h, hi) => (
                  <th
                    key={hi}
                    className="px-2.5 py-1.5 font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap"
                  >
                    {renderInline(h, `th-${idx}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {rows.map((row, ri) => (
                <tr key={ri} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40 transition-colors">
                  {headers.map((_, ci) => {
                    const cell = row[ci] ?? "";
                    const isNumeric = /^[\s$€£؋﷼\d.,+/\-:%]+$/.test(cell) && /\d/.test(cell);
                    return (
                      <td
                        key={ci}
                        className={`px-2.5 py-1.5 text-slate-700 dark:text-slate-300 align-top ${
                          isNumeric ? "font-mono tabular-nums whitespace-nowrap" : ""
                        }`}
                      >
                        {renderInline(cell, `td-${idx}-${ri}-${ci}`)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2];
      const cls =
        level <= 2
          ? "text-sm font-semibold text-foreground mt-2.5 mb-1 tracking-tight"
          : "text-[13px] font-semibold text-foreground mt-2 mb-0.5";
      blocks.push(
        <div key={`h-${idx}`} className={cls}>
          {renderInline(content, `h-${idx}`)}
        </div>,
      );
      idx += 1;
      continue;
    }

    // Unordered list
    if (/^[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (idx < lines.length && /^[-*•]\s+/.test(lines[idx].trim())) {
        items.push(lines[idx].trim().replace(/^[-*•]\s+/, ""));
        idx += 1;
      }
      blocks.push(
        <ul key={`ul-${idx}`} className={`my-1.5 space-y-1 text-[13.5px] leading-relaxed ${isRtl ? "pr-4" : "pl-4"} list-disc marker:text-slate-400`}>
          {items.map((item, ii) => (
            <li key={ii}>{renderInline(item, `ul-${idx}-${ii}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (idx < lines.length && /^\d+\.\s+/.test(lines[idx].trim())) {
        items.push(lines[idx].trim().replace(/^\d+\.\s+/, ""));
        idx += 1;
      }
      blocks.push(
        <ol key={`ol-${idx}`} className={`my-1.5 space-y-1 text-[13.5px] leading-relaxed ${isRtl ? "pr-4" : "pl-4"} list-decimal marker:text-slate-400 marker:font-mono`}>
          {items.map((item, ii) => (
            <li key={ii}>{renderInline(item, `ol-${idx}-${ii}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (combine contiguous non-special lines)
    const paraLines: string[] = [line];
    idx += 1;
    while (
      idx < lines.length &&
      lines[idx].trim() !== "" &&
      !/^[-*•]\s+/.test(lines[idx].trim()) &&
      !/^\d+\.\s+/.test(lines[idx].trim()) &&
      !/^#{1,4}\s+/.test(lines[idx].trim()) &&
      !/^[-*_]{3,}$/.test(lines[idx].trim()) &&
      !(lines[idx].trim().includes("|") && idx + 1 < lines.length && isTableSeparator(lines[idx + 1]))
    ) {
      paraLines.push(lines[idx].trim());
      idx += 1;
    }
    blocks.push(
      <p key={`p-${idx}`} className="text-[13.5px] leading-[1.6] text-foreground/95">
        {renderInline(paraLines.join(" "), `p-${idx}`)}
      </p>,
    );
  }

  return <div className="space-y-1.5 min-w-0">{blocks}</div>;
}
