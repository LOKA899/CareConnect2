import { useState, useEffect } from "react";
import { Check, ChevronDown, ChevronRight, AlertCircle, Loader2 } from "lucide-react";

export interface AgentTraceStep {
  id: string;
  tool: string;
  label: string;
  detail?: string;
  status: "running" | "done" | "error";
  summary?: string;
  durationMs?: number;
}

export interface AgentRunMeta {
  provider: string;
  model: string;
  stepsCount: number;
  durationMs: number;
}

function formatMs(ms?: number): string {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

/**
 * Live autonomous multi-step execution trace.
 * Expands automatically while tasks run and folds into a quiet summary line once completed.
 */
export function AgentExecutionTrace({
  steps,
  streaming,
  meta,
}: {
  steps: AgentTraceStep[];
  streaming?: boolean;
  meta?: AgentRunMeta;
}) {
  const [expanded, setExpanded] = useState<boolean>(Boolean(streaming));

  useEffect(() => {
    if (streaming) {
      setExpanded(true);
    } else if (steps.length > 0) {
      setExpanded(false);
    }
  }, [streaming, steps.length]);

  if (steps.length === 0) return null;

  const runningCount = steps.filter((s) => s.status === "running").length;
  const errorCount = steps.filter((s) => s.status === "error").length;
  const totalMs = meta?.durationMs || steps.reduce((acc, s) => acc + (s.durationMs || 0), 0);

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 text-xs overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-start hover:bg-slate-100/70 dark:hover:bg-slate-800/60 transition-colors"
      >
        <div className="flex items-center gap-2 min-w-0">
          {streaming && runningCount > 0 ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-teal-600 dark:text-teal-400 shrink-0" />
          ) : errorCount > 0 ? (
            <AlertCircle className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : (
            <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          )}
          <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
            {streaming
              ? runningCount > 0
                ? `Executing ${runningCount} task${runningCount === 1 ? "" : "s"}…`
                : "Synthesizing response…"
              : `Completed ${steps.length} task${steps.length === 1 ? "" : "s"}`}
          </span>
          {!streaming && totalMs > 0 && (
            <>
              <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">·</span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                {formatMs(totalMs)}
              </span>
            </>
          )}
        </div>
        {expanded ? (
          <ChevronDown className="h-3.5 w-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="h-3.5 w-3.5 text-slate-400 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-slate-200/80 dark:border-slate-800 divide-y divide-slate-200/50 dark:divide-slate-800/70">
          {steps.map((step) => (
            <div
              key={step.id}
              className="flex items-center justify-between gap-3 px-3 py-1.5 text-[11.5px]"
            >
              <div className="flex items-center gap-2 min-w-0">
                {step.status === "running" ? (
                  <Loader2 className="h-3 w-3 animate-spin text-teal-600 dark:text-teal-400 shrink-0" />
                ) : step.status === "error" ? (
                  <AlertCircle className="h-3 w-3 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <Check className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                )}
                <span className="text-slate-700 dark:text-slate-300 truncate">
                  {step.label}
                  {step.detail && (
                    <span className="text-slate-400 dark:text-slate-500"> · {step.detail}</span>
                  )}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-[11px] text-slate-500 dark:text-slate-400">
                {step.summary && (
                  <span className={step.status === "error" ? "text-amber-700 dark:text-amber-400 max-w-[140px] truncate" : "max-w-[150px] truncate"}>
                    {step.summary}
                  </span>
                )}
                {step.durationMs != null && step.status !== "running" && (
                  <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500">
                    {formatMs(step.durationMs)}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
