import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeClinicName, localizePersonName, localizePlace } from "@shared/display-localization";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useCurrency, getCurrencyConfigForCountry, convertBetweenCurrencies, type SupportedCurrency } from "@/lib/currency";
import { formatDate, formatTime } from "@/lib/datetime";
import { useAuth } from "@/lib/auth";
import { cn } from "@/lib/utils";
import type { ServicePackageWithServices } from "@shared/schema";
import {
  getPackageSupportedVisitTypes,
  getServicePackageDurationMinutes,
  isServicePackageBookable,
} from "@shared/service-package-utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import {
  Loader2, Users, Layers, Calendar, Star, MapPin, Clock,
  ChevronLeft, ChevronRight, CheckCircle2, Building2, Video,
  UserCircle2, Stethoscope, Home, AlertTriangle, Timer, Award,
} from "lucide-react";
import { usePageTitle } from "@/hooks/use-page-title";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import {
  BookingCanvas,
  type BookingCanvasValues,
  type BookingCanvasProvider as CanvasProvider,
} from "@/components/booking/booking-canvas";
import { SlotAvailabilityWidget } from "@/components/booking/SlotAvailabilityWidget";
import { BookingAwarenessPanel } from "@/components/appointment/AppointmentTimingCard";

/* ── Types ───────────────────────────────────────────────────────── */
interface Provider {
  id: string;
  firstName?: string; lastName?: string;
  professionalTitle?: string; specialization?: string;
  displayTitle?: string; display_title?: string;
  providerCategory?: string; provider_category?: string;
  providerSubcategory?: string; provider_subcategory?: string;
  city?: string; rating?: string; totalReviews?: number;
  consultationFee?: string; homeVisitFee?: string; yearsExperience?: number;
  avatarUrl?: string; isVerified?: boolean; providerType?: string;
  accountType?: string; clinicName?: string;
  countryCode?: string;
  serviceModes?: string[];
  user?: { firstName?: string; lastName?: string; avatarUrl?: string };
}

interface SubServiceLite {
  id: string; name: string; description?: string | null;
  basePrice?: string; durationMinutes?: number; locationMode?: string;
}

interface ProviderService {
  id: string; providerId: string; subServiceId: string;
  price?: string; isActive?: boolean; currency?: string;
  subService?: SubServiceLite;
}

interface TimeSlot {
  id: string; date: string; startTime: string; endTime: string;
  modality?: "clinic" | "home" | "online" | null;
  /** Authoritative UTC instant from the server — used for accurate past-slot filtering. */
  startAtUtc?: string;
  isBooked?: boolean; isBlocked?: boolean;
  status?: "AVAILABLE" | "HELD" | "BOOKED";
}

interface Practitioner {
  id: string; firstName?: string; lastName?: string;
  name?: string; title?: string; photoUrl?: string;
}

/* ── Draft persistence ───────────────────────────────────────────── */
const DRAFT_KEY = "booking_wizard_v2_draft";
function saveDraft(data: object) {
  try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(data)); } catch {}
}
function clearDraft() {
  try { sessionStorage.removeItem(DRAFT_KEY); } catch {}
}

/* ── Helpers ─────────────────────────────────────────────────────── */
function providerDisplayName(p?: Provider | null, lang = "en"): string {
  if (!p) return "";
  if (p.accountType === "clinic" && p.clinicName) return localizeClinicName(p.clinicName, lang);
  const fn = p.firstName ?? p.user?.firstName ?? "";
  const ln = p.lastName ?? p.user?.lastName ?? "";
  return localizePersonName(`${fn} ${ln}`.trim(), lang);
}

function providerAvatarUrl(p?: Provider | null): string | undefined {
  return p?.avatarUrl ?? p?.user?.avatarUrl ?? undefined;
}

const VISIT_ICONS = { clinic: Building2, home: Home, online: Video };
type BookingVisitType = "clinic" | "home" | "online";

function serviceVisitTypes(value: unknown): BookingVisitType[] {
  const mode = String(value ?? "both").trim().toLowerCase();
  switch (mode) {
    case "clinic_only":
    case "clinic":
      return ["clinic"];
    case "home_only":
    case "home":
      return ["home"];
    case "online_only":
    case "online":
    case "video":
      return ["online"];
    case "clinic_online":
      return ["clinic", "online"];
    case "home_online":
      return ["home", "online"];
    case "all":
      return ["clinic", "home", "online"];
    case "both":
    default:
      return ["clinic", "home"];
  }
}

function serviceModeLabel(
  value: unknown,
  t: (key: string, fallback: string) => string,
): string {
  const modes = serviceVisitTypes(value);
  if (modes.length === 1) {
    return t(`patient_sweep.booking_mode_${modes[0]}`, modes[0]);
  }
  if (modes.length === 2) {
    const key =
      modes.includes("clinic") && modes.includes("home")
        ? "home_clinic"
        : modes.includes("clinic")
          ? "clinic_online"
          : "home_online";
    return t(`patient_sweep.booking_mode_${key}`, modes.join(" & "));
  }
  return t("patient_sweep.booking_mode_all", "All modes");
}

