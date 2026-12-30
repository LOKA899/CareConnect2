import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeClinicName, localizePersonName, localizePlace } from "@shared/display-localization";
import { useLocation, useSearch } from "wouter";
import { useTranslation } from "react-i18next";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useCurrency, getCurrencyConfigForCountry } from "@/lib/currency";
import { formatDate, formatTime } from "@/lib/datetime";
import { useAuth } from "@/lib/auth";
import { buildLoginRedirectUrl } from "@/lib/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Loader2,
  Users,
  Layers,
  Calendar,
  Star,
  MapPin,
  Clock,
  ChevronRight,
  CheckCircle2,
  Building2,
  Video,
  UserCircle2,
  Stethoscope,
  Home,
  AlertTriangle,
  AlertCircle,
  Timer,
  Search,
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
import {
  SavedAddressesPicker,
  formatSavedAddress,
  type SavedAddress,
} from "@/components/location/SavedAddressesPicker";
import { PlacesAutocomplete, type StructuredAddress } from "@/components/location/PlacesAutocomplete";

/* ── Types ───────────────────────────────────────────────────────── */
interface Provider {
  id: string;
  firstName?: string;
  lastName?: string;
  professionalTitle?: string;
  specialization?: string;
  displayTitle?: string;
  display_title?: string;
  providerCategory?: string;
  provider_category?: string;
  providerSubcategory?: string;
  provider_subcategory?: string;
  city?: string;
  rating?: string;
  totalReviews?: number;
  consultationFee?: string;
  homeVisitFee?: string;
  yearsExperience?: number;
  avatarUrl?: string;
  isVerified?: boolean;
  providerType?: string;
  accountType?: string;
  clinicName?: string;
  serviceModes?: string[];
  countryCode?: string;
  user?: { firstName?: string; lastName?: string; avatarUrl?: string; city?: string };
}

interface SubServiceLite {
  id: string;
  name: string;
  description?: string | null;
  basePrice?: string;
  durationMinutes?: number;
  locationMode?: string;
}

interface ProviderService {
  id: string;
  providerId: string;
  subServiceId: string;
  name?: string;
  duration?: number;
  price?: string;
  currency?: string;
  isActive?: boolean;
  locationMode?: string;
  subService?: SubServiceLite;
}

interface TimeSlot {
  id: string;
  date: string;
  startTime: string;
  endTime: string;
  modality?: "clinic" | "home" | "online" | null;
  startAtUtc?: string;
  isBooked?: boolean;
  isBlocked?: boolean;
  status?: "AVAILABLE" | "HELD" | "BOOKED";
}

interface Practitioner {
  id: string;
  firstName?: string;
  lastName?: string;
  name?: string;
  title?: string;
  photoUrl?: string;
}

interface CoverageResult {
  isEligible: boolean;
  distanceKm: number;
  providerRadiusKm: number;
  message: string;
  approximate?: boolean;
  providerCoordsMissing?: boolean;
}

