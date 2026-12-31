import { useState, useEffect, useCallback } from "react";
import {
  Activity,
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Check,
  ClipboardList,
  ClipboardPlus,
  CreditCard,
  FileCheck2,
  HeartPulse,
  LogIn,
  Megaphone,
  MessageSquare,
  PhoneCall,
  Pill,
  Plus,
  RefreshCcw,
  ShieldAlert,
  Stethoscope,
  TrendingUp,
  Users,
  Video,
  Wallet,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/datetime";
import { QuickVitalsDrawer } from "@/components/ai/quick-vitals-drawer";
import { ClinicalQuickIntake } from "@/components/ai/clinical-quick-intake";

export interface ClinicalStationResponse {
  role: "admin" | "provider" | "patient";
  displayName: string;
  currency: string;
  data: any;
}

interface ClinicalStationHubProps {
  isAuthenticated: boolean;
  role: "admin" | "provider" | "patient" | "guest";
  lang: string;
  currency: string;
  isRtl: boolean;
  expanded?: boolean;
  onRunPrompt: (prompt: string) => void;
  onNavigate?: (path: string) => void;
  onSignIn?: () => void;
}

function CoordinatorAvatar({ className = "h-12 w-12" }: { className?: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div
        className={`${className} rounded-xl bg-teal-600/90 text-white grid place-items-center shrink-0 ring-2 ring-white/80 dark:ring-slate-900`}
        aria-hidden="true"
      >
        <Stethoscope className="h-5 w-5" />
      </div>
    );
  }
  return (
    <img
      src="/clinical-assistant/portrait.jpg"
      alt="GoldenLife clinical care coordinator"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`${className} rounded-xl object-cover object-top shrink-0 ring-2 ring-white/80 dark:ring-slate-900 bg-teal-950/20`}
    />
  );
}