/* ── Step indicator ──────────────────────────────────────────────── */
function StepBar({ step, t }: { step: number; t: (key: string, fallback: string) => string }) {
  const stepLabels = [
    t("patient_sweep.booking_step_provider", "Choose provider"),
    t("patient_sweep.booking_step_service", "Choose service"),
    t("patient_sweep.booking_step_time", "Pick a time"),
  ];
  return (
    <div className="flex items-center gap-1.5 sm:gap-2 mb-6 sm:mb-8">
      {stepLabels.map((label, i) => (
        <div key={i} className={cn("flex items-center gap-1.5", i < stepLabels.length - 1 ? "flex-1 sm:flex-none" : "shrink-0")}>
          <div
            className={cn(
              "w-7 h-7 sm:w-6 sm:h-6 rounded-full flex items-center justify-center text-xs font-bold border transition-all shrink-0",
              i < step
                ? "bg-emerald-600 text-white border-emerald-600"
                : i === step
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-border text-muted-foreground",
            )}
          >
            {i < step ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
          </div>
          <span
            className={cn(
              "text-xs sm:text-sm transition-colors truncate",
              i === step ? "inline font-semibold text-foreground" : "hidden sm:inline text-muted-foreground",
            )}
          >
            {label}
          </span>
          {i < stepLabels.length - 1 && (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground mx-0.5 sm:mx-1 rtl:rotate-180 shrink-0" />
          )}
        </div>
      ))}
    </div>
  );
}

/* ── Main ────────────────────────────────────────────────────────── */
export default function BookWizard() {
  const { t, i18n } = useTranslation();
  const activeLng = (i18n.language || "en").split("-")[0];
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  usePageTitle(t("booking.wizard.step_booking", "Book Appointment"));
  const [, navigate] = useLocation();
  const search = useSearch();
  const queryParams = useMemo(() => new URLSearchParams(search), [search]);
  const { toast } = useToast();
  const { formatConverted, convert: convertToLocal, code: preferredCurrencyCode } = useCurrency();
  const { user, isAuthenticated, isLoading: authLoading, refreshUser } = useAuth();

  const initialProviderId       = queryParams.get("providerId");
  const initialServiceId        = queryParams.get("serviceId");
  const initialServicePackageId = queryParams.get("servicePackageId");
  const initialVisitType        = (queryParams.get("visitType") || "clinic") as "clinic" | "home" | "online";

  /* ── Step & selection state ─────────────────────────────────────── */
  const [step, setStep]                         = useState(0);
  const [providerSearch, setProviderSearch]     = useState("");
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [selectedService, setSelectedService]   = useState<ProviderService | null>(null);
  const [selectedPackage, setSelectedPackage]   = useState<ServicePackageWithServices | null>(null);
  const [visitType, setVisitType]               = useState<"clinic" | "home" | "online">(initialVisitType);
  const [quotePaymentMethod, setQuotePaymentMethod] = useState<"card" | "wallet" | "cash" | "bank_transfer">("wallet");
  const [quotePromoCode, setQuotePromoCode]     = useState("");
  const [quoteLocation, setQuoteLocation]       = useState<{ latitude?: number; longitude?: number }>({});
  const [selectedDate, setSelectedDate]         = useState("");
  const [selectedSlot, setSelectedSlot]         = useState<TimeSlot | null>(null);
  const [autoPractitioner, setAutoPractitioner] = useState<Practitioner | null>(null);

  // Real-time slot overrides received via /ws/slots WebSocket.
  const [slotOverrides, setSlotOverrides] = useState<Map<string, boolean>>(new Map());

  /* ── Canvas state ───────────────────────────────────────────────── */
  const [canvasOpen, setCanvasOpen]           = useState(false);
  const [holdExpiresAt, setHoldExpiresAt]     = useState<Date | null>(null);
  const [holdId, setHoldId]                   = useState<string | null>(null);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [holdExpiredModalOpen, setHoldExpiredModalOpen] = useState(false);

  /* ── Unmount beacon — release any active hold when unmounting ── */
  const holdIdRef = useRef<string | null>(null);
  holdIdRef.current = holdId;
  useEffect(() => {
    return () => {
      const hid = holdIdRef.current;
      if (!hid) return;
      try {
        navigator.sendBeacon(
          "/api/appointments/release-hold",
          new Blob([JSON.stringify({ holdId: hid })], { type: "application/json" }),
        );
      } catch {}
    };
  }, []);

  const effectivePractitionerId = autoPractitioner?.id ?? undefined;

  /* ── Auth guard ─────────────────────────────────────────────────── */
  useEffect(() => {
    if (!authLoading && !isAuthenticated) navigate("/login");
  }, [authLoading, isAuthenticated, navigate]);

  const activeSelectionServiceId = selectedService?.id ?? (selectedPackage?.services?.[0] as any)?.id ?? undefined;

  const activeSupportedVisitTypes = useMemo<BookingVisitType[]>(() => {
    const spModes: string[] = selectedProvider?.serviceModes ?? [];
    if (selectedPackage) {
      return getPackageSupportedVisitTypes(selectedPackage.services as any[], spModes);
    }
    if (selectedService) {
      const locMode = (selectedService as any).locationMode ?? (selectedService.subService as any)?.locationMode ?? "both";
      const supported = serviceVisitTypes(locMode);
      if (spModes.length === 0) return supported;
      return supported.filter((vt) =>
        spModes.some((mode) =>
          (mode === "clinic_visit" && vt === "clinic") ||
          (mode === "clinic" && vt === "clinic") ||
          (mode === "home_visit" && vt === "home") ||
          (mode === "home" && vt === "home") ||
          (mode === "telemedicine" && vt === "online") ||
          (mode === "online" && vt === "online"),
        ),
      );
    }
    return [];
  }, [selectedPackage, selectedService, selectedProvider?.serviceModes]);

  /* ── Visit-type auto-detection ──────────────────────────────────── */
  useEffect(() => {
    if (activeSupportedVisitTypes.length === 0) return;
    if (!activeSupportedVisitTypes.includes(visitType)) {
      setVisitType(activeSupportedVisitTypes[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedService?.id, selectedPackage?.id, activeSupportedVisitTypes.join(",")]);

  // Cash payment is not allowed for online consultations.
  useEffect(() => {
    if (visitType === "online" && quotePaymentMethod === "cash") {
      setQuotePaymentMethod("card");
    }
  }, [visitType, quotePaymentMethod]);

  /* ── Auto-practitioner background fetch ─────────────────────────── */
  useEffect(() => {
    if (!activeSelectionServiceId || autoPractitioner) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/services/${activeSelectionServiceId}/auto-practitioner`, {
          credentials: "include",
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data?.practitioner) setAutoPractitioner(data.practitioner);
      } catch {}
    })();
    return () => { cancelled = true; };
  }, [activeSelectionServiceId]);

  /* ── Draft save ─────────────────────────────────────────────────── */
  useEffect(() => {
    if (!selectedProvider) return;
    saveDraft({
      providerId: selectedProvider.id,
      serviceId: selectedService?.id,
      servicePackageId: selectedPackage?.id,
      visitType,
      step,
    });
  }, [selectedProvider?.id, selectedService?.id, selectedPackage?.id, visitType, step]);

  /* ── Real-time slot state via /ws/slots ─────────────────────────── */
  useEffect(() => {
    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    let ws: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    function connect() {
      try {
        ws = new WebSocket(`${proto}//${window.location.host}/ws/slots`);

        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(evt.data);
            if (msg?.event === "SLOT_MUTATION") {
              const key = `${msg.providerId}|${msg.date}|${msg.startTime}`;
              setSlotOverrides(prev => {
                const next = new Map(prev);
                next.set(key, !!msg.isAvailable);
                return next;
              });
            }
          } catch {}
        };

        ws.onerror = () => {};
        ws.onclose = () => {
          reconnectTimer = setTimeout(connect, 5_000);
        };
      } catch {}
    }

    connect();
    return () => {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      try { ws?.close(); } catch {}
    };
  }, []);

  useEffect(() => {
    setSlotOverrides(new Map());
  }, [selectedDate, selectedProvider?.id]);

  /* ── Local date helpers ─────────────────────────────────────────── */
  function toLocalDateStr(d: Date): string {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  /* ── Calendar days (next 30) ────────────────────────────────────── */
  const calendarDays = useMemo(
    () => Array.from({ length: 30 }, (_, i) => {
      const d = new Date(); d.setDate(d.getDate() + i);
      return toLocalDateStr(d);
    }),
    [],
  );
  const todayStr = useMemo(() => toLocalDateStr(new Date()), []);

  /* ── Queries ────────────────────────────────────────────────────── */
  const { data: providers = [], isLoading: loadingProviders } = useQuery<Provider[]>({
    queryKey: QK.providerBySearch(providerSearch.trim()),
    queryFn: () => {
      const u = providerSearch.trim()
        ? `/api/providers?q=${encodeURIComponent(providerSearch.trim())}`
        : "/api/providers";
      return fetch(u).then(r => r.json()).then(d => Array.isArray(d) ? d : (d?.providers ?? []));
    },
  });

  const { data: providerDetails, isLoading: loadingServices } = useQuery<any>({
    queryKey: QK.provider(selectedProvider?.id ?? ""),
    enabled: !!selectedProvider?.id,
  });
  const providerServices: ProviderService[] =
    providerDetails?.services?.filter((s: any) => s.isActive !== false) ?? [];

  const { data: providerPackages = [], isLoading: loadingPackages } = useQuery<ServicePackageWithServices[]>({
    queryKey: QK.providerPackagesById(selectedProvider?.id ?? ""),
    enabled: !!selectedProvider?.id,
  });

  const { data: slots = [], isLoading: loadingSlots } = useQuery<TimeSlot[]>({
    queryKey: QK.providerSlots(
      selectedProvider?.id ?? "",
      selectedDate,
      effectivePractitionerId ?? "any",
      selectedPackage?.id ?? selectedService?.id ?? "any",
      visitType,
      quoteLocation.latitude,
      quoteLocation.longitude,
      selectedPackage?.id,
    ),
    queryFn: () => {
      const params = new URLSearchParams({ date: selectedDate });
      if (effectivePractitionerId) params.set("practitionerId", effectivePractitionerId);
      if (selectedPackage?.id) params.set("servicePackageId", selectedPackage.id);
      else if (selectedService?.id) params.set("serviceId", selectedService.id);
      params.set("visitType", visitType);
      if (Number.isFinite(quoteLocation.latitude)) params.set("patientLatitude", String(quoteLocation.latitude));
      if (Number.isFinite(quoteLocation.longitude)) params.set("patientLongitude", String(quoteLocation.longitude));
      return fetch(
        `/api/providers/${selectedProvider!.id}/available-slots?${params}`,
      ).then(r => r.json());
    },
    enabled: !!selectedProvider && !!selectedDate && step >= 2,
    staleTime: 0,
  });

  const nowMs = Date.now();
  const availableSlots = slots.filter(s => {
    if (s.isBooked || s.isBlocked || s.status === "BOOKED") return false;
    const key = `${selectedProvider?.id ?? ""}|${s.date}|${s.startTime}`;
    const override = slotOverrides.get(key);
    if (override === false) return false;
    try {
      const slotMs = s.startAtUtc
        ? new Date(s.startAtUtc).getTime()
        : new Date(`${s.date}T${s.startTime}:00`).getTime();
      if (Number.isFinite(slotMs) && slotMs <= nowMs) return false;
    } catch { /* non-fatal — defer to backend */ }
    return true;
  });

  const { data: walletData } = useQuery<{ balance: string | number; isFrozen?: boolean }>({
    queryKey: QK.wallet(),
    enabled: !!user,
  });
  const walletBalance = Number(walletData?.balance ?? 0) || 0;

  const { data: quote, isFetching: quoteFetching, error: quoteError } = useQuery<any>({
    queryKey: QK.pricingQuote(
      selectedService?.id,
      visitType,
      1,
      quotePromoCode,
      effectivePractitionerId ?? "none",
      quotePaymentMethod,
      quoteLocation.latitude,
      quoteLocation.longitude,
      selectedPackage?.id,
    ),
    queryFn: async () => {
      const res = await apiRequest("POST", "/api/pricing/quote", {
        serviceId: selectedPackage ? undefined : selectedService?.id,
        servicePackageId: selectedPackage?.id,
        providerId: selectedProvider?.id,
        practitionerId: effectivePractitionerId,
        visitType,
        sessions: 1,
        promoCode: quotePromoCode || undefined,
        paymentMethod: quotePaymentMethod,
        patientLatitude: quoteLocation.latitude,
        patientLongitude: quoteLocation.longitude,
      });
      return res.json();
    },
    enabled: !!(selectedService || selectedPackage),
  });
  const totalDue = Number((quote as any)?.patientPayable ?? quote?.total ?? 0) || 0;
  const providerNativeCur = getCurrencyConfigForCountry(
    selectedProvider?.countryCode ?? providerDetails?.countryCode,
  )?.code;
  const quoteCurrency: string = (quote as any)?.bookingCurrency ?? providerNativeCur ?? preferredCurrencyCode ?? "USD";
  const isNativePricing = quoteCurrency !== "USD";
  const quoteErrorMessage = quoteError instanceof Error ? quoteError.message : null;

  /* ── Slot-hold mutation ─────────────────────────────────────────── */
  const createHoldMut = useMutation({
    mutationFn: async (slot: TimeSlot) => {
      const res = await apiRequest("POST", "/api/slot-holds", {
        providerId: selectedProvider!.id,
        serviceId: selectedService?.id ?? null,
        servicePackageId: selectedPackage?.id ?? null,
        practitionerId: effectivePractitionerId ?? null,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        visitType,
        patientLatitude: visitType === "home" ? quoteLocation.latitude ?? null : null,
        patientLongitude: visitType === "home" ? quoteLocation.longitude ?? null : null,
      });
      return res.json();
    },
    onSuccess: (data: any) => {
      const expiry = data?.expiresAt
        ? new Date(data.expiresAt)
        : new Date(Date.now() + 3 * 60 * 1000);
      setHoldExpiresAt(expiry);
      setHoldId(data?.id ?? null);
      setCanvasOpen(true);
    },
    onError: (e: any) => {
      toast({
        title: t("patient_sweep.booking_slot_unavailable", "Slot unavailable"),
        description: e?.message || t("patient_sweep.booking_slot_unavailable_desc", "This slot was just taken. Please choose another."),
        variant: "destructive",
      });
      setSelectedSlot(null);
    },
  });

  /* ── Booking mutation ───────────────────────────────────────────── */
  const bookMut = useMutation({
    mutationFn: async (payload: any) => {
      const res = await apiRequest("POST", "/api/appointments", payload);
      if (res.status === 409) {
        const body = await res.json().catch(() => ({}));
        const err: any = new Error(body?.message || "Slot conflict");
        err.isConflict = true;
        throw err;
      }
      return res.json();
    },
    onSuccess: async (data: any, variables: any) => {
      clearDraft();
      queryClient.invalidateQueries({ queryKey: QK.patientAppointments() });
      queryClient.invalidateQueries({ queryKey: QK.providerAppointments() });
      queryClient.invalidateQueries({ queryKey: QK.wallet() });
      queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/slot-holds"] });

      const bookingMobile = typeof variables?.contactMobile === "string"
        ? variables.contactMobile.trim()
        : "";
      if (!variables?.familyMemberId && bookingMobile) {
        try {
          await apiRequest("PATCH", "/api/auth/profile", {
            mobileNumber: bookingMobile,
          });
          await refreshUser();
        } catch (profileError) {
          console.warn("[booking] mobile profile sync failed", profileError);
        }
      }

      if (data?.checkoutUrl) window.location.assign(data.checkoutUrl);
      else if (data?.id) navigate(`/booking/confirmation/${data.id}`);
      else navigate("/patient-dashboard");
    },
    onError: (e: any) => {
      if (e?.isConflict) {
        setConflictModalOpen(true);
        setCanvasOpen(false);
        setSelectedSlot(null);
        setHoldId(null);
        setHoldExpiresAt(null);
        queryClient.invalidateQueries({
          queryKey: QK.providerSlots(
            selectedProvider?.id ?? "",
            selectedDate,
            effectivePractitionerId ?? "any",
            selectedPackage?.id ?? selectedService?.id ?? "any",
            visitType,
            quoteLocation.latitude,
            quoteLocation.longitude,
            selectedPackage?.id,
          ),
        });
        return;
      }
      toast({
        title: t("patient_sweep.booking_failed", "Booking failed"),
        description: e?.message || t("patient_sweep.booking_try_again", "Please try again."),
        variant: "destructive",
      });
    },
  });

  /* ── Canvas confirm ─────────────────────────────────────────────── */
  const handleCanvasConfirm = (cv: BookingCanvasValues) => {
    if (!selectedProvider || !selectedSlot || (!selectedService && !selectedPackage)) return;
    const idemKey =
      typeof crypto?.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const quoteFinalTotalUsd = Number((quote as any)?.finalTotalUsd ?? 0) || 0;
    const totalDueLocal = totalDue;
    const localPerUsd = quoteFinalTotalUsd > 0 && totalDueLocal > 0
      ? totalDueLocal / quoteFinalTotalUsd
      : (isNativePricing ? convertToLocal(1) : 1);
    const walletAvailableLocal = walletBalance * localPerUsd;
    const walletApplied =
      cv.payMethod === "wallet"
        ? Math.min(walletAvailableLocal, totalDueLocal)
        : 0;
    const walletIsPartial = cv.payMethod === "wallet" &&
      walletApplied > 0 &&
      walletApplied < totalDueLocal;
    bookMut.mutate({
      providerId: selectedProvider.id,
      serviceId: activeSelectionServiceId,
      servicePackageId: selectedPackage?.id ?? undefined,
      practitionerId: effectivePractitionerId || undefined,
      date: selectedSlot.date,
      startTime: selectedSlot.startTime,
      endTime: selectedSlot.endTime,
      visitType: cv.visitType,
      sessions: 1,
      paymentMethod: cv.payMethod,
      walletAmountUsed: walletIsPartial ? walletApplied : undefined,
      notes: [cv.reason, cv.notes].filter(Boolean).join("\n\n"),
      contactName: cv.contactName,
      contactMobile: cv.contactMobile,
      totalAmount: ((quote as any)?.patientPayable ?? quote?.total)?.toString(),
      patientAddress: cv.visitType === "online" ? null : (cv.patientAddress.trim() || null),
      patientLatitude: cv.visitType === "home" ? cv.patientLatitude : undefined,
      patientLongitude: cv.visitType === "home" ? cv.patientLongitude : undefined,
      idempotencyKey: idemKey,
      familyMemberId: cv.familyMemberId ?? undefined,
      intakeResponses: Object.keys(cv.intakeResponses).length > 0 ? cv.intakeResponses : undefined,
      promoCode: cv.promoCode ?? undefined,
      consentTerms: cv.consentTerms,
      consentData: cv.consentData,
    });
  };

  /* ── Visit type change during checkout ───────────────────────────── */
  const handleCanvasVisitTypeChange = (nextVisitType: "clinic" | "home" | "online") => {
    if (nextVisitType === visitType) return;
    const hid = holdId;
    setVisitType(nextVisitType);
    setCanvasOpen(false);
    setSelectedSlot(null);
    setHoldId(null);
    setHoldExpiresAt(null);
    if (hid) {
      apiRequest("DELETE", `/api/slot-holds/${hid}`).catch(() => {});
    }
    queryClient.invalidateQueries({
      queryKey: QK.providerSlots(
        selectedProvider?.id ?? "",
        selectedDate,
        effectivePractitionerId ?? "any",
        selectedPackage?.id ?? selectedService?.id ?? "any",
        nextVisitType,
        quoteLocation.latitude,
        quoteLocation.longitude,
        selectedPackage?.id,
      ),
    });
    toast({
      title: t("patient_sweep.booking_visit_type_changed", "Visit type changed"),
      description: t("patient_sweep.booking_visit_type_changed_desc", "Please choose a new time that is available for this visit type."),
    });
  };

  /* ── Canvas close: release hold ─────────────────────────────────── */
  const handleCanvasClose = async () => {
    setCanvasOpen(false);
    setSelectedSlot(null);
    const hid = holdId;
    setHoldId(null);
    setHoldExpiresAt(null);
    if (hid) {
      try { await apiRequest("DELETE", `/api/slot-holds/${hid}`); } catch {}
    }
  };

  /* ── Deep-link prefill ──────────────────────────────────────────── */
  const deepLinkProviderApplied = useRef(false);
  useEffect(() => {
    if (deepLinkProviderApplied.current || !initialProviderId || providers.length === 0 || selectedProvider) return;
    const match = providers.find(p => p.id === initialProviderId);
    if (match) {
      setSelectedProvider(match);
      setStep(s => Math.max(s, 1));
      deepLinkProviderApplied.current = true;
    }
  }, [initialProviderId, providers, selectedProvider]);

  const deepLinkPackageApplied = useRef(false);
  useEffect(() => {
    if (deepLinkPackageApplied.current || !initialServicePackageId || !selectedProvider || providerPackages.length === 0) return;
    const match = providerPackages.find(p => p.id === initialServicePackageId);
    if (match) {
      setSelectedPackage(match);
      setSelectedService(null);
      setStep(s => Math.max(s, 2));
      deepLinkPackageApplied.current = true;
    }
  }, [initialServicePackageId, selectedProvider, providerPackages]);

  const deepLinkServiceApplied = useRef(false);
  useEffect(() => {
    if (deepLinkServiceApplied.current || initialServicePackageId || !initialServiceId || !selectedProvider || providerServices.length === 0) return;
    const match = providerServices.find(
      s => s.subServiceId === initialServiceId || s.id === initialServiceId,
    );
    if (match) {
      setSelectedService(match);
      setSelectedPackage(null);
      setStep(s => Math.max(s, 2));
      deepLinkServiceApplied.current = true;
    }
  }, [initialServiceId, initialServicePackageId, selectedProvider, providerServices]);

  /* ── Nav helpers ────────────────────────────────────────────────── */
  const canGoNext = () =>
    step === 0
      ? !!selectedProvider
      : step === 1
        ? !!(selectedService || selectedPackage) && activeSupportedVisitTypes.length > 0
        : false;
  const goBack    = () => setStep(s => Math.max(0, s - 1));

  /* ── Canvas provider shape ──────────────────────────────────────── */
  const canvasProvider: CanvasProvider | undefined = selectedProvider
    ? {
        id: selectedProvider.id,
        displayName: providerDisplayName(selectedProvider, activeLng),
        title: selectedProvider.professionalTitle ? localize(selectedProvider.professionalTitle) : undefined,
        specialization: selectedProvider.specialization ? localize(selectedProvider.specialization) : undefined,
        rating: selectedProvider.rating ?? undefined,
        reviewCount: selectedProvider.totalReviews ?? undefined,
        providerType: selectedProvider.providerType ?? undefined,
        avatarUrl: providerAvatarUrl(selectedProvider),
      }
    : undefined;

  const selectedServiceName = selectedPackage
    ? selectedPackage.name
    : selectedService
      ? String(localize(selectedService.subService?.name ?? (selectedService as any).name ?? t("booking.service", "Service")))
      : null;

  const defaultContactName   = [user?.firstName, user?.lastName].filter(Boolean).join(" ");
  const defaultContactMobile =
    (user as any)?.mobileNumber || (user as any)?.phone || "";

  /* ── Render ──────────────────────────────────────────────────────── */
  return (
    <>
      {/* Page shell — pointer-events disabled while canvas is open so background is inert */}
      <div className={cn("min-h-screen bg-background pb-24 sm:pb-12", canvasOpen && "pointer-events-none select-none")}>

        {/* Sticky header */}
        <div className="border-b bg-card/90 backdrop-blur-sm sticky top-0 z-20">
          <div className="max-w-3xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3">
            <PageBreadcrumbs
              items={[
                { label: t("common.home", "Home"), href: "/" },
                { label: t("booking.wizard.providers_breadcrumb", "Providers"), href: "/providers" },
                ...(selectedProvider
                  ? [{ label: providerDisplayName(selectedProvider, activeLng), href: `/provider/${selectedProvider.id}` }]
                  : []),
                { label: t("booking.wizard.book_appointment_breadcrumb", "Book appointment") },
              ]}
              fallback="/providers"
              className="py-0 mb-0"
            />
          </div>
        </div>

        {/* Single-column content */}
        <div className="max-w-3xl mx-auto px-3 sm:px-4 py-5 sm:py-8">
          <StepBar step={step} t={t} />

          {/* ───────────── Step 0: Choose provider ───────────── */}
          {step === 0 && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg sm:text-xl font-bold">
                  {t("booking.wizard.choose_provider", "Choose a provider")}
                </h2>
                <p className="text-sm text-muted-foreground mt-1">
                  {t("booking.wizard.choose_provider_desc", "Search for a doctor, therapist, nurse, dentist or specialist.")}
                </p>
              </div>

              <Input
                placeholder={t("booking.wizard.search_provider_placeholder", "Search by name or specialty…")}
                value={providerSearch}
                onChange={e => setProviderSearch(e.target.value)}
                className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px]"
                data-testid="input-provider-search"
              />

              {loadingProviders ? (
                <div className="flex justify-center py-16">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                </div>
              ) : providers.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground border-2 border-dashed rounded-xl px-4">
                  <Users className="h-10 w-10 mx-auto mb-3 opacity-30" />
                  <p>{t("booking.wizard.no_providers", "No providers found.")}</p>
                </div>
              ) : (
                <div className="space-y-2.5 sm:space-y-3">
                  {providers.map(p => {
                    const isSelected = selectedProvider?.id === p.id;
                    const name   = providerDisplayName(p, activeLng);
                    const avatar = providerAvatarUrl(p);
                    const feeVal = Number((p as any).minServicePrice ?? 0);
                    const provCurrCode = getCurrencyConfigForCountry((p as any).countryCode)?.code ?? "USD";
                    const fee    = feeVal > 0 ? formatConverted(feeVal, provCurrCode) : null;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedProvider(p);
                          setSelectedService(null);
                          setSelectedPackage(null);
                          setSelectedSlot(null);
                          setAutoPractitioner(null);
                        }}
                        data-testid={`provider-card-${p.id}`}
                        className={cn(
                          "w-full text-start rounded-xl border p-3.5 sm:p-4 flex items-center gap-3.5 sm:gap-4 transition-all hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary active:scale-[0.99]",
                          isSelected
                            ? "border-primary bg-primary/5 shadow-sm"
                            : "border-border hover:border-primary/40 bg-card",
                        )}
                      >
                        <div className="relative shrink-0">
                          {avatar ? (
                            <img
                              src={avatar}
                              alt={name}
                              loading="lazy"
                              className="w-12 h-12 sm:w-14 sm:h-14 rounded-full object-cover border-2 border-background shadow"
                            />
                          ) : (
                            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-full bg-muted flex items-center justify-center">
                              <UserCircle2 className="h-7 w-7 sm:h-8 sm:w-8 text-muted-foreground" />
                            </div>
                          )}
                          {p.isVerified && (
                            <span className="absolute -bottom-0.5 -right-0.5 bg-emerald-500 rounded-full p-0.5">
                              <CheckCircle2 className="h-3 w-3 text-white" />
                            </span>
                          )}
                        </div>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-semibold text-sm truncate">{name}</span>
                            {p.professionalTitle && (
                              <Badge variant="secondary" className="text-[11px] shrink-0">
                                {localize(p.professionalTitle)}
                              </Badge>
                            )}
                          </div>
                          {(p.displayTitle || p.display_title || p.specialization || p.providerSubcategory || p.provider_subcategory) && (
                            <p className="text-xs text-muted-foreground mt-0.5 truncate">
                              <Stethoscope className="h-3 w-3 inline me-1" />
                              {[
                                p.displayTitle || p.display_title || p.providerSubcategory || p.provider_subcategory,
                                p.specialization,
                              ].filter(Boolean).map((v) => localize(v)).join(" · ")}
                            </p>
                          )}
                          <div className="flex items-center gap-x-3 gap-y-1 mt-1.5 text-xs text-muted-foreground flex-wrap">
                            {p.city && (
                              <span className="flex items-center gap-1">
                                <MapPin className="h-3 w-3 shrink-0" />{localizePlace(p.city, activeLng)}
                              </span>
                            )}
                            {p.rating && (
                              <span className="flex items-center gap-1 text-amber-600 dark:text-amber-400 font-medium tabular-nums">
                                <Star className="h-3 w-3 fill-current shrink-0" />
                                {Number(p.rating).toFixed(1)}
                                {p.totalReviews ? ` (${p.totalReviews})` : ""}
                              </span>
                            )}
                            <span className="font-medium text-foreground tabular-nums">
                              {fee ?? <span className="text-muted-foreground italic text-xs">{t("patient_sweep.booking_price_varies", "Price varies")}</span>}
                            </span>
                          </div>
                        </div>

                        {isSelected && <CheckCircle2 className="h-5 w-5 text-primary shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ───────────── Step 1: Choose service ───────────── */}
          {step === 1 && selectedProvider && (
            <div className="space-y-4">
              <div>
                <h2 className="text-lg sm:text-xl font-bold">
                  {t("booking.wizard.choose_service", "Choose a service")}
                </h2>
                <p className="text-sm text-muted-foreground mt-1">
                  {t(
                    "booking.wizard.choose_service_desc",
                    "Select the service you need from {{provider}}.",
                    { provider: providerDisplayName(selectedProvider, activeLng) },
                  )}
                </p>
              </div>

              {loadingServices || (loadingPackages && providerServices.length === 0) ? (
                <div className="flex justify-center py-16">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                </div>
              ) : providerServices.length === 0 && providerPackages.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground border-2 border-dashed rounded-xl px-4">
                  <Layers className="h-10 w-10 mx-auto mb-3 opacity-30" />
                  <p>{t("booking.wizard.no_services", "No services available.")}</p>
                </div>
              ) : (
                <div className="space-y-5">
                  {providerPackages.length > 0 && (
                    <div className="space-y-2.5 sm:space-y-3" data-testid="wizard-packages-section">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                        <Award className="h-3.5 w-3.5 text-primary" />
                        {t("profile.packages", "Bundled Packages")}
                      </p>
                      {providerPackages.map((pkg) => {
                        const isSelected = selectedPackage?.id === pkg.id;
                        const nativeCur = (providerNativeCur ?? "USD") as SupportedCurrency;
                        const pkgPriceNative =
                          nativeCur === "USD"
                            ? Number(pkg.price)
                            : convertBetweenCurrencies(Number(pkg.price), "USD", nativeCur);
                        const fullPriceNative = (pkg.services as any[]).reduce((sum, s) => {
                          const n = Number(s.price ?? 0);
                          const sc = (s.currency ?? nativeCur) as SupportedCurrency;
                          const inNative = sc === nativeCur ? n : convertBetweenCurrencies(n, sc, nativeCur);
                          return sum + inNative;
                        }, 0);
                        const savings = Math.max(0, fullPriceNative - pkgPriceNative);
                        const totalDuration = getServicePackageDurationMinutes(pkg as any);
                        const supportedModes = getPackageSupportedVisitTypes(
                          pkg.services as any[],
                          selectedProvider?.serviceModes,
                        );
                        const isBookable = isServicePackageBookable(pkg as any) && supportedModes.length > 0;
                        const formattedPkgPrice = formatConverted(pkgPriceNative, nativeCur);
                        return (
                          <button
                            key={pkg.id}
                            type="button"
                            disabled={!isBookable}
                            onClick={() => {
                              if (!isBookable) return;
                              setSelectedPackage(pkg);
                              setSelectedService(null);
                              setSelectedSlot(null);
                              setSelectedDate("");
                              setAutoPractitioner(null);
                            }}
                            data-testid={`package-card-${pkg.id}`}
                            className={cn(
                              "w-full text-start rounded-xl border p-3.5 sm:p-4 flex items-start gap-3 transition-all hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary active:scale-[0.99] bg-gradient-to-b from-primary/[0.03] to-transparent",
                              isSelected
                                ? "border-primary bg-primary/5 shadow-sm"
                                : "border-border hover:border-primary/40 bg-card",
                              !isBookable && "opacity-50 grayscale cursor-not-allowed",
                            )}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-sm">{pkg.name}</span>
                                <Badge variant="secondary" className="text-[11px] shrink-0">
                                  {t("booking.wizard.bundle_badge", "Package")}
                                </Badge>
                                {isSelected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                                {savings > 0 && (
                                  <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                    {t("profile.save", "Save")} {formatConverted(savings, nativeCur)}
                                  </span>
                                )}
                              </div>
                              {pkg.description && (
                                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">{pkg.description}</p>
                              )}
                              <div className="mt-2 space-y-0.5">
                                {pkg.services.map((s) => (
                                  <div key={s.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                    <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                    <span className="truncate">{localize(s.name)}</span>
                                    <span className="shrink-0 tabular-nums">
                                      ({s.duration} {t("provider_dashboard.minutes_short", "min")})
                                    </span>
                                  </div>
                                ))}
                              </div>
                              <div className="flex items-center gap-x-3 gap-y-1 mt-2 text-xs text-muted-foreground flex-wrap">
                                <span className="flex items-center gap-1 tabular-nums">
                                  <Clock className="h-3 w-3 shrink-0" />
                                  {totalDuration} {t("provider_dashboard.minutes_short", "min")}
                                </span>
                                {supportedModes.length > 0 && (
                                  <span className="flex items-center gap-1">
                                    <Layers className="h-3 w-3 shrink-0" />
                                    {supportedModes
                                      .map((vt) => t(`patient_sweep.booking_mode_${vt}`, vt))
                                      .join(" / ")}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-end shrink-0 tabular-nums">
                              <span className="font-semibold text-sm text-primary block">{formattedPkgPrice}</span>
                              {savings > 0 && (
                                <span className="text-xs text-muted-foreground line-through block">
                                  {formatConverted(fullPriceNative, nativeCur)}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {providerServices.length > 0 && (
                    <div className="space-y-2.5 sm:space-y-3">
                      {providerPackages.length > 0 && (
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          {t("booking.wizard.individual_services", "Individual Services")}
                        </p>
                      )}
                      {providerServices.map(svc => {
                        const isSelected = selectedService?.id === svc.id;
                        const name     = localize(svc.subService?.name ?? (svc as any).name ?? t("booking.service", "Service"));
                        const svcCurrency = (svc as any).currency ?? providerNativeCur ?? quoteCurrency ?? "USD";
                        const price    = svc.price ? formatConverted(Number(svc.price), svcCurrency) : null;
                        const duration = svc.subService?.durationMinutes;
                        const svcLocMode = (svc as any).locationMode ?? svc.subService?.locationMode ?? "both";
                        const modeLabel = serviceModeLabel(svcLocMode, t);
                        return (
                          <button
                            key={svc.id}
                            type="button"
                            onClick={() => {
                              setSelectedService(svc);
                              setSelectedPackage(null);
                              setSelectedSlot(null);
                              setSelectedDate("");
                              setAutoPractitioner(null);
                            }}
                            data-testid={`service-card-${svc.id}`}
                            className={cn(
                              "w-full text-start rounded-xl border p-3.5 sm:p-4 flex items-start gap-3 transition-all hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary active:scale-[0.99]",
                              isSelected
                                ? "border-primary bg-primary/5 shadow-sm"
                                : "border-border hover:border-primary/40 bg-card",
                            )}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-sm">{name}</span>
                                {isSelected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                              </div>
                              {svc.subService?.description && (
                                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                                  {localize(svc.subService.description)}
                                </p>
                              )}
                              <div className="flex items-center gap-x-3 gap-y-1 mt-2 text-xs text-muted-foreground flex-wrap">
                                {duration && (
                                  <span className="flex items-center gap-1 tabular-nums">
                                    <Clock className="h-3 w-3 shrink-0" />{duration} {t("provider_dashboard.minutes_short", "min")}
                                  </span>
                                )}
                                <span className="flex items-center gap-1">
                                  <Layers className="h-3 w-3 shrink-0" />
                                  {modeLabel}
                                </span>
                              </div>
                            </div>
                            {price && (
                              <span className="font-semibold text-sm text-primary shrink-0 tabular-nums">{price}</span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Visit type — shown once a service or bundled package is selected */}
              {(selectedService || selectedPackage) && (
                <div className="pt-3 border-t border-border/60">
                  <p className="text-sm font-medium mb-2">
                    {t("booking.wizard.visit_type", "Visit type")}
                  </p>
                  {activeSupportedVisitTypes.length === 0 ? (
                    <p className="text-xs text-amber-600 dark:text-amber-400">
                      {t("booking.wizard.no_common_visit_type", "No shared visit mode is available for this selection.")}
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {([
                        { vt: "clinic" as BookingVisitType, label: t("booking.wizard.visit_clinic", "In-clinic") },
                        { vt: "home" as BookingVisitType, label: t("booking.wizard.visit_home", "Home visit") },
                        { vt: "online" as BookingVisitType, label: t("booking.wizard.visit_online", "Online") },
                      ])
                        .filter((m) => activeSupportedVisitTypes.includes(m.vt))
                        .map(({ vt, label }) => {
                          const Icon = VISIT_ICONS[vt];
                          return (
                            <button
                              key={vt}
                              type="button"
                              onClick={() => setVisitType(vt)}
                              data-testid={`visit-type-${vt}`}
                              className={cn(
                                "min-h-[44px] rounded-xl border py-2.5 px-3 flex items-center justify-center gap-2 text-sm font-medium capitalize transition-all",
                                visitType === vt
                                  ? "border-primary bg-primary/10 text-primary"
                                  : "border-border text-muted-foreground hover:border-primary/40",
                              )}
                            >
                              <Icon className="h-4 w-4 shrink-0" />
                              {label}
                            </button>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ───────────── Step 2: Pick a time ───────────── */}
          {step === 2 && selectedProvider && (selectedService || selectedPackage) && (
            <div className="space-y-5 sm:space-y-6">
              <div>
                <h2 className="text-lg sm:text-xl font-bold">
                  {t("booking.wizard.pick_time", "Pick a time")}
                </h2>
                <p className="text-sm text-muted-foreground mt-1">
                  {t("booking.wizard.pick_time_desc", "Select a date, then tap a slot to see timing details.")}
                </p>
                <p className="text-xs text-muted-foreground mt-2 flex items-center gap-1.5">
                  <Timer className="h-3.5 w-3.5 shrink-0" />
                  {t("booking.wizard.current_time", "Current time")}:{" "}
                  <span className="font-semibold font-mono text-foreground tabular-nums">
                    {formatTime(new Date(), { hour: "2-digit", minute: "2-digit" })}
                  </span>
                </p>
              </div>

              {/* Date strip — smooth horizontal snap scroll on mobile */}
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                  {t("booking.wizard.date", "Date")}
                </p>
                <div className="flex gap-2 overflow-x-auto pb-2 -mx-3 px-3 sm:-mx-1 sm:px-1 snap-x snap-mandatory">
                  {calendarDays.map(day => {
                    const isSelected = selectedDate === day;
                    const isToday = day === todayStr;
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => { setSelectedDate(day); setSelectedSlot(null); }}
                        data-testid={`date-btn-${day}`}
                        className={cn(
                          "shrink-0 snap-start min-w-[4rem] min-h-[4.5rem] px-2.5 py-2 rounded-xl border text-center transition-all flex flex-col items-center justify-center active:scale-[0.97]",
                          isSelected
                            ? "bg-primary text-primary-foreground border-primary shadow-sm"
                            : "border-border hover:border-primary/50 bg-card",
                        )}
                      >
                        <div className="text-[10px] uppercase font-medium opacity-70 whitespace-nowrap">
                          {formatDate(day, { weekday: "short" })}
                        </div>
                        <div className="text-base font-bold tabular-nums leading-tight mt-0.5">
                          {formatDate(day, { day: "numeric" })}
                        </div>
                        <div className="text-[10px] opacity-75 whitespace-nowrap">
                          {formatDate(day, { month: "short" })}
                        </div>
                        {isToday && !isSelected && (
                          <div className="w-1.5 h-1.5 rounded-full bg-primary mx-auto mt-0.5" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Slot grid */}
              {selectedDate ? (
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                    {t("booking.wizard.available_slots", "Available slots")}
                    {" — "}
                    <span className="normal-case font-normal">
                      {formatDate(
                        selectedDate,
                        activeLng === "fa"
                          ? { weekday: "long", year: "numeric", month: "long", day: "numeric" }
                          : { weekday: "long", month: "long", day: "numeric" },
                      )}
                    </span>
                  </p>
                  {loadingSlots ? (
                    <div className="flex items-center gap-2 py-10 justify-center text-muted-foreground">
                      <Loader2 className="h-5 w-5 animate-spin" />
                      <span className="text-sm">{t("booking.wizard.loading_slots", "Loading slots…")}</span>
                    </div>
                  ) : availableSlots.length === 0 ? (
                    <div className="text-center py-10 text-muted-foreground border-2 border-dashed rounded-xl px-4">
                      <Calendar className="h-10 w-10 mx-auto mb-3 opacity-30" />
                      <p className="text-sm">{t("booking.wizard.no_slots_date", "No available slots for this date.")}</p>
                      <p className="text-xs mt-1 opacity-70">{t("booking.wizard.try_another_date", "Try a different date.")}</p>
                    </div>
                  ) : (
                    <SlotAvailabilityWidget
                      slots={availableSlots}
                      holdId={holdId}
                      holdExpiresAt={holdExpiresAt}
                      selectedSlot={selectedSlot}
                      onSelectSlot={(slot) => {
                        setSelectedSlot(slot);
                      }}
                      isCreatingHold={createHoldMut.isPending}
                      price={totalDue}
                      currency={quoteCurrency}
                    />
                  )}
                </div>
              ) : (
                <div className="text-center py-12 text-muted-foreground border-2 border-dashed rounded-xl px-4">
                  <Calendar className="h-10 w-10 mx-auto mb-3 opacity-30" />
                  <p className="text-sm">
                    {t("booking.wizard.select_date_first", "Select a date above to see available slots.")}
                  </p>
                </div>
              )}
            </div>
          )}

          {/* ── Booking Time Awareness Panel: slot selected, canvas not yet open ── */}
          {step === 2 && selectedSlot && !canvasOpen && (
            <BookingAwarenessPanel
              slot={selectedSlot}
              onBeginCheckout={() => createHoldMut.mutate(selectedSlot)}
              isLoading={createHoldMut.isPending}
            />
          )}

          {/* Desktop Navigation (in flow) */}
          <div className="hidden sm:flex items-center justify-between mt-10 pt-4 border-t border-border/60">
            <Button
              type="button"
              variant="outline"
              onClick={goBack}
              disabled={step === 0}
              data-testid="button-wizard-back"
            >
              <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
              {t("common.back", "Back")}
            </Button>

            {step < 2 ? (
              <Button
                type="button"
                onClick={() => setStep(s => s + 1)}
                disabled={!canGoNext()}
                data-testid="button-wizard-next"
              >
                {t("common.next", "Next")}
                <ChevronRight className="h-4 w-4 ms-1 rtl:rotate-180" />
              </Button>
            ) : !selectedSlot ? (
              <p className="text-xs text-muted-foreground italic">
                {t("booking.wizard.click_slot_hint", "Tap a slot to see timing details.")}
              </p>
            ) : null}
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Navigation */}
      <div
        className={cn(
          "sm:hidden fixed bottom-0 inset-x-0 z-20 border-t border-border bg-background/95 backdrop-blur-sm px-4 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-lg",
          canvasOpen && "hidden",
        )}
      >
        <div className="flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="outline"
            className="min-h-[44px] px-4 shrink-0"
            onClick={goBack}
            disabled={step === 0}
            data-testid="button-wizard-back-mobile"
          >
            <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
            {t("common.back", "Back")}
          </Button>

          {step < 2 ? (
            <Button
              type="button"
              className="min-h-[44px] flex-1 max-w-[200px]"
              onClick={() => setStep(s => s + 1)}
              disabled={!canGoNext()}
              data-testid="button-wizard-next-mobile"
            >
              {t("common.next", "Next")}
              <ChevronRight className="h-4 w-4 ms-1 rtl:rotate-180" />
            </Button>
          ) : selectedSlot ? (
            <Button
              type="button"
              className="min-h-[44px] flex-1 max-w-[220px]"
              disabled={createHoldMut.isPending}
              onClick={() => createHoldMut.mutate(selectedSlot)}
              data-testid="button-begin-checkout-mobile"
            >
              {createHoldMut.isPending ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin me-1.5" />
                  {t("member_time.reserving_slot", "Reserving…")}
                </>
              ) : t("member_time.begin_checkout", "Begin checkout →")}
            </Button>
          ) : (
            <p className="text-xs text-muted-foreground text-end leading-tight">
              {t("booking.wizard.click_slot_hint", "Tap a slot to continue.")}
            </p>
          )}
        </div>
      </div>

      {/* ── 409 Concurrency Conflict Modal ──────────────────────────── */}
      <Dialog open={conflictModalOpen} onOpenChange={setConflictModalOpen}>
        <DialogContent data-testid="dialog-conflict-modal" className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              {t("patient_sweep.booking_reservation_closed", "Reservation window closed")}
            </DialogTitle>
            <DialogDescription>
              {t("patient_sweep.booking_reservation_closed_desc", "Your slot hold expired and someone else just claimed it. Pick a new available time to continue booking.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setConflictModalOpen(false)}
              data-testid="button-conflict-pick-new"
            >
              {t("patient_sweep.booking_pick_new_slot", "Pick a new slot")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Hold Expired Modal ────────────────────────────────────────────── */}
      <Dialog open={holdExpiredModalOpen} onOpenChange={setHoldExpiredModalOpen}>
        <DialogContent data-testid="dialog-hold-expired-modal" className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-500" />
              {t("patient_sweep.booking_reservation_expired", "Your reservation has expired")}
            </DialogTitle>
            <DialogDescription>
              {t("patient_sweep.booking_reservation_expired_desc", "Your 3-minute slot hold has timed out and the time has been released. Pick a fresh slot to continue with your booking.")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => setHoldExpiredModalOpen(false)}
              data-testid="button-hold-expired-pick-new"
            >
              {t("patient_sweep.booking_pick_new_slot", "Pick a new slot")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* BookingCanvas — full checkout overlay, floats above the inert background */}
      {canvasProvider && (
        <BookingCanvas
          open={canvasOpen}
          onClose={handleCanvasClose}
          provider={canvasProvider}
          serviceName={selectedServiceName}
          slot={selectedSlot}
          holdExpiresAt={holdExpiresAt}
          walletBalance={walletBalance}
          totalDue={totalDue}
          currency={quoteCurrency}
          initialVisitType={visitType}
          defaultContactName={defaultContactName}
          defaultContactMobile={defaultContactMobile}
          onConfirm={handleCanvasConfirm}
          isSubmitting={bookMut.isPending}
          subServiceId={selectedService?.subServiceId ?? (selectedPackage?.services?.[0] as any)?.subServiceId ?? null}
          breakdown={quote ?? null}
          quoteLoading={quoteFetching || (!quote && !quoteError)}
          quoteErrorMessage={quoteErrorMessage}
          onVisitTypeChange={handleCanvasVisitTypeChange}
          onLocationChange={setQuoteLocation}
          onPaymentMethodChange={setQuotePaymentMethod}
          onPromoCodeChange={(code) => setQuotePromoCode(code ?? "")}
          serviceLocationMode={(selectedService as any)?.locationMode ?? null}
          supportedVisitTypes={activeSupportedVisitTypes}
          onHoldExpired={() => {
            setCanvasOpen(false);
            setSelectedSlot(null);
            setHoldId(null);
            setHoldExpiresAt(null);
            setHoldExpiredModalOpen(true);
          }}
        />
      )}
    </>
  );
}
