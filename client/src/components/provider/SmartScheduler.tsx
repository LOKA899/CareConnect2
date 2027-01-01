/**
 * SmartScheduler — unified provider scheduling experience.
 *
 * Tabs:
 *   Schedule  — modality selector, quick templates, bulk apply, per-day weekly grid
 *   Time Off  — date-range blocks with reason categories + single-day exceptions
 *   Settings  — slot duration / buffers / max-per-day / cancellation policy / workload
 *   Insights  — weekly utilisation stats and day breakdown
 */

import { useState, useEffect, useCallback, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { formatDate, localYmd } from "@/lib/datetime";
import { getIranianWeekStart, isIranianLocale } from "@/lib/iranian-calendar";
import { queryClient, apiRequest } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Calendar, Clock, Settings, TrendingUp, Wand2, Plus, Trash2, Save,
  Briefcase, Sun, Moon, Coffee, Stethoscope, Home, Video, Globe,
  ChevronDown, ChevronUp, AlertCircle, Loader2, BarChart3, Zap,
} from "lucide-react";
import {
  AvailabilityExceptionsCard,
  CancellationPolicyCard,
  WorkloadControlsCard,
} from "@/components/provider/dashboard/ProviderAvailabilityComponents";

// ── Types ──────────────────────────────────────────────────────────────────────

interface TimeWindow {
  start: string;
  end: string;
  slotDurationMins: number;
  bufferBeforeMins: number;
  bufferAfterMins: number;
}

interface DayConfig {
  enabled: boolean;
  windows: TimeWindow[];
}

type WeekMatrix = Record<number, DayConfig>;
type Modality = "none" | "clinic" | "home_visit" | "video";

const EMPTY_TEMPLATES: any[] = [];

// ── Constants ──────────────────────────────────────────────────────────────────

const DOW_SHORT  = ["sun_short","mon_short","tue_short","wed_short","thu_short","fri_short","sat_short"] as const;
const DOW_FALLBACK = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"] as const;
const DOW_BY_KEY: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const ORDERED_DAYS = [1,2,3,4,5,6,0]; // Mon–Sun display order
const IRANIAN_ORDERED_DAYS = [6,0,1,2,3,4,5]; // Sat–Fri display order

const QUICK_TEMPLATES = [
  { id:"mf9to5",  labelKey:"scheduler_template_mf9to5", descKey:"scheduler_template_mf9to5_desc", icon:Briefcase, days:[1,2,3,4,5], start:"09:00", end:"17:00",
    cls:"bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100 dark:bg-blue-950 dark:border-blue-800 dark:text-blue-300" },
  { id:"ms9to5",  labelKey:"scheduler_template_ms9to5", descKey:"scheduler_template_ms9to5_desc", icon:Calendar,  days:[1,2,3,4,5,6], start:"09:00", end:"17:00",
    cls:"bg-violet-50 border-violet-200 text-violet-700 hover:bg-violet-100 dark:bg-violet-950 dark:border-violet-800 dark:text-violet-300" },
  { id:"mf8to4",  labelKey:"scheduler_template_mf8to4", descKey:"scheduler_template_mf8to4_desc", icon:Coffee,    days:[1,2,3,4,5], start:"08:00", end:"16:00",
    cls:"bg-amber-50 border-amber-200 text-amber-700 hover:bg-amber-100 dark:bg-amber-950 dark:border-amber-800 dark:text-amber-300" },
  { id:"weekends",labelKey:"scheduler_template_weekends", descKey:"scheduler_template_weekends_desc", icon:Sun,       days:[0,6], start:"09:00", end:"17:00",
    cls:"bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950 dark:border-emerald-800 dark:text-emerald-300" },
  { id:"evenings",labelKey:"scheduler_template_evenings", descKey:"scheduler_template_evenings_desc", icon:Moon,      days:[1,2,3,4,5], start:"17:00", end:"21:00",
    cls:"bg-indigo-50 border-indigo-200 text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950 dark:border-indigo-800 dark:text-indigo-300" },
] as const;

const MODALITY_OPTS: Array<{ value: Modality; labelKey: string; icon: React.ElementType }> = [
  { value:"none",       labelKey:"scheduler_modality_all",    icon:Globe },
  { value:"clinic",     labelKey:"scheduler_modality_clinic", icon:Stethoscope },
  { value:"home_visit", labelKey:"scheduler_modality_home",   icon:Home },
  { value:"video",      labelKey:"scheduler_modality_video",  icon:Video },
];

const TIME_OFF_REASONS: Array<{ value: string; labelKey: string }> = [
  { value:"vacation",       labelKey:"scheduler_reason_vacation" },
  { value:"training",       labelKey:"scheduler_reason_training" },
  { value:"conference",     labelKey:"scheduler_reason_conference" },
  { value:"public_holiday", labelKey:"scheduler_reason_public_holiday" },
  { value:"sick_leave",     labelKey:"scheduler_reason_sick_leave" },
  { value:"emergency",      labelKey:"scheduler_reason_emergency" },
  { value:"personal",       labelKey:"scheduler_reason_personal" },
  { value:"other",          labelKey:"scheduler_reason_other" },
];

const DURATION_OPTS = [
  { value:15, labelKey:"scheduler_duration_15" },
  { value:20, labelKey:"scheduler_duration_20" },
  { value:30, labelKey:"scheduler_duration_30" },
  { value:45, labelKey:"scheduler_duration_45" },
  { value:60, labelKey:"scheduler_duration_60" },
];

const BUFFER_OPTS = [
  { value:0,  labelKey:"scheduler_buffer_none" },
  { value:5,  labelKey:"scheduler_buffer_5" },
  { value:10, labelKey:"scheduler_buffer_10" },
  { value:15, labelKey:"scheduler_buffer_15" },
];

// ── Helpers ────────────────────────────────────────────────────────────────────