export function ClinicalStationHub({
  isAuthenticated,
  role,
  lang,
  currency,
  isRtl,
  expanded = false,
  onRunPrompt,
  onNavigate,
  onSignIn,
}: ClinicalStationHubProps) {
  const [station, setStation] = useState<ClinicalStationResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [backdropFailed, setBackdropFailed] = useState(false);
  const [showVitals, setShowVitals] = useState(false);
  const [showIntake, setShowIntake] = useState(false);
  const [checkedMeds, setCheckedMeds] = useState<Record<string, "saving" | "done">>({});

  const loadSnapshot = useCallback(async () => {
    if (!isAuthenticated) {
      setStation(null);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ lang, currency });
      const res = await fetch(`/api/ai/clinical-station?${qs.toString()}`, {
        credentials: "include",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ClinicalStationResponse;
      setStation(json);
    } catch {
      setError("Live care data is temporarily unavailable.");
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated, lang, currency]);

  useEffect(() => {
    loadSnapshot();
  }, [loadSnapshot]);

  async function markMedTaken(medId: string) {
    if (checkedMeds[medId]) return;
    setCheckedMeds((p) => ({ ...p, [medId]: "saving" }));
    const now = new Date();
    try {
      const res = await fetch("/api/medication-logs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          medicationId: medId,
          scheduledDate: now.toISOString().slice(0, 10),
          scheduledTime: now.toISOString().slice(11, 16),
          status: "taken",
        }),
      });
      if (!res.ok) throw new Error("failed");
      setCheckedMeds((p) => ({ ...p, [medId]: "done" }));
    } catch {
      setCheckedMeds((p) => {
        const next = { ...p };
        delete next[medId];
        return next;
      });
    }
  }

  const effectiveRole = isAuthenticated ? (station?.role || role) : "guest";
  const firstName = station?.displayName?.split(/\s+/)[0] || "";
  const data = station?.data || null;

  const heroTitle =
    effectiveRole === "admin"
      ? firstName
        ? `Operations desk · ${firstName}`
        : "Hospital Operations Desk"
      : effectiveRole === "provider"
        ? firstName
          ? `Shift station · ${firstName}`
          : "Clinical Shift Station"
        : effectiveRole === "guest"
          ? "GoldenLife Care Station"
          : firstName
            ? `Good day, ${firstName}`
            : "Your Care Station";

  const heroSubtitle =
    effectiveRole === "admin"
      ? "Live queues, compliance alerts, growth trends & platform controls"
      : effectiveRole === "provider"
        ? "Today's schedule, confirmations, clinical notes, earnings & reviews"
        : effectiveRole === "guest"
          ? "Interactive clinic concierge for bookings, visit types, and pricing"
          : "Live visits, vitals logging, medications & one-tap care coordination";

  const actionCards =
    effectiveRole === "admin"
      ? [
          {
            key: "adm_triage",
            icon: ClipboardList,
            title: "Full Triage Sweep",
            subtitle: "Analyze all pending queues & blockers",
            prompt:
              "Run a full cross-queue triage sweep covering pending documents, providers, services, payouts, disputes, tickets, reviews, and recent error events. Present a clear summary table and prioritize what I should handle first.",
          },
          {
            key: "adm_finance",
            icon: Wallet,
            title: "30-Day Revenue",
            subtitle: "KPIs, payouts, and dispute volume",
            prompt:
              "Generate a 30-day financial summary report alongside current pending payouts and open disputes.",
          },
          {
            key: "adm_growth",
            icon: TrendingUp,
            title: "7-Day Growth",
            subtitle: "Compare bookings & users vs last week",
            prompt:
              "Show the 7-day growth and retention snapshot comparing new users, appointments, completed visits, and new provider applications.",
          },
          {
            key: "adm_audit",
            icon: ShieldAlert,
            title: "Audit & Health",
            subtitle: "Disputes, tickets, bugs, and logs",
            prompt:
              "Check open disputes, urgent support tickets, open bug reports, and the latest 10 audit log entries.",
          },
        ]
      : effectiveRole === "provider"
        ? [
            {
              key: "prov_brief",
              icon: Stethoscope,
              title: "Daily Briefing",
              subtitle: "Schedule, alerts & pending actions",
              prompt:
                "Run my daily shift briefing including today's appointments, pending confirmations, available wallet balance, unread notifications, and unanswered reviews.",
            },
            {
              key: "prov_appts",
              icon: CalendarClock,
              title: "Appointments",
              subtitle: "Upcoming visits & group sessions",
              prompt: "Show my upcoming appointments and hosted group sessions with seat counts.",
            },
            {
              key: "prov_notes",
              icon: FileCheck2,
              title: "Patient Notes",
              subtitle: "Review recent private clinical notes",
              prompt: "List my most recent private patient notes with dates and patient names.",
            },
            {
              key: "prov_reviews",
              icon: MessageSquare,
              title: "Reviews & Replies",
              subtitle: "Audit feedback & draft responses",
              prompt:
                "List my recent reviews, highlight any that need a reply, and suggest concise replies I can approve.",
            },
          ]
        : effectiveRole === "guest"
          ? [
              {
                key: "guest_book",
                icon: CalendarClock,
                title: "How Booking Works",
                subtitle: "Step-by-step appointment guide",
                prompt: "How do I find a specialist and book an appointment on GoldenLife?",
              },
              {
                key: "guest_visits",
                icon: Stethoscope,
                title: "Visit Types & Care",
                subtitle: "Clinic, video call, and home visits",
                prompt: "What visit types are available on GoldenLife and how do video consultations work?",
              },
              {
                key: "guest_pricing",
                icon: CreditCard,
                title: "Pricing & Payments",
                subtitle: "Invoices, wallet, and cancellations",
                prompt: "How do pricing, wallet payments, invoices, and cancellations work on GoldenLife?",
              },
              {
                key: "guest_signin",
                icon: LogIn,
                title: "Personal Station",
                subtitle: "Sign in for visits, vitals & meds",
                prompt: "",
                isSignIn: true,
              },
            ]
          : [
              {
                key: "pt_intake",
                icon: ClipboardPlus,
                title: "Pre-Visit Intake",
                subtitle: "Guided specialty match & safety check",
                prompt: "",
                isIntake: true,
              },
              {
                key: "pt_visits",
                icon: CalendarClock,
                title: "Visits & Waitlist",
                subtitle: "Appointments, video room & alerts",
                prompt: "Show my upcoming appointments, upcoming video visit, and active waitlist entries.",
              },
              {
                key: "pt_meds",
                icon: Pill,
                title: "Meds & History",
                subtitle: "Active meds, Rx & medical history",
                prompt:
                  "Show my active medications, recent prescriptions, medical history, and latest health metrics in clean tables.",
              },
              {
                key: "pt_wallet",
                icon: CreditCard,
                title: "Wallet & Ledger",
                subtitle: "Balance, transactions & referrals",
                prompt: "Show my wallet balance, recent wallet transactions, invoices, and referral code status.",
              },
            ];

  const nextAppt = effectiveRole === "patient" ? data?.upcomingAppointments?.[0] : null;
  const videoVisit = effectiveRole === "patient" ? data?.upcomingVideoVisit : null;
  const latestMetric = effectiveRole === "patient" ? data?.latestHealthMetric : null;
  const activeMeds = effectiveRole === "patient" && Array.isArray(data?.activeMedications) ? data.activeMedications : [];
  const announcements = effectiveRole === "patient" && Array.isArray(data?.announcements) ? data.announcements : [];
  const adminCounts = effectiveRole === "admin" ? data?.counts : null;
  const todayAppts = effectiveRole === "provider" && Array.isArray(data?.todayAppointments) ? data.todayAppointments : [];

  return (
    <div className={`space-y-3.5 ${expanded ? "max-w-3xl mx-auto" : ""}`} data-testid="clinical-station-hub">
      {/* Clinical Atrium Hero Banner */}
      <div className="relative overflow-hidden rounded-xl border border-teal-900/15 dark:border-teal-800/40 bg-teal-950 text-white">
        {!backdropFailed && (
          <img
            src="/clinical-assistant/backdrop.jpg"
            alt="Modern calm healthcare clinic atrium"
            referrerPolicy="no-referrer"
            onError={() => setBackdropFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-35"
          />
        )}
        <div
          className="absolute inset-0 bg-gradient-to-br from-teal-950/90 via-teal-900/80 to-slate-950/90"
          aria-hidden="true"
        />
        <div className="relative p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <CoordinatorAvatar className="h-12 w-12" />
            <div className="min-w-0">
              <div className="text-[11px] text-teal-200/90 font-medium tracking-tight truncate">
                GoldenLife Clinical Concierge
              </div>
              <h2 className="text-base font-semibold tracking-tight leading-snug text-white truncate">
                {heroTitle}
              </h2>
              <p className="text-[11.5px] text-teal-100/80 leading-snug line-clamp-1 mt-0.5">
                {heroSubtitle}
              </p>
            </div>
          </div>
          {isAuthenticated && (
            <button
              type="button"
              onClick={loadSnapshot}
              disabled={loading}
              title="Refresh live data"
              className="h-8 w-8 shrink-0 grid place-items-center rounded-lg bg-white/10 hover:bg-white/20 text-teal-50 transition-colors"
              data-testid="button-station-refresh"
            >
              <RefreshCcw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {/* Zero-token live loading / error state */}
      {isAuthenticated && error && (
        <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 px-3 py-2 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Inline Zero-Token Drawers */}
      {showIntake && effectiveRole === "patient" && (
        <ClinicalQuickIntake
          onClose={() => setShowIntake(false)}
          onSubmitPrompt={(prompt) => {
            setShowIntake(false);
            onRunPrompt(prompt);
          }}
        />
      )}

      {showVitals && effectiveRole === "patient" && (
        <QuickVitalsDrawer
          onClose={() => setShowVitals(false)}
          onSaved={() => {
            loadSnapshot();
          }}
        />
      )}

      {isAuthenticated && loading && !data && (
        <div className="grid grid-cols-2 gap-2.5" aria-busy="true">
          <div className="h-16 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50" />
          <div className="h-16 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50" />
          <div className="h-16 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50" />
          <div className="h-16 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900/50" />
        </div>
      )}

      {/* PATIENT LIVE CARE SNAPSHOT (0 LLM tokens) */}
      {isAuthenticated && effectiveRole === "patient" && data && (
        <div className="space-y-3">
          {/* Active clinic announcement banner (if any) */}
          {announcements.length > 0 && (
            <div className="rounded-lg border border-teal-200/80 dark:border-teal-900/50 bg-teal-50/50 dark:bg-teal-950/25 px-3 py-2 flex items-start gap-2 text-[11px] text-teal-950 dark:text-teal-100">
              <Megaphone className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
              <div className="min-w-0 leading-snug">
                <span className="font-semibold">{announcements[0].title}:</span>{" "}
                <span className="text-teal-900/80 dark:text-teal-200/80">{announcements[0].message}</span>
              </div>
            </div>
          )}

          {/* Upcoming Video Visit Quick Join */}
          {videoVisit && (
            <div className="rounded-xl border border-teal-300/70 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/40 px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="h-8 w-8 rounded-lg bg-teal-700 text-white grid place-items-center shrink-0">
                  <Video className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-teal-950 dark:text-teal-50 truncate">
                    Video visit · {videoVisit.providerName}
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-teal-800/80 dark:text-teal-300">
                    {formatDate(videoVisit.date) || videoVisit.date} {videoVisit.startTime}
                  </div>
                </div>
              </div>
              {onNavigate && (
                <Button
                  size="sm"
                  onClick={() => onNavigate(videoVisit.joinPath)}
                  className="h-7 px-3 text-xs bg-teal-700 hover:bg-teal-800 text-white rounded-lg shrink-0"
                >
                  Join room
                </Button>
              )}
            </div>
          )}

          {/* Next Visit Card */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 p-3.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <span className="text-[11px] font-medium text-teal-700 dark:text-teal-400">
                Next scheduled visit
              </span>
              {nextAppt?.visitType && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 capitalize">
                  {nextAppt.visitType} · {nextAppt.status}
                </span>
              )}
            </div>
            {nextAppt ? (
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                    {nextAppt.providerName || "Healthcare provider"}
                  </div>
                  <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
                    {nextAppt.serviceName || "Consultation"}
                  </div>
                </div>
                <div className="text-end shrink-0">
                  <div className="font-mono text-xs font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                    {formatDate(nextAppt.date) || nextAppt.date}
                  </div>
                  <div className="font-mono text-[11px] tabular-nums text-teal-700 dark:text-teal-400">
                    {nextAppt.startTime || "—"}
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-slate-600 dark:text-slate-400">
                  No upcoming visits booked yet.
                </div>
                <button
                  type="button"
                  onClick={() => setShowIntake(true)}
                  className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline shrink-0"
                >
                  Start intake
                </button>
              </div>
            )}
          </div>

          {/* Latest Vitals Strip with Inline + Log Button */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
            <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <HeartPulse className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                Latest vitals
                <span className="font-mono text-[10.5px] tabular-nums text-slate-400 dark:text-slate-500">
                  · {latestMetric?.measuredAt || "None"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setShowVitals((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-teal-700 dark:text-teal-400 hover:text-teal-900 dark:hover:text-teal-200 transition-colors"
                data-testid="button-open-quick-vitals"
              >
                <Plus className="h-3 w-3" />
                Log vitals
              </button>
            </div>
            <div className="grid grid-cols-4 divide-x rtl:divide-x-reverse divide-slate-100 dark:divide-slate-800/80">
              <div className="p-2.5 text-center">
                <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {latestMetric?.bloodPressure || "—"}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">BP</div>
              </div>
              <div className="p-2.5 text-center">
                <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {latestMetric?.heartRate != null ? latestMetric.heartRate : "—"}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">bpm</div>
              </div>
              <div className="p-2.5 text-center">
                <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {latestMetric?.weightKg != null ? latestMetric.weightKg : "—"}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">kg</div>
              </div>
              <div className="p-2.5 text-center">
                <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                  {latestMetric?.oxygenSaturation != null ? `${latestMetric.oxygenSaturation}%` : "—"}
                </div>
                <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">SpO₂</div>
              </div>
            </div>
          </div>

          {/* One-Tap Medication Check-Off Strip */}
          {activeMeds.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-[11px] font-medium text-slate-700 dark:text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Pill className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                  Active medications
                </span>
                <span className="text-[10.5px] text-slate-400">Tap to log dose</span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {activeMeds.slice(0, 3).map((m: any) => {
                  const st = checkedMeds[m.id];
                  return (
                    <div key={m.id} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <span className="font-medium text-slate-900 dark:text-slate-100">{m.name}</span>
                        {m.dosage && (
                          <span className="text-slate-500 dark:text-slate-400"> · {m.dosage}</span>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={Boolean(st)}
                        onClick={() => markMedTaken(m.id)}
                        className={`h-6 px-2 rounded-md text-[10.5px] font-medium inline-flex items-center gap-1 transition-colors shrink-0 ${
                          st === "done"
                            ? "bg-teal-50 dark:bg-teal-950/60 text-teal-700 dark:text-teal-300"
                            : "border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-600 hover:text-teal-700 dark:hover:text-teal-300"
                        }`}
                      >
                        <Check className="h-3 w-3" />
                        {st === "done" ? "Logged" : st === "saving" ? "…" : "Taken"}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Care Summary Inline Row (zero pills) */}
          <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 px-1 text-[11px] text-slate-600 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Wallet className="h-3 w-3 text-teal-600 dark:text-teal-400" />
              <span className="font-mono font-medium tabular-nums text-slate-900 dark:text-slate-100">
                {data.walletBalance || "—"}
              </span>
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="inline-flex items-center gap-1">
              <Activity className="h-3 w-3 text-teal-600 dark:text-teal-400" />
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {data.unreadNotifications ?? 0}
              </span>{" "}
              alerts
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="h-3 w-3 text-teal-600 dark:text-teal-400" />
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {data.activeWaitlistCount ?? 0}
              </span>{" "}
              waitlist
            </span>
            <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">·</span>
            <span className="inline-flex items-center gap-1">
              <Users className="h-3 w-3 text-teal-600 dark:text-teal-400" />
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">
                {data.familyMembersCount ?? 0}
              </span>{" "}
              family
            </span>
          </div>
        </div>
      )}

      {/* PROVIDER LIVE SHIFT BOARD (0 LLM tokens) */}
      {isAuthenticated && effectiveRole === "provider" && data && (
        <div className="space-y-3">
          <div className="grid grid-cols-4 divide-x rtl:divide-x-reverse divide-slate-200 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 overflow-hidden">
            <div className="p-2.5 text-center">
              <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {data.todayCount ?? 0}
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">Today</div>
            </div>
            <div className="p-2.5 text-center">
              <div className="font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {data.pendingConfirmations ?? 0}
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">Pending</div>
            </div>
            <div className="p-2.5 text-center">
              <div className="font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                {Array.isArray(data.unansweredReviews) ? data.unansweredReviews.length : 0}
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">Reviews</div>
            </div>
            <div className="p-2.5 text-center">
              <div className="font-mono text-xs font-semibold tabular-nums text-teal-700 dark:text-teal-400 truncate">
                {data.walletBalance || "—"}
              </div>
              <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5">Balance</div>
            </div>
          </div>

          {todayAppts.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 divide-y divide-slate-200/80 dark:divide-slate-800">
              {todayAppts.slice(0, 4).map((a: any) => (
                <div key={a.appointmentId || a.number} className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {a.patientName || "Patient"}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {a.serviceName || "Visit"} · {a.visitType}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums text-teal-700 dark:text-teal-400 shrink-0">
                    {a.time}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ADMIN LIVE HOSPITAL QUEUE BOARD (0 LLM tokens) */}
      {isAuthenticated && effectiveRole === "admin" && adminCounts && (
        <div className="space-y-3">
          <div className="grid grid-cols-4 gap-2">
            {[
              { label: "Docs", value: adminCounts.pendingDocuments },
              { label: "Providers", value: adminCounts.pendingProviders },
              { label: "Services", value: adminCounts.pendingServiceRequests },
              { label: "Payouts", value: adminCounts.pendingPayouts },
              { label: "Disputes", value: adminCounts.openDisputes },
              { label: "Tickets", value: adminCounts.openTickets },
              { label: "Reviews", value: adminCounts.pendingReviews },
              { label: "Today", value: adminCounts.todayAppointments },
            ].map((item) => {
              const num = Number(item.value || 0);
              return (
                <div
                  key={item.label}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 px-2.5 py-2 text-center"
                >
                  <div
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      num > 0 && item.label !== "Today"
                        ? "text-teal-700 dark:text-teal-400"
                        : "text-slate-900 dark:text-slate-100"
                    }`}
                  >
                    {num}
                  </div>
                  <div className="text-[10.5px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                    {item.label}
                  </div>
                </div>
              );
            })}
          </div>
          {Array.isArray(data?.recentErrors) && data.recentErrors.length > 0 && (
            <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-3 py-2 text-[11px] text-rose-900 dark:text-rose-200 space-y-0.5">
              <div className="font-medium flex items-center gap-1.5">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                Recent system alerts ({data.recentErrors.length})
              </div>
              <div className="truncate opacity-90">
                {data.recentErrors[0].source}: {data.recentErrors[0].message}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 2×2 Kiosk Action Cards */}
      <div className="grid grid-cols-2 gap-2.5">
        {actionCards.map((card) => {
          const Icon = card.icon;
          const handleClick = () => {
            if ((card as any).isSignIn && onSignIn) {
              onSignIn();
              return;
            }
            if ((card as any).isIntake) {
              setShowIntake(true);
              setShowVitals(false);
              return;
            }
            onRunPrompt(card.prompt);
          };
          return (
            <button
              key={card.key}
              type="button"
              onClick={handleClick}
              className={`group rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 hover:border-teal-600/60 dark:hover:border-teal-500/60 hover:bg-teal-50/40 dark:hover:bg-teal-950/25 p-3.5 flex flex-col justify-between gap-2.5 text-start transition-colors min-h-[100px] ${
                isRtl ? "text-right" : "text-left"
              }`}
              data-testid={`button-station-card-${card.key}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="h-8 w-8 rounded-lg bg-teal-50 dark:bg-teal-950/80 text-teal-700 dark:text-teal-300 grid place-items-center shrink-0">
                  <Icon className="h-4 w-4" />
                </div>
                <ArrowRight
                  className={`h-3.5 w-3.5 text-slate-300 dark:text-slate-600 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors mt-1 ${
                    isRtl ? "rotate-180" : ""
                  }`}
                />
              </div>
              <div className="min-w-0">
                <div className="text-[12.5px] font-semibold text-slate-900 dark:text-slate-100 leading-tight">
                  {card.title}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5 line-clamp-2">
                  {card.subtitle}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Guest sign-in callout */}
      {!isAuthenticated && onSignIn && (
        <div className="rounded-xl border border-teal-200/80 dark:border-teal-900/60 bg-teal-50/60 dark:bg-teal-950/30 px-3.5 py-2.5 flex items-center justify-between gap-3">
          <span className="text-[11.5px] text-teal-950 dark:text-teal-100 leading-snug">
            Sign in to view your live appointments, vitals, medications, and wallet.
          </span>
          <Button
            size="sm"
            onClick={onSignIn}
            className="h-7 px-3 text-xs shrink-0 bg-teal-700 hover:bg-teal-800 text-white rounded-lg"
            data-testid="button-station-signin"
          >
            <LogIn className="h-3 w-3 me-1.5" />
            Sign in
          </Button>
        </div>
      )}

      {/* Calm hospital safety notice */}
      {effectiveRole !== "admin" && (
        <div className="rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-900/40 px-3 py-2 flex items-start gap-2 text-[10.5px] leading-relaxed text-slate-500 dark:text-slate-400">
          <PhoneCall className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
          <span>
            For urgent medical emergencies, call <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">112</strong> or{" "}
            <strong className="font-mono tabular-nums text-slate-700 dark:text-slate-200">115</strong> immediately. This station coordinates care and account actions — not medical diagnoses.
          </span>
        </div>
      )}
    </div>
  );
}
