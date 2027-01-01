import { useEffect, useMemo, useState } from "react";
import { useParams, useLocation, Link } from "wouter";
import { useQuery, useMutation } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useTranslation } from "react-i18next";
import { localizePersonName, localizePlace } from "@shared/display-localization";
import { reportStatusLabel } from "@/lib/report-localization";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { StatusBadge } from "@/components/ui/status-badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Separator } from "@/components/ui/separator";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  CheckCircle2,
  Calendar as CalendarIcon,
  Clock,
  MapPin,
  Video,
  Building2,
  User as UserIcon,
  Copy,
  Check,
  Download,
  CalendarPlus,
  RefreshCw,
  X,
  FileText,
  Mail,
  MessageSquare,
  ArrowRight,
  AlertCircle,
  Banknote,
  Landmark,
  Loader2,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";
import { buildLoginRedirectUrl, getRoleHomePath } from "@/lib/navigation";
import { formatDate } from "@/lib/datetime";
import {
  useCurrency,
  formatInCurrency,
  resolveBookingCurrency,
  formatNativeWithUsd,
} from "@/lib/currency";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { AppointmentActionDialog, type AppointmentAction } from "@/components/appointment/AppointmentActionDialog";
import { GoogleMapEmbed } from "@/components/location/GoogleMapEmbed";
import { localizeMedicalTerm } from "@/lib/medical-localization";

/* ── ICS / Google Calendar helpers ────────────────────────────────── */

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

/** Format an ISO UTC instant as an iCalendar UTC string: YYYYMMDDTHHMMSSZ */
function formatUtcForCal(isoUtc: string): string {
  const d = new Date(isoUtc);
  if (isNaN(d.getTime())) return "";
  return (
    `${d.getUTCFullYear()}` +
    `${pad2(d.getUTCMonth() + 1)}` +
    `${pad2(d.getUTCDate())}` +
    `T${pad2(d.getUTCHours())}` +
    `${pad2(d.getUTCMinutes())}` +
    `${pad2(d.getUTCSeconds())}Z`
  );
}

/**
 * Format a calendar datetime string.
 * Prefers the authoritative UTC instant (startAtUtc / endAtUtc) to produce a
 * globally-correct `YYYYMMDDTHHMMSSZ` string.  Falls back to floating local
 * time (`YYYYMMDDTHHMMSS`, no timezone indicator) for legacy appointments that
 * lack start_at/end_at — those already played out correctly on same-TZ devices.
 */
function formatCalDt(utcIso: string | null | undefined, date: string, time: string): string {
  if (utcIso) {
    const s = formatUtcForCal(utcIso);
    if (s) return s;
  }
  // Floating local-time fallback (no Z, no TZID)
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  return `${y}${pad2(m)}${pad2(d)}T${pad2(hh)}${pad2(mm)}00`;
}

function buildGoogleCalendarUrl(opts: {
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  startAtUtc?: string | null;
  endAtUtc?: string | null;
  details?: string;
  location?: string;
}) {
  const start = formatCalDt(opts.startAtUtc, opts.date, opts.startTime);
  const end   = formatCalDt(opts.endAtUtc,   opts.date, opts.endTime);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: opts.title,
    dates: `${start}/${end}`,
  });
  if (opts.details) params.set("details", opts.details);
  if (opts.location) params.set("location", opts.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function buildIcsContent(opts: {
  uid: string;
  title: string;
  date: string;
  startTime: string;
  endTime: string;
  startAtUtc?: string | null;
  endAtUtc?: string | null;
  description?: string;
  location?: string;
}) {
  const escape = (s: string) =>
    s.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/,/g, "\\,").replace(/;/g, "\\;");
  const dtStart = formatCalDt(opts.startAtUtc, opts.date, opts.startTime);
  const dtEnd   = formatCalDt(opts.endAtUtc,   opts.date, opts.endTime);
  const dtStamp =
    new Date()
      .toISOString()
      .replace(/[-:]/g, "")
      .replace(/\.\d{3}/, "");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//GoldenLife//Booking//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:${opts.uid}@goldenlife.health`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${escape(opts.title)}`,
    opts.description ? `DESCRIPTION:${escape(opts.description)}` : "",
    opts.location ? `LOCATION:${escape(opts.location)}` : "",
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .filter(Boolean)
    .join("\r\n");
}