function toMinutes(hhmm: string): number {
  const [h, m] = (hhmm || "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function minsToTime(mins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function makeDefaultWindow(dur = 30, before = 0, after = 5): TimeWindow {
  return { start:"09:00", end:"17:00", slotDurationMins:dur, bufferBeforeMins:before, bufferAfterMins:after };
}

function calcSlotCount(start: string, end: string, dur: number, bufBefore: number, bufAfter: number): number {
  const startM = toMinutes(start);
  const endM = toMinutes(end);
  const d = Math.max(1, dur);
  const bBefore = Math.max(0, bufBefore);
  const bAfter = Math.max(0, bufAfter);
  const step = Math.max(1, d + bAfter);
  if (endM <= startM || d <= 0) return 0;
  const firstStart = startM + bBefore;
  const latestEnd = endM - bAfter;
  let count = 0;
  for (let t = firstStart; t + d <= latestEnd; t += step) count++;
  return count;
}

function carveBreakFromWindows(
  windows: TimeWindow[],
  breakStart: string,
  breakEnd: string,
  tr?: (key: string, fallback: string) => string,
): { windows: TimeWindow[]; changed: boolean; error?: string } {
  const tx = tr ?? ((_k: string, f: string) => f);
  const bS = toMinutes(breakStart);
  const bE = toMinutes(breakEnd);
  if (!Number.isFinite(bS) || !Number.isFinite(bE) || bE <= bS) {
    return { windows, changed: false, error: tx("provider_dashboard.scheduler_break_end_after_start", "Break end time must be after start time.") };
  }
  const result: TimeWindow[] = [];
  let affected = false;
  for (const w of windows) {
    const wS = toMinutes(w.start);
    const wE = toMinutes(w.end);
    if (wE <= wS) {
      result.push(w);
      continue;
    }
    if (bE <= wS || bS >= wE) {
      result.push(w);
    } else if (bS > wS && bE < wE) {
      affected = true;
      result.push({ ...w, end: breakStart });
      result.push({ ...w, start: breakEnd });
    } else if (bS > wS && bE >= wE) {
      affected = true;
      result.push({ ...w, end: breakStart });
    } else if (bS <= wS && bE < wE) {
      affected = true;
      result.push({ ...w, start: breakEnd });
    } else {
      affected = true;
    }
  }
  if (result.length === 0) {
    return {
      windows,
      changed: false,
      error: tx("provider_dashboard.scheduler_break_covers_all", "Break covers all working hours on this day. Toggle the day off instead."),
    };
  }
  if (!affected) {
    return {
      windows,
      changed: false,
      error: tx("provider_dashboard.scheduler_break_outside", "Break time is outside this day's working windows."),
    };
  }
  result.sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
  return { windows: result, changed: true };
}

function suggestDefaultBreak(windows: TimeWindow[]): { start: string; end: string } {
  const sorted = [...windows]
    .filter(w => toMinutes(w.end) > toMinutes(w.start))
    .sort((a, b) => (toMinutes(b.end) - toMinutes(b.start)) - (toMinutes(a.end) - toMinutes(a.start)));
  const widest = sorted[0];
  if (!widest) return { start: "12:00", end: "13:00" };
  const wS = toMinutes(widest.start);
  const wE = toMinutes(widest.end);
  const span = wE - wS;
  if (wS <= 11 * 60 + 30 && wE >= 13 * 60 + 30) {
    return { start: "12:00", end: "13:00" };
  }
  if (span >= 120) {
    const mid = Math.round((wS + wE) / 2 / 15) * 15;
    const bS = Math.max(wS + 30, Math.min(mid - 30, wE - 60));
    return { start: minsToTime(bS), end: minsToTime(Math.min(wE - 15, bS + 60)) };
  }
  if (span >= 45) {
    const mid = Math.round((wS + wE) / 2 / 15) * 15;
    const bS = Math.max(wS + 15, Math.min(mid - 15, wE - 30));
    return { start: minsToTime(bS), end: minsToTime(Math.min(wE - 15, bS + 30)) };
  }
  return { start: widest.start, end: widest.end };
}

function validateDayWindows(
  windows: TimeWindow[],
  tr?: (key: string, fallback: string) => string,
): {
  invalidIdx: Set<number>;
  overlapIdx: Set<number>;
  hasError: boolean;
  errorMsg: string | null;
} {
  const tx = tr ?? ((_k: string, f: string) => f);
  const invalidIdx = new Set<number>();
  const overlapIdx = new Set<number>();
  for (let i = 0; i < windows.length; i++) {
    const s = toMinutes(windows[i].start);
    const e = toMinutes(windows[i].end);
    if (e <= s) invalidIdx.add(i);
    for (let j = i + 1; j < windows.length; j++) {
      const s2 = toMinutes(windows[j].start);
      const e2 = toMinutes(windows[j].end);
      if (e > s && e2 > s2 && s < e2 && s2 < e) {
        overlapIdx.add(i);
        overlapIdx.add(j);
      }
    }
  }
  let errorMsg: string | null = null;
  if (invalidIdx.size > 0) {
    errorMsg = tx("provider_dashboard.scheduler_end_after_start", "End time must be after start time.");
  } else if (overlapIdx.size > 0) {
    errorMsg = tx("provider_dashboard.scheduler_windows_overlap", "Windows overlap — use '+ Add break' or adjust times so working blocks don't overlap.");
  }
  return {
    invalidIdx,
    overlapIdx,
    hasError: invalidIdx.size > 0 || overlapIdx.size > 0,
    errorMsg,
  };
}

function rawToMatrix(rows: any[], dur = 30, before = 0, after = 5): WeekMatrix {
  const m: WeekMatrix = {};
  for (let d = 0; d < 7; d++) {
    const dayRows = rows
      .filter(r => (r.day_of_week ?? r.dayOfWeek) === d)
      .sort((a, b) => toMinutes(a.start_time ?? a.startTime) - toMinutes(b.start_time ?? b.startTime));
    m[d] = {
      enabled: dayRows.length > 0,
      windows: dayRows.length > 0
        ? dayRows.map((r: any) => ({
            start: r.start_time ?? r.startTime,
            end:   r.end_time   ?? r.endTime,
            slotDurationMins: r.slot_duration_mins ?? r.slotDurationMins ?? dur,
            bufferBeforeMins: r.buffer_before_mins ?? r.bufferBeforeMins ?? before,
            bufferAfterMins:  r.buffer_after_mins  ?? r.bufferAfterMins  ?? after,
          }))
        : [makeDefaultWindow(dur, before, after)],
    };
  }
  return m;
}

function calcWeeklyHours(matrix: WeekMatrix): number {
  let mins = 0;
  for (let d = 0; d < 7; d++) {
    const day = matrix[d];
    if (!day?.enabled) continue;
    for (const w of day.windows) {
      const [sh, sm] = w.start.split(":").map(Number);
      const [eh, em] = w.end.split(":").map(Number);
      mins += Math.max(0, eh * 60 + em - sh * 60 - sm);
    }
  }
  return Math.round(mins / 6) / 10;
}

function formatHm(totalMins: number) {
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

// ── Time-off Manager ───────────────────────────────────────────────────────────

function TimeOffManagerPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate]     = useState("");
  const [reason, setReason]       = useState("vacation");

  const { data: blocks = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/provider/time-off"],
  });

  const addMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/provider/time-off", {
        startDate, endDate, reason,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("provider_dashboard.scheduler_timeoff_added", "Time off added") });
      setStartDate("");
      setEndDate("");
      queryClient.invalidateQueries({ queryKey: ["/api/provider/time-off"] });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  const delMut = useMutation({
    mutationFn: async (id: string) => {
      await apiRequest("DELETE", `/api/provider/time-off/${id}`);
    },
    onSuccess: () => {
      toast({ title: t("provider_dashboard.scheduler_timeoff_removed", "Time off removed") });
      queryClient.invalidateQueries({ queryKey: ["/api/provider/time-off"] });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  const canAdd = startDate && endDate && endDate >= startDate;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm flex items-center gap-2">
          <Clock className="h-4 w-4 text-primary" /> {t("provider_dashboard.scheduler_add_timeoff", "Add Time Off / Block")}
        </CardTitle>
        <CardDescription className="text-xs">
          {t("provider_dashboard.scheduler_timeoff_desc", "Block out a date range. Members won't be able to book during blocked periods.")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Add form */}
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-3 sm:items-end">
          <div>
            <Label className="text-xs">{t("provider_dashboard.from", "From")}</Label>
            <Input type="date" value={startDate} onChange={e => setStartDate(e.target.value)}
              className="h-10 sm:h-8 text-sm w-full sm:w-36" data-testid="input-timeoff-start" />
          </div>
          <div>
            <Label className="text-xs">{t("provider_dashboard.to", "To")}</Label>
            <Input type="date" value={endDate} onChange={e => setEndDate(e.target.value)}
              min={startDate} className="h-10 sm:h-8 text-sm w-full sm:w-36" data-testid="input-timeoff-end" />
          </div>
          <div className="sm:min-w-[160px]">
            <Label className="text-xs">{t("provider_dashboard.scheduler_category", "Category")}</Label>
            <Select value={reason} onValueChange={setReason}>
              <SelectTrigger className="h-10 sm:h-8 text-sm" data-testid="select-timeoff-reason">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIME_OFF_REASONS.map(r => (
                  <SelectItem key={r.value} value={r.value}>{t(`provider_dashboard.${r.labelKey}`, r.value)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button size="sm" className="w-full sm:w-auto min-h-[40px] sm:min-h-0" onClick={() => addMut.mutate()} disabled={!canAdd || addMut.isPending}
            data-testid="btn-add-timeoff">
            {addMut.isPending ? <Loader2 className="h-4 w-4 animate-spin me-1" /> : <Plus className="h-4 w-4 me-1" />}
            {t("provider_dashboard.scheduler_add_block", "Add Block")}
          </Button>
        </div>

        <Separator />

        {/* List */}
        {isLoading ? (
          <div className="space-y-2">
            {[0,1].map(i => <Skeleton key={i} className="h-10 w-full" />)}
          </div>
        ) : blocks.length === 0 ? (
          <p className="text-xs text-muted-foreground text-center py-4">{t("provider_dashboard.scheduler_no_timeoff", "No upcoming time-off blocks.")}</p>
        ) : (
          <div className="space-y-2">
            {blocks.map((b: any) => {
              const reasonKey = TIME_OFF_REASONS.find(r => r.value === b.reason)?.labelKey;
              const label = reasonKey ? t(`provider_dashboard.${reasonKey}`, b.reason) : b.reason ?? t("provider_dashboard.scheduler_block", "Block");
              const sameDay = b.startDate === b.endDate;
              return (
                <div key={b.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                  <div className="flex items-center flex-wrap gap-2 min-w-0">
                    <Badge variant="secondary" className="text-[10px] shrink-0">{label}</Badge>
                    <span className="text-xs text-muted-foreground break-words sm:truncate">
                      {sameDay
                        ? (formatDate(b.startDate) || b.startDate)
                        : (
                          <>
                            {formatDate(b.startDate) || b.startDate}{" "}
                            <span className="inline-block rtl:rotate-180">→</span>{" "}
                            {formatDate(b.endDate) || b.endDate}
                          </>
                        )}
                    </span>
                  </div>
                  <button
                    onClick={() => delMut.mutate(b.id)}
                    disabled={delMut.isPending}
                    data-testid={`btn-del-timeoff-${b.id}`}
                    className="shrink-0 h-9 w-9 sm:h-7 sm:w-7 flex items-center justify-center rounded text-muted-foreground hover:text-destructive transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Timed Break Blocks Manager (Date-specific breaks without deleting slots) ─

function TimedBreakBlocksPanel({ providerId }: { providerId?: string }) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [date, setDate] = useState(() => localYmd());
  const [startTime, setStartTime] = useState("12:00");
  const [endTime, setEndTime] = useState("13:00");
  const [reason, setReason] = useState("");

  const { data: blocks = [], isLoading } = useQuery<any[]>({
    queryKey: [`/api/providers/${providerId}/blocks`],
    enabled: !!providerId,
  });

  const addMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/providers/${providerId}/blocks`, {
        blockType: "break",
        startDatetime: `${date}T${startTime}:00`,
        endDatetime: `${date}T${endTime}:00`,
        reason: reason.trim() || undefined,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("provider_dashboard.scheduler_break_block_added", "Break block added") });
      setReason("");
      queryClient.invalidateQueries({ queryKey: [`/api/providers/${providerId}/blocks`] });
      queryClient.invalidateQueries({ queryKey: [`/api/providers/${providerId}/available-slots`], exact: false });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  const delMut = useMutation({
    mutationFn: async (blockId: string) => {
      await apiRequest("DELETE", `/api/provider-blocks/${blockId}`);
    },
    onSuccess: () => {
      toast({ title: t("provider_dashboard.scheduler_break_block_removed", "Break block removed") });
      queryClient.invalidateQueries({ queryKey: [`/api/providers/${providerId}/blocks`] });
      queryClient.invalidateQueries({ queryKey: [`/api/providers/${providerId}/available-slots`], exact: false });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  if (!providerId) return null;

  const breakBlocks = blocks.filter((b: any) => b.blockType === "break" || b.block_type === "break");
  const validRange = !!date && !!startTime && !!endTime && toMinutes(endTime) > toMinutes(startTime);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm flex items-center gap-2">
          <Coffee className="h-4 w-4 text-primary" /> {t("provider_dashboard.scheduler_timed_breaks", "Specific Date Breaks (Keeps Existing Slots)")}
        </CardTitle>
        <CardDescription className="text-xs">
          {t("provider_dashboard.scheduler_timed_breaks_desc", "Block a one-off break on a specific date without deleting your published slots.")}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 sm:flex sm:flex-wrap gap-3 sm:items-end">
          <div>
            <Label className="text-xs">{t("provider_dashboard.date", "Date")}</Label>
            <Input type="date" value={date} onChange={e => setDate(e.target.value)}
              className="h-10 sm:h-8 text-sm w-full sm:w-36" data-testid="input-break-block-date" />
          </div>
          <div className="grid grid-cols-2 sm:flex gap-3">
            <div>
              <Label className="text-xs">{t("provider_dashboard.time_start", "Start")}</Label>
              <Input type="time" value={startTime} onChange={e => setStartTime(e.target.value)}
                className="h-10 sm:h-8 text-sm w-full sm:w-28" data-testid="input-break-block-start" />
            </div>
            <div>
              <Label className="text-xs">{t("provider_dashboard.time_end", "End")}</Label>
              <Input type="time" value={endTime} onChange={e => setEndTime(e.target.value)}
                className="h-10 sm:h-8 text-sm w-full sm:w-28" data-testid="input-break-block-end" />
            </div>
          </div>
          <div className="sm:flex-1 sm:min-w-[140px]">
            <Label className="text-xs">{t("provider_dashboard.reason_optional", "Note (optional)")}</Label>
            <Input value={reason} onChange={e => setReason(e.target.value)} placeholder={t("provider_dashboard.scheduler_break_note_placeholder", "Lunch, errand...")}
              className="h-10 sm:h-8 text-sm" data-testid="input-break-block-reason" />
          </div>
          <Button size="sm" className="w-full sm:w-auto min-h-[40px] sm:min-h-0" onClick={() => addMut.mutate()} disabled={!validRange || addMut.isPending}
            data-testid="btn-add-break-block">
            {addMut.isPending ? <Loader2 className="h-4 w-4 animate-spin me-1" /> : <Plus className="h-4 w-4 me-1" />}
            {t("provider_dashboard.scheduler_add_break", "Add break")}
          </Button>
        </div>

        {isLoading ? (
          <Skeleton className="h-10 w-full" />
        ) : breakBlocks.length > 0 && (
          <div className="space-y-2">
            {breakBlocks.map((b: any) => {
              const sDt = new Date(b.startDatetime ?? b.start_datetime);
              const eDt = new Date(b.endDatetime ?? b.end_datetime);
              const fmtTime = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
              return (
                <div key={b.id} className="flex items-center justify-between gap-2 rounded-lg border px-3 py-2">
                  <div className="flex items-center gap-2 min-w-0 flex-wrap">
                    <Badge variant="secondary" className="text-[10px] shrink-0">{t("provider_dashboard.scheduler_break_badge", "Break")}</Badge>
                    <span className="text-xs font-medium">
                      {formatDate(sDt)} · {fmtTime(sDt)} <span className="inline-block rtl:rotate-180">→</span> {fmtTime(eDt)}
                    </span>
                    {b.reason && <span className="text-xs text-muted-foreground break-words sm:truncate">({b.reason})</span>}
                  </div>
                  <button
                    type="button"
                    onClick={() => delMut.mutate(b.id)}
                    disabled={delMut.isPending}
                    data-testid={`btn-del-break-block-${b.id}`}
                    className="shrink-0 h-9 w-9 sm:h-7 sm:w-7 flex items-center justify-center rounded text-muted-foreground hover:text-destructive transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

// ── Slot Settings Panel ────────────────────────────────────────────────────────

interface SlotSettingsPanelProps {
  providerId?: string;
  slotDuration: number; setSlotDuration: (v: number) => void;
  bufferBefore:  number; setBufferBefore:  (v: number) => void;
  bufferAfter:   number; setBufferAfter:   (v: number) => void;
  onApplyToAllWindows: () => void;
}

function SlotSettingsPanel({
  providerId,
  slotDuration, setSlotDuration,
  bufferBefore, setBufferBefore,
  bufferAfter, setBufferAfter,
  onApplyToAllWindows,
}: SlotSettingsPanelProps) {
  const { t } = useTranslation();
  const { toast } = useToast();

  const { data: bufferSettings } = useQuery<any>({
    queryKey: [`/api/providers/${providerId}/buffer-settings`],
    enabled: !!providerId,
  });

  const [clinicBufBefore, setClinicBufBefore] = useState(0);
  const [clinicBufAfter, setClinicBufAfter]   = useState(0);
  const [homeBufBefore, setHomeBufBefore]     = useState(15);
  const [homeBufAfter, setHomeBufAfter]       = useState(15);
  const [onlineBufBefore, setOnlineBufBefore] = useState(0);
  const [onlineBufAfter, setOnlineBufAfter]   = useState(0);

  useEffect(() => {
    if (!bufferSettings) return;
    setClinicBufBefore(Number(bufferSettings.clinicBufferBefore ?? 0));
    setClinicBufAfter(Number(bufferSettings.clinicBufferAfter ?? 0));
    setHomeBufBefore(Number(bufferSettings.homeBufferBefore ?? 15));
    setHomeBufAfter(Number(bufferSettings.homeBufferAfter ?? 15));
    setOnlineBufBefore(Number(bufferSettings.onlineBufferBefore ?? 0));
    setOnlineBufAfter(Number(bufferSettings.onlineBufferAfter ?? 0));
  }, [bufferSettings]);

  const saveBuffersMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", `/api/providers/${providerId}/buffer-settings`, {
        clinicBufferBefore: clinicBufBefore,
        clinicBufferAfter: clinicBufAfter,
        homeBufferBefore: homeBufBefore,
        homeBufferAfter: homeBufAfter,
        onlineBufferBefore: onlineBufBefore,
        onlineBufferAfter: onlineBufAfter,
      });
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("provider_dashboard.scheduler_buffers_saved", "Practice modality buffers saved") });
      queryClient.invalidateQueries({ queryKey: [`/api/providers/${providerId}/buffer-settings`] });
      queryClient.invalidateQueries({ queryKey: [`/api/providers/${providerId}/available-slots`], exact: false });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm flex items-center gap-2">
            <Settings className="h-4 w-4 text-primary" /> {t("provider_dashboard.scheduler_slot_settings", "Default Slot Cadence & Window Buffers")}
          </CardTitle>
          <CardDescription className="text-xs leading-relaxed">
            {t(
              "provider_dashboard.scheduler_slot_settings_precedence",
              "Sets default slot length & window buffers for new/updated schedule rows. If a Service sets its own duration or larger buffer in Service Catalog, the Service duration and the stricter (larger) buffer apply automatically during booking.",
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t("provider_dashboard.scheduler_slot_duration", "Slot Duration")}</Label>
              <Select value={String(slotDuration)} onValueChange={v => setSlotDuration(Number(v))}>
                <SelectTrigger className="h-10 sm:h-8 text-sm" data-testid="select-slot-duration">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATION_OPTS.map(o => (
                    <SelectItem key={o.value} value={String(o.value)}>{t(`provider_dashboard.${o.labelKey}`, `${o.value} min`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">{t("provider_dashboard.scheduler_slot_duration_desc", "Default grid length when no service duration overrides it")}</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t("provider_dashboard.scheduler_buffer_before", "Buffer Before")}</Label>
              <Select value={String(bufferBefore)} onValueChange={v => setBufferBefore(Number(v))}>
                <SelectTrigger className="h-10 sm:h-8 text-sm" data-testid="select-buffer-before">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BUFFER_OPTS.map(o => (
                    <SelectItem key={o.value} value={String(o.value)}>{t(`provider_dashboard.${o.labelKey}`, o.value === 0 ? "None" : `${o.value} min`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">{t("provider_dashboard.scheduler_buffer_before_desc", "Preparation time before each slot")}</p>
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">{t("provider_dashboard.scheduler_buffer_after", "Buffer After")}</Label>
              <Select value={String(bufferAfter)} onValueChange={v => setBufferAfter(Number(v))}>
                <SelectTrigger className="h-10 sm:h-8 text-sm" data-testid="select-buffer-after">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {BUFFER_OPTS.map(o => (
                    <SelectItem key={o.value} value={String(o.value)}>{t(`provider_dashboard.${o.labelKey}`, o.value === 0 ? "None" : `${o.value} min`)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[10px] text-muted-foreground">{t("provider_dashboard.scheduler_buffer_after_desc", "Wrap-up time after each slot")}</p>
            </div>
          </div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-1">
            <p className="text-[11px] text-muted-foreground">
              {t("provider_dashboard.scheduler_apply_hint", "Apply these defaults to all enabled days in your current schedule, then click Save Schedule.")}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full sm:w-auto min-h-[40px] sm:min-h-0 shrink-0"
              onClick={onApplyToAllWindows}
              data-testid="btn-apply-slot-defaults"
            >
              {t("provider_dashboard.scheduler_apply_defaults", "Apply to enabled schedule windows")}
            </Button>
          </div>
        </CardContent>
      </Card>

      {providerId && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm flex items-center gap-2">
              <Clock className="h-4 w-4 text-primary" /> {t("provider_dashboard.scheduler_modality_buffers", "Practice Modality Buffers (Clinic / Home / Online)")}
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              {t(
                "provider_dashboard.scheduler_modality_buffers_desc",
                "Minimum buffers per visit type (for example, Home Visit travel time). Combined with per-service buffers and schedule window buffers using the largest value.",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-lg border p-3 space-y-2">
                <p className="text-xs font-semibold flex items-center gap-1.5"><Stethoscope className="h-3.5 w-3.5 text-primary" /> {t("provider_dashboard.scheduler_clinic", "Clinic")}</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">{t("provider_dashboard.scheduler_before_min", "Before (min)")}</Label>
                    <Input type="number" min={0} max={120} className="h-10 sm:h-8 text-xs" value={clinicBufBefore}
                      onChange={e => setClinicBufBefore(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                      data-testid="input-clinic-buf-before" />
                  </div>
                  <div>
                    <Label className="text-[11px]">{t("provider_dashboard.scheduler_after_min", "After (min)")}</Label>
                    <Input type="number" min={0} max={120} className="h-10 sm:h-8 text-xs" value={clinicBufAfter}
                      onChange={e => setClinicBufAfter(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                      data-testid="input-clinic-buf-after" />
                  </div>
                </div>
              </div>
              <div className="rounded-lg border p-3 space-y-2">
                <p className="text-xs font-semibold flex items-center gap-1.5"><Home className="h-3.5 w-3.5 text-primary" /> {t("provider_dashboard.scheduler_home_visit", "Home Visit")}</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">{t("provider_dashboard.scheduler_travel_before_min", "Travel Before (min)")}</Label>
                    <Input type="number" min={0} max={120} className="h-10 sm:h-8 text-xs" value={homeBufBefore}
                      onChange={e => setHomeBufBefore(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                      data-testid="input-home-buf-before" />
                  </div>
                  <div>
                    <Label className="text-[11px]">{t("provider_dashboard.scheduler_travel_after_min", "Travel After (min)")}</Label>
                    <Input type="number" min={0} max={120} className="h-10 sm:h-8 text-xs" value={homeBufAfter}
                      onChange={e => setHomeBufAfter(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                      data-testid="input-home-buf-after" />
                  </div>
                </div>
              </div>
              <div className="rounded-lg border p-3 space-y-2">
                <p className="text-xs font-semibold flex items-center gap-1.5"><Video className="h-3.5 w-3.5 text-primary" /> {t("provider_dashboard.scheduler_video_online", "Video / Online")}</p>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label className="text-[11px]">{t("provider_dashboard.scheduler_before_min", "Before (min)")}</Label>
                    <Input type="number" min={0} max={120} className="h-10 sm:h-8 text-xs" value={onlineBufBefore}
                      onChange={e => setOnlineBufBefore(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                      data-testid="input-online-buf-before" />
                  </div>
                  <div>
                    <Label className="text-[11px]">{t("provider_dashboard.scheduler_after_min", "After (min)")}</Label>
                    <Input type="number" min={0} max={120} className="h-10 sm:h-8 text-xs" value={onlineBufAfter}
                      onChange={e => setOnlineBufAfter(Math.max(0, Math.min(120, Number(e.target.value) || 0)))}
                      data-testid="input-online-buf-after" />
                  </div>
                </div>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              className="w-full sm:w-auto min-h-[40px] sm:min-h-0"
              onClick={() => saveBuffersMut.mutate()}
              disabled={saveBuffersMut.isPending}
              data-testid="btn-save-modality-buffers"
            >
              {saveBuffersMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin me-1.5" /> : <Save className="h-3.5 w-3.5 me-1.5" />}
              {t("provider_dashboard.scheduler_save_buffers", "Save Modality Buffers")}
            </Button>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// ── Insights Panel ─────────────────────────────────────────────────────────────

interface InsightsPanelProps {
  weekMatrix: WeekMatrix;
  weekSummary: any;
  totalHours: number;
  enabledDays: number;
}

function InsightsPanel({ weekMatrix, weekSummary, totalHours, enabledDays }: InsightsPanelProps) {
  const { t, i18n } = useTranslation();
  const useIranian = isIranianLocale(i18n.language);
  const orderedDays = useIranian ? IRANIAN_ORDERED_DAYS : ORDERED_DAYS;
  const totalSlots   = weekSummary?.totalSlots   ?? 0;
  const bookedSlots  = weekSummary?.bookedSlots  ?? 0;
  const availSlots   = weekSummary?.availableSlots ?? (totalSlots - bookedSlots);
  const utilPct      = totalSlots > 0 ? Math.round((bookedSlots / totalSlots) * 100) : 0;
  const hasData      = weekSummary != null;

  const rawBreakdown: Array<{ dow?: number; dayKey?: string; total: number; booked: number }> =
    weekSummary?.days ?? [];
  const dayBreakdown = [...rawBreakdown].sort((a, b) => {
    const aDow = typeof a.dow === "number" ? a.dow : (DOW_BY_KEY[String(a.dayKey ?? "").toLowerCase()] ?? 0);
    const bDow = typeof b.dow === "number" ? b.dow : (DOW_BY_KEY[String(b.dayKey ?? "").toLowerCase()] ?? 0);
    return orderedDays.indexOf(aDow) - orderedDays.indexOf(bDow);
  });

  return (
    <div className="space-y-4">
      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card>
          <CardContent className="py-4 text-center">
            <p className="text-2xl font-bold text-primary">{enabledDays}</p>
            <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.scheduler_active_days", "Active days / wk")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4 text-center">
            <p className="text-2xl font-bold text-primary">{totalHours}h</p>
            <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.scheduler_scheduled", "Scheduled / wk")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4 text-center">
            <p className={`text-2xl font-bold ${hasData ? "text-primary" : "text-muted-foreground"}`}>
              {hasData ? `${utilPct}%` : "–"}
            </p>
            <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.scheduler_utilization", "Utilisation this wk")}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4 text-center">
            <p className={`text-2xl font-bold ${hasData ? "text-primary" : "text-muted-foreground"}`}>
              {hasData ? availSlots : "–"}
            </p>
            <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.scheduler_slots_available", "Slots available")}</p>
          </CardContent>
        </Card>
      </div>

      {/* Day breakdown */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm flex items-center gap-2">
            <BarChart3 className="h-4 w-4 text-primary" /> {t("provider_dashboard.scheduler_week_breakdown", "This Week — Slot Breakdown")}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {!hasData ? (
            <p className="text-xs text-muted-foreground text-center py-6">
              {t("provider_dashboard.scheduler_no_data", "No data yet. Book some appointments to see insights here.")}
            </p>
          ) : dayBreakdown.length > 0 ? (
            <div className="space-y-2">
              {dayBreakdown.map((d: any) => {
                const dow = typeof d.dow === "number"
                  ? d.dow
                  : DOW_BY_KEY[String(d.dayKey ?? "").toLowerCase()] ?? 0;
                const pct = d.total > 0 ? Math.round((d.booked / d.total) * 100) : 0;
                return (
                  <div key={d.dayKey ?? d.dow ?? dow} className="flex items-center gap-3">
                    <span className="text-xs w-8 text-muted-foreground shrink-0">{t(`provider_sweep.days.${DOW_SHORT[dow]}`, DOW_FALLBACK[dow])}</span>
                    <div className="flex-1 bg-muted rounded-full h-2 overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="text-xs text-muted-foreground min-w-[68px] shrink-0 text-end tabular-nums">
                      {d.booked}/{d.total} ({pct}%)
                    </span>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="space-y-2">
              {orderedDays.map(dow => {
                const day = weekMatrix[dow];
                const isActive = day?.enabled;
                const hrs = isActive
                  ? day.windows.reduce((sum, w) => {
                      const [sh, sm] = w.start.split(":").map(Number);
                      const [eh, em] = w.end.split(":").map(Number);
                      return sum + Math.max(0, eh * 60 + em - sh * 60 - sm);
                    }, 0) : 0;
                return (
                  <div key={dow} className="flex items-center gap-3">
                    <span className="text-xs w-8 text-muted-foreground shrink-0">{t(`provider_sweep.days.${DOW_SHORT[dow]}`, DOW_FALLBACK[dow])}</span>
                    <div className="flex-1 bg-muted rounded-full h-2 overflow-hidden">
                      {isActive && hrs > 0 && (
                        <div
                          className="h-full bg-primary/40 rounded-full"
                          style={{ width: `${Math.min(100, (hrs / 480) * 100)}%` }}
                        />
                      )}
                    </div>
                    <span className="text-xs text-muted-foreground min-w-[68px] shrink-0 text-end">
                      {isActive ? formatHm(hrs) : t("provider_dashboard.scheduler_day_off", "Day off")}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────

export function SmartScheduler({ provider }: { provider?: any }) {
  const { t, i18n } = useTranslation();
  const useIranian = isIranianLocale(i18n.language);
  const isRtl = useIranian || (typeof document !== "undefined" && document.dir === "rtl");
  const orderedDays = useIranian ? IRANIAN_ORDERED_DAYS : ORDERED_DAYS;
  const { toast } = useToast();

  // ── State ──────────────────────────────────────────────────────────────────
  const [modality, setModality]         = useState<Modality>("none");
  const [matrix, setMatrix]             = useState<WeekMatrix>({});
  const [dirtyDays, setDirtyDays]       = useState<Set<number>>(new Set());
  const [isSaving, setIsSaving]         = useState(false);
  const [slotDuration, setSlotDuration] = useState(30);
  const [bufferBefore, setBufferBefore] = useState(0);
  const [bufferAfter, setBufferAfter]   = useState(5);
  const [bulkDays, setBulkDays]         = useState<number[]>([]);
  const [bulkStart, setBulkStart]       = useState("09:00");
  const [bulkEnd, setBulkEnd]           = useState("17:00");
  const [bulkOpen, setBulkOpen]         = useState(false);
  const [breakDraft, setBreakDraft]     = useState<Record<number, { start: string; end: string } | null>>({});

  // ── Data ───────────────────────────────────────────────────────────────────
  const modalityParam = modality === "none" ? "none" : modality;
  const templatesQK   = `/api/provider/schedule-templates?modality=${modalityParam}`;

  const { data: rawTemplatesData, isLoading: templatesLoading, refetch: refetchTpl } = useQuery<any[]>({
    queryKey: [templatesQK],
  });
  const rawTemplates = rawTemplatesData ?? EMPTY_TEMPLATES;

  const today = new Date();
  const wStart = useIranian ? getIranianWeekStart(today) : (() => {
    const d = new Date(today);
    const dow = d.getDay();
    d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    d.setHours(0, 0, 0, 0);
    return d;
  })();
  const weekStartStr = localYmd(wStart);

  const { data: weekSummary } = useQuery<any>({
    queryKey: [`/api/provider/week-slots-summary?weekStart=${weekStartStr}`],
  });

  // Sync matrix & default settings when templates or modality change
  useEffect(() => {
    if (templatesLoading || rawTemplatesData === undefined) return;
    const first = rawTemplates[0];
    const dDur = first ? Number(first.slot_duration_mins ?? first.slotDurationMins ?? 30) : 30;
    const dBefore = first ? Number(first.buffer_before_mins ?? first.bufferBeforeMins ?? 0) : 0;
    const dAfter = first ? Number(first.buffer_after_mins ?? first.bufferAfterMins ?? 5) : 5;
    if (first) {
      setSlotDuration(dDur);
      setBufferBefore(dBefore);
      setBufferAfter(dAfter);
    }
    setMatrix(rawToMatrix(rawTemplates, dDur, dBefore, dAfter));
    setDirtyDays(new Set());
    setBreakDraft({});
  }, [rawTemplatesData, rawTemplates, templatesLoading, modality]);

  // ── Matrix mutations ───────────────────────────────────────────────────────
  const markDirty = useCallback((dow: number) => {
    setDirtyDays(s => new Set([...s, dow]));
  }, []);

  const toggleDay = useCallback((dow: number) => {
    setMatrix(m => ({ ...m, [dow]: { ...m[dow], enabled: !m[dow]?.enabled } }));
    markDirty(dow);
  }, [markDirty]);

  const updateWindow = useCallback((dow: number, idx: number, field: keyof TimeWindow, value: string | number) => {
    setMatrix(m => {
      const windows = [...m[dow].windows];
      windows[idx] = { ...windows[idx], [field]: value };
      return { ...m, [dow]: { ...m[dow], windows } };
    });
    markDirty(dow);
  }, [markDirty]);

  const addWindow = useCallback((dow: number) => {
    setMatrix(m => {
      const day = m[dow];
      const sorted = [...day.windows].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
      const last = sorted[sorted.length - 1];
      const lastEndMins = toMinutes(last?.end ?? "17:00");
      if (lastEndMins >= 23 * 60 + 30) {
        return m;
      }
      // Leave at least a 30m break gap before appending an extra working window
      const newStartMins = Math.min(23 * 60, lastEndMins + 60);
      const newEndMins = Math.min(23 * 60 + 59, newStartMins + 120);
      return {
        ...m,
        [dow]: {
          ...day,
          windows: [
            ...day.windows,
            {
              start: minsToTime(newStartMins),
              end: minsToTime(newEndMins),
              slotDurationMins: last?.slotDurationMins ?? slotDuration,
              bufferBeforeMins: last?.bufferBeforeMins ?? bufferBefore,
              bufferAfterMins: last?.bufferAfterMins ?? bufferAfter,
            },
          ],
        },
      };
    });
    markDirty(dow);
  }, [slotDuration, bufferBefore, bufferAfter, markDirty]);

  const removeWindow = useCallback((dow: number, idx: number) => {
    setMatrix(m => {
      const windows = m[dow].windows.filter((_, i) => i !== idx);
      return {
        ...m,
        [dow]: {
          ...m[dow],
          windows: windows.length ? windows : [makeDefaultWindow(slotDuration, bufferBefore, bufferAfter)],
        },
      };
    });
    markDirty(dow);
  }, [slotDuration, bufferBefore, bufferAfter, markDirty]);

  const openBreakEditor = useCallback((dow: number) => {
    const day = matrix[dow];
    const suggestion = suggestDefaultBreak(day?.windows ?? []);
    setBreakDraft(prev => ({ ...prev, [dow]: suggestion }));
  }, [matrix]);

  const applyBreakToDay = useCallback((dow: number) => {
    const draft = breakDraft[dow];
    const day = matrix[dow];
    if (!draft || !day) return;
    const carved = carveBreakFromWindows(day.windows, draft.start, draft.end, (k, f) => t(k, f));
    if (!carved.changed) {
      toast({
        title: t("provider_dashboard.scheduler_break_invalid", "Break could not be applied"),
        description: carved.error,
        variant: "destructive",
      });
      return;
    }
    setMatrix(m => ({ ...m, [dow]: { ...m[dow], windows: carved.windows } }));
    setBreakDraft(prev => ({ ...prev, [dow]: null }));
    markDirty(dow);
    toast({
      title: t("provider_dashboard.scheduler_break_applied", "Break added ({{start}}–{{end}})", { start: draft.start, end: draft.end }),
      description: t("provider_dashboard.scheduler_break_save_hint", "Click Save Schedule to apply."),
    });
  }, [breakDraft, matrix, markDirty, toast, t]);

  const removeBreakBetweenWindows = useCallback((dow: number, secondWindowIdx: number) => {
    setMatrix(m => {
      const day = m[dow];
      if (!day || secondWindowIdx <= 0 || secondWindowIdx >= day.windows.length) return m;
      const sorted = [...day.windows].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
      const first = sorted[secondWindowIdx - 1];
      const second = sorted[secondWindowIdx];
      const merged: TimeWindow = {
        ...first,
        end: second.end,
      };
      const nextWindows = [
        ...sorted.slice(0, secondWindowIdx - 1),
        merged,
        ...sorted.slice(secondWindowIdx + 1),
      ];
      return { ...m, [dow]: { ...day, windows: nextWindows } };
    });
    markDirty(dow);
  }, [markDirty]);

  const applyDefaultsToEnabledDays = useCallback(() => {
    const patched: number[] = [];
    setMatrix(m => {
      const next: WeekMatrix = { ...m };
      for (let d = 0; d < 7; d++) {
        if (next[d]?.enabled) {
          patched.push(d);
          next[d] = {
            ...next[d],
            windows: next[d].windows.map(w => ({
              ...w,
              slotDurationMins: slotDuration,
              bufferBeforeMins: bufferBefore,
              bufferAfterMins: bufferAfter,
            })),
          };
        }
      }
      return next;
    });
    if (patched.length > 0) {
      setDirtyDays(s => new Set([...s, ...patched]));
      toast({
        title: t("provider_dashboard.scheduler_defaults_applied", "Defaults applied to {{count}} enabled day(s)", { count: patched.length }),
        description: t("provider_dashboard.scheduler_break_save_hint", "Review the Schedule tab and click Save Schedule."),
      });
    }
  }, [slotDuration, bufferBefore, bufferAfter, toast, t]);

  // ── Quick template apply ───────────────────────────────────────────────────
  const applyQuickTemplate = useCallback((tpl: typeof QUICK_TEMPLATES[number]) => {
    const newMatrix: WeekMatrix = {};
    for (let d = 0; d < 7; d++) {
      if ((tpl.days as unknown as number[]).includes(d)) {
        newMatrix[d] = {
          enabled: true,
          windows: [{ start: tpl.start, end: tpl.end, slotDurationMins: slotDuration, bufferBeforeMins: bufferBefore, bufferAfterMins: bufferAfter }],
        };
      } else {
        newMatrix[d] = { ...(matrix[d] ?? { enabled: false, windows: [makeDefaultWindow()] }), enabled: false };
      }
    }
    setMatrix(newMatrix);
    setDirtyDays(new Set([0,1,2,3,4,5,6]));
    toast({
      title: t(`provider_dashboard.${tpl.labelKey}`, tpl.id),
      description: t("provider_dashboard.scheduler_template_applied_desc", "Review the schedule below, then click Save."),
    });
  }, [matrix, slotDuration, bufferBefore, bufferAfter, toast, t]);

  // ── Bulk apply ─────────────────────────────────────────────────────────────
  const applyBulk = useCallback(() => {
    if (!bulkDays.length) return;
    if (toMinutes(bulkEnd) <= toMinutes(bulkStart)) {
      toast({
        title: t("provider_dashboard.scheduler_invalid_hours", "Invalid hours"),
        description: t("provider_dashboard.scheduler_end_after_start", "End time must be after start time."),
        variant: "destructive",
      });
      return;
    }
    const patch: WeekMatrix = { ...matrix };
    for (const d of bulkDays) {
      patch[d] = {
        enabled: true,
        windows: [{ start: bulkStart, end: bulkEnd, slotDurationMins: slotDuration, bufferBeforeMins: bufferBefore, bufferAfterMins: bufferAfter }],
      };
    }
    setMatrix(patch);
    setDirtyDays(s => new Set([...s, ...bulkDays]));
    setBulkDays([]);
    setBulkOpen(false);
    toast({ title: t("provider_dashboard.scheduler_hours_applied", "Hours applied to {{count}} day(s)", { count: bulkDays.length }) });
  }, [bulkDays, bulkStart, bulkEnd, slotDuration, bufferBefore, bufferAfter, matrix, toast, t]);

  // ── Save ───────────────────────────────────────────────────────────────────
  const saveSchedule = useCallback(async () => {
    if (isSaving) return;
    const days = dirtyDays.size > 0
      ? Array.from(dirtyDays)
      : (rawTemplates.length === 0 ? orderedDays.filter(dow => matrix[dow]?.enabled) : []);
    if (days.length === 0) {
      toast({ title: t("provider_dashboard.scheduler_no_pending_changes", "No pending changes") });
      return;
    }

    for (const dow of days) {
      const day = matrix[dow];
      if (day?.enabled) {
        const v = validateDayWindows(day.windows, (k, f) => t(k, f));
        if (v.hasError) {
          toast({
            title: t("provider_sweep.schedule.save_failed", "Save failed"),
            description: `${t(`provider_sweep.days.${DOW_SHORT[dow]}`, DOW_FALLBACK[dow])}: ${v.errorMsg}`,
            variant: "destructive",
          });
          return;
        }
      }
    }

    setIsSaving(true);
    const modalityVal: string | null = modality === "none" ? null : modality;
    try {
      for (const dow of days) {
        const day = matrix[dow];
        if (!day?.enabled) {
          const mParam = modalityVal ?? "none";
          await apiRequest("DELETE", `/api/provider/schedule-templates/day/${dow}?modality=${mParam}`);
        } else {
          const sortedWindows = [...day.windows].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
          const windows = sortedWindows.map(w => ({
            startTime: w.start,
            endTime:   w.end,
            slotDurationMins:  w.slotDurationMins,
            bufferBeforeMins:  w.bufferBeforeMins,
            bufferAfterMins:   w.bufferAfterMins,
          }));
          await apiRequest("POST", "/api/provider/schedule-templates/batch", {
            dayOfWeek: dow, modality: modalityVal, windows,
          });
        }
      }
      setDirtyDays(new Set());
      refetchTpl();
      queryClient.invalidateQueries({ queryKey: ["/api/provider/schedule-templates"], exact: false });
      queryClient.invalidateQueries({ queryKey: ["/api/provider/week-slots-summary"], exact: false });
      if (provider?.id) {
        queryClient.invalidateQueries({ queryKey: [`/api/providers/${provider.id}/available-slots`], exact: false });
      }
      toast({ title: t("provider_sweep.schedule.save_success", "Schedule saved ✓"), description: t("provider_sweep.schedule.save_success_description", "Available slots have been updated.") });
    } catch (e: any) {
      toast({ title: t("provider_sweep.schedule.save_failed", "Save failed"), description: e.message, variant: "destructive" });
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, dirtyDays, rawTemplates.length, orderedDays, matrix, modality, provider?.id, toast, t, refetchTpl]);

  // ── Derived ────────────────────────────────────────────────────────────────
  const totalHours  = useMemo(() => calcWeeklyHours(matrix), [matrix]);
  const enabledDays = useMemo(() => Object.values(matrix).filter(d => d?.enabled).length, [matrix]);
  const hasChanges  = dirtyDays.size > 0;

  const insightUtilPct = weekSummary?.totalSlots > 0
    ? Math.round((weekSummary.bookedSlots / weekSummary.totalSlots) * 100) : null;

  // ── Render ─────────────────────────────────────────────────────────────────
  if (templatesLoading) {
    return (
      <Card>
        <CardContent className="py-8 space-y-3">
          <Skeleton className="h-8 w-48" />
          {[0,1,2].map(i => <Skeleton key={i} className="h-10 w-full" />)}
        </CardContent>
      </Card>
    );
  }

  return (
    <div dir={isRtl ? "rtl" : "ltr"} className="space-y-4">
      {/* Overview bar */}
      <Card>
        <CardContent className="py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-primary/10 rounded-lg">
                <Calendar className="h-5 w-5 text-primary" />
              </div>
              <div>
                <p className="font-semibold text-sm leading-none">{t("provider_dashboard.scheduler_title", "Smart Scheduler")}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t("provider_dashboard.scheduler_summary", "{{count}} active day(s) · {{hours}}h/wk", { count: enabledDays, hours: totalHours })}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {hasChanges && (
                <Badge variant="outline" className="border-amber-300 text-amber-700 bg-amber-50 text-xs">
                  <AlertCircle className="h-3 w-3 me-1" /> {t("provider_dashboard.scheduler_unsaved", "Unsaved changes")}
                </Badge>
              )}
              {insightUtilPct !== null && (
                <Badge variant="outline" className="border-emerald-300 text-emerald-700 bg-emerald-50 text-xs">
                  <TrendingUp className="h-3 w-3 me-1" /> {t("provider_dashboard.scheduler_utilised_week", "{{percent}}% utilised this week", { percent: insightUtilPct })}
                </Badge>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      <Tabs dir={isRtl ? "rtl" : "ltr"} defaultValue="schedule" className="space-y-4">
        <TabsList className="flex w-full overflow-x-auto no-scrollbar justify-start sm:inline-flex sm:w-auto h-auto p-1 gap-1">
          <TabsTrigger value="schedule" data-testid="tab-scheduler-schedule" className="gap-1.5 shrink-0 min-h-[38px]">
            <Calendar className="h-3.5 w-3.5" /> {t("provider_dashboard.scheduler_tab_schedule", "Schedule")}
          </TabsTrigger>
          <TabsTrigger value="timeoff" data-testid="tab-scheduler-timeoff" className="gap-1.5 shrink-0 min-h-[38px]">
            <Clock className="h-3.5 w-3.5" /> {t("provider_dashboard.scheduler_tab_timeoff", "Time Off")}
          </TabsTrigger>
          <TabsTrigger value="settings" data-testid="tab-scheduler-settings" className="gap-1.5 shrink-0 min-h-[38px]">
            <Settings className="h-3.5 w-3.5" /> {t("provider_dashboard.scheduler_tab_settings", "Settings")}
          </TabsTrigger>
          <TabsTrigger value="insights" data-testid="tab-scheduler-insights" className="gap-1.5 shrink-0 min-h-[38px]">
            <TrendingUp className="h-3.5 w-3.5" /> {t("provider_dashboard.scheduler_tab_insights", "Insights")}
          </TabsTrigger>
        </TabsList>

        {/* ── SCHEDULE TAB ───────────────────────────────────────────────── */}
        <TabsContent value="schedule" className="space-y-4">

          {/* Modality selector */}
          <Card>
            <CardContent className="pt-4 pb-3">
              <p className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide mb-2">
                {t("provider_dashboard.scheduler_appointment_type_schedule", "Appointment Type Schedule")}
              </p>
              <div className="flex flex-wrap gap-2">
                {MODALITY_OPTS.map(({ value, labelKey, icon: Icon }) => (
                  <button
                    key={value}
                    onClick={() => setModality(value)}
                    data-testid={`btn-modality-${value}`}
                    className={`min-h-[38px] flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                      modality === value
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-background border-border hover:bg-accent text-foreground"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {t(`provider_dashboard.${labelKey}`, labelKey)}
                  </button>
                ))}
              </div>
              {modality !== "none" && (
                <p className="text-xs text-muted-foreground mt-2 leading-relaxed">
                  {t("provider_dashboard.scheduler_modality_editing", "Editing schedule for {{modality}} only. The general schedule (All Appointments) applies when no modality-specific schedule is set.", {
                    modality: t(`provider_dashboard.${MODALITY_OPTS.find(m => m.value === modality)?.labelKey}`, modality),
                  })}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Quick templates */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm">{t("provider_dashboard.scheduler_quick_templates", "Quick Templates")}</CardTitle>
              </div>
              <CardDescription className="text-xs">
                {t("provider_dashboard.scheduler_quick_templates_desc", "One-click presets — click to populate the schedule, then review and save.")}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">
                {QUICK_TEMPLATES.map((tpl) => {
                  const Icon = tpl.icon;
                  return (
                    <button
                      key={tpl.id}
                      onClick={() => applyQuickTemplate(tpl)}
                      data-testid={`btn-tpl-${tpl.id}`}
                      className={`flex-shrink-0 flex flex-col items-start gap-1 border rounded-lg px-3 py-2.5 text-start transition-colors ${tpl.cls}`}
                    >
                      <div className="flex items-center gap-1.5">
                        <Icon className="h-3.5 w-3.5" />
                        <span className="font-semibold text-xs">{t(`provider_dashboard.${tpl.labelKey}`, tpl.id)}</span>
                      </div>
                      <span className="text-[10px] opacity-70">{t(`provider_dashboard.${tpl.descKey}`, tpl.id)}</span>
                      <span className="text-[10px] font-medium opacity-90">{tpl.start}–{tpl.end}</span>
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          {/* Bulk apply */}
          <Card>
            <button
              className="w-full text-start"
              onClick={() => setBulkOpen(o => !o)}
              data-testid="btn-bulk-toggle"
            >
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Zap className="h-4 w-4 text-amber-500" />
                    <CardTitle className="text-sm">{t("provider_dashboard.scheduler_bulk_apply", "Bulk Apply Hours")}</CardTitle>
                  </div>
                  {bulkOpen
                    ? <ChevronUp className="h-4 w-4 text-muted-foreground" />
                    : <ChevronDown className="h-4 w-4 text-muted-foreground" />}
                </div>
                {!bulkOpen && (
                  <p className="text-xs text-muted-foreground">{t("provider_dashboard.scheduler_bulk_apply_desc", "Apply the same hours to multiple days at once")}</p>
                )}
              </CardHeader>
            </button>
            {bulkOpen && (
              <CardContent className="pt-0 space-y-3">
                <p className="text-xs text-muted-foreground">{t("provider_dashboard.scheduler_select_days", "Select days:")}</p>
                <div className="flex flex-wrap gap-2">
                  {orderedDays.map(dow => (
                    <button
                      key={dow}
                      onClick={() => setBulkDays(d => d.includes(dow) ? d.filter(x => x !== dow) : [...d, dow])}
                      data-testid={`btn-bulk-day-${dow}`}
                      className={`w-10 h-10 rounded-full text-xs font-semibold border transition-colors ${
                        bulkDays.includes(dow)
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-background border-border hover:bg-accent"
                      }`}
                    >
                      {t(`provider_sweep.days.${DOW_SHORT[dow]}`, DOW_FALLBACK[dow])}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 sm:flex sm:flex-wrap sm:items-end gap-3">
                  <div className="space-y-1">
                    <Label className="text-xs">{t("provider_dashboard.time_start", "Start time")}</Label>
                    <Input type="time" value={bulkStart} onChange={e => setBulkStart(e.target.value)}
                      className="w-full sm:w-32 h-10 sm:h-8 text-sm" data-testid="input-bulk-start" />
                  </div>
                  <div className="space-y-1">
                    <Label className="text-xs">{t("provider_dashboard.time_end", "End time")}</Label>
                    <Input type="time" value={bulkEnd} onChange={e => setBulkEnd(e.target.value)}
                      className="w-full sm:w-32 h-10 sm:h-8 text-sm" data-testid="input-bulk-end" />
                  </div>
                  <Button
                    size="sm"
                    className="col-span-2 sm:col-span-1 w-full sm:w-auto min-h-[40px] sm:min-h-0"
                    onClick={applyBulk}
                    disabled={!bulkDays.length}
                    data-testid="btn-bulk-apply"
                  >
                    {t("provider_dashboard.scheduler_apply_to_days", "Apply to {{count}} day(s)", { count: bulkDays.length || 0 })}
                  </Button>
                </div>
              </CardContent>
            )}
          </Card>

          {/* Weekly schedule grid */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-sm">{t("provider_dashboard.scheduler_weekly_schedule", "Weekly Schedule")}</CardTitle>
              <CardDescription className="text-xs leading-relaxed">
                {t(
                  "provider_dashboard.scheduler_weekly_schedule_desc",
                  "Enable days and set working hours. Use '+ Add break' to split your hours cleanly without losing slots. Service durations & larger service buffers in Service Catalog override defaults at booking.",
                )}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 p-3 sm:p-6">
              {orderedDays.map(dow => {
                const day = matrix[dow] ?? { enabled: false, windows: [makeDefaultWindow(slotDuration, bufferBefore, bufferAfter)] };
                const sortedForView = [...day.windows].sort((a, b) => toMinutes(a.start) - toMinutes(b.start));
                const validation = day.enabled ? validateDayWindows(day.windows, (k, f) => t(k, f)) : { invalidIdx: new Set<number>(), overlapIdx: new Set<number>(), hasError: false, errorMsg: null };
                const draft = breakDraft[dow] ?? null;

                return (
                  <div
                    key={dow}
                    className={`rounded-lg border transition-colors ${
                      validation.hasError
                        ? "border-destructive bg-destructive/5"
                        : day.enabled ? "bg-background" : "bg-muted/20 border-dashed"
                    }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-start gap-2.5 sm:gap-2 px-3 py-3 sm:py-2.5">
                      {/* Day toggle */}
                      <div className="flex items-center justify-between sm:justify-start gap-2 pt-0.5 shrink-0">
                        <div className="flex items-center gap-2">
                          <Switch
                            checked={!!day.enabled}
                            onCheckedChange={() => toggleDay(dow)}
                            data-testid={`switch-day-${dow}`}
                          />
                          <span className={`text-xs font-semibold w-8 ${day.enabled ? "text-foreground" : "text-muted-foreground"}`}>
                            {t(`provider_sweep.days.${DOW_SHORT[dow]}`, DOW_FALLBACK[dow])}
                          </span>
                        </div>
                        {!day.enabled && (
                          <span className="text-xs text-muted-foreground italic sm:hidden">{t("provider_dashboard.scheduler_day_off", "Day off")}</span>
                        )}
                      </div>

                      {/* Content */}
                      {!day.enabled ? (
                        <span className="text-xs text-muted-foreground italic pt-0.5 hidden sm:inline">{t("provider_dashboard.scheduler_day_off", "Day off")}</span>
                      ) : (
                        <div className="flex-1 min-w-0 space-y-2.5 sm:space-y-2">
                          {day.windows.map((w, idx) => {
                            const isBadRow = validation.invalidIdx.has(idx) || validation.overlapIdx.has(idx);
                            // Check if this window directly follows a gap in sorted order
                            const sortedPos = sortedForView.indexOf(w);
                            const prevWin = sortedPos > 0 ? sortedForView[sortedPos - 1] : null;
                            const gapMins = prevWin ? toMinutes(w.start) - toMinutes(prevWin.end) : 0;

                            return (
                              <div key={idx} className="space-y-1.5">
                                {prevWin && gapMins > 0 && (
                                  <div
                                    className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-2 py-1 sm:py-0.5 text-[11px] text-amber-800 dark:text-amber-200"
                                    data-testid={`break-badge-${dow}-${sortedPos}`}
                                  >
                                    <Coffee className="h-3 w-3 shrink-0" />
                                    <span>
                                      {t("provider_dashboard.scheduler_break_label", "Break: {{start}} → {{end}} ({{dur}})", {
                                        start: prevWin.end,
                                        end: w.start,
                                        dur: formatHm(gapMins),
                                      })}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => removeBreakBetweenWindows(dow, sortedPos)}
                                      className="ms-1 min-w-[24px] min-h-[24px] inline-flex items-center justify-center text-amber-700/70 hover:text-destructive dark:text-amber-300/70"
                                      title={t("provider_dashboard.scheduler_remove_break", "Remove break (merge windows)")}
                                      data-testid={`btn-rm-break-${dow}-${sortedPos}`}
                                    >
                                      ×
                                    </button>
                                  </div>
                                )}
                                <div className={`flex items-center gap-1.5 flex-wrap rounded-md ${isBadRow ? "p-1.5 bg-destructive/10 ring-1 ring-destructive/40" : ""}`}>
                                  <Input
                                    type="time"
                                    value={w.start}
                                    onChange={e => updateWindow(dow, idx, "start", e.target.value)}
                                    className={`w-[116px] sm:w-28 h-9 sm:h-7 text-sm px-2 ${isBadRow ? "border-destructive" : ""}`}
                                    data-testid={`input-start-${dow}-${idx}`}
                                  />
                                  <span className="text-xs text-muted-foreground shrink-0 inline-block rtl:rotate-180">→</span>
                                  <Input
                                    type="time"
                                    value={w.end}
                                    onChange={e => updateWindow(dow, idx, "end", e.target.value)}
                                    className={`w-[116px] sm:w-28 h-9 sm:h-7 text-sm px-2 ${isBadRow ? "border-destructive" : ""}`}
                                    data-testid={`input-end-${dow}-${idx}`}
                                  />
                                  <span className="text-muted-foreground/40 text-xs shrink-0 hidden sm:inline">|</span>
                                  {/* Slot duration per window */}
                                  <Select
                                    value={String(w.slotDurationMins)}
                                    onValueChange={v => updateWindow(dow, idx, "slotDurationMins", Number(v))}
                                  >
                                    <SelectTrigger className="w-[78px] sm:w-[72px] h-9 sm:h-7 text-xs" title={t("provider_dashboard.scheduler_slot_duration", "Slot duration")} data-testid={`select-dur-${dow}-${idx}`}>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {[10,15,20,30,45,60,90,120].map(d => (
                                        <SelectItem key={d} value={String(d)}>{d} {t("provider_dashboard.minutes_short", "min")}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {/* Buffer before */}
                                  <Select
                                    value={String(w.bufferBeforeMins)}
                                    onValueChange={v => updateWindow(dow, idx, "bufferBeforeMins", Number(v))}
                                  >
                                    <SelectTrigger className="w-[64px] sm:w-[58px] h-9 sm:h-7 text-xs" title={t("provider_dashboard.scheduler_buffer_before", "Buffer before slot")} data-testid={`select-buf-before-${dow}-${idx}`}>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {[0,5,10,15,20,30].map(b => (
                                        <SelectItem key={b} value={String(b)}>{b === 0 ? "0↑" : `${b}↑`}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {/* Buffer after */}
                                  <Select
                                    value={String(w.bufferAfterMins)}
                                    onValueChange={v => updateWindow(dow, idx, "bufferAfterMins", Number(v))}
                                  >
                                    <SelectTrigger className="w-[64px] sm:w-[58px] h-9 sm:h-7 text-xs" title={t("provider_dashboard.scheduler_buffer_after", "Buffer after slot")} data-testid={`select-buf-after-${dow}-${idx}`}>
                                      <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                      {[0,5,10,15,20,30].map(b => (
                                        <SelectItem key={b} value={String(b)}>{b === 0 ? "0↓" : `${b}↓`}</SelectItem>
                                      ))}
                                    </SelectContent>
                                  </Select>
                                  {/* Live slot count preview */}
                                  <Badge
                                    variant="outline"
                                    className="text-xs shrink-0 text-emerald-600 border-emerald-200 dark:border-emerald-800 dark:text-emerald-400"
                                    title={t("provider_dashboard.scheduler_estimated_slots", "Estimated slots generated for this window")}
                                  >
                                    {t("provider_dashboard.scheduler_slots_count", "~{{count}} slots", { count: calcSlotCount(w.start, w.end, w.slotDurationMins, w.bufferBeforeMins, w.bufferAfterMins) })}
                                  </Badge>
                                  {day.windows.length > 1 && (
                                    <button
                                      type="button"
                                      onClick={() => removeWindow(dow, idx)}
                                      data-testid={`btn-rm-win-${dow}-${idx}`}
                                      className="h-9 w-9 sm:h-7 sm:w-7 flex items-center justify-center rounded text-muted-foreground hover:text-destructive transition-colors"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                </div>
                              </div>
                            );
                          })}

                          {validation.errorMsg && (
                            <p className="text-[11px] text-destructive font-medium flex items-center gap-1" data-testid={`error-day-${dow}`}>
                              <AlertCircle className="h-3 w-3 shrink-0" /> {validation.errorMsg}
                            </p>
                          )}

                          {draft ? (
                            <div className="flex items-center gap-2 flex-wrap rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-2.5 sm:p-2" data-testid={`break-editor-${dow}`}>
                              <span className="text-[11px] font-medium text-amber-900 dark:text-amber-200 flex items-center gap-1">
                                <Coffee className="h-3 w-3" /> {t("provider_dashboard.scheduler_break_time", "Break:")}
                              </span>
                              <Input
                                type="time"
                                value={draft.start}
                                onChange={e => setBreakDraft(p => ({ ...p, [dow]: { ...draft, start: e.target.value } }))}
                                className="w-[110px] sm:w-28 h-9 sm:h-7 text-xs px-2"
                                data-testid={`input-break-start-${dow}`}
                              />
                              <span className="text-xs text-muted-foreground inline-block rtl:rotate-180">→</span>
                              <Input
                                type="time"
                                value={draft.end}
                                onChange={e => setBreakDraft(p => ({ ...p, [dow]: { ...draft, end: e.target.value } }))}
                                className="w-[110px] sm:w-28 h-9 sm:h-7 text-xs px-2"
                                data-testid={`input-break-end-${dow}`}
                              />
                              <Button
                                type="button"
                                size="sm"
                                className="min-h-[36px] sm:h-7 text-xs px-3 sm:px-2.5"
                                onClick={() => applyBreakToDay(dow)}
                                data-testid={`btn-apply-break-${dow}`}
                              >
                                {t("provider_dashboard.apply_break", "Apply break")}
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="min-h-[36px] sm:h-7 text-xs px-2.5 sm:px-2"
                                onClick={() => setBreakDraft(p => ({ ...p, [dow]: null }))}
                                data-testid={`btn-cancel-break-${dow}`}
                              >
                                {t("common.cancel", "Cancel")}
                              </Button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 flex-wrap">
                              <button
                                type="button"
                                onClick={() => openBreakEditor(dow)}
                                data-testid={`btn-add-break-${dow}`}
                                className="min-h-[34px] sm:min-h-0 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary transition-colors px-2.5 sm:px-2 py-1 sm:py-0.5 rounded border border-dashed border-border hover:border-primary"
                              >
                                <Coffee className="h-3 w-3" /> {t("provider_dashboard.scheduler_add_break", "Add break")}
                              </button>
                              <button
                                type="button"
                                onClick={() => addWindow(dow)}
                                data-testid={`btn-add-window-${dow}`}
                                className="min-h-[34px] sm:min-h-0 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary transition-colors px-2.5 sm:px-2 py-1 sm:py-0.5 rounded border border-dashed border-border hover:border-primary"
                              >
                                <Plus className="h-3 w-3" /> {t("provider_dashboard.scheduler_add_window", "Add window")}
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>

          {/* Save bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <p className="text-xs text-muted-foreground">
              {hasChanges
                ? t("provider_dashboard.scheduler_days_modified", "{{count}} day(s) modified", { count: dirtyDays.size })
                : t("provider_dashboard.scheduler_no_pending_changes", "No pending changes")}
            </p>
            <Button
              onClick={saveSchedule}
              disabled={isSaving}
              data-testid="btn-save-schedule"
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0 min-w-[130px]"
            >
              {isSaving
                ? <><Loader2 className="h-4 w-4 animate-spin me-2" /> {t("provider_dashboard.scheduler_saving", "Saving…")}</>
                : <><Save className="h-4 w-4 me-2" /> {t("provider_dashboard.scheduler_save", "Save Schedule")}</>}
            </Button>
          </div>
        </TabsContent>

        {/* ── TIME OFF TAB ──────────────────────────────────────────────── */}
        <TabsContent value="timeoff" className="space-y-4">
          <TimedBreakBlocksPanel providerId={provider?.id} />
          <TimeOffManagerPanel />
          <AvailabilityExceptionsCard />
        </TabsContent>

        {/* ── SETTINGS TAB ─────────────────────────────────────────────── */}
        <TabsContent value="settings" className="space-y-4">
          <SlotSettingsPanel
            providerId={provider?.id}
            slotDuration={slotDuration} setSlotDuration={setSlotDuration}
            bufferBefore={bufferBefore}  setBufferBefore={setBufferBefore}
            bufferAfter={bufferAfter}    setBufferAfter={setBufferAfter}
            onApplyToAllWindows={applyDefaultsToEnabledDays}
          />
          <CancellationPolicyCard />
          <WorkloadControlsCard provider={provider} />
        </TabsContent>

        {/* ── INSIGHTS TAB ─────────────────────────────────────────────── */}
        <TabsContent value="insights" className="space-y-4">
          <InsightsPanel
            weekMatrix={matrix}
            weekSummary={weekSummary}
            totalHours={totalHours}
            enabledDays={enabledDays}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