/* ── Draft persistence ───────────────────────────────────────────── */
const DRAFT_KEY = "booking_wizard_v2_draft";
function saveDraft(data: object) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify(data));
  } catch {}
}
function clearDraft() {
  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {}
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
  t: (key: string, fallback: string) => string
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

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/* ── Express 2-Step Indicator ────────────────────────────────────── */
function ExpressStepBar({
  isReviewStep,
  t,
}: {
  isReviewStep: boolean;
  t: (key: string, fallback: string) => string;
}) {
  const stepIndex = isReviewStep ? 1 : 0;
  const labels = [
    t("booking.express.step1_label", "Service, Visit & Slot"),
    t("booking.express.step2_label", "Review & Confirm"),
  ];
  return (
    <div className="flex items-center gap-2 mb-6">
      {labels.map((label, i) => (
        <div key={i} className="flex items-center gap-2">
          <div
            className={cn(
              "w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold border transition-all shrink-0 tabular-nums",
              i < stepIndex
                ? "bg-emerald-600 text-white border-emerald-600"
                : i === stepIndex
                  ? "bg-primary text-primary-foreground border-primary"
                  : "border-border text-muted-foreground"
            )}
          >
            {i < stepIndex ? <CheckCircle2 className="h-3.5 w-3.5" /> : i + 1}
          </div>
          <span
            className={cn(
              "text-xs sm:text-sm transition-colors whitespace-nowrap",
              i === stepIndex ? "font-semibold text-foreground" : "text-muted-foreground"
            )}
          >
            {label}
          </span>
          {i < labels.length - 1 && (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground mx-1 rtl:rotate-180" />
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

  const initialProviderId = queryParams.get("providerId");
  const initialServiceId = queryParams.get("serviceId");
  const initialVisitType = (queryParams.get("visitType") || queryParams.get("mode") || "clinic") as
    | "clinic"
    | "home"
    | "online";
  const initialDateParam = queryParams.get("date");

  const todayStr = useMemo(() => toLocalDateStr(new Date()), []);
  const calendarDays = useMemo(
    () =>
      Array.from({ length: 30 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() + i);
        return toLocalDateStr(d);
      }),
    []
  );

  /* ── Selection state ───────────────────────────────────────────── */
  const [providerSearch, setProviderSearch] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [selectedService, setSelectedService] = useState<ProviderService | null>(null);
  const [visitType, setVisitType] = useState<"clinic" | "home" | "online">(initialVisitType);
  const [quotePaymentMethod, setQuotePaymentMethod] = useState<
    "card" | "wallet" | "cash" | "bank_transfer"
  >("wallet");
  const [quotePromoCode, setQuotePromoCode] = useState("");

  // Home visit saved-address & location state directly in Step 1
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState<string | null>(null);
  const [patientAddress, setPatientAddress] = useState("");
  const [quoteLocation, setQuoteLocation] = useState<{ latitude?: number; longitude?: number }>({});
  const [geocodingAddr, setGeocodingAddr] = useState(false);

  const [selectedDate, setSelectedDate] = useState<string>(initialDateParam || todayStr);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [autoPractitioner, setAutoPractitioner] = useState<Practitioner | null>(null);

  const [slotOverrides, setSlotOverrides] = useState<Map<string, boolean>>(new Map());

  /* ── Step 2 (Checkout Drawer) state ────────────────────────────── */
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [holdExpiresAt, setHoldExpiresAt] = useState<Date | null>(null);
  const [holdId, setHoldId] = useState<string | null>(null);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [holdExpiredModalOpen, setHoldExpiredModalOpen] = useState(false);

  const holdIdRef = useRef<string | null>(null);
  holdIdRef.current = holdId;
  useEffect(() => {
    return () => {
      const hid = holdIdRef.current;
      if (!hid) return;
      try {
        navigator.sendBeacon(
          "/api/appointments/release-hold",
          new Blob([JSON.stringify({ holdId: hid })], { type: "application/json" })
        );
      } catch {}
    };
  }, []);

  const effectivePractitionerId = autoPractitioner?.id ?? undefined;

  useEffect(() => {
    if (!authLoading && !isAuthenticated) navigate(buildLoginRedirectUrl(), { replace: true });
  }, [authLoading, isAuthenticated, navigate]);

  /* ── Visit-type compatibility when service changes ─────────────── */
  useEffect(() => {
    if (!selectedService) return;
    const locMode =
      (selectedService as any).locationMode ??
      (selectedService.subService as any)?.locationMode ??
      "both";
    const supported = serviceVisitTypes(locMode);
    if (!supported.includes(visitType)) {
      setVisitType(supported[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedService?.id]);

  useEffect(() => {
    if (visitType === "online" && quotePaymentMethod === "cash") {
      setQuotePaymentMethod("card");
    }
  }, [visitType, quotePaymentMethod]);

  /* ── Auto-practitioner background fetch ─────────────────────────── */
  useEffect(() => {
    if (!selectedService?.id || autoPractitioner) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/services/${selectedService.id}/auto-practitioner`, {
          credentials: "include",
        });
        if (!res.ok || cancelled) return;
        const data = await res.json();
        if (!cancelled && data?.practitioner) setAutoPractitioner(data.practitioner);
      } catch {}
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedService?.id, autoPractitioner]);

  useEffect(() => {
    if (!selectedProvider) return;
    saveDraft({
      providerId: selectedProvider.id,
      serviceId: selectedService?.id,
      visitType,
    });
  }, [selectedProvider, selectedService?.id, visitType]);

  /* ── Real-time slot WebSocket ──────────────────────────────────── */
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
              setSlotOverrides((prev) => {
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
      try {
        ws?.close();
      } catch {}
    };
  }, []);

  useEffect(() => {
    setSlotOverrides(new Map());
  }, [selectedDate, selectedProvider?.id]);

  /* ── Queries ────────────────────────────────────────────────────── */
  const { data: providers = [], isLoading: loadingProviders } = useQuery<Provider[]>({
    queryKey: QK.providerBySearch(providerSearch.trim()),
    queryFn: () => {
      const u = providerSearch.trim()
        ? `/api/providers?q=${encodeURIComponent(providerSearch.trim())}`
        : "/api/providers";
      return fetch(u, { credentials: "include" })
        .then((r) => r.json())
        .then((d) => (Array.isArray(d) ? d : (d?.providers ?? [])));
    },
  });

  // Direct provider fetch when deep-linked via ?providerId=...
  const { data: deepLinkedProvider } = useQuery<Provider>({
    queryKey: QK.provider(initialProviderId ?? ""),
    enabled: !!initialProviderId && !selectedProvider,
  });

  useEffect(() => {
    if (!initialProviderId || selectedProvider) return;
    const match = providers.find((p) => p.id === initialProviderId) || deepLinkedProvider;
    if (match) {
      setSelectedProvider(match);
    }
  }, [initialProviderId, providers, deepLinkedProvider, selectedProvider]);

  const { data: providerDetails, isLoading: loadingServices } = useQuery<any>({
    queryKey: QK.provider(selectedProvider?.id ?? ""),
    enabled: !!selectedProvider?.id,
  });

  const providerServices: ProviderService[] = useMemo(
    () => providerDetails?.services?.filter((s: any) => s.isActive !== false) ?? [],
    [providerDetails?.services]
  );

  // Auto-select initialServiceId or default to first active service so Step 1 shows slots instantly
  const lastProviderServiceSyncRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedProvider || providerServices.length === 0) return;
    if (selectedService && lastProviderServiceSyncRef.current === selectedProvider.id) return;

    const preferred =
      (initialServiceId &&
        providerServices.find(
          (s) => s.subServiceId === initialServiceId || s.id === initialServiceId
        )) ||
      providerServices[0];

    if (preferred) {
      setSelectedService(preferred);
      lastProviderServiceSyncRef.current = selectedProvider.id;
    }
  }, [selectedProvider, providerServices, initialServiceId, selectedService]);

  /* ── Saved addresses preload for instant home-visit selection ──── */
  const { data: savedAddresses = [] } = useQuery<SavedAddress[]>({
    queryKey: ["/api/locations/saved-addresses"],
    enabled: isAuthenticated,
  });

  const geocodeInlineAddress = useCallback(async (queryText: string) => {
    const trimmed = queryText.trim();
    if (trimmed.length < 4) return;
    setGeocodingAddr(true);
    try {
      const res = await fetch("/api/locations/geocode", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: trimmed }),
      });
      if (!res.ok) return;
      const geo = await res.json();
      if (typeof geo?.latitude === "number" && typeof geo?.longitude === "number") {
        setQuoteLocation({ latitude: geo.latitude, longitude: geo.longitude });
      }
    } catch {
      /* non-fatal */
    } finally {
      setGeocodingAddr(false);
    }
  }, []);

  // Auto-pick default saved address when user switches to home visit and hasn't chosen one yet
  useEffect(() => {
    if (visitType !== "home" || patientAddress.trim() || savedAddresses.length === 0) return;
    const def = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];
    if (!def) return;
    const display = formatSavedAddress(def);
    const lat = typeof def.latitude === "number" && Number.isFinite(def.latitude) ? def.latitude : undefined;
    const lng = typeof def.longitude === "number" && Number.isFinite(def.longitude) ? def.longitude : undefined;
    setSelectedSavedAddressId(def.id);
    setPatientAddress(display);
    setQuoteLocation({ latitude: lat, longitude: lng });
    if (lat === undefined && lng === undefined && display.length >= 4) {
      void geocodeInlineAddress(display);
    }
  }, [visitType, patientAddress, savedAddresses, geocodeInlineAddress]);

  const hasPatientCoords =
    typeof quoteLocation.latitude === "number" &&
    typeof quoteLocation.longitude === "number" &&
    Number.isFinite(quoteLocation.latitude) &&
    Number.isFinite(quoteLocation.longitude);

  const { data: coverageResult, isFetching: coverageChecking } = useQuery<CoverageResult | null>({
    queryKey: [
      "/api/locations/check-coverage",
      selectedProvider?.id,
      quoteLocation.latitude,
      quoteLocation.longitude,
    ],
    queryFn: async () => {
      if (!selectedProvider?.id || !hasPatientCoords) return null;
      const url = `/api/locations/check-coverage?providerId=${encodeURIComponent(selectedProvider.id)}&patientLat=${quoteLocation.latitude}&patientLng=${quoteLocation.longitude}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: visitType === "home" && !!selectedProvider?.id && hasPatientCoords,
    staleTime: 30_000,
  });

  /* ── Slots query (live right on Step 1!) ──────────────────────── */
  const { data: slots = [], isLoading: loadingSlots } = useQuery<TimeSlot[]>({
    queryKey: QK.providerSlots(
      selectedProvider?.id ?? "",
      selectedDate,
      effectivePractitionerId ?? "any",
      selectedService?.id ?? "any",
      visitType,
      quoteLocation.latitude,
      quoteLocation.longitude
    ),
    queryFn: () => {
      const params = new URLSearchParams({ date: selectedDate });
      if (effectivePractitionerId) params.set("practitionerId", effectivePractitionerId);
      if (selectedService?.id) params.set("serviceId", selectedService.id);
      params.set("visitType", visitType);
      if (Number.isFinite(quoteLocation.latitude))
        params.set("patientLatitude", String(quoteLocation.latitude));
      if (Number.isFinite(quoteLocation.longitude))
        params.set("patientLongitude", String(quoteLocation.longitude));
      return fetch(`/api/providers/${selectedProvider!.id}/available-slots?${params}`).then((r) =>
        r.json()
      );
    },
    enabled: !!selectedProvider && !!selectedDate && !!selectedService,
    staleTime: 0,
  });

  const nowMs = Date.now();
  const availableSlots = slots.filter((s) => {
    if (s.isBooked || s.isBlocked || s.status === "BOOKED") return false;
    const key = `${selectedProvider?.id ?? ""}|${s.date}|${s.startTime}`;
    const override = slotOverrides.get(key);
    if (override === false) return false;
    try {
      const slotMs = s.startAtUtc
        ? new Date(s.startAtUtc).getTime()
        : new Date(`${s.date}T${s.startTime}:00`).getTime();
      if (Number.isFinite(slotMs) && slotMs <= nowMs) return false;
    } catch {}
    return true;
  });

  const { data: walletData } = useQuery<{ balance: string | number; isFrozen?: boolean }>({
    queryKey: QK.wallet(),
    enabled: !!user,
  });
  const walletBalance = Number(walletData?.balance ?? 0) || 0;

  const { data: quote, isFetching: quoteFetching } = useQuery<any>({
    queryKey: QK.pricingQuote(
      selectedService?.id,
      visitType,
      1,
      quotePromoCode,
      effectivePractitionerId ?? "none",
      quotePaymentMethod,
      quoteLocation.latitude,
      quoteLocation.longitude
    ),
    queryFn: async () => {
      const res = await apiRequest("POST", "/api/pricing/quote", {
        serviceId: selectedService?.id,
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
    enabled: !!selectedService,
  });

  const totalDue = Number((quote as any)?.patientPayable ?? quote?.total ?? 0) || 0;
  const quoteCurrency: string = (quote as any)?.bookingCurrency ?? preferredCurrencyCode ?? "USD";
  const isNativePricing = quoteCurrency !== "USD";

  /* ── Slot hold mutation ────────────────────────────────────────── */
  const createHoldMut = useMutation({
    mutationFn: async (slot: TimeSlot) => {
      const res = await apiRequest("POST", "/api/slot-holds", {
        providerId: selectedProvider!.id,
        serviceId: selectedService?.id ?? null,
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
        description:
          e?.message ||
          t("patient_sweep.booking_slot_unavailable_desc", "This slot was just taken. Please choose another."),
        variant: "destructive",
      });
      setSelectedSlot(null);
    },
  });

  /* ── Booking mutation ──────────────────────────────────────────── */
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

      const bookingMobile =
        typeof variables?.contactMobile === "string" ? variables.contactMobile.trim() : "";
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
            selectedService?.id ?? "any",
            visitType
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

  const handleCanvasConfirm = (cv: BookingCanvasValues) => {
    if (!selectedProvider || !selectedSlot || !selectedService) return;
    const idemKey =
      typeof crypto?.randomUUID === "function"
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const quoteFinalTotalUsd = Number((quote as any)?.finalTotalUsd ?? 0) || 0;
    const totalDueLocal = totalDue;
    const localPerUsd =
      quoteFinalTotalUsd > 0 && totalDueLocal > 0
        ? totalDueLocal / quoteFinalTotalUsd
        : isNativePricing
          ? convertToLocal(1)
          : 1;
    const walletAvailableLocal = walletBalance * localPerUsd;
    const walletApplied =
      cv.payMethod === "wallet" ? Math.min(walletAvailableLocal, totalDueLocal) : 0;
    const walletIsPartial =
      cv.payMethod === "wallet" && walletApplied > 0 && walletApplied < totalDueLocal;
    bookMut.mutate({
      providerId: selectedProvider.id,
      serviceId: selectedService.id,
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
      patientAddress: cv.visitType === "online" ? null : cv.patientAddress.trim() || null,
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
        selectedService?.id ?? "any",
        nextVisitType,
        quoteLocation.latitude,
        quoteLocation.longitude
      ),
    });
    toast({
      title: t("patient_sweep.booking_visit_type_changed", "Visit type changed"),
      description: t(
        "patient_sweep.booking_visit_type_changed_desc",
        "Please choose a new time that is available for this visit type."
      ),
    });
  };

  const handleCanvasClose = async () => {
    setCanvasOpen(false);
    const hid = holdId;
    setHoldId(null);
    setHoldExpiresAt(null);
    if (hid) {
      try {
        await apiRequest("DELETE", `/api/slot-holds/${hid}`);
      } catch {}
    }
  };

  const canvasProvider: CanvasProvider | undefined = selectedProvider
    ? {
        id: selectedProvider.id,
        displayName: providerDisplayName(selectedProvider, activeLng),
        title: selectedProvider.professionalTitle ? localize(selectedProvider.professionalTitle) : undefined,
        specialization: selectedProvider.specialization
          ? localize(selectedProvider.specialization)
          : undefined,
        rating: selectedProvider.rating ?? undefined,
        reviewCount: selectedProvider.totalReviews ?? undefined,
        providerType: selectedProvider.providerType ?? undefined,
        avatarUrl: providerAvatarUrl(selectedProvider),
      }
    : undefined;

  const defaultContactName = [user?.firstName, user?.lastName].filter(Boolean).join(" ");
  const defaultContactMobile = (user as any)?.mobileNumber || (user as any)?.phone || "";
  const selectedServiceName = selectedService
    ? localize(selectedService.subService?.name ?? selectedService.name ?? t("booking.service", "Service"))
    : null;

  const homeCoverageIneligible = Boolean(
    visitType === "home" &&
      coverageResult &&
      !coverageResult.isEligible &&
      coverageResult.providerRadiusKm > 0
  );

  const canProceedToReview = Boolean(
    selectedProvider &&
      selectedService &&
      selectedSlot &&
      !homeCoverageIneligible &&
      (visitType !== "home" || patientAddress.trim().length > 0)
  );

  const visibleVisitTypes = useMemo(() => {
    if (!selectedService) return [];
    const spModes: string[] = selectedProvider?.serviceModes ?? [];
    const svcLoc =
      (selectedService as any).locationMode ??
      (selectedService?.subService as any)?.locationMode ??
      "both";
    const supported = serviceVisitTypes(svcLoc);
    const vtMap: { vt: BookingVisitType; key: string; label: string }[] = [
      { vt: "clinic", key: "clinic_visit", label: t("booking.wizard.visit_clinic", "In-clinic") },
      { vt: "home", key: "home_visit", label: t("booking.wizard.visit_home", "Home visit") },
      { vt: "online", key: "telemedicine", label: t("booking.wizard.visit_online", "Online") },
    ];
    return vtMap.filter((m) => {
      if (!supported.includes(m.vt)) return false;
      if (
        spModes.length > 0 &&
        !spModes.some(
          (mode) =>
            (mode === "clinic_visit" && m.vt === "clinic") ||
            (mode === "home_visit" && m.vt === "home") ||
            (mode === "telemedicine" && m.vt === "online") ||
            mode === m.key
        )
      ) {
        return false;
      }
      return true;
    });
  }, [selectedService, selectedProvider?.serviceModes, t]);

  return (
    <>
      <div
        className={cn(
          "min-h-screen bg-background pb-24 lg:pb-12",
          canvasOpen && "pointer-events-none select-none"
        )}
      >
        {/* Top bar */}
        <div className="border-b bg-gradient-to-b from-primary/[0.06] via-background to-background sticky top-0 z-20 backdrop-blur-sm">
          <div className="max-w-5xl mx-auto px-4 py-3">
            <PageBreadcrumbs
              items={[
                { label: t("common.home", "Home"), href: "/" },
                { label: t("booking.wizard.providers_breadcrumb", "Providers"), href: "/providers" },
                ...(selectedProvider
                  ? [
                      {
                        label: providerDisplayName(selectedProvider, activeLng),
                        href: `/provider/${selectedProvider.id}`,
                      },
                    ]
                  : []),
                { label: t("booking.wizard.book_appointment_breadcrumb", "Book appointment") },
              ]}
              fallback="/providers"
              className="py-0 mb-0"
            />
          </div>
        </div>

        <div className="max-w-5xl mx-auto px-4 pt-6">
          <ExpressStepBar isReviewStep={canvasOpen} t={t} />

          {/* ── If no provider selected yet: quick picker ────────────── */}
          {!selectedProvider ? (
            <div className="max-w-3xl mx-auto space-y-5">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-primary mb-1">
                  {t("booking.express.pick_provider_eyebrow", "Express Booking")}
                </p>
                <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                  {t("booking.wizard.choose_provider", "Choose a provider")}
                </h1>
                <p className="text-sm text-muted-foreground mt-1">
                  {t(
                    "booking.wizard.choose_provider_desc",
                    "Search for a doctor, therapist, nurse, dentist or specialist."
                  )}
                </p>
              </div>

              <div className="relative">
                <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                <Input
                  placeholder={t(
                    "booking.wizard.search_provider_placeholder",
                    "Search by name or specialty…"
                  )}
                  value={providerSearch}
                  onChange={(e) => setProviderSearch(e.target.value)}
                  className="ps-10 h-11 rounded-xl"
                  data-testid="input-provider-search"
                />
              </div>

              {loadingProviders ? (
                <div className="flex justify-center py-16">
                  <Loader2 className="h-8 w-8 animate-spin text-primary" />
                </div>
              ) : providers.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground border-2 border-dashed rounded-2xl">
                  <Users className="h-10 w-10 mx-auto mb-3 opacity-30" />
                  <p>{t("booking.wizard.no_providers", "No providers found.")}</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {providers.map((p) => {
                    const name = providerDisplayName(p, activeLng);
                    const avatar = providerAvatarUrl(p);
                    const feeVal = Number((p as any).minServicePrice ?? 0);
                    const provCurrCode =
                      getCurrencyConfigForCountry((p as any).countryCode)?.code ?? "USD";
                    const fee = feeVal > 0 ? formatConverted(feeVal, provCurrCode) : null;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedProvider(p);
                          setSelectedService(null);
                          setSelectedSlot(null);
                          setAutoPractitioner(null);
                          lastProviderServiceSyncRef.current = null;
                        }}
                        data-testid={`provider-card-${p.id}`}
                        className="w-full text-start rounded-2xl border border-border/80 bg-card p-4 flex items-center gap-3.5 transition-all hover:border-primary/40 hover:shadow-sm"
                      >
                        <div className="relative shrink-0">
                          {avatar ? (
                            <img
                              src={avatar}
                              alt={name}
                              loading="lazy"
                              className="w-12 h-12 rounded-full object-cover border border-border"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center">
                              <UserCircle2 className="h-7 w-7 text-muted-foreground" />
                            </div>
                          )}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold text-sm text-foreground truncate">
                              {name}
                            </span>
                            {p.isVerified && (
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            )}
                          </div>
                          {(p.displayTitle || p.specialization || p.providerSubcategory) && (
                            <p className="text-xs text-muted-foreground truncate mt-0.5">
                              {localize(p.displayTitle || p.providerSubcategory || p.specialization)}
                            </p>
                          )}
                          <div className="flex items-center gap-2 mt-1 text-xs text-muted-foreground tabular-nums">
                            {p.rating && (
                              <span className="inline-flex items-center gap-0.5 text-foreground font-medium">
                                <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                {Number(p.rating).toFixed(1)}
                              </span>
                            )}
                            {p.city && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="truncate">{localizePlace(p.city, activeLng)}</span>
                              </>
                            )}
                            {fee && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-semibold text-primary">{fee}</span>
                              </>
                            )}
                          </div>
                        </div>
                        <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0 rtl:rotate-180" />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* ── Express Step 1: Service + Visit/Saved Address + Instant Slot ── */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 items-start">
              <div className="lg:col-span-7 space-y-6">
                {/* Selected Provider Banner */}
                <div className="rounded-2xl border border-border/80 bg-card p-4 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    {providerAvatarUrl(selectedProvider) ? (
                      <img
                        src={providerAvatarUrl(selectedProvider)}
                        alt={providerDisplayName(selectedProvider, activeLng)}
                        className="w-12 h-12 rounded-full object-cover border border-border shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0">
                        <Stethoscope className="h-5 w-5" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="font-semibold text-base text-foreground truncate">
                          {providerDisplayName(selectedProvider, activeLng)}
                        </h2>
                        {selectedProvider.isVerified && (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground truncate">
                        {[
                          selectedProvider.specialization
                            ? localize(selectedProvider.specialization)
                            : null,
                          selectedProvider.city || selectedProvider.user?.city
                            ? localizePlace(
                                (selectedProvider.city || selectedProvider.user?.city)!,
                                activeLng
                              )
                            : null,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSelectedProvider(null);
                      setSelectedService(null);
                      setSelectedSlot(null);
                      lastProviderServiceSyncRef.current = null;
                    }}
                    className="text-xs text-muted-foreground hover:text-foreground shrink-0"
                    data-testid="button-change-provider"
                  >
                    {t("booking.express.change_provider", "Change")}
                  </Button>
                </div>

                {/* 1. Service Picker */}
                <section className="space-y-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold text-foreground">
                      {t("booking.wizard.choose_service", "1. Choose a service")}
                    </h3>
                    {providerServices.length > 0 && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {providerServices.length} {t("services_browse.services", "available")}
                      </span>
                    )}
                  </div>

                  {loadingServices ? (
                    <div className="flex justify-center py-8">
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    </div>
                  ) : providerServices.length === 0 ? (
                    <div className="text-center py-10 text-muted-foreground border-2 border-dashed rounded-2xl">
                      <Layers className="h-8 w-8 mx-auto mb-2 opacity-30" />
                      <p className="text-sm">{t("booking.wizard.no_services", "No services available.")}</p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {providerServices.map((svc) => {
                        const isSelected = selectedService?.id === svc.id;
                        const name = localize(
                          svc.subService?.name ?? svc.name ?? t("booking.service", "Service")
                        );
                        const svcCurrency = svc.currency ?? quoteCurrency ?? "USD";
                        const price = svc.price
                          ? formatConverted(Number(svc.price), svcCurrency)
                          : null;
                        const duration = svc.subService?.durationMinutes ?? svc.duration;
                        const svcLocMode =
                          svc.locationMode ?? svc.subService?.locationMode ?? "both";
                        const modeLabel = serviceModeLabel(svcLocMode, t);
                        return (
                          <button
                            key={svc.id}
                            type="button"
                            onClick={() => {
                              setSelectedService(svc);
                              setSelectedSlot(null);
                              setAutoPractitioner(null);
                            }}
                            data-testid={`service-card-${svc.id}`}
                            className={cn(
                              "w-full text-start rounded-2xl border p-4 flex items-start justify-between gap-4 transition-all",
                              isSelected
                                ? "border-primary bg-primary/[0.04] ring-1 ring-primary/20"
                                : "border-border/80 bg-card hover:border-primary/40"
                            )}
                          >
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-sm text-foreground">{name}</span>
                                {isSelected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                              </div>
                              {svc.subService?.description && (
                                <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                                  {localize(svc.subService.description)}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-3 mt-2 text-xs text-muted-foreground tabular-nums">
                                {duration ? (
                                  <span className="inline-flex items-center gap-1">
                                    <Clock className="h-3.5 w-3.5" />
                                    {duration} {t("provider_dashboard.minutes_short", "min")}
                                  </span>
                                ) : null}
                                <span className="inline-flex items-center gap-1">
                                  <Layers className="h-3.5 w-3.5" />
                                  {modeLabel}
                                </span>
                              </div>
                            </div>
                            {price && (
                              <span className="font-bold text-base text-foreground shrink-0 tabular-nums">
                                {price}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* 2. Visit Mode & Saved Addresses (for Home Visit) */}
                {selectedService && (
                  <section className="space-y-3 pt-2 border-t border-border/60">
                    <h3 className="text-base font-semibold text-foreground">
                      {t("booking.wizard.visit_type", "2. Visit type")}
                    </h3>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                      {visibleVisitTypes.map(({ vt, label }) => {
                        const Icon = VISIT_ICONS[vt];
                        const active = visitType === vt;
                        return (
                          <button
                            key={vt}
                            type="button"
                            onClick={() => {
                              setVisitType(vt);
                              setSelectedSlot(null);
                            }}
                            data-testid={`visit-type-${vt}`}
                            className={cn(
                              "rounded-xl border py-2.5 px-3 min-h-[44px] flex items-center justify-center gap-2 text-sm font-medium transition-all",
                              active
                                ? "border-primary bg-primary/10 text-primary ring-1 ring-primary/20"
                                : "border-border/80 bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground"
                            )}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            <span>{label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Inline Saved Addresses Picker for Home Visits */}
                    {visitType === "home" && (
                      <div
                        className="rounded-2xl border border-border/80 bg-muted/20 p-4 space-y-3 mt-2"
                        data-testid="step1-saved-addresses-panel"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-xs font-semibold uppercase tracking-wide text-foreground">
                            {t("patient_sweep.booking_home_address", "Home visit address")}
                          </p>
                          {(geocodingAddr || coverageChecking) && (
                            <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                              <Loader2 className="h-3 w-3 animate-spin" />
                              {t("patient_sweep.booking_checking_coverage", "Checking coverage…")}
                            </span>
                          )}
                        </div>

                        <SavedAddressesPicker
                          selectedId={selectedSavedAddressId}
                          onSelect={(addr: SavedAddress | null) => {
                            setSelectedSavedAddressId(addr?.id ?? null);
                            if (addr) {
                              const display = formatSavedAddress(addr);
                              const lat =
                                typeof addr.latitude === "number" && Number.isFinite(addr.latitude)
                                  ? addr.latitude
                                  : undefined;
                              const lng =
                                typeof addr.longitude === "number" && Number.isFinite(addr.longitude)
                                  ? addr.longitude
                                  : undefined;
                              setPatientAddress(display);
                              setQuoteLocation({ latitude: lat, longitude: lng });
                              if (lat === undefined && lng === undefined && display.length >= 4) {
                                void geocodeInlineAddress(display);
                              }
                            } else {
                              setPatientAddress("");
                              setQuoteLocation({});
                            }
                          }}
                        />

                        <PlacesAutocomplete
                          value={selectedSavedAddressId ? "" : patientAddress}
                          onChange={(text, structured?: StructuredAddress) => {
                            setSelectedSavedAddressId(null);
                            setPatientAddress(text);
                            setQuoteLocation({
                              latitude: structured?.latitude,
                              longitude: structured?.longitude,
                            });
                          }}
                          placeholder={
                            selectedSavedAddressId
                              ? t("patient_sweep.booking_different_address", "Or search a different address…")
                              : t("patient_sweep.booking_full_home_address", "Search full address for home visit")
                          }
                          data-testid="input-step1-patient-address"
                        />

                        {/* Coverage banner */}
                        {hasPatientCoords && !coverageChecking && coverageResult && coverageResult.isEligible && !coverageResult.providerCoordsMissing && (
                          <div
                            className="flex items-center gap-2 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400 tabular-nums"
                            data-testid="step1-coverage-eligible"
                          >
                            <CheckCircle2 className="h-4 w-4 shrink-0" />
                            <span>
                              {t("patient_sweep.booking_coverage_ok", "Provider covers your location")}
                              {coverageResult.distanceKm > 0
                                ? ` · ${coverageResult.distanceKm.toFixed(1)} km`
                                : ""}
                            </span>
                          </div>
                        )}

                        {hasPatientCoords && !coverageChecking && coverageResult && !coverageResult.isEligible && coverageResult.providerRadiusKm > 0 && (
                          <div
                            className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2.5 text-xs text-destructive tabular-nums"
                            data-testid="step1-coverage-ineligible"
                          >
                            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                            <span>
                              {t(
                                "patient_sweep.booking_outside_area_desc",
                                "You are {{distance}} km away — this provider covers up to {{radius}} km.",
                                {
                                  distance: coverageResult.distanceKm.toFixed(1),
                                  radius: coverageResult.providerRadiusKm,
                                }
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* 3. Instant Slot Picker */}
                {selectedService && (
                  <section className="space-y-4 pt-2 border-t border-border/60">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-base font-semibold text-foreground">
                        {t("booking.wizard.pick_time", "3. Pick an instant time slot")}
                      </h3>
                      <p className="text-xs text-muted-foreground flex items-center gap-1.5 tabular-nums">
                        <Timer className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          {t("booking.wizard.current_time", "Current time")}:{" "}
                          <strong className="font-mono text-foreground">
                            {formatTime(new Date(), { hour: "2-digit", minute: "2-digit" })}
                          </strong>
                        </span>
                      </p>
                    </div>

                    {/* Date strip */}
                    <div className="flex gap-2 overflow-x-auto pb-2 -mx-1 px-1">
                      {calendarDays.map((day) => {
                        const isSelected = selectedDate === day;
                        const isToday = day === todayStr;
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() => {
                              setSelectedDate(day);
                              setSelectedSlot(null);
                            }}
                            data-testid={`date-btn-${day}`}
                            className={cn(
                              "shrink-0 min-w-[3.75rem] px-2.5 py-2 rounded-xl border text-center transition-all tabular-nums",
                              isSelected
                                ? "bg-primary text-primary-foreground border-primary shadow-sm"
                                : "border-border/80 bg-card hover:border-primary/40"
                            )}
                          >
                            <div className="text-[10px] uppercase font-medium opacity-75 whitespace-nowrap">
                              {formatDate(day, { weekday: "short" })}
                            </div>
                            <div className="text-base font-bold">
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

                    {/* Slots matrix */}
                    {loadingSlots ? (
                      <div className="flex items-center gap-2 py-10 justify-center text-muted-foreground rounded-2xl border border-border/60 bg-card">
                        <Loader2 className="h-5 w-5 animate-spin text-primary" />
                        <span className="text-sm">
                          {t("booking.wizard.loading_slots", "Loading slots…")}
                        </span>
                      </div>
                    ) : availableSlots.length === 0 ? (
                      <div className="text-center py-10 text-muted-foreground border-2 border-dashed rounded-2xl bg-muted/15">
                        <Calendar className="h-9 w-9 mx-auto mb-2.5 opacity-30" />
                        <p className="text-sm font-medium text-foreground">
                          {t("booking.wizard.no_slots_date", "No available slots for this date.")}
                        </p>
                        <p className="text-xs mt-1">
                          {t("booking.wizard.try_another_date", "Select another day above to check openings.")}
                        </p>
                      </div>
                    ) : (
                      <SlotAvailabilityWidget
                        slots={availableSlots}
                        holdId={holdId}
                        holdExpiresAt={holdExpiresAt}
                        selectedSlot={selectedSlot}
                        onSelectSlot={(slot) => setSelectedSlot(slot)}
                        isCreatingHold={createHoldMut.isPending}
                        price={totalDue}
                        currency={quoteCurrency}
                      />
                    )}
                  </section>
                )}
              </div>

              {/* Right Column: Sticky Express Summary */}
              <div className="lg:col-span-5">
                <div className="lg:sticky lg:top-20 rounded-2xl border border-border/80 bg-card overflow-hidden shadow-sm">
                  <div className="bg-gradient-to-b from-primary/[0.06] to-transparent px-5 py-4 border-b border-border/60">
                    <h3 className="text-base font-semibold text-foreground">
                      {t("booking.express.summary_title", "Appointment summary")}
                    </h3>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t("booking.express.summary_subtitle", "Review live pricing and reserve your time")}
                    </p>
                  </div>

                  <div className="p-5 space-y-4">
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{t("patient_sweep.booking_provider", "Provider")}</span>
                        <span className="font-semibold text-foreground truncate">
                          {providerDisplayName(selectedProvider, activeLng)}
                        </span>
                      </div>
                      {selectedServiceName && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">{t("booking.service", "Service")}</span>
                          <span className="font-semibold text-foreground truncate">
                            {selectedServiceName}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{t("patient_sweep.booking_visit_type", "Visit type")}</span>
                        <span className="font-semibold text-foreground capitalize">
                          {visitType === "clinic"
                            ? t("booking.wizard.visit_clinic", "In-clinic")
                            : visitType === "home"
                              ? t("booking.wizard.visit_home", "Home visit")
                              : t("booking.wizard.visit_online", "Online")}
                        </span>
                      </div>
                      {visitType === "home" && patientAddress.trim() && (
                        <div className="flex items-start justify-between gap-3">
                          <span className="text-muted-foreground shrink-0">
                            {t("patient_sweep.booking_home_address", "Address")}
                          </span>
                          <span className="font-medium text-foreground text-end line-clamp-2">
                            {patientAddress}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-border/70 bg-muted/25 p-3.5 flex items-baseline justify-between gap-2">
                      <span className="text-xs font-medium text-muted-foreground">
                        {t("booking.express.estimated_total", "Estimated total")}
                      </span>
                      <span className="text-xl font-bold text-foreground tabular-nums">
                        {quoteFetching && !totalDue
                          ? "…"
                          : totalDue > 0
                            ? formatConverted(totalDue, quoteCurrency)
                            : selectedService?.price
                              ? formatConverted(
                                  Number(selectedService.price),
                                  selectedService.currency ?? quoteCurrency
                                )
                              : "—"}
                      </span>
                    </div>

                    {selectedSlot && !canvasOpen ? (
                      <BookingAwarenessPanel
                        slot={selectedSlot}
                        onBeginCheckout={() => {
                          if (!canProceedToReview) return;
                          createHoldMut.mutate(selectedSlot);
                        }}
                        isLoading={createHoldMut.isPending}
                      />
                    ) : (
                      <div className="space-y-2">
                        <Button
                          type="button"
                          size="lg"
                          disabled
                          className="w-full rounded-xl min-h-[46px]"
                          data-testid="button-wizard-next"
                        >
                          {t("booking.express.select_slot_cta", "Select a time slot to continue")}
                          <ChevronRight className="h-4 w-4 ms-1.5 rtl:rotate-180" />
                        </Button>
                        <p className="text-center text-xs text-muted-foreground">
                          {visitType === "home" && !patientAddress.trim()
                            ? t("booking.express.add_home_address_hint", "Choose or enter a home address and pick a time slot.")
                            : t("booking.wizard.click_slot_hint", "Tap any open time slot on the left.")}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Mobile Sticky CTA Bar when provider & service are selected */}
      {selectedProvider && selectedService && !canvasOpen && (
        <div
          className="lg:hidden fixed bottom-0 inset-x-0 z-20 border-t border-border/80 bg-background/95 backdrop-blur-sm px-4 py-2.5 shadow-lg"
          data-testid="mobile-booking-summary-bar"
        >
          <div className="flex items-center justify-between gap-3 max-w-xl mx-auto">
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground truncate tabular-nums">
                {selectedSlot
                  ? `${formatDate(selectedSlot.date, { month: "short", day: "numeric" })} · ${selectedSlot.startTime}`
                  : t("booking.express.pick_slot_short", "Pick a time slot")}
              </p>
              <p className="text-base font-bold text-foreground tabular-nums truncate">
                {totalDue > 0 ? formatConverted(totalDue, quoteCurrency) : selectedServiceName}
              </p>
            </div>
            <Button
              type="button"
              size="default"
              disabled={!canProceedToReview || createHoldMut.isPending}
              onClick={() => selectedSlot && createHoldMut.mutate(selectedSlot)}
              className="rounded-xl px-5 min-h-[44px] font-semibold whitespace-nowrap shrink-0"
              data-testid="button-begin-checkout-mobile"
            >
              {createHoldMut.isPending
                ? t("member_time.reserving_slot", "Reserving…")
                : t("booking.express.continue_review", "Review & Confirm")}
            </Button>
          </div>
        </div>
      )}

      {/* ── 409 Concurrency Conflict Modal ─────────────────────────── */}
      <Dialog open={conflictModalOpen} onOpenChange={setConflictModalOpen}>
        <DialogContent data-testid="dialog-conflict-modal" className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-amber-500" />
              {t("patient_sweep.booking_reservation_closed", "Reservation window closed")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "patient_sweep.booking_reservation_closed_desc",
                "Your slot hold expired and someone else just claimed it. Pick a new available time to continue booking."
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button onClick={() => setConflictModalOpen(false)} data-testid="button-conflict-pick-new">
              {t("patient_sweep.booking_pick_new_slot", "Pick a new slot")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Hold Expired Modal ─────────────────────────────────────── */}
      <Dialog open={holdExpiredModalOpen} onOpenChange={setHoldExpiredModalOpen}>
        <DialogContent data-testid="dialog-hold-expired-modal" className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="h-5 w-5 text-red-500" />
              {t("patient_sweep.booking_reservation_expired", "Your reservation has expired")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "patient_sweep.booking_reservation_expired_desc",
                "Your 3-minute slot hold has timed out and the time has been released. Pick a fresh slot to continue with your booking."
              )}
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

      {/* ── Step 2: Review & Confirm Express Checkout Drawer ─────────── */}
      {canvasProvider && (
        <BookingCanvas
          open={canvasOpen}
          onClose={handleCanvasClose}
          provider={canvasProvider}
          slot={selectedSlot}
          holdExpiresAt={holdExpiresAt}
          walletBalance={walletBalance}
          totalDue={totalDue}
          currency={quoteCurrency}
          initialVisitType={visitType}
          initialPatientAddress={patientAddress}
          initialPatientLatitude={quoteLocation.latitude}
          initialPatientLongitude={quoteLocation.longitude}
          initialSavedAddressId={selectedSavedAddressId}
          serviceName={selectedServiceName}
          defaultContactName={defaultContactName}
          defaultContactMobile={defaultContactMobile}
          onConfirm={handleCanvasConfirm}
          isSubmitting={bookMut.isPending}
          subServiceId={selectedService?.subServiceId ?? null}
          breakdown={quote ?? null}
          quoteLoading={quoteFetching || !quote}
          onVisitTypeChange={handleCanvasVisitTypeChange}
          onLocationChange={setQuoteLocation}
          onPaymentMethodChange={setQuotePaymentMethod}
          onPromoCodeChange={(code) => setQuotePromoCode(code ?? "")}
          serviceLocationMode={(selectedService as any)?.locationMode ?? null}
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