function downloadIcs(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/* ── Page ─────────────────────────────────────────────────────────── */

export default function BookingConfirmation() {
  const params = useParams<{ appointmentId: string }>();
  const appointmentId = params.appointmentId;
  const [, navigate] = useLocation();
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  const { toast } = useToast();
  const { isAuthenticated, isLoading: authLoading, user } = useAuth();
  const { format: fmtMoney, formatConverted } = useCurrency();
  const [copied, setCopied] = useState(false);
  const [downloadingInvoice, setDownloadingInvoice] = useState(false);
  const [downloadingPlatformInvoice, setDownloadingPlatformInvoice] = useState(false);

  useEffect(() => {
    if (!authLoading && !isAuthenticated) {
      navigate(buildLoginRedirectUrl(), { replace: true });
    }
  }, [authLoading, isAuthenticated, navigate]);

  const stripeSuccess =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("stripe") === "success";
  const stripeSessionId =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("session_id")
      : null;

  const {
    data: appointmentData,
    isLoading,
    isError,
    error,
  } = useQuery<any>({
    queryKey: QK.appointment(appointmentId!),
    enabled: !!appointmentId && isAuthenticated,
    // Stripe redirects can arrive before the webhook request finishes. Poll
    // only that redirect, and stop as soon as the appointment is paid.
    refetchInterval: (query) => {
      const currentAppointment = query.state.data as any;
      return stripeSuccess && currentAppointment?.payment?.status !== "paid" ? 2000 : false;
    },
  });
  const appt: any = appointmentData;

  const { data: invoiceBundle } = useQuery<{ documents?: Array<{ invoiceType?: string | null }> } | null>({
    queryKey: ["/api/invoices/appointment", appointmentId],
    queryFn: async () => {
      const res = await fetch(`/api/invoices/appointment/${encodeURIComponent(appointmentId!)}`, {
        credentials: "include",
      });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: !!appointmentId && isAuthenticated && user?.role !== "provider" && appt?.status === "completed",
    staleTime: 60_000,
  });
  const hasPlatformFeeInvoice =
    user?.role !== "provider" &&
    Boolean(invoiceBundle?.documents?.some((d) => (d.invoiceType || "service_invoice") === "platform_fee_invoice"));

  // The success redirect is a second, verified reconciliation path for
  // delayed/misconfigured webhooks. The server verifies the session with
  // Stripe, so the browser cannot mark a payment paid by itself.
  const stripeConfirmMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest("POST", `/api/appointments/${appointmentId}/stripe-confirm`, {
        sessionId: stripeSessionId,
      });
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK.appointment(appointmentId!) });
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/patient"] });
      queryClient.invalidateQueries({ queryKey: ["/api/appointments/provider"] });
    },
  });

  useEffect(() => {
    if (
      stripeSuccess &&
      stripeSessionId &&
      appointmentId &&
      appt?.payment?.status !== "paid" &&
      !stripeConfirmMutation.isPending &&
      !stripeConfirmMutation.isSuccess &&
      !stripeConfirmMutation.isError
    ) {
      stripeConfirmMutation.mutate();
    }
  }, [
    stripeSuccess,
    stripeSessionId,
    appointmentId,
    appt?.payment?.status,
    stripeConfirmMutation.isPending,
    stripeConfirmMutation.isSuccess,
    stripeConfirmMutation.isError,
  ]);

  // Unified appointment action dialog state
  const [actionTarget, setActionTarget] = useState<AppointmentAction | null>(null);
  const [cancelDefaultSessionIds, setCancelDefaultSessionIds] = useState<string[] | undefined>(undefined);
  const openCancelDialog = (ids?: string[]) => {
    setCancelDefaultSessionIds(ids);
    setActionTarget("cancel");
  };

  /* ── Derived display values ────────────────────────────────────── */

  const providerName = useMemo(() => {
    if (!appt?.provider?.user) return t("booking_confirmation.practitioner_fallback", "Practitioner");
    const u = appt.provider.user;
    const raw = `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim();
    return raw ? localizePersonName(raw, activeLng) : (u.email || t("booking_confirmation.practitioner_fallback", "Practitioner"));
  }, [appt, t, activeLng]);

  const serviceName =
    (appt as any)?.servicePackage?.name ||
    (appt as any)?.pricingBreakdown?.servicePackageName ||
    localize(appt?.service?.name) ||
    t("booking_confirmation.consultation_fallback", "Consultation");

  const visitTypeLabel = (() => {
    switch (appt?.visitType) {
      case "online":
        return t("booking_confirmation.visit_online", "Online consultation");
      case "home":
        return t("booking_confirmation.visit_home", "Home visit");
      case "clinic":
        return t("booking_confirmation.visit_clinic", "In-clinic visit");
      default:
        return appt?.visitType || "";
    }
  })();

  const localizeConfirmationLine = (label: string): string => {
    const trimmed = String(label ?? "").trim();
    const normalized = trimmed.toLowerCase();
    const exact: Record<string, [string, string]> = {
      "base price": ["patient_sweep.booking_base_price", "Base price"],
      "platform fee": ["patient_sweep.booking_platform_fee", "Platform fee"],
      "service tax": ["patient_sweep.booking_service_tax_label", "Service tax"],
      "platform tax": ["patient_sweep.booking_platform_tax_label", "Platform tax"],
      "total tax": ["patient_sweep.booking_total_tax", "Total tax"],
      "member discount": ["patient_sweep.booking_member_discount", "Member discount"],
      "promo discount": ["patient_sweep.booking_promo_discount", "Promo discount"],
      "clinic fee": ["patient_sweep.booking_clinic_fee", "Clinic fee"],
      "home visit fee": ["patient_sweep.booking_home_visit_fee", "Home visit fee"],
      "telemedicine fee": ["patient_sweep.booking_telemedicine_fee", "Telemedicine fee"],
    };
    const match = exact[normalized];
    if (match) return String(t(match[0], match[1]));
    const serviceTax = trimmed.match(/^service tax\s*\((.+)\)$/i);
    if (serviceTax) {
      const cleanRate = serviceTax[1].replace(/\s*[%٪]\s*$/g, "").trim();
      return String(t("patient_sweep.booking_service_tax", "Service tax ({{rate}}%)", { rate: cleanRate }));
    }
    const platformTax = trimmed.match(/^platform tax\s*\((.+)\)$/i);
    if (platformTax) {
      const cleanRate = platformTax[1].replace(/\s*[%٪]\s*$/g, "").trim();
      return String(t("patient_sweep.booking_platform_tax", "Platform tax ({{rate}}%)", { rate: cleanRate }));
    }
    const promo = trimmed.match(/^promo\s*\((.+)\)$/i);
    if (promo) return `${t("patient_sweep.booking_promo_discount", "Promo discount")} (${promo[1]})`;
    return trimmed;
  };

  const localizePaymentStatus = (status: string): string => {
    const normalized = status.toLowerCase();
    const statusKeys: Record<string, [string, string]> = {
      paid: ["booking_confirmation.payment_paid", "Paid"],
      completed: ["booking_confirmation.payment_completed", "Completed"],
      pending: ["booking_confirmation.payment_pending", "Pending"],
      failed: ["booking_confirmation.payment_failed", "Failed"],
      refunded: ["booking_confirmation.payment_refunded", "Refunded"],
      cancelled: ["booking_confirmation.payment_cancelled", "Cancelled"],
    };
    const match = statusKeys[normalized];
    return match ? String(t(match[0], match[1])) : status;
  };

  const visitIcon =
    appt?.visitType === "online" ? Video : appt?.visitType === "home" ? MapPin : Building2;

  const prettyDate = useMemo(() => {
    if (!appt?.date) return "";
    return formatDate(`${appt.date}T12:00:00`, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    }) || appt.date;
  }, [appt]);

  const locationLine: string | null = useMemo(() => {
    if (!appt) return null;
    if (appt.visitType === "home") return appt.patientAddress ? localizePlace(appt.patientAddress, activeLng) : null;
    if (appt.visitType === "clinic") {
      const raw = appt.provider?.primaryServiceLocation || appt.provider?.city || null;
      return raw ? localizePlace(raw, activeLng) : null;
    }
    return null;
  }, [appt, activeLng]);

  const rawLat =
    appt?.visitType === "home"
      ? appt?.patientLatitude
      : appt?.visitType === "clinic"
        ? (appt?.provider as any)?.latitude
        : null;
  const rawLng =
    appt?.visitType === "home"
      ? appt?.patientLongitude
      : appt?.visitType === "clinic"
        ? (appt?.provider as any)?.longitude
        : null;
  const lat: number | null = rawLat != null && Number.isFinite(Number(rawLat)) ? Number(rawLat) : null;
  const lng: number | null = rawLng != null && Number.isFinite(Number(rawLng)) ? Number(rawLng) : null;
  const hasValidCoords =
    lat !== null &&
    lng !== null &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0);
  const mapAddress: string | null =
    appt?.visitType === "home"
      ? (appt?.patientAddress ?? null)
      : appt?.visitType === "clinic"
        ? (appt?.provider?.primaryServiceLocation || appt?.provider?.city || null)
        : null;
  const hasMap =
    (appt?.visitType === "home" || appt?.visitType === "clinic") &&
    (hasValidCoords || Boolean(mapAddress));

  const meetingLink: string | null = useMemo(() => {
    if (appt?.visitType !== "online") return null;
    if (!appointmentId) return null;
    if (typeof window === "undefined") return `/appointments/${appointmentId}`;
    return `${window.location.origin}/appointments/${appointmentId}`;
  }, [appt, appointmentId]);

  /* ── Pricing breakdown ─────────────────────────────────────────── */
  const total = Number(appt?.totalAmount ?? 0) || 0;
  const platformFee = Number(appt?.platformFeeAmount ?? 0) || 0;
  const promoDiscount = Number(appt?.promoDiscount ?? 0) || 0;
  const packageDiscountAmount = Number(appt?.packageDiscountAmount ?? 0) || 0;
  const totalSavings = promoDiscount + packageDiscountAmount;
  const taxAmount = Number(appt?.taxAmount ?? 0) || 0;
  const serviceTaxAmount = Number(appt?.serviceTaxAmount ?? 0) || 0;
  const platformTaxAmount = Number(appt?.platformTaxAmount ?? 0) || 0;

  const isAdminViewer = Boolean(
    user && ["admin", "global_admin", "regional_admin", "country_admin", "finance_admin"].includes(String(user.role)),
  );
  // All appointment amounts (total, priceLines) are in booking currency (HUF/IRR/USD).
  // Admins always see native booking currency directly; members see converted to display preference.
  const bookingCurrency = resolveBookingCurrency({
    bookingCurrency: (appt as any)?.bookingCurrency,
    displayCurrency: appt?.displayCurrency ?? (appt as any)?.payment?.displayCurrency,
    countryCode: (appt as any)?.countryCode ?? (appt as any)?.provider?.countryCode,
  });
  const fmtAmt = (n: number) =>
    isAdminViewer ? formatInCurrency(n, bookingCurrency) : formatConverted(n, bookingCurrency);
  const totalDualUsd = isAdminViewer
    ? formatNativeWithUsd(total, bookingCurrency, (appt as any)?.finalTotalUsd, (appt as any)?.exchangeRateUsed)
    : null;
  const canonicalPayment = (appt as any)?.payment;
  const displayPaymentStatus = canonicalPayment?.status as string | undefined;
  const displayPaymentMethod = String(canonicalPayment?.paymentMethod || "").toLowerCase();

  // Prefer the full JSONB breakdown stored at booking time; it contains
  // correct snapshots for every component (including zero-value lines).
  // For older appointments that don't have it we reconstruct from columns.
  type PriceLine = { label: string; amount: number };

  const priceLines: PriceLine[] = useMemo(() => {
    // ── Use stored snapshot when available (new appointments) ────────
    const stored = (appt as any)?.pricingBreakdown as
      | { lines?: PriceLine[] }
      | null
      | undefined;
    if (stored?.lines && stored.lines.length > 0) {
      // Show ALL stored lines — zero-amount lines are rendered as "Included" by the
      // line renderer so the patient can see every component of the price (no hidden breakups).
      // We only drop truly structural placeholders: lines with no label.
      let lines = stored.lines.filter(l => l.label?.trim());
      // Correct the platform fee line: stored snapshot from computeFinalPrice() uses
      // base.platformFee (pre-rule). The engine stores the overridden value in
      // appointments.platform_fee_amount. Update any 0-amount line from the column.
      lines = lines.map(l =>
        /platform\s*fee/i.test(l.label) && l.amount === 0 && platformFee > 0
          ? { ...l, amount: platformFee }
          : l,
      );
      // Re-inject platform fee from the column if there's no line at all
      const hasPlatformFeeLine = lines.some(l => l.label.toLowerCase().includes("platform"));
      if (!hasPlatformFeeLine && platformFee > 0) {
        const taxIdx = lines.findIndex(l => l.label.toLowerCase().startsWith("tax"));
        const insertAt = taxIdx >= 0 ? taxIdx : lines.length;
        lines = [
          ...lines.slice(0, insertAt),
          { label: "Platform fee", amount: platformFee },
          ...lines.slice(insertAt),
        ];
      }
      return lines;
    }

    // ── Fallback reconstruction for legacy appointments ──────────────
    const s = appt?.service;
    const visitFee = (() => {
      if (!s) return 0;
      switch (appt?.visitType) {
        case "online": return Number(s.telemedicineFee ?? 0) || 0;
        case "home":   return Number(s.homeVisitFee ?? 0) || 0;
        case "clinic": return Number(s.clinicFee ?? 0) || 0;
        default: return 0;
      }
    })();
    const visitFeeLabel =
      appt?.visitType === "home" ? "Home visit fee"
      : appt?.visitType === "online" ? "Telemedicine fee"
      : "Clinic fee";
    const baseAmount = appt?.servicePriceSnapshot != null
      ? Number(appt.servicePriceSnapshot)
      : Math.max(0, total - taxAmount - platformFee - visitFee + promoDiscount);

    const lines: PriceLine[] = [
      { label: "Base price", amount: baseAmount },
    ];
    // Only show visit fee / platform fee lines when they carry a real value.
    // Showing "Clinic fee: Included" when the fee is zero is noise.
    if (visitFee > 0) lines.push({ label: visitFeeLabel, amount: visitFee });
    if (platformFee > 0) lines.push({ label: "Platform fee", amount: platformFee });
    if (promoDiscount > 0) {
      const label = appt?.promoCode ? `Promo (${appt.promoCode})` : "Promo discount";
      lines.push({ label, amount: -promoDiscount });
    }
    if (packageDiscountAmount > 0) {
      lines.push({ label: "Member discount", amount: -packageDiscountAmount });
    }
    // Tax domains are stored independently on the booking snapshot.
    lines.push({ label: `Service tax (${Number(appt?.serviceTaxRate ?? 0)}%)`, amount: serviceTaxAmount });
    lines.push({ label: `Platform tax (${Number(appt?.platformTaxRate ?? 0)}%)`, amount: platformTaxAmount });
    lines.push({ label: "Total tax", amount: taxAmount });
    return lines;
  }, [appt, total, platformFee, promoDiscount, packageDiscountAmount, taxAmount, serviceTaxAmount, platformTaxAmount]);

  /* ── Calendar links ────────────────────────────────────────────── */
  const calendarTitle = `GoldenLife — ${serviceName} with ${providerName}`;
  const calendarLocation =
    appt?.visitType === "online"
      ? meetingLink || t("booking.wizard.visit_online", "Online")
      : locationLine || "";
  const calendarDescription = [
    `${t("booking_confirmation.service_label", "Service")}: ${serviceName}`,
    `${t("booking_confirmation.practitioner_label", "Practitioner")}: ${providerName}`,
    `${t("booking_confirmation.visit_type_label", "Visit type")}: ${visitTypeLabel}`,
    appt?.appointmentNumber ? `${t("booking_confirmation.reference_number", "Reference number")}: ${appt.appointmentNumber}` : "",
      appt?.notes ? `${t("booking_confirmation.notes_label", "Notes")}: ${appt.notes}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const googleCalUrl = appt
    ? buildGoogleCalendarUrl({
        title: calendarTitle,
        date: appt.date,
        startTime: appt.startTime,
        endTime: appt.endTime ?? appt.startTime,
        startAtUtc: (appt as any).startAt ?? null,
        endAtUtc:   (appt as any).endAt   ?? null,
        location: calendarLocation,
        details: calendarDescription,
      })
    : "";

  const handleDownloadIcs = () => {
    if (!appt) return;
    const ics = buildIcsContent({
      uid: appt.id,
      title: calendarTitle,
      date: appt.date,
      startTime: appt.startTime,
      endTime: appt.endTime ?? appt.startTime,
      startAtUtc: (appt as any).startAt ?? null,
      endAtUtc:   (appt as any).endAt   ?? null,
      location: calendarLocation,
      description: calendarDescription,
    });
    downloadIcs(`appointment-${appt.appointmentNumber || appt.id}.ics`, ics);
  };

  const copyAppointmentId = async () => {
    const text = appt?.appointmentNumber || appt?.id || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast({ title: t("booking_confirmation.copy_failed", "Copy failed"), variant: "destructive" });
    }
  };

  /* ── Loading / error / invalid states ──────────────────────────── */

  if (authLoading || isLoading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8 max-w-4xl">
          <Skeleton className="h-32 w-full mb-6" />
          <Skeleton className="h-64 w-full mb-4" />
          <Skeleton className="h-48 w-full" />
        </main>
        <Footer />
      </div>
    );
  }

  if (!appointmentId || isError || !appt) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-12 max-w-2xl">
          <Card>
            <CardContent className="pt-8 pb-8 text-center space-y-4">
              <div className="mx-auto w-14 h-14 rounded-full bg-destructive/10 flex items-center justify-center">
                <AlertCircle className="h-7 w-7 text-destructive" />
              </div>
              <h1 className="text-2xl font-semibold" data-testid="text-confirmation-error-title">
                {appointmentId ? t("booking_confirmation.not_found", "Booking not found") : t("booking_confirmation.invalid_link", "Invalid booking link")}
              </h1>
              <p className="text-muted-foreground">
                {(error as any)?.message ||
                  t("booking_confirmation.load_error", "We couldn't load this appointment. It may have been removed or you don't have access.")}
              </p>
              <div className="flex justify-center gap-2 pt-2">
                <Button asChild data-testid="button-go-appointments">
                  <Link href="/appointments">{t("booking_confirmation.go_to_appointments", "Go to my appointments")}</Link>
                </Button>
                <Button variant="outline" asChild data-testid="button-go-home">
                  <Link href={getRoleHomePath(user?.role)}>{t("patient_sweep.confirmation_home", "Home")}</Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        </main>
        <Footer />
      </div>
    );
  }

  const seriesAppointments: any[] = Array.isArray((appt as any)?.seriesAppointments)
    ? (appt as any).seriesAppointments
    : [];
  const isMultiSession = seriesAppointments.length > 1;
  const CANCELLED_STATUSES = [
    "cancelled",
    "cancelled_by_patient",
    "cancelled_by_provider",
    "rejected",
  ];
  const CANCELLABLE_STATUSES = [
    "pending",
    "approved",
    "confirmed",
    "rescheduled",
    "reschedule_proposed",
  ];
  const cancellableSeriesSessions = seriesAppointments.filter((s) =>
    CANCELLABLE_STATUSES.includes(String(s.status)),
  );
  const activeSeriesCount = seriesAppointments.filter(
    (s) => !CANCELLED_STATUSES.includes(String(s.status)) && s.status !== "expired",
  ).length;
  const isCancelled = isMultiSession
    ? activeSeriesCount === 0
    : CANCELLED_STATUSES.includes(String(appt.status));
  const canCancel = CANCELLABLE_STATUSES.includes(String(appt.status));
  const canCancelAny = isMultiSession ? cancellableSeriesSessions.length > 0 : canCancel;
  const canReschedule = canCancel;

  /* ── Render ────────────────────────────────────────────────────── */

  const VisitIcon = visitIcon;

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <Header />
      <PageBreadcrumbs
        items={[
          { label: t("booking_confirmation.breadcrumb_providers", "Providers"), href: "/providers" },
          { label: t("booking_confirmation.breadcrumb_confirmation", "Booking Confirmation") },
        ]}
        fallback="/providers"
      />
      <main className="flex-1 container mx-auto px-4 py-6 sm:py-8 max-w-4xl">
        {/* Success header */}
        <Card
          className="mb-6 rounded-2xl border border-emerald-200/80 dark:border-emerald-900/60 bg-card shadow-sm"
          data-testid="card-confirmation-success"
        >
          <CardContent className="pt-7 pb-6 text-center">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-500/10 flex items-center justify-center mb-4">
              <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight mb-1.5" data-testid="text-confirmation-heading">
              {appt.status === "confirmed"
                ? t("booking_confirmation.status_confirmed", "Booking confirmed")
                : appt.status === "pending"
                  ? t("booking_confirmation.status_pending", "Booking received")
                  : isCancelled
                    ? t("booking_confirmation.status_cancelled", "Booking cancelled")
                    : t("booking_confirmation.status_submitted", "Booking submitted")}
            </h1>
            <p className="text-sm sm:text-base text-muted-foreground max-w-xl mx-auto">
              {appt.status === "pending"
                ? t("booking_confirmation.pending_desc", "Your booking is awaiting provider approval. We'll let you know as soon as it's confirmed.")
                : isCancelled
                  ? t("booking_confirmation.cancelled_desc", "This appointment is no longer active.")
                  : t("booking_confirmation.confirmed_desc", "All set — see your appointment details below.")}
            </p>

            {/* Appointment ID — copyable */}
            <div className="mt-5 inline-flex items-center gap-2 rounded-lg bg-muted/50 border border-border/80 px-3.5 py-2">
              <span className="text-xs uppercase tracking-wide text-muted-foreground">
                {t("booking_confirmation.appointment_id_label", "Appointment ID")}
              </span>
              <span
                className="font-mono font-semibold text-primary text-sm tabular-nums"
                data-testid="text-appointment-number"
              >
                {appt.appointmentNumber || appt.id.slice(0, 8).toUpperCase()}
              </span>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 p-0"
                onClick={copyAppointmentId}
                data-testid="button-copy-appointment-id"
                aria-label={t("booking_confirmation.copy_appointment_id", "Copy appointment ID")}
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
              </Button>
            </div>

            {/* Notification confirmation */}
            <div className="mt-4 flex flex-wrap justify-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1.5" data-testid="text-email-sent">
                <Mail className="h-3.5 w-3.5 shrink-0" /> {t("booking_confirmation.email_sent", "Confirmation email sent")}
              </span>
              <span className="inline-flex items-center gap-1.5" data-testid="text-sms-sent">
                <MessageSquare className="h-3.5 w-3.5 shrink-0" /> {t("booking_confirmation.sms_sent", "SMS notification sent if enabled")}
              </span>
            </div>
          </CardContent>
        </Card>

        {/* Cash payment instructions */}
        {(() => {
          const pm = displayPaymentMethod;
          const ps = displayPaymentStatus;
          if (pm !== "cash" || ps === "paid") return null;
          const refNum = appt.appointmentNumber || appt.id.slice(0, 8).toUpperCase();
          return (
            <div
              className="mb-6 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-5"
              data-testid="card-cash-payment-instructions"
            >
              <div className="flex items-start gap-4">
                <div className="w-11 h-11 rounded-xl bg-amber-100 dark:bg-amber-900/40 flex items-center justify-center shrink-0">
                  <Banknote className="h-5 w-5 text-amber-600 dark:text-amber-400" />
                </div>
                <div className="flex-1 min-w-0">
                  <h3 className="font-semibold text-amber-800 dark:text-amber-300 text-base">
                    {t("booking_confirmation.cash_title", "Cash payment due at appointment")}
                  </h3>
                  <p className="text-sm text-amber-700 dark:text-amber-400 mt-1 leading-relaxed">
                    {t("booking_confirmation.cash_desc", "Please bring the exact amount in cash to your appointment. Show your reference number to the provider — they'll mark it as received in the system.")}
                  </p>
                  <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-xl bg-background/90 border border-amber-200 dark:border-amber-700 p-3">
                      <p className="text-xs text-amber-700 dark:text-amber-400 uppercase tracking-wide font-medium mb-1">{t("booking_confirmation.amount_due", "Amount due")}</p>
                      <p className="font-bold text-amber-900 dark:text-amber-200 text-xl tabular-nums">{fmtAmt(total)}</p>
                      {totalDualUsd?.usd && (
                        <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80 tabular-nums mt-0.5">
                          ≈ {totalDualUsd.usd} USD{totalDualUsd.rateLabel ? ` ${totalDualUsd.rateLabel}` : ""}
                        </p>
                      )}
                    </div>
                    <div className="rounded-xl bg-background/90 border border-amber-200 dark:border-amber-700 p-3">
                      <p className="text-xs text-amber-700 dark:text-amber-400 uppercase tracking-wide font-medium mb-1">{t("booking_confirmation.reference_number", "Reference number")}</p>
                      <div className="flex items-center gap-2">
                        <p
                          className="font-bold text-amber-900 dark:text-amber-200 text-lg font-mono tracking-wider tabular-nums"
                          data-testid="text-cash-reference"
                        >
                          {refNum}
                        </p>
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(refNum);
                              setCopied(true);
                              setTimeout(() => setCopied(false), 1800);
                            } catch {}
                          }}
                          className="text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-200 p-1"
                          data-testid="button-copy-cash-reference"
                          aria-label={t("booking_confirmation.copy_reference", "Copy reference")}
                        >
                          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-amber-700 dark:text-amber-400 mt-3 italic">
                    {t("booking_confirmation.reference_tip", "Tip: Screenshot this page or note your reference number — you'll need it at the appointment.")}
                  </p>
                </div>
              </div>
            </div>
          );
        })()}

        {/* Details */}
        <div className="grid gap-5 sm:gap-6 md:grid-cols-3">
          <Card className="md:col-span-2 rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-appointment-details">
            <CardHeader>
              <div className="flex items-start justify-between gap-3">
                <CardTitle>{t("patient_sweep.confirmation_details", "Appointment details")}</CardTitle>
                <Badge
                  variant={
                    appt.status === "confirmed"
                      ? "default"
                      : isCancelled
                        ? "destructive"
                        : "secondary"
                  }
                  data-testid="badge-status"
                  className="capitalize"
                >
                  {reportStatusLabel(t, appt.status, appt.status.replace(/_/g, " "))}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <DetailRow icon={UserIcon} label={t("booking_confirmation.practitioner_label", "Practitioner")} value={providerName} testId="row-practitioner" />
              <DetailRow icon={FileText} label={t("booking_confirmation.service_label", "Service")} value={serviceName} testId="row-service" />
              <DetailRow icon={VisitIcon} label={t("booking_confirmation.visit_type_label", "Visit type")} value={visitTypeLabel} testId="row-visit-type" />
              {isMultiSession && (
                <DetailRow
                  icon={CalendarIcon}
                  label={t("booking_confirmation.sessions_count_label", "Booked sessions")}
                  value={t("booking_confirmation.sessions_count_value", "{{count}} sessions ({{active}} active)", {
                    count: seriesAppointments.length,
                    active: activeSeriesCount,
                  })}
                  testId="row-sessions-count"
                />
              )}
              <DetailRow
                icon={CalendarIcon}
                label={isMultiSession ? t("booking_confirmation.session_1_date", "Session 1 date") : t("booking_confirmation.date_label", "Date")}
                value={prettyDate}
                testId="row-date"
              />
              <DetailRow
                icon={Clock}
                label={isMultiSession ? t("booking_confirmation.session_1_time", "Session 1 time") : t("booking_confirmation.time_label", "Time")}
                value={`${appt.startTime}${appt.endTime ? ` – ${appt.endTime}` : ""}`}
                testId="row-time"
              />
              {appt.visitType === "home" && locationLine && (
                <DetailRow icon={MapPin} label={t("booking_confirmation.address_label", "Address")} value={locationLine} testId="row-address" />
              )}
              {appt.visitType === "online" && (
                <DetailRow
                  icon={Video}
                  label={t("booking_confirmation.meeting_link_label", "Meeting link")}
                  testId="row-meeting-link"
                  value={
                    <a
                      href={appointmentId ? `/appointments/${appointmentId}#video` : "#"}
                      className="text-primary hover:underline break-all"
                      data-testid="link-meeting"
                    >
                      {t("booking_confirmation.join_call", "Join the call when it's time")}
                    </a>
                  }
                />
              )}
              {appt.notes && (
                <DetailRow icon={FileText} label={t("booking_confirmation.notes_label", "Notes")} value={appt.notes} testId="row-notes" />
              )}

              {/* Google Maps preview */}
              {hasMap && (
                <div className="pt-2">
                  <div className="text-xs uppercase tracking-wide text-muted-foreground mb-2">
                    {appt.visitType === "clinic"
                      ? t("booking_confirmation.clinic_location", "Clinic location")
                      : t("booking_confirmation.visit_location", "Visit location")}
                  </div>
                  <GoogleMapEmbed
                    latitude={hasValidCoords ? lat : undefined}
                    longitude={hasValidCoords ? lng : undefined}
                    address={mapAddress}
                    title={
                      appt.visitType === "clinic"
                        ? t("booking_confirmation.clinic_location", "Clinic location")
                        : t("booking_confirmation.visit_location", "Visit location")
                    }
                    height={240}
                    data-testid="map-preview"
                  />
                </div>
              )}
            </CardContent>
          </Card>

          {/* Pricing summary */}
          <Card className="rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-pricing">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                <Banknote className="h-4 w-4 text-primary shrink-0" /> {t("booking_confirmation.price_breakdown", "Price breakdown")}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-0">
              {totalSavings > 0 && (
                <div className="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl px-3.5 py-2.5 mb-4" data-testid="banner-total-savings">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-emerald-800 dark:text-emerald-300 font-semibold text-sm">{t("patient_sweep.confirmation_saved", "You saved on this booking!")}</span>
                  </div>
                  <span className="text-emerald-700 dark:text-emerald-300 font-bold text-base tabular-nums">{fmtAmt(totalSavings)}</span>
                </div>
              )}
              {priceLines.map((line, i) => {
                const isDiscount = line.amount < 0;
                const isZero = line.amount === 0;
                return (
                  <div
                    key={i}
                    className={`flex justify-between items-center py-2 ${i < priceLines.length - 1 ? "border-b border-border/50" : ""}`}
                    data-testid={`price-line-${i}`}
                  >
                    <span className={`${isDiscount ? "text-emerald-600 dark:text-emerald-400 font-medium" : "text-muted-foreground"}`}>
                      {localizeConfirmationLine(line.label)}
                    </span>
                    <span
                      className={`font-medium tabular-nums ${isDiscount ? "text-emerald-600 dark:text-emerald-400" : isZero ? "text-muted-foreground" : ""}`}
                    >
                      {isDiscount
                        ? `−${fmtAmt(Math.abs(line.amount))}`
                        : isZero
                        ? <span className="text-xs italic text-muted-foreground">{t("patient_sweep.confirmation_included", "Included")}</span>
                        : fmtAmt(line.amount)}
                    </span>
                  </div>
                );
              })}
              <Separator className="my-3" />
              <div className="flex justify-between font-bold text-base">
                <span>{t("patient_sweep.confirmation_total", "Total")}</span>
                <div className="text-right">
                  <span data-testid="price-total" className="text-primary tabular-nums">{fmtAmt(total)}</span>
                  {totalDualUsd?.usd && (
                    <div className="text-[11px] font-normal text-muted-foreground tabular-nums">
                      ≈ {totalDualUsd.usd} USD{totalDualUsd.rateLabel ? ` ${totalDualUsd.rateLabel}` : ""}
                    </div>
                  )}
                </div>
              </div>
              {displayPaymentStatus && (
                <div className="pt-3">
                  <Badge
                    variant={displayPaymentStatus === "paid" ? "default" : "secondary"}
                    className="capitalize"
                    data-testid="badge-payment-status"
                  >
                    {t("booking_confirmation.payment_status_label", "Payment")}: {localizePaymentStatus(displayPaymentStatus)}
                  </Badge>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* All booked sessions (multi-session breakdown) */}
        {isMultiSession && (
          <Card className="mt-5 sm:mt-6 rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-booked-sessions">
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base flex items-center gap-2">
                  <CalendarIcon className="h-4 w-4 text-primary shrink-0" />
                  {t("booking_confirmation.all_booked_sessions", "All booked sessions ({{count}})", {
                    count: seriesAppointments.length,
                  })}
                </CardTitle>
                {cancellableSeriesSessions.length > 1 && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive border-destructive/30 hover:bg-destructive/10"
                    onClick={() => openCancelDialog(cancellableSeriesSessions.map((s) => s.id))}
                    data-testid="button-cancel-multiple-sessions"
                  >
                    <X className="h-3.5 w-3.5 me-1.5" />
                    {t("booking_confirmation.cancel_selected_or_all", "Cancel selected / all")}
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {seriesAppointments.map((sess: any) => {
                const sessPrettyDate =
                  formatDate(`${sess.date}T12:00:00`, {
                    weekday: "short",
                    year: "numeric",
                    month: "short",
                    day: "numeric",
                  }) || sess.date;
                const sessCancelled = CANCELLED_STATUSES.includes(String(sess.status));
                const sessCancellable = CANCELLABLE_STATUSES.includes(String(sess.status));
                const sessGoogleUrl = buildGoogleCalendarUrl({
                  title: `${calendarTitle} (${t("appt_action.session_n", "Session {{number}}", { number: sess.sessionIndex })})`,
                  date: sess.date,
                  startTime: sess.startTime,
                  endTime: sess.endTime ?? sess.startTime,
                  startAtUtc: sess.startAt ?? null,
                  endAtUtc: sess.endAt ?? null,
                  location: calendarLocation,
                  details: calendarDescription,
                });
                const sessRefundedAmt = Number(sess.refundAmount ?? 0);

                return (
                  <div
                    key={sess.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border/80 bg-muted/20 p-3.5"
                    data-testid={`series-session-row-${sess.sessionIndex}`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm">
                          {t("appt_action.session_n", "Session {{number}}", { number: sess.sessionIndex })}
                        </span>
                        {sess.appointmentNumber && (
                          <span className="text-xs font-mono text-muted-foreground bg-muted px-1.5 py-0.5 rounded">
                            {sess.appointmentNumber}
                          </span>
                        )}
                        <Badge
                          variant={
                            sess.status === "confirmed"
                              ? "default"
                              : sessCancelled
                                ? "destructive"
                                : "secondary"
                          }
                          className="capitalize text-[11px]"
                        >
                          {reportStatusLabel(t, sess.status, String(sess.status).replace(/_/g, " "))}
                        </Badge>
                        {sess.paymentStatus && (
                          <StatusBadge
                            status={sess.paymentStatus}
                            domain="payment"
                            className="text-[11px]"
                            data-testid={`confirmation-session-payment-badge-${sess.sessionIndex}`}
                          />
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
                        <span className="inline-flex items-center gap-1.5">
                          <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
                          {sessPrettyDate}
                        </span>
                        <span className="inline-flex items-center gap-1.5 tabular-nums">
                          <Clock className="h-3.5 w-3.5 shrink-0" />
                          {sess.startTime}{sess.endTime ? ` – ${sess.endTime}` : ""}
                        </span>
                        {typeof sess.shareLocal === "number" && sess.shareLocal > 0 && (
                          <span className="tabular-nums font-medium text-foreground">
                            {fmtAmt(sess.shareLocal)}
                          </span>
                        )}
                      </div>
                      {sess.refundStatus === "processed" && sessRefundedAmt > 0 && (
                        <div className="text-xs text-emerald-700 dark:text-emerald-400 font-medium">
                          {t("booking_confirmation.session_refunded", "Refunded: {{amount}}", {
                            amount: fmtAmt(sessRefundedAmt),
                          })}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {!sessCancelled && (
                        <>
                          <Button asChild size="sm" variant="ghost" className="h-8 px-2.5 text-xs">
                            <a href={sessGoogleUrl} target="_blank" rel="noopener noreferrer">
                              <CalendarPlus className="h-3.5 w-3.5 me-1" />
                              {t("booking_confirmation.google_calendar_short", "Calendar")}
                            </a>
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="h-8 px-2.5 text-xs"
                            onClick={() => {
                              const ics = buildIcsContent({
                                uid: sess.id,
                                title: `${calendarTitle} (${t("appt_action.session_n", "Session {{number}}", { number: sess.sessionIndex })})`,
                                date: sess.date,
                                startTime: sess.startTime,
                                endTime: sess.endTime ?? sess.startTime,
                                startAtUtc: sess.startAt ?? null,
                                endAtUtc: sess.endAt ?? null,
                                location: calendarLocation,
                                description: calendarDescription,
                              });
                              downloadIcs(`appointment-${sess.appointmentNumber || sess.id}.ics`, ics);
                            }}
                          >
                            <Download className="h-3.5 w-3.5 me-1" />
                            .ics
                          </Button>
                        </>
                      )}
                      <Button asChild size="sm" variant="outline" className="h-8 px-2.5 text-xs">
                        <Link href={`/appointments/${sess.id}`}>
                          {t("booking_confirmation.view_session", "Details")}
                        </Link>
                      </Button>
                      {sessCancellable && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-8 px-2.5 text-xs text-destructive hover:text-destructive hover:bg-destructive/10"
                          onClick={() => openCancelDialog([sess.id])}
                          data-testid={`button-cancel-session-${sess.sessionIndex}`}
                        >
                          <X className="h-3.5 w-3.5 me-1" />
                          {t("common.cancel", "Cancel")}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </CardContent>
          </Card>
        )}

        {/* Calendar integration */}
        <Card className="mt-5 sm:mt-6 rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-calendar">
          <CardHeader>
            <CardTitle className="text-base flex items-center gap-2">
              <CalendarPlus className="h-4 w-4 shrink-0" /> {t("booking_confirmation.add_to_calendar", "Add to calendar")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="min-h-[40px] whitespace-nowrap" data-testid="button-google-calendar">
              <a href={googleCalUrl} target="_blank" rel="noopener noreferrer">
                <CalendarPlus className="h-4 w-4 me-2 shrink-0" /> {t("booking_confirmation.google_calendar", "Google Calendar")}
              </a>
            </Button>
            <Button variant="outline" className="min-h-[40px] whitespace-nowrap" onClick={handleDownloadIcs} data-testid="button-download-ics">
              <Download className="h-4 w-4 me-2 shrink-0" /> {t("booking_confirmation.download_ics", "Download .ics")}
            </Button>
          </CardContent>
        </Card>

        {/* Actions */}
        <Card className="mt-5 sm:mt-6 rounded-2xl border border-border/80 bg-card shadow-sm" data-testid="card-actions">
          <CardContent className="pt-6 flex flex-wrap gap-2">
            <Button asChild className="min-h-[40px] whitespace-nowrap" data-testid="button-view-appointment">
              <Link href={`/appointments/${appt.id}`}>
                {t("booking_confirmation.view_appointment", "View appointment")} <ArrowRight className="h-4 w-4 ms-2 rtl:rotate-180 shrink-0" />
              </Link>
            </Button>
            {canReschedule && (
              <Button
                variant="outline"
                className="min-h-[40px] whitespace-nowrap"
                onClick={() => setActionTarget("reschedule")}
                data-testid="button-reschedule"
              >
                <RefreshCw className="h-4 w-4 me-2 shrink-0" /> {t("common.reschedule", "Reschedule")}
              </Button>
            )}
            {canCancelAny && (
              <Button
                variant="ghost"
                className="min-h-[40px] text-destructive hover:text-destructive whitespace-nowrap"
                onClick={() => openCancelDialog(isMultiSession ? cancellableSeriesSessions.map((s) => s.id) : [appt.id])}
                data-testid="button-cancel-appointment"
              >
                <X className="h-4 w-4 me-2 shrink-0" />{" "}
                {isMultiSession
                  ? t("booking_confirmation.cancel_sessions_btn", "Cancel sessions")
                  : t("common.cancel", "Cancel")}
              </Button>
            )}
            {!["cancelled", "rejected", "expired"].includes(String(appt.status)) && (
              <Button
                variant="outline"
                disabled={downloadingInvoice}
                data-testid="button-download-invoice"
                onClick={async () => {
                  setDownloadingInvoice(true);
                  try {
                    const docType = appt.status === "completed" ? "service_invoice" : "payment_receipt";
                    const url = `/api/invoices/by-appointment/${encodeURIComponent(appt.id)}/download?type=${docType}&lang=${encodeURIComponent(activeLng)}`;
                    const res = await fetch(url, { credentials: "include" });
                    if (!res.ok) {
                      const err = await res.json().catch(() => ({}));
                      throw new Error(err?.message || "Failed to download PDF");
                    }
                    const blob = await res.blob();
                    const cd = res.headers.get("content-disposition") || "";
                    const match = cd.match(/filename=([^;\s]+)/i);
                    const filename = match ? match[1].replace(/["']/g, "") : `booking-${appt.id.slice(0, 8)}.pdf`;
                    const blobUrl = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = blobUrl;
                    link.download = filename;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    URL.revokeObjectURL(blobUrl);
                  } catch (e: any) {
                    toast({
                      title: t("booking_confirmation.download_failed", "Download failed"),
                      description: e?.message || t("common.try_again", "Please try again."),
                      variant: "destructive",
                    });
                  } finally {
                    setDownloadingInvoice(false);
                  }
                }}
              >
                {downloadingInvoice ? (
                  <Loader2 className="h-4 w-4 me-2 animate-spin" />
                ) : (
                  <Download className="h-4 w-4 me-2" />
                )}
                {appt.invoiceGenerated || appt.status === "completed"
                  ? t("booking_confirmation.download_invoice", "Download invoice")
                  : t("booking_confirmation.download_receipt", "Download receipt")}
              </Button>
            )}
            {appt.status === "completed" && hasPlatformFeeInvoice && (
              <Button
                variant="outline"
                disabled={downloadingPlatformInvoice}
                data-testid="button-download-platform-invoice"
                onClick={async () => {
                  setDownloadingPlatformInvoice(true);
                  try {
                    const url = `/api/invoices/by-appointment/${encodeURIComponent(appt.id)}/download?type=platform_fee_invoice&lang=${encodeURIComponent(activeLng)}`;
                    const res = await fetch(url, { credentials: "include" });
                    if (!res.ok) {
                      const err = await res.json().catch(() => ({}));
                      throw new Error(err?.message || "Failed to download platform fee invoice");
                    }
                    const blob = await res.blob();
                    const cd = res.headers.get("content-disposition") || "";
                    const match = cd.match(/filename=([^;\s]+)/i);
                    const filename = match ? match[1].replace(/["']/g, "") : `platform-fee-invoice-${appt.id.slice(0, 8)}.pdf`;
                    const blobUrl = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = blobUrl;
                    link.download = filename;
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    URL.revokeObjectURL(blobUrl);
                  } catch (e: any) {
                    toast({
                      title: t("booking_confirmation.download_failed", "Download failed"),
                      description: e?.message || t("common.try_again", "Please try again."),
                      variant: "destructive",
                    });
                  } finally {
                    setDownloadingPlatformInvoice(false);
                  }
                }}
              >
                {downloadingPlatformInvoice ? (
                  <Loader2 className="h-4 w-4 me-2 animate-spin" />
                ) : (
                  <Download className="h-4 w-4 me-2" />
                )}
                {t("split_invoice.type_platform_fee", "Platform Fee Invoice")}
              </Button>
            )}
          </CardContent>
        </Card>
      </main>
      <Footer />

      <AppointmentActionDialog
        appointmentId={appointmentId ?? null}
        action={actionTarget ?? "cancel"}
        open={!!actionTarget}
        onOpenChange={(open) => {
          if (!open) {
            setActionTarget(null);
            setCancelDefaultSessionIds(undefined);
          }
        }}
        defaultSelectedSessionIds={cancelDefaultSessionIds}
        invalidateKeys={[
          ["/api/appointments", appointmentId],
          ["/api/appointments/patient"],
        ]}
      />
    </div>
  );
}

/* ── Small presentational helpers ─────────────────────────────────── */

function DetailRow({
  icon: Icon,
  label,
  value,
  testId,
}: {
  icon: any;
  label: string;
  value: React.ReactNode;
  testId?: string;
}) {
  return (
    <div className="flex items-start gap-3" data-testid={testId}>
      <div className="mt-0.5 h-8 w-8 rounded-md bg-muted flex items-center justify-center shrink-0">
        <Icon className="h-4 w-4 text-muted-foreground" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="text-sm font-medium break-words">{value}</div>
      </div>
    </div>
  );
}

function PriceRow({
  label,
  value,
  positive,
  testId,
}: {
  label: string;
  value: string;
  positive?: boolean;
  testId?: string;
}) {
  return (
    <div
      className={`flex justify-between ${positive ? "text-emerald-600 dark:text-emerald-400" : "text-muted-foreground"}`}
      data-testid={testId}
    >
      <span>{label}</span>
      <span className={`font-medium tabular-nums ${positive ? "" : "text-foreground"}`}>{value}</span>
    </div>
  );
}
