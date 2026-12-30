import { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeClinicName, localizePersonName, localizePlace } from "@shared/display-localization";
import { isValidPhoneNumber } from "@shared/phone";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Loader2,
  Users,
  User,
  UserPlus,
  Layers,
  Calendar,
  Star,
  Clock,
  ChevronRight,
  ChevronLeft,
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
  LocateFixed,
  RefreshCw,
  ReceiptText,
  X,
  RotateCcw,
} from "lucide-react";
import { usePageTitle } from "@/hooks/use-page-title";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { SlotAvailabilityWidget } from "@/components/booking/SlotAvailabilityWidget";
import { BookingAwarenessPanel } from "@/components/appointment/AppointmentTimingCard";
import {
  BookingSummarySidebar,
  type SummaryLineItem,
} from "@/components/booking/BookingSummarySidebar";
import {
  BookingPaymentStep,
  type PaymentMethodKey,
} from "@/components/booking/BookingPaymentStep";
import {
  SavedAddressesPicker,
  formatSavedAddress,
  type SavedAddress,
} from "@/components/location/SavedAddressesPicker";
import { PlacesAutocomplete, type StructuredAddress } from "@/components/location/PlacesAutocomplete";
import {
  StandardAddressFields,
  EMPTY_STANDARD_ADDRESS,
  type StandardAddressValue,
} from "@/components/location/StandardAddressFields";
import { GoogleMapEmbed } from "@/components/location/GoogleMapEmbed";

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

interface ServicePractitionerRow {
  id: string;
  practitionerId: string;
  fee?: string | number | null;
  practitioner: {
    id: string;
    firstName?: string;
    lastName?: string;
    title?: string | null;
    specialization?: string | null;
    photoUrl?: string | null;
  };
}

interface CoverageResult {
  isEligible: boolean;
  distanceKm: number;
  providerRadiusKm: number;
  message: string;
  approximate?: boolean;
  providerCoordsMissing?: boolean;
}

interface FamilyMember {
  id: string;
  firstName: string;
  lastName: string;
  relationship: string;
  phone?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
}

interface NewMemberForm {
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  relationship: string;
}

interface IntakeField {
  id: string;
  type: "text" | "textarea" | "select" | "checkbox" | "number";
  label: string;
  required?: boolean;
  options?: string[];
  placeholder?: string;
}

interface AdditionalSessionChoice {
  date: string;
  slot: TimeSlot | null;
}

type BookingVisitType = "clinic" | "home" | "online";
type RecurrenceType = "none" | "weekly" | "biweekly";
type WizardStep = 1 | 2 | 3 | 4 | 5;

const BLANK_NEW_MEMBER: NewMemberForm = {
  firstName: "",
  lastName: "",
  dateOfBirth: "",
  gender: "",
  relationship: "spouse",
};

/* ── Draft persistence ───────────────────────────────────────────── */
const DRAFT_KEY = "booking_wizard_v2_draft";

interface BookingDraft {
  providerId: string;
  serviceId?: string;
  practitionerId?: string | null;
  visitType?: BookingVisitType;
  selectedDate?: string;
  patientAddress?: string;
  patientLatitude?: number;
  patientLongitude?: number;
  sessionsCount?: number;
  recurrence?: RecurrenceType;
  step?: WizardStep;
  savedAt?: number;
}

function readDraft(): BookingDraft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.providerId !== "string") return null;
    return parsed as BookingDraft;
  } catch {
    return null;
  }
}

function saveDraft(data: BookingDraft) {
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...data, savedAt: Date.now() }));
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

function practitionerDisplayName(
  pr?: { firstName?: string; lastName?: string } | null,
  lang = "en",
): string {
  if (!pr) return "";
  return localizePersonName(`${pr.firstName ?? ""} ${pr.lastName ?? ""}`.trim(), lang);
}

const VISIT_ICONS = { clinic: Building2, home: Home, online: Video };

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

function toLocalDateStr(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T12:00:00`);
  d.setDate(d.getDate() + days);
  return toLocalDateStr(d);
}

function computeRemainingSecs(target: Date | null): number {
  if (!target) return 0;
  const ms = target.getTime();
  if (!Number.isFinite(ms)) return 0;
  return Math.max(0, Math.ceil((ms - Date.now()) / 1000));
}

function useCountdown(target: Date | null): number {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!target) return;
    const id = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [target]);
  return computeRemainingSecs(target);
}

/* ── 5-Step Progress Indicator ───────────────────────────────────── */
function WizardStepBar({
  currentStep,
  maxReachedStep,
  onStepClick,
  t,
}: {
  currentStep: WizardStep;
  maxReachedStep: WizardStep;
  onStepClick: (step: WizardStep) => void;
  t: (key: string, fallback: string) => string;
}) {
  const steps: Array<{ step: WizardStep; label: string }> = [
    { step: 1, label: t("booking.wizard.step_1_label", "Service") },
    { step: 2, label: t("booking.wizard.step_2_label", "Practitioner & Visit") },
    { step: 3, label: t("booking.wizard.step_3_label", "Time & Sessions") },
    { step: 4, label: t("booking.wizard.step_4_label", "Details & Intake") },
    { step: 5, label: t("booking.wizard.step_5_label", "Payment & Review") },
  ];

  return (
    <nav aria-label="Booking progress" className="mb-8 overflow-x-auto pb-1">
      <ol className="flex items-center gap-1 sm:gap-2 min-w-max">
        {steps.map(({ step, label }, idx) => {
          const isCompleted = step < currentStep;
          const isActive = step === currentStep;
          // Never allow jumping directly to Step 5 via the top progress bar —
          // Step 5 requires passing Step 4 validation and creating an active slot hold.
          const isClickable =
            step < currentStep || (step < 5 && step <= maxReachedStep);

          return (
            <li key={step} className="flex items-center gap-1 sm:gap-2">
              <button
                type="button"
                disabled={!isClickable}
                onClick={() => isClickable && onStepClick(step)}
                data-testid={`wizard-step-${step}`}
                className={cn(
                  "flex items-center gap-2 rounded-lg px-2 py-1.5 text-start transition-colors",
                  isClickable ? "cursor-pointer hover:bg-muted/60" : "cursor-default",
                )}
              >
                <span
                  className={cn(
                    "w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold border transition-colors shrink-0 tabular-nums",
                    isCompleted
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : isActive
                        ? "bg-primary text-primary-foreground border-primary"
                        : "border-border text-muted-foreground bg-background",
                  )}
                >
                  {isCompleted ? <CheckCircle2 className="h-3.5 w-3.5" /> : step}
                </span>
                <span
                  className={cn(
                    "text-xs sm:text-sm whitespace-nowrap",
                    isActive
                      ? "font-semibold text-foreground"
                      : isCompleted
                        ? "font-medium text-foreground"
                        : "text-muted-foreground",
                  )}
                >
                  {label}
                </span>
              </button>
              {idx < steps.length - 1 && (
                <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/60 shrink-0 rtl:rotate-180" />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/* ── Additional Session Live Slot Picker ─────────────────────────── */
function AdditionalSessionSlotPicker({
  sessionNumber,
  providerId,
  serviceId,
  practitionerId,
  visitType,
  latitude,
  longitude,
  date,
  selectedSlot,
  excludedKeys,
  minDate,
  onDateChange,
  onSelectSlot,
}: {
  sessionNumber: number;
  providerId: string;
  serviceId: string;
  practitionerId?: string;
  visitType: BookingVisitType;
  latitude?: number;
  longitude?: number;
  date: string;
  selectedSlot: TimeSlot | null;
  excludedKeys: Set<string>;
  minDate: string;
  onDateChange: (nextDate: string) => void;
  onSelectSlot: (slot: TimeSlot | null) => void;
}) {
  const { t } = useTranslation();

  const { data: rawSlots = [], isLoading } = useQuery<TimeSlot[]>({
    queryKey: QK.providerSlots(
      providerId,
      date,
      practitionerId ?? "any",
      serviceId,
      visitType,
      latitude,
      longitude,
    ),
    queryFn: async () => {
      const params = new URLSearchParams({ date });
      if (practitionerId) params.set("practitionerId", practitionerId);
      if (serviceId) params.set("serviceId", serviceId);
      params.set("visitType", visitType);
      if (Number.isFinite(latitude)) params.set("patientLatitude", String(latitude));
      if (Number.isFinite(longitude)) params.set("patientLongitude", String(longitude));
      const res = await fetch(`/api/providers/${providerId}/available-slots?${params}`);
      if (!res.ok) return [];
      const data = await res.json().catch(() => []);
      return Array.isArray(data) ? data : Array.isArray(data?.slots) ? data.slots : [];
    },
    enabled: !!providerId && !!serviceId && !!date,
    staleTime: 15_000,
  });

  const nowMs = Date.now();
  const options = (Array.isArray(rawSlots) ? rawSlots : []).filter((s) => {
    if (s.isBooked || s.isBlocked || s.status === "BOOKED" || s.status === "HELD") return false;
    const key = `${s.date}|${s.startTime}`;
    const isSelf = selectedSlot?.date === s.date && selectedSlot?.startTime === s.startTime;
    if (!isSelf && excludedKeys.has(key)) return false;
    try {
      const slotMs = s.startAtUtc
        ? new Date(s.startAtUtc).getTime()
        : new Date(`${s.date}T${s.startTime}:00`).getTime();
      if (Number.isFinite(slotMs) && slotMs <= nowMs) return false;
    } catch {}
    return true;
  });

  return (
    <div
      className="rounded-xl border border-border bg-card p-4 space-y-3"
      data-testid={`extra-session-${sessionNumber}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground tabular-nums">
            {t("booking.wizard.session_number", "Session #{{num}}", { num: sessionNumber })}
          </span>
          {selectedSlot && (
            <span className="text-xs text-emerald-700 dark:text-emerald-400 font-medium inline-flex items-center gap-1 tabular-nums">
              <CheckCircle2 className="h-3.5 w-3.5" />
              {selectedSlot.startTime} – {selectedSlot.endTime}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <Label htmlFor={`extra-date-${sessionNumber}`} className="text-xs text-muted-foreground">
            {t("booking.wizard.date_label", "Date")}
          </Label>
          <Input
            id={`extra-date-${sessionNumber}`}
            type="date"
            min={minDate}
            value={date}
            onChange={(e) => {
              onDateChange(e.target.value);
              onSelectSlot(null);
            }}
            className="h-9 w-40 text-xs tabular-nums"
            data-testid={`input-extra-date-${sessionNumber}`}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground py-3">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          <span>{t("booking.wizard.loading_slots", "Loading slots…")}</span>
        </div>
      ) : options.length === 0 ? (
        <p className="text-xs text-muted-foreground py-2">
          {t("booking.wizard.no_slots_date", "No available slots for this date. Try picking another day.")}
        </p>
      ) : (
        <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto pe-1">
          {options.map((slot) => {
            const active =
              selectedSlot?.date === slot.date && selectedSlot?.startTime === slot.startTime;
            return (
              <button
                key={`${slot.date}-${slot.startTime}`}
                type="button"
                onClick={() => onSelectSlot(slot)}
                data-testid={`extra-slot-${sessionNumber}-${slot.startTime}`}
                className={cn(
                  "rounded-lg border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-foreground hover:border-primary/50",
                )}
              >
                {slot.startTime}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ── Main 5-Step Booking Wizard ──────────────────────────────────── */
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

  // Deep-link params
  const initialProviderId = queryParams.get("providerId");
  const initialServiceId = queryParams.get("serviceId");
  const initialVisitTypeParam = queryParams.get("visitType") || queryParams.get("mode");
  const initialVisitType = (
    initialVisitTypeParam === "home" || initialVisitTypeParam === "online"
      ? initialVisitTypeParam
      : "clinic"
  ) as BookingVisitType;
  const initialDateParam = queryParams.get("date");
  const initialFamilyMemberId = queryParams.get("familyMemberId");
  const isFollowUp = queryParams.get("followUp") === "true";

  const todayStr = useMemo(() => toLocalDateStr(new Date()), []);
  const calendarDays = useMemo(() => {
    const days = Array.from({ length: 30 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() + i);
      return toLocalDateStr(d);
    });
    if (
      initialDateParam &&
      /^\d{4}-\d{2}-\d{2}$/.test(initialDateParam) &&
      initialDateParam >= todayStr &&
      !days.includes(initialDateParam)
    ) {
      days.push(initialDateParam);
      days.sort();
    }
    return days;
  }, [initialDateParam, todayStr]);

  /* ── Wizard navigation state ───────────────────────────────────── */
  const [step, setStep] = useState<WizardStep>(1);
  const [maxReachedStep, setMaxReachedStep] = useState<WizardStep>(1);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);

  /* ── Draft restore state (only when no ?providerId override) ───── */
  const [pendingDraft, setPendingDraft] = useState<BookingDraft | null>(() => {
    if (initialProviderId) return null;
    return readDraft();
  });
  const [resumeDraftTarget, setResumeDraftTarget] = useState<BookingDraft | null>(null);

  /* ── Step 1: Provider & Service ────────────────────────────────── */
  const [providerSearch, setProviderSearch] = useState("");
  const [selectedProvider, setSelectedProvider] = useState<Provider | null>(null);
  const [selectedService, setSelectedService] = useState<ProviderService | null>(null);

  /* ── Step 2: Practitioner, Visit Type & Home Address ───────────── */
  const [selectedPractitionerId, setSelectedPractitionerId] = useState<string | null>(null);
  const [visitType, setVisitType] = useState<BookingVisitType>(initialVisitType);
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState<string | null>(null);
  const [patientAddress, setPatientAddress] = useState("");
  const [quoteLocation, setQuoteLocation] = useState<{ latitude?: number; longitude?: number }>({});
  const [showManualFields, setShowManualFields] = useState(false);
  const [manualAddr, setManualAddr] = useState<StandardAddressValue>(EMPTY_STANDARD_ADDRESS);
  const [geocodingAddr, setGeocodingAddr] = useState(false);
  const [geocodeFailed, setGeocodeFailed] = useState(false);
  const [locatingGps, setLocatingGps] = useState(false);

  /* ── Step 3: Date, Time & Sessions ─────────────────────────────── */
  const [selectedDate, setSelectedDate] = useState<string>(initialDateParam || todayStr);
  const [selectedSlot, setSelectedSlot] = useState<TimeSlot | null>(null);
  const [sessionsCount, setSessionsCount] = useState<number>(1);
  const [recurrence, setRecurrence] = useState<RecurrenceType>("weekly");
  const [additionalSessions, setAdditionalSessions] = useState<AdditionalSessionChoice[]>([]);
  const [slotOverrides, setSlotOverrides] = useState<Map<string, boolean>>(new Map());

  /* ── Step 4: Details & Intake ──────────────────────────────────── */
  const [selectedFor, setSelectedFor] = useState<"self" | string>("self");
  const [contactName, setContactName] = useState("");
  const [contactMobile, setContactMobile] = useState("");
  const [mobileTouched, setMobileTouched] = useState(false);
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [intakeResponses, setIntakeResponses] = useState<Record<string, unknown>>({});
  const [detailsSubmitAttempted, setDetailsSubmitAttempted] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMember, setNewMember] = useState<NewMemberForm>(BLANK_NEW_MEMBER);
  const [addMemberError, setAddMemberError] = useState("");

  /* ── Step 5: Payment, Hold & Consents ──────────────────────────── */
  const [payMethod, setPayMethod] = useState<PaymentMethodKey>("card");
  const [useWalletCredit, setUseWalletCredit] = useState(false);
  const [walletCreditLocal, setWalletCreditLocal] = useState(0);
  const [promoCode, setPromoCode] = useState<string | null>(null);
  const [consentTerms, setConsentTerms] = useState(false);
  const [consentData, setConsentData] = useState(false);
  const [paymentSubmitAttempted, setPaymentSubmitAttempted] = useState(false);

  const [holdExpiresAt, setHoldExpiresAt] = useState<Date | null>(null);
  const [holdId, setHoldId] = useState<string | null>(null);
  const [holdIds, setHoldIds] = useState<string[]>([]);
  const [conflictModalOpen, setConflictModalOpen] = useState(false);
  const [holdExpiredModalOpen, setHoldExpiredModalOpen] = useState(false);

  const secsLeft = useCountdown(holdExpiresAt);
  const holdExpired = holdExpiresAt !== null && secsLeft <= 0;

  const holdIdsRef = useRef<string[]>([]);
  holdIdsRef.current = holdIds.length > 0 ? holdIds : holdId ? [holdId] : [];
  const idempotencyKeyRef = useRef<string | null>(null);
  const defaultAddressAutoFilledRef = useRef(false);
  const userModifiedRef = useRef(false);

  useEffect(() => {
    return () => {
      const hids = holdIdsRef.current;
      if (hids.length === 0) return;
      try {
        navigator.sendBeacon(
          "/api/appointments/release-hold",
          new Blob([JSON.stringify({ holdIds: hids })], { type: "application/json" }),
        );
      } catch {}
    };
  }, []);

  const releaseHold = useCallback(async () => {
    const hids = holdIdsRef.current;
    setHoldId(null);
    setHoldIds([]);
    setHoldExpiresAt(null);
    idempotencyKeyRef.current = null;
    if (hids.length > 0) {
      await Promise.allSettled(
        hids.map((id) => apiRequest("DELETE", `/api/slot-holds/${id}`)),
      );
    }
  }, []);

  // Show hold-expired modal only when an active hold actually counts down to 0 on Step 5
  const prevExpiredRef = useRef(false);
  useEffect(() => {
    if (step === 5 && holdExpiresAt !== null && holdExpired && !prevExpiredRef.current) {
      prevExpiredRef.current = true;
      setHoldExpiredModalOpen(true);
    }
    if (!holdExpired || holdExpiresAt === null) {
      prevExpiredRef.current = false;
    }
  }, [step, holdExpiresAt, holdExpired]);

  // Auth redirect
  useEffect(() => {
    if (!authLoading && !isAuthenticated) navigate(buildLoginRedirectUrl(), { replace: true });
  }, [authLoading, isAuthenticated, navigate]);

  // Seed default contact info from logged-in user
  const defaultContactSeededRef = useRef(false);
  useEffect(() => {
    if (!user || defaultContactSeededRef.current) return;
    defaultContactSeededRef.current = true;
    const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
    const mobile = (user as any)?.mobileNumber || (user as any)?.phone || "";
    setContactName((prev) => prev || fullName);
    setContactMobile((prev) => prev || mobile);
  }, [user]);

  // Handle return from Stripe Wallet top-up
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get("topup");
    if (status === "success") {
      toast({
        title: t("patient_sweep.booking_wallet_topped_up", "Wallet topped up!"),
        description: t(
          "patient_sweep.booking_balance_updated",
          "Your balance has been updated. You can now pay with your wallet.",
        ),
      });
      [800, 2500, 5000].forEach((ms) =>
        setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: QK.wallet() });
          queryClient.invalidateQueries({ queryKey: QK.walletTransactions() });
        }, ms),
      );
      const clean =
        window.location.pathname +
        window.location.search.replace(/[?&]topup=[^&]*/g, "").replace(/\?$/, "");
      window.history.replaceState({}, "", clean);
    } else if (status === "cancelled") {
      toast({
        title: t("patient_sweep.booking_topup_cancelled", "Top-up cancelled"),
        description: t("patient_sweep.booking_no_charge", "No charge was made."),
        variant: "destructive",
      });
      const clean =
        window.location.pathname +
        window.location.search.replace(/[?&]topup=[^&]*/g, "").replace(/\?$/, "");
      window.history.replaceState({}, "", clean);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist draft once the user actively interacts (don't clobber an existing draft
  // merely by opening a deep-linked ?providerId page).
  useEffect(() => {
    if (!selectedProvider) return;
    if (initialProviderId && !userModifiedRef.current) return;
    saveDraft({
      providerId: selectedProvider.id,
      serviceId: selectedService?.id,
      practitionerId: selectedPractitionerId,
      visitType,
      selectedDate,
      patientAddress: visitType === "home" ? patientAddress : undefined,
      patientLatitude: visitType === "home" ? quoteLocation.latitude : undefined,
      patientLongitude: visitType === "home" ? quoteLocation.longitude : undefined,
      sessionsCount,
      recurrence,
      step: Math.min(step, 3) as WizardStep,
    });
  }, [
    selectedProvider,
    selectedService?.id,
    selectedPractitionerId,
    visitType,
    selectedDate,
    patientAddress,
    quoteLocation.latitude,
    quoteLocation.longitude,
    sessionsCount,
    recurrence,
    step,
    initialProviderId,
  ]);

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

  // Resolve deep-linked provider or resumed draft provider
  const targetProviderId = initialProviderId || resumeDraftTarget?.providerId || null;
  const { data: deepLinkedProvider } = useQuery<Provider>({
    queryKey: QK.provider(targetProviderId ?? ""),
    enabled: !!targetProviderId && !selectedProvider,
  });

  useEffect(() => {
    if (!targetProviderId || selectedProvider) return;
    const match = providers.find((p) => p.id === targetProviderId) || deepLinkedProvider;
    if (match) {
      setSelectedProvider(match);
      if (resumeDraftTarget && resumeDraftTarget.providerId === match.id) {
        userModifiedRef.current = true;
        if (resumeDraftTarget.visitType) setVisitType(resumeDraftTarget.visitType);
        if (resumeDraftTarget.practitionerId !== undefined) {
          setSelectedPractitionerId(resumeDraftTarget.practitionerId);
        }
        if (
          resumeDraftTarget.selectedDate &&
          /^\d{4}-\d{2}-\d{2}$/.test(resumeDraftTarget.selectedDate) &&
          resumeDraftTarget.selectedDate >= todayStr
        ) {
          setSelectedDate(resumeDraftTarget.selectedDate);
        }
        if (resumeDraftTarget.patientAddress) {
          setPatientAddress(resumeDraftTarget.patientAddress);
          defaultAddressAutoFilledRef.current = true;
        }
        if (
          typeof resumeDraftTarget.patientLatitude === "number" &&
          typeof resumeDraftTarget.patientLongitude === "number"
        ) {
          setQuoteLocation({
            latitude: resumeDraftTarget.patientLatitude,
            longitude: resumeDraftTarget.patientLongitude,
          });
        }
        if (resumeDraftTarget.sessionsCount && resumeDraftTarget.sessionsCount >= 1) {
          setSessionsCount(Math.min(6, resumeDraftTarget.sessionsCount));
        }
        if (resumeDraftTarget.recurrence) setRecurrence(resumeDraftTarget.recurrence);
        if (resumeDraftTarget.step && resumeDraftTarget.step >= 1 && resumeDraftTarget.step <= 3) {
          setStep(resumeDraftTarget.step);
          setMaxReachedStep(resumeDraftTarget.step);
        }
      }
    }
  }, [targetProviderId, providers, deepLinkedProvider, selectedProvider, resumeDraftTarget, todayStr]);

  const { data: providerDetails, isLoading: loadingServices } = useQuery<any>({
    queryKey: QK.provider(selectedProvider?.id ?? ""),
    enabled: !!selectedProvider?.id,
  });

  const providerServices: ProviderService[] = useMemo(
    () => providerDetails?.services?.filter((s: any) => s.isActive !== false) ?? [],
    [providerDetails?.services],
  );

  // Sync service ONLY from explicit ?serviceId deep-link or explicitly resumed draft (never silently auto-select first service!)
  const deepLinkServiceSyncedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!selectedProvider || providerServices.length === 0) return;
    if (deepLinkServiceSyncedRef.current === selectedProvider.id) return;

    const explicitSvcId =
      initialServiceId ||
      (resumeDraftTarget?.providerId === selectedProvider.id ? resumeDraftTarget.serviceId : null);

    if (explicitSvcId) {
      const match = providerServices.find(
        (s) => s.subServiceId === explicitSvcId || s.id === explicitSvcId,
      );
      if (match) {
        setSelectedService(match);
      }
      deepLinkServiceSyncedRef.current = selectedProvider.id;
    }
  }, [selectedProvider, providerServices, initialServiceId, resumeDraftTarget]);

  // Keep visitType compatible with selected service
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

  // Auto-disable cash for online visits and keep wallet/payment method contract consistent
  useEffect(() => {
    if (visitType === "online" && payMethod === "cash") {
      setPayMethod("card");
    }
  }, [visitType, payMethod]);

  /* ── Practitioners for selected service (Step 2) ───────────────── */
  const { data: servicePractitioners = [], isLoading: loadingPractitioners } = useQuery<
    ServicePractitionerRow[]
  >({
    queryKey: [
      "/api/providers",
      selectedProvider?.id,
      "services",
      selectedService?.id,
      "practitioners",
    ],
    queryFn: async () => {
      if (!selectedProvider?.id || !selectedService?.id) return [];
      const res = await fetch(
        `/api/providers/${selectedProvider.id}/services/${selectedService.id}/practitioners`,
        { credentials: "include" },
      );
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    },
    enabled: !!selectedProvider?.id && !!selectedService?.id,
    staleTime: 60_000,
  });

  const effectivePractitionerId = selectedPractitionerId ?? undefined;
  const selectedPractitionerRow = useMemo(
    () =>
      selectedPractitionerId
        ? servicePractitioners.find((r) => r.practitionerId === selectedPractitionerId) ?? null
        : null,
    [servicePractitioners, selectedPractitionerId],
  );

  /* ── Saved addresses & coverage check ──────────────────────────── */
  const { data: savedAddresses = [] } = useQuery<SavedAddress[]>({
    queryKey: ["/api/locations/saved-addresses"],
    enabled: isAuthenticated,
  });

  const geocodeInlineAddress = useCallback(async (queryText: string) => {
    const trimmed = queryText.trim();
    if (trimmed.length < 4) return;
    setGeocodingAddr(true);
    setGeocodeFailed(false);
    try {
      const res = await fetch("/api/locations/geocode", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: trimmed }),
      });
      if (!res.ok) {
        setGeocodeFailed(true);
        return;
      }
      const geo = await res.json();
      if (typeof geo?.latitude === "number" && typeof geo?.longitude === "number") {
        setQuoteLocation({ latitude: geo.latitude, longitude: geo.longitude });
        setGeocodeFailed(false);
      } else {
        setGeocodeFailed(true);
      }
    } catch {
      setGeocodeFailed(true);
    } finally {
      setGeocodingAddr(false);
    }
  }, []);

  // Pre-fill default saved address only once when user switches to home visit,
  // so clearing the address afterwards doesn't snap it straight back in.
  useEffect(() => {
    if (visitType !== "home" || defaultAddressAutoFilledRef.current || patientAddress.trim() || savedAddresses.length === 0) {
      return;
    }
    const def = savedAddresses.find((a) => a.isDefault) || savedAddresses[0];
    if (!def) return;
    defaultAddressAutoFilledRef.current = true;
    const display = formatSavedAddress(def);
    const lat =
      typeof def.latitude === "number" && Number.isFinite(def.latitude) ? def.latitude : undefined;
    const lng =
      typeof def.longitude === "number" && Number.isFinite(def.longitude) ? def.longitude : undefined;
    setSelectedSavedAddressId(def.id);
    setPatientAddress(display);
    setQuoteLocation({ latitude: lat, longitude: lng });
    if (lat === undefined && lng === undefined && display.length >= 4) {
      void geocodeInlineAddress(display);
    }
  }, [visitType, patientAddress, savedAddresses, geocodeInlineAddress]);

  const handleUseCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      toast({
        title: t("booking.wizard.gps_unavailable", "Location unavailable"),
        description: t(
          "booking.wizard.gps_unavailable_desc",
          "Your browser does not support location detection. Please enter your address manually.",
        ),
        variant: "destructive",
      });
      return;
    }
    setLocatingGps(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        setSelectedSavedAddressId(null);
        setQuoteLocation({ latitude, longitude });
        setGeocodeFailed(false);
        try {
          const res = await fetch("/api/locations/geocode", {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ address: `${latitude},${longitude}` }),
          });
          if (res.ok) {
            const data = await res.json();
            const formatted =
              data?.formattedAddress || data?.address || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`;
            setPatientAddress(formatted);
          } else {
            setPatientAddress(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`);
          }
        } catch {
          setPatientAddress(`${latitude.toFixed(5)}, ${longitude.toFixed(5)}`);
        } finally {
          setLocatingGps(false);
        }
      },
      (err) => {
        setLocatingGps(false);
        toast({
          title: t("booking.wizard.gps_denied", "Could not detect location"),
          description:
            err?.message ||
            t("booking.wizard.gps_denied_desc", "Please allow location access or enter your address."),
          variant: "destructive",
        });
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  }, [toast, t]);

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

  /* ── Keep additional session dates synced with sessionsCount & recurrence ── */
  const syncAdditionalSessions = useCallback(
    (count: number, rec: RecurrenceType, anchorDate: string) => {
      const needed = Math.max(0, count - 1);
      const stepDays = rec === "weekly" ? 7 : rec === "biweekly" ? 14 : 1;
      setAdditionalSessions((prev) =>
        Array.from({ length: needed }, (_, i) => {
          const suggested = addDays(anchorDate, stepDays * (i + 1));
          const existing = prev[i];
          if (existing && existing.date >= anchorDate && rec === "none") {
            return existing;
          }
          return { date: suggested, slot: existing?.date === suggested ? existing.slot : null };
        }),
      );
    },
    [],
  );

  /* ── Primary slots query (Step 3) ──────────────────────────────── */
  const { data: slots = [], isLoading: loadingSlots } = useQuery<TimeSlot[]>({
    queryKey: QK.providerSlots(
      selectedProvider?.id ?? "",
      selectedDate,
      effectivePractitionerId ?? "any",
      selectedService?.id ?? "any",
      visitType,
      quoteLocation.latitude,
      quoteLocation.longitude,
    ),
    queryFn: async () => {
      const params = new URLSearchParams({ date: selectedDate });
      if (effectivePractitionerId) params.set("practitionerId", effectivePractitionerId);
      if (selectedService?.id) params.set("serviceId", selectedService.id);
      params.set("visitType", visitType);
      if (Number.isFinite(quoteLocation.latitude))
        params.set("patientLatitude", String(quoteLocation.latitude));
      if (Number.isFinite(quoteLocation.longitude))
        params.set("patientLongitude", String(quoteLocation.longitude));
      const res = await fetch(`/api/providers/${selectedProvider!.id}/available-slots?${params}`);
      if (!res.ok) return [];
      const data = await res.json().catch(() => []);
      return Array.isArray(data) ? data : Array.isArray(data?.slots) ? data.slots : [];
    },
    enabled: !!selectedProvider && !!selectedDate && !!selectedService && step >= 3,
    staleTime: 0,
  });

  const nowMs = Date.now();
  const availableSlots = (Array.isArray(slots) ? slots : []).filter((s) => {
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

  /* ── Family members, Intake schema, Active membership & Wallet ─── */
  const { data: familyMembers = [], isLoading: familyLoading } = useQuery<FamilyMember[]>({
    queryKey: ["/api/family-members"],
    enabled: isAuthenticated,
  });

  // Honor ?familyMemberId=... deep-link once family members load
  const familyDeepLinkAppliedRef = useRef(false);
  useEffect(() => {
    if (!initialFamilyMemberId || familyDeepLinkAppliedRef.current || familyMembers.length === 0) {
      return;
    }
    const found = familyMembers.find((m) => m.id === initialFamilyMemberId);
    if (found) {
      familyDeepLinkAppliedRef.current = true;
      setSelectedFor(found.id);
      setContactName(`${found.firstName} ${found.lastName}`.trim());
      if (found.phone) setContactMobile(found.phone);
    }
  }, [initialFamilyMemberId, familyMembers]);

  const addMemberMut = useMutation({
    mutationFn: (data: NewMemberForm) =>
      apiRequest("POST", "/api/family-members", data).then((r) => r.json()),
    onSuccess: (created: FamilyMember) => {
      queryClient.invalidateQueries({ queryKey: ["/api/family-members"] });
      setSelectedFor(created.id);
      setContactName(`${created.firstName} ${created.lastName}`.trim());
      if (created.phone) setContactMobile(created.phone);
      setShowAddForm(false);
      setNewMember(BLANK_NEW_MEMBER);
      setAddMemberError("");
    },
    onError: (e: any) => {
      setAddMemberError(
        e?.message ??
          t("patient_sweep.booking_failed_add_member", "Failed to add family member. Please try again."),
      );
    },
  });

  const { data: intakeSchemaData } = useQuery<{ schema: IntakeField[] }>({
    queryKey: ["/api/services", selectedService?.subServiceId, "intake-schema"],
    queryFn: async () => {
      if (!selectedService?.subServiceId) return { schema: [] };
      const res = await fetch(`/api/services/${selectedService.subServiceId}/intake-schema`, {
        credentials: "include",
      });
      if (!res.ok) return { schema: [] };
      return res.json();
    },
    enabled: !!selectedService?.subServiceId,
    staleTime: 5 * 60 * 1000,
  });
  const intakeFields: IntakeField[] = intakeSchemaData?.schema ?? [];

  const { data: activePkgs } = useQuery<
    { id: string; packageName: string; benefits: Array<{ key: string; value: string }> }[]
  >({
    queryKey: ["/api/patient/package-summary"],
    enabled: isAuthenticated,
    staleTime: 60_000,
  });

  const { data: walletData } = useQuery<{ balance: string | number; isFrozen?: boolean }>({
    queryKey: QK.wallet(),
    enabled: !!user,
  });
  const walletBalanceUsd = Number(walletData?.balance ?? 0) || 0;
  const walletIsFrozen = Boolean(walletData?.isFrozen);

  /* ── Live Revenue Engine pricing quote ─────────────────────────── */
  // Only apply "wallet" fee rules when the wallet actually covers the full booking;
  // partial wallet payments still charge the remainder via payMethod.
  const effectiveQuotePayMethod =
    !walletIsFrozen && useWalletCredit && walletBalanceUsd > 0 && payMethod === "wallet"
      ? "wallet"
      : payMethod === "wallet"
        ? "card"
        : payMethod;

  const {
    data: quote,
    isFetching: quoteFetching,
    error: quoteError,
  } = useQuery<any>({
    queryKey: QK.pricingQuote(
      selectedService?.id,
      visitType,
      sessionsCount,
      promoCode ?? "",
      effectivePractitionerId ?? "none",
      effectiveQuotePayMethod,
      quoteLocation.latitude,
      quoteLocation.longitude,
    ),
    queryFn: async () => {
      const res = await apiRequest("POST", "/api/pricing/quote", {
        serviceId: selectedService?.id,
        subServiceId: selectedService?.subServiceId,
        providerId: selectedProvider?.id,
        practitionerId: effectivePractitionerId,
        visitType,
        sessions: sessionsCount,
        promoCode: promoCode || undefined,
        paymentMethod: effectiveQuotePayMethod,
        patientLatitude: quoteLocation.latitude,
        patientLongitude: quoteLocation.longitude,
      });
      return res.json();
    },
    enabled: !!selectedService,
    retry: (failureCount, err: any) =>
      err?.status === 422 || err?.status === 400 ? false : failureCount < 2,
  });

  const quoteBlockedMessage: string | null = quoteError
    ? (quoteError as any)?.message ||
      t(
        "booking.wizard.quote_error",
        "Pricing could not be calculated for this service right now. Please contact support or try another service.",
      )
    : null;

  const totalDue = Number((quote as any)?.patientPayable ?? quote?.total ?? 0) || 0;
  const quoteCurrency: string =
    (quote as any)?.bookingCurrency ??
    selectedService?.currency ??
    getCurrencyConfigForCountry(selectedProvider?.countryCode)?.code ??
    preferredCurrencyCode ??
    "USD";
  const quoteFinalTotalUsd = Number((quote as any)?.finalTotalUsd ?? 0) || 0;
  const quoteLines: SummaryLineItem[] = Array.isArray((quote as any)?.lines)
    ? (quote as any).lines
    : [];
  const quoteDiscount = Number((quote as any)?.discount ?? 0) || 0;
  const quoteMembershipDiscount = Number((quote as any)?.membershipDiscount ?? 0) || 0;

  // Keep wallet credit clamped to live quote total
  const localPerUsd =
    quoteCurrency === "USD"
      ? 1
      : quoteFinalTotalUsd > 0 && totalDue > 0
        ? totalDue / quoteFinalTotalUsd
        : convertToLocal(1);
  const walletAvailableLocal = Math.max(0, walletBalanceUsd * (localPerUsd > 0 ? localPerUsd : 1));
  const maxApplicableWalletLocal = Math.min(walletAvailableLocal, Math.max(0, totalDue));
  const effectiveWalletLocal =
    !walletIsFrozen && useWalletCredit && walletBalanceUsd > 0 && totalDue > 0
      ? Math.min(Math.max(0, walletCreditLocal), maxApplicableWalletLocal)
      : 0;

  // Keep wallet credit synchronized with the selected payment method
  const handlePayMethodChange = useCallback(
    (nextMethod: PaymentMethodKey) => {
      setPayMethod(nextMethod);
      if (nextMethod === "wallet") {
        setUseWalletCredit(true);
        setWalletCreditLocal(maxApplicableWalletLocal);
      } else {
        setUseWalletCredit(false);
        setWalletCreditLocal(0);
      }
    },
    [maxApplicableWalletLocal],
  );

  /* ── Slot hold mutation (triggered ONLY when moving Step 4 → Step 5) ── */
  const createHoldMut = useMutation({
    mutationFn: async (slot: TimeSlot) => {
      const extraSlotsPayload =
        sessionsCount > 1
          ? additionalSessions
              .map((s) => s.slot)
              .filter((s): s is TimeSlot => Boolean(s))
              .map((s) => ({ date: s.date, startTime: s.startTime, endTime: s.endTime }))
          : [];
      const res = await apiRequest("POST", "/api/slot-holds", {
        providerId: selectedProvider!.id,
        serviceId: selectedService?.id ?? null,
        practitionerId: effectivePractitionerId ?? null,
        date: slot.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        additionalSlots: extraSlotsPayload.length > 0 ? extraSlotsPayload : undefined,
        visitType,
        patientLatitude: visitType === "home" ? quoteLocation.latitude ?? null : null,
        patientLongitude: visitType === "home" ? quoteLocation.longitude ?? null : null,
      });
      return res.json();
    },
    onSuccess: (data: any) => {
      // Derive countdown duration from server timestamps so client/server clock skew
      // can never make a brand-new 3-minute hold appear immediately expired.
      const expiresAtMs = data?.expiresAt ? new Date(data.expiresAt).getTime() : NaN;
      const createdAtMs = data?.createdAt ? new Date(data.createdAt).getTime() : NaN;
      const serverDurationMs =
        Number.isFinite(expiresAtMs) && Number.isFinite(createdAtMs)
          ? expiresAtMs - createdAtMs
          : NaN;
      const safeDurationMs =
        Number.isFinite(serverDurationMs) && serverDurationMs >= 10_000 && serverDurationMs <= 15 * 60_000
          ? serverDurationMs
          : 3 * 60 * 1000;
      const expiry = new Date(Date.now() + safeDurationMs);
      setHoldExpiresAt(expiry);
      setHoldId(data?.id ?? null);
      setHoldIds(Array.isArray(data?.holdIds) ? data.holdIds : data?.id ? [data.id] : []);
      idempotencyKeyRef.current = null;
      setHoldExpiredModalOpen(false);
      prevExpiredRef.current = false;
      setStep(5);
      setMaxReachedStep((prev) => (prev < 5 ? 5 : prev));
      window.scrollTo({ top: 0, behavior: "smooth" });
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
      setMaxReachedStep(3);
      setStep(3);
    },
  });

  /* ── Final booking mutation ────────────────────────────────────── */
  const bookMut = useMutation({
    mutationFn: async ({ payload, idempotencyKey }: { payload: any; idempotencyKey: string }) => {
      const res = await apiRequest("POST", "/api/appointments", payload, {
        "Idempotency-Key": idempotencyKey,
      });
      return res.json();
    },
    onSuccess: async (data: any, variables: { payload: any; idempotencyKey: string }) => {
      clearDraft();
      setHoldId(null);
      setHoldIds([]);
      setHoldExpiresAt(null);
      idempotencyKeyRef.current = null;
      queryClient.invalidateQueries({ queryKey: QK.patientAppointments() });
      queryClient.invalidateQueries({ queryKey: QK.providerAppointments() });
      queryClient.invalidateQueries({ queryKey: QK.wallet() });
      queryClient.invalidateQueries({ queryKey: ["/api/appointments"] });
      queryClient.invalidateQueries({ queryKey: ["/api/slot-holds"] });

      const bookingMobile =
        typeof variables?.payload?.contactMobile === "string"
          ? variables.payload.contactMobile.trim()
          : "";
      if (!variables?.payload?.familyMemberId && bookingMobile) {
        try {
          await apiRequest("PATCH", "/api/auth/profile", { mobileNumber: bookingMobile });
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
      if (e?.status === 409) {
        setConflictModalOpen(true);
        setSelectedSlot(null);
        setHoldId(null);
        setHoldIds([]);
        setHoldExpiresAt(null);
        idempotencyKeyRef.current = null;
        setMaxReachedStep(3);
        setStep(3);
        queryClient.invalidateQueries({
          queryKey: QK.providerSlots(
            selectedProvider?.id ?? "",
            selectedDate,
            effectivePractitionerId ?? "any",
            selectedService?.id ?? "any",
            visitType,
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

  /* ── Step navigation helpers ───────────────────────────────────── */
  const goToStep = async (target: WizardStep) => {
    if (target === 5 && step < 5) return;
    if (step === 5 && target < 5 && holdIdsRef.current.length > 0) {
      await releaseHold();
    }
    setStep(target);
    setMaxReachedStep((prev) => (target < 5 && target > prev ? target : prev));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /* ── Validation flags ──────────────────────────────────────────── */
  const countryHint =
    quoteCurrency === "HUF"
      ? "HU"
      : quoteCurrency === "IRR"
        ? "IR"
        : selectedProvider?.countryCode?.toUpperCase() || undefined;
  const mobilePlaceholder =
    countryHint === "HU"
      ? "+36 20 123 4567"
      : countryHint === "IR"
        ? "+98 912 345 6789"
        : "+1 555 234 5678";

  const isMobileValid = Boolean(
    contactMobile.trim() && isValidPhoneNumber(contactMobile, countryHint),
  );
  const isReasonValid = reason.trim().length >= 3;
  const missingRequiredIntake = intakeFields.some((f) => {
    if (!f.required) return false;
    const val = intakeResponses[f.id];
    if (f.type === "checkbox") return !val;
    return val === undefined || val === null || String(val).trim().length === 0;
  });

  const homeCoverageIneligible = Boolean(
    visitType === "home" &&
      coverageResult &&
      !coverageResult.isEligible &&
      coverageResult.providerRadiusKm > 0,
  );

  const canLeaveStep1 = Boolean(selectedProvider && selectedService);
  const canLeaveStep2 = Boolean(
    selectedProvider &&
      selectedService &&
      !homeCoverageIneligible &&
      (visitType !== "home" || (patientAddress.trim().length > 0 && hasPatientCoords)),
  );
  const allAdditionalSlotsPicked =
    sessionsCount <= 1 ||
    (additionalSessions.length === sessionsCount - 1 &&
      additionalSessions.every((s) => s.slot !== null));
  const canLeaveStep3 = Boolean(selectedSlot && allAdditionalSlotsPicked);
  const canLeaveStep4 = Boolean(contactName.trim() && isMobileValid && isReasonValid && !missingRequiredIntake);

  const handleConfirmBooking = () => {
    setPaymentSubmitAttempted(true);
    if (!selectedProvider || !selectedSlot || !selectedService) return;
    if (holdExpired) {
      setHoldExpiredModalOpen(true);
      return;
    }
    if (!consentTerms || !consentData) {
      toast({
        title: t("patient_sweep.consent_required", "Please accept both required consent agreements to confirm."),
        variant: "destructive",
      });
      return;
    }

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current =
        typeof crypto?.randomUUID === "function"
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    const idemKey = idempotencyKeyRef.current;

    const usingWallet = !walletIsFrozen && payMethod === "wallet" && effectiveWalletLocal > 0;
    const fullWalletCover = usingWallet && effectiveWalletLocal >= totalDue && totalDue > 0;
    const partialWallet = usingWallet && !fullWalletCover;

    const submitPayMethod: PaymentMethodKey = usingWallet
      ? "wallet"
      : payMethod === "wallet"
        ? "card"
        : payMethod;
    const walletAmountUsedLocal = partialWallet ? effectiveWalletLocal : undefined;

    const additionalSlotsPayload =
      sessionsCount > 1
        ? additionalSessions
            .map((s) => s.slot)
            .filter((s): s is TimeSlot => Boolean(s))
            .map((s) => ({ date: s.date, startTime: s.startTime, endTime: s.endTime }))
        : [];

    bookMut.mutate({
      idempotencyKey: idemKey,
      payload: {
        providerId: selectedProvider.id,
        serviceId: selectedService.id,
        practitionerId: effectivePractitionerId || undefined,
        date: selectedSlot.date,
        startTime: selectedSlot.startTime,
        endTime: selectedSlot.endTime,
        additionalSlots: additionalSlotsPayload.length > 0 ? additionalSlotsPayload : undefined,
        visitType,
        sessions: Math.max(1, 1 + additionalSlotsPayload.length),
        paymentMethod: submitPayMethod,
        walletAmountUsed: walletAmountUsedLocal,
        notes: [reason.trim(), notes.trim()].filter(Boolean).join("\n\n"),
        contactName: contactName.trim(),
        contactMobile: contactMobile.trim(),
        totalAmount: ((quote as any)?.patientPayable ?? quote?.total)?.toString(),
        patientAddress: visitType === "home" ? patientAddress.trim() || null : null,
        patientLatitude: visitType === "home" ? quoteLocation.latitude : undefined,
        patientLongitude: visitType === "home" ? quoteLocation.longitude : undefined,
        familyMemberId: selectedFor === "self" ? undefined : selectedFor,
        intakeResponses: Object.keys(intakeResponses).length > 0 ? intakeResponses : undefined,
        promoCode: promoCode ?? undefined,
        consentTerms,
        consentData,
      },
    });
  };

  /* ── Derived display values ────────────────────────────────────── */
  const visibleVisitTypes = useMemo(() => {
    if (!selectedService) return [];
    const spModes: string[] = selectedProvider?.serviceModes ?? [];
    const svcLoc =
      (selectedService as any).locationMode ??
      (selectedService?.subService as any)?.locationMode ??
      "both";
    const supported = serviceVisitTypes(svcLoc);
    const vtMap: { vt: BookingVisitType; key: string; label: string; desc: string }[] = [
      {
        vt: "clinic",
        key: "clinic_visit",
        label: t("booking.wizard.visit_clinic", "In-clinic"),
        desc: t("booking.wizard.visit_clinic_desc", "Visit the provider at their clinic"),
      },
      {
        vt: "home",
        key: "home_visit",
        label: t("booking.wizard.visit_home", "Home visit"),
        desc: t("booking.wizard.visit_home_desc", "The provider comes to your address"),
      },
      {
        vt: "online",
        key: "telemedicine",
        label: t("booking.wizard.visit_online", "Online"),
        desc: t("booking.wizard.visit_online_desc", "Secure video consultation"),
      },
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
            mode === m.key,
        )
      ) {
        return false;
      }
      return true;
    });
  }, [selectedService, selectedProvider?.serviceModes, t]);

  const selectedServiceName = selectedService
    ? localize(selectedService.subService?.name ?? selectedService.name ?? t("booking.service", "Service"))
    : null;
  const selectedServiceDuration =
    selectedService?.subService?.durationMinutes ?? selectedService?.duration ?? null;
  const selectedPractitionerName = selectedPractitionerRow
    ? practitionerDisplayName(selectedPractitionerRow.practitioner, activeLng)
    : null;

  const attendingForLabel =
    selectedFor === "self"
      ? t("patient_sweep.booking_myself", "Myself")
      : (() => {
          const fm = familyMembers.find((m) => m.id === selectedFor);
          return fm ? `${fm.firstName} ${fm.lastName}`.trim() : null;
        })();

  const payMethodLabel = useMemo(() => {
    if (!walletIsFrozen && payMethod === "wallet" && effectiveWalletLocal > 0) {
      if (effectiveWalletLocal >= totalDue && totalDue > 0) {
        return t("booking.wizard.pay_wallet", "Wallet");
      }
      return `${t("booking.wizard.pay_wallet", "Wallet")} + ${t("booking.wizard.pay_card", "Card")}`;
    }
    if (step < 5) return null;
    if (payMethod === "cash") return t("booking.wizard.pay_cash", "Cash");
    if (payMethod === "bank_transfer") return t("booking.wizard.pay_bank_transfer", "Bank Transfer");
    return t("booking.wizard.pay_card", "Card");
  }, [walletIsFrozen, effectiveWalletLocal, totalDue, payMethod, step, t]);

  const activePackageName = activePkgs?.[0]?.packageName ?? null;
  const summaryAdditionalSlots = additionalSessions
    .map((s) => s.slot)
    .filter((s): s is TimeSlot => Boolean(s))
    .map((s) => ({ date: s.date, startTime: s.startTime, endTime: s.endTime }));

  const summaryProps = {
    providerName: selectedProvider ? providerDisplayName(selectedProvider, activeLng) : null,
    serviceName: selectedServiceName,
    serviceDuration: selectedServiceDuration,
    practitionerName: selectedPractitionerName,
    visitType,
    patientAddress,
    selectedDate: selectedSlot?.date ?? null,
    selectedStartTime: selectedSlot?.startTime ?? null,
    selectedEndTime: selectedSlot?.endTime ?? null,
    sessionsCount,
    additionalSlots: summaryAdditionalSlots,
    attendingForLabel: step >= 4 ? attendingForLabel : null,
    payMethodLabel,
    walletAppliedLocal: step >= 5 ? effectiveWalletLocal : 0,
    currency: quoteCurrency,
    totalDue,
    fallbackPrice: selectedService?.price ? Number(selectedService.price) : null,
    fallbackCurrency: selectedService?.currency ?? quoteCurrency,
    lines: quoteLines,
    quoteLoading: quoteFetching && !quote,
    discount: quoteDiscount,
    membershipDiscount: quoteMembershipDiscount,
    activePackageName,
  };

  return (
    <>
      <div className="min-h-screen bg-background pb-28 lg:pb-16">
        {/* Top breadcrumb bar */}
        <div className="border-b border-border/80 bg-background/95 sticky top-0 z-20 backdrop-blur-sm">
          <div className="max-w-6xl mx-auto px-4 py-3">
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

        <div className="max-w-6xl mx-auto px-4 pt-6 sm:pt-8">
          <WizardStepBar
            currentStep={step}
            maxReachedStep={maxReachedStep}
            onStepClick={(s) => void goToStep(s)}
            t={t}
          />

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Main step column */}
            <div className="lg:col-span-8 space-y-6">
              {/* Draft resume banner */}
              {pendingDraft && !selectedProvider && (
                <div
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm"
                  data-testid="banner-resume-draft"
                >
                  <div className="flex items-center gap-2 text-foreground">
                    <RotateCcw className="h-4 w-4 text-primary shrink-0" />
                    <span>
                      {t(
                        "booking.wizard.resume_draft_prompt",
                        "You have an unfinished booking draft. Would you like to continue where you left off?",
                      )}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setResumeDraftTarget(pendingDraft);
                        setPendingDraft(null);
                      }}
                      data-testid="button-resume-draft"
                    >
                      {t("booking.wizard.resume", "Resume")}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        clearDraft();
                        setPendingDraft(null);
                      }}
                      aria-label={t("common.dismiss", "Dismiss")}
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>
                </div>
              )}

              {/* Follow-up context notice */}
              {isFollowUp && step === 1 && (
                <p className="text-sm text-muted-foreground flex items-center gap-2">
                  <RefreshCw className="h-4 w-4 text-primary shrink-0" />
                  {t(
                    "booking.wizard.follow_up_context",
                    "Follow-up visit — pick your service and preferred time to continue care.",
                  )}
                </p>
              )}

              {/* ══════════════════ STEP 1: Provider & Service ══════════════════ */}
              {step === 1 && (
                <section className="space-y-6">
                  {!selectedProvider ? (
                    <>
                      <div>
                        <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">
                          {t("booking.wizard.choose_provider", "Choose a provider")}
                        </h1>
                        <p className="text-sm text-muted-foreground mt-1">
                          {t(
                            "booking.wizard.choose_provider_desc",
                            "Search for a doctor, therapist, nurse, dentist or specialist.",
                          )}
                        </p>
                      </div>

                      <div className="relative">
                        <Search className="absolute start-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                        <Input
                          placeholder={t(
                            "booking.wizard.search_provider_placeholder",
                            "Search by name or specialty…",
                          )}
                          value={providerSearch}
                          onChange={(e) => setProviderSearch(e.target.value)}
                          className="ps-10 h-11 rounded-xl"
                          data-testid="input-provider-search"
                        />
                      </div>

                      {loadingProviders ? (
                        <div className="flex justify-center py-16">
                          <Loader2 className="h-7 w-7 animate-spin text-primary" />
                        </div>
                      ) : providers.length === 0 ? (
                        <div className="text-center py-16 text-muted-foreground border border-dashed rounded-2xl">
                          <Users className="h-9 w-9 mx-auto mb-3 opacity-30" />
                          <p className="text-sm">{t("booking.wizard.no_providers", "No providers found.")}</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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
                                  userModifiedRef.current = true;
                                  defaultAddressAutoFilledRef.current = false;
                                  setSelectedProvider(p);
                                  setSelectedService(null);
                                  setSelectedPractitionerId(null);
                                  setSelectedSlot(null);
                                  setAdditionalSessions([]);
                                  setMaxReachedStep(1);
                                  deepLinkServiceSyncedRef.current = null;
                                }}
                                data-testid={`provider-card-${p.id}`}
                                className="w-full text-start rounded-xl border border-border bg-card p-4 flex items-center gap-3.5 transition-colors hover:border-primary/50"
                              >
                                <div className="shrink-0">
                                  {avatar ? (
                                    <img
                                      src={avatar}
                                      alt={name}
                                      loading="lazy"
                                      className="w-12 h-12 rounded-full object-cover border border-border"
                                    />
                                  ) : (
                                    <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center">
                                      <UserCircle2 className="h-6 w-6 text-muted-foreground" />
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
                                      {localize(
                                        p.displayTitle || p.providerSubcategory || p.specialization,
                                      )}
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
                                        <span className="font-semibold text-foreground">{fee}</span>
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
                    </>
                  ) : (
                    <>
                      {/* Selected Provider Header */}
                      <div className="rounded-xl border border-border bg-card p-4 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3.5 min-w-0">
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
                                      activeLng,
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
                            userModifiedRef.current = true;
                            defaultAddressAutoFilledRef.current = false;
                            setSelectedProvider(null);
                            setSelectedService(null);
                            setSelectedPractitionerId(null);
                            setSelectedSlot(null);
                            setAdditionalSessions([]);
                            setMaxReachedStep(1);
                            deepLinkServiceSyncedRef.current = null;
                          }}
                          className="text-xs text-muted-foreground hover:text-foreground shrink-0"
                          data-testid="button-change-provider"
                        >
                          {t("booking.wizard.change_provider", "Change provider")}
                        </Button>
                      </div>

                      <div className="space-y-4">
                        <div className="flex items-baseline justify-between gap-2">
                          <div>
                            <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                              {t("booking.wizard.select_a_service", "Select a service")}
                            </h1>
                            <p className="text-sm text-muted-foreground mt-0.5">
                              {t(
                                "booking.wizard.select_a_service_desc",
                                "Choose the exact service you want to book before continuing.",
                              )}
                            </p>
                          </div>
                          {providerServices.length > 0 && (
                            <span className="text-xs text-muted-foreground tabular-nums shrink-0">
                              {providerServices.length} {t("services_browse.services", "available")}
                            </span>
                          )}
                        </div>

                        {loadingServices ? (
                          <div className="flex justify-center py-12">
                            <Loader2 className="h-6 w-6 animate-spin text-primary" />
                          </div>
                        ) : providerServices.length === 0 ? (
                          <div className="text-center py-12 text-muted-foreground border border-dashed rounded-2xl">
                            <Layers className="h-8 w-8 mx-auto mb-2 opacity-30" />
                            <p className="text-sm">
                              {t("booking.wizard.no_services", "No services available.")}
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            {providerServices.map((svc) => {
                              const isSelected = selectedService?.id === svc.id;
                              const name = localize(
                                svc.subService?.name ?? svc.name ?? t("booking.service", "Service"),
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
                                    userModifiedRef.current = true;
                                    setSelectedService(svc);
                                    setSelectedPractitionerId(null);
                                    setSelectedSlot(null);
                                    setAdditionalSessions([]);
                                    setMaxReachedStep(1);
                                  }}
                                  data-testid={`service-card-${svc.id}`}
                                  className={cn(
                                    "w-full text-start rounded-xl border p-4 sm:p-5 flex items-start justify-between gap-4 transition-colors",
                                    isSelected
                                      ? "border-primary bg-primary/[0.04]"
                                      : "border-border bg-card hover:border-primary/40",
                                  )}
                                >
                                  <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2">
                                      <span className="font-semibold text-base text-foreground">
                                        {name}
                                      </span>
                                      {isSelected && (
                                        <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                                      )}
                                    </div>
                                    {svc.subService?.description && (
                                      <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
                                        {localize(svc.subService.description)}
                                      </p>
                                    )}
                                    <div className="flex flex-wrap items-center gap-2 mt-2.5 text-xs text-muted-foreground tabular-nums">
                                      {duration ? (
                                        <span className="inline-flex items-center gap-1">
                                          <Clock className="h-3.5 w-3.5" />
                                          {duration} {t("provider_dashboard.minutes_short", "min")}
                                        </span>
                                      ) : null}
                                      {duration ? <span aria-hidden="true">·</span> : null}
                                      <span>{modeLabel}</span>
                                    </div>
                                  </div>
                                  {price && (
                                    <span className="font-bold text-lg text-foreground shrink-0 tabular-nums">
                                      {price}
                                    </span>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Step 1 Footer */}
                      <div className="flex items-center justify-end pt-4 border-t border-border/70">
                        <Button
                          type="button"
                          size="lg"
                          disabled={!canLeaveStep1}
                          onClick={() => void goToStep(2)}
                          className="min-w-[160px]"
                          data-testid="button-step1-next"
                        >
                          {t("booking.wizard.continue", "Continue")}
                          <ChevronRight className="h-4 w-4 ms-1.5 rtl:rotate-180" />
                        </Button>
                      </div>
                    </>
                  )}
                </section>
              )}

              {/* ══════════════════ STEP 2: Practitioner & Visit ══════════════════ */}
              {step === 2 && selectedProvider && selectedService && (
                <section className="space-y-8">
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                      {t("booking.wizard.step_2_heading", "Choose practitioner & visit type")}
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t(
                        "booking.wizard.step_2_desc",
                        "Pick a specific practitioner or let us assign the first available specialist, then select where you want to meet.",
                      )}
                    </p>
                  </div>

                  {/* Practitioner Picker */}
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-foreground">
                      {t("booking.wizard.choose_practitioner", "Practitioner")}
                    </h2>

                    {loadingPractitioners ? (
                      <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                        <span>{t("common.loading", "Loading…")}</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {/* Any available option */}
                        <button
                          type="button"
                          onClick={() => {
                            userModifiedRef.current = true;
                            setSelectedPractitionerId(null);
                            setSelectedSlot(null);
                            setAdditionalSessions((prev) => prev.map((s) => ({ ...s, slot: null })));
                            setMaxReachedStep(2);
                          }}
                          data-testid="practitioner-any"
                          className={cn(
                            "rounded-xl border p-4 text-start flex items-center gap-3 transition-colors",
                            selectedPractitionerId === null
                              ? "border-primary bg-primary/[0.04]"
                              : "border-border bg-card hover:border-primary/40",
                          )}
                        >
                          <div className="w-11 h-11 rounded-full bg-muted flex items-center justify-center shrink-0">
                            <Users className="h-5 w-5 text-muted-foreground" />
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-semibold text-foreground">
                                {t("booking.wizard.any_practitioner", "Any available practitioner")}
                              </span>
                              {selectedPractitionerId === null && (
                                <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                              )}
                            </div>
                            <p className="text-xs text-muted-foreground mt-0.5">
                              {t("booking.wizard.auto_assign_desc", "Fastest available opening")}
                            </p>
                          </div>
                        </button>

                        {servicePractitioners.map((row) => {
                          const pr = row.practitioner;
                          const name = practitionerDisplayName(pr, activeLng);
                          const isSelected = selectedPractitionerId === row.practitionerId;
                          const feeOverride =
                            row.fee !== null && row.fee !== undefined && Number(row.fee) > 0
                              ? formatConverted(
                                  Number(row.fee),
                                  selectedService.currency ?? quoteCurrency ?? "USD",
                                )
                              : null;

                          return (
                            <button
                              key={row.practitionerId}
                              type="button"
                              onClick={() => {
                                userModifiedRef.current = true;
                                setSelectedPractitionerId(row.practitionerId);
                                setSelectedSlot(null);
                                setAdditionalSessions((prev) =>
                                  prev.map((s) => ({ ...s, slot: null })),
                                );
                                setMaxReachedStep(2);
                              }}
                              data-testid={`practitioner-card-${row.practitionerId}`}
                              className={cn(
                                "rounded-xl border p-4 text-start flex items-center gap-3 transition-colors",
                                isSelected
                                  ? "border-primary bg-primary/[0.04]"
                                  : "border-border bg-card hover:border-primary/40",
                              )}
                            >
                              {pr.photoUrl ? (
                                <img
                                  src={pr.photoUrl}
                                  alt={name}
                                  className="w-11 h-11 rounded-full object-cover border border-border shrink-0"
                                />
                              ) : (
                                <div className="w-11 h-11 rounded-full bg-primary/10 text-primary flex items-center justify-center text-sm font-semibold shrink-0">
                                  {(pr.firstName?.[0] ?? "").toUpperCase()}
                                  {(pr.lastName?.[0] ?? "").toUpperCase()}
                                </div>
                              )}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm font-semibold text-foreground truncate">
                                    {name}
                                  </span>
                                  {isSelected && (
                                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                                  )}
                                </div>
                                <p className="text-xs text-muted-foreground truncate mt-0.5 tabular-nums">
                                  {[
                                    pr.title || pr.specialization
                                      ? localize(pr.title || pr.specialization)
                                      : null,
                                    feeOverride,
                                  ]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Visit Type Selector */}
                  <div className="space-y-3 border-t border-border/70 pt-6">
                    <h2 className="text-sm font-semibold text-foreground">
                      {t("booking.wizard.visit_type", "Visit type")}
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {visibleVisitTypes.map(({ vt, label, desc }) => {
                        const Icon = VISIT_ICONS[vt];
                        const active = visitType === vt;
                        return (
                          <button
                            key={vt}
                            type="button"
                            onClick={() => {
                              userModifiedRef.current = true;
                              setVisitType(vt);
                              setSelectedSlot(null);
                              setAdditionalSessions((prev) => prev.map((s) => ({ ...s, slot: null })));
                              setMaxReachedStep(2);
                            }}
                            data-testid={`visit-type-${vt}`}
                            className={cn(
                              "rounded-xl border p-4 text-start space-y-1.5 transition-colors",
                              active
                                ? "border-primary bg-primary/[0.04]"
                                : "border-border bg-card hover:border-primary/40",
                            )}
                          >
                            <div className="flex items-center justify-between">
                              <Icon
                                className={cn(
                                  "h-4 w-4",
                                  active ? "text-primary" : "text-muted-foreground",
                                )}
                              />
                              {active && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                            </div>
                            <p className="text-sm font-semibold text-foreground">{label}</p>
                            <p className="text-xs text-muted-foreground">{desc}</p>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Full Inline Home Visit Address Flow */}
                  {visitType === "home" && (
                    <div
                      className="rounded-xl border border-border bg-card p-5 space-y-4"
                      data-testid="step2-home-address-panel"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-foreground">
                          {t("patient_sweep.booking_home_address", "Home visit address")}
                        </h3>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleUseCurrentLocation}
                          disabled={locatingGps}
                          className="h-8 text-xs"
                          data-testid="button-use-current-location"
                        >
                          {locatingGps ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin me-1.5" />
                          ) : (
                            <LocateFixed className="h-3.5 w-3.5 me-1.5" />
                          )}
                          {t("booking.wizard.use_current_location", "Use my current location")}
                        </Button>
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
                            setGeocodeFailed(false);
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
                          setGeocodeFailed(false);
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
                        data-testid="input-home-address-search"
                      />

                      <div>
                        <button
                          type="button"
                          onClick={() => setShowManualFields((prev) => !prev)}
                          className="text-xs font-medium text-primary hover:underline"
                          data-testid="btn-toggle-manual-address-fields"
                        >
                          {showManualFields
                            ? t("saved_addresses.hide_fields", "Hide manual address fields")
                            : t("saved_addresses.enter_fields", "Enter full address fields manually")}
                        </button>
                      </div>

                      {showManualFields && (
                        <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3">
                          <StandardAddressFields
                            idPrefix="wizard-home-addr"
                            value={{
                              ...manualAddr,
                              latitude: quoteLocation.latitude,
                              longitude: quoteLocation.longitude,
                            }}
                            onChange={(next) => {
                              setManualAddr(next);
                              setSelectedSavedAddressId(null);
                              setPatientAddress(formatSavedAddress(next as SavedAddress));
                              setQuoteLocation({});
                              setGeocodeFailed(false);
                            }}
                            showSearch={false}
                            compact
                            requiredFields={{ addressLine1: true, city: true, country: true }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={
                              geocodingAddr ||
                              !manualAddr.addressLine1.trim() ||
                              !manualAddr.city.trim()
                            }
                            onClick={() =>
                              void geocodeInlineAddress(formatSavedAddress(manualAddr as SavedAddress))
                            }
                            data-testid="btn-verify-manual-address"
                          >
                            {geocodingAddr ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin me-1.5" />
                            ) : null}
                            {t("saved_addresses.verify_distance", "Verify location & distance")}
                          </Button>
                        </div>
                      )}

                      {geocodeFailed && (
                        <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {t(
                            "booking.wizard.geocode_failed",
                            "Could not verify exact coordinates for this address. Try picking a suggestion from search or using your current location.",
                          )}
                        </p>
                      )}

                      {/* Live coverage check status */}
                      {(geocodingAddr || coverageChecking) && (
                        <div className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" />
                          <span>{t("patient_sweep.booking_checking_coverage", "Checking coverage…")}</span>
                        </div>
                      )}

                      {hasPatientCoords &&
                        !coverageChecking &&
                        coverageResult &&
                        coverageResult.isEligible &&
                        !coverageResult.providerCoordsMissing && (
                          <div
                            className="flex items-center gap-2 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-700 dark:text-emerald-400 tabular-nums"
                            data-testid="coverage-eligible-banner"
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

                      {homeCoverageIneligible && coverageResult && (
                        <div
                          className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive tabular-nums"
                          data-testid="coverage-ineligible-banner"
                        >
                          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                          <span>
                            {t(
                              "patient_sweep.booking_outside_area_desc",
                              "You are {{distance}} km away — this provider covers up to {{radius}} km.",
                              {
                                distance: coverageResult.distanceKm.toFixed(1),
                                radius: coverageResult.providerRadiusKm,
                              },
                            )}
                          </span>
                        </div>
                      )}

                      {patientAddress.trim().length > 0 && !hasPatientCoords && !geocodingAddr && !geocodeFailed && (
                        <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {t(
                            "booking.wizard.verify_address_coords",
                            "Please pick an address suggestion, verify the manual fields, or use your current location so we can confirm coverage and travel fee.",
                          )}
                        </p>
                      )}

                      {/* Map Preview when coordinates exist */}
                      {hasPatientCoords && (
                        <GoogleMapEmbed
                          latitude={quoteLocation.latitude}
                          longitude={quoteLocation.longitude}
                          address={patientAddress}
                          title={t("patient_sweep.booking_home_address", "Home visit address")}
                          height={220}
                          showActions={false}
                        />
                      )}
                    </div>
                  )}

                  {/* Step 2 Footer */}
                  <div className="flex items-center justify-between gap-3 pt-4 border-t border-border/70">
                    <Button type="button" variant="outline" onClick={() => void goToStep(1)}>
                      <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
                      {t("common.back", "Back")}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      disabled={!canLeaveStep2}
                      onClick={() => void goToStep(3)}
                      className="min-w-[160px]"
                      data-testid="button-step2-next"
                    >
                      {t("booking.wizard.continue", "Continue")}
                      <ChevronRight className="h-4 w-4 ms-1.5 rtl:rotate-180" />
                    </Button>
                  </div>
                </section>
              )}

              {/* ══════════════════ STEP 3: Time & Sessions ══════════════════ */}
              {step === 3 && selectedProvider && selectedService && (
                <section className="space-y-8">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                        {t("booking.wizard.step_3_heading", "Pick date, time & sessions")}
                      </h1>
                      <p className="text-sm text-muted-foreground mt-1">
                        {t(
                          "booking.wizard.step_3_desc",
                          "Book a single visit or schedule up to 6 recurring sessions in one go.",
                        )}
                      </p>
                    </div>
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
                            userModifiedRef.current = true;
                            setSelectedDate(day);
                            setSelectedSlot(null);
                            setMaxReachedStep((prev) => (prev > 3 ? 3 : prev));
                            if (sessionsCount > 1) {
                              syncAdditionalSessions(sessionsCount, recurrence, day);
                            }
                          }}
                          data-testid={`date-btn-${day}`}
                          className={cn(
                            "shrink-0 min-w-[3.75rem] px-2.5 py-2 rounded-xl border text-center transition-colors tabular-nums",
                            isSelected
                              ? "bg-primary text-primary-foreground border-primary"
                              : "border-border bg-card hover:border-primary/40",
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
                            <div className="w-1 h-1 rounded-full bg-primary mx-auto mt-0.5" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {/* Live slot matrix */}
                  {loadingSlots ? (
                    <div className="flex items-center gap-2 py-12 justify-center text-muted-foreground rounded-xl border border-border bg-card">
                      <Loader2 className="h-5 w-5 animate-spin text-primary" />
                      <span className="text-sm">{t("booking.wizard.loading_slots", "Loading slots…")}</span>
                    </div>
                  ) : availableSlots.length === 0 ? (
                    <div className="text-center py-12 text-muted-foreground border border-dashed rounded-xl bg-muted/10">
                      <Calendar className="h-9 w-9 mx-auto mb-2 opacity-30" />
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
                      onSelectSlot={(slot) => {
                        userModifiedRef.current = true;
                        setSelectedSlot(slot);
                      }}
                      isCreatingHold={false}
                      price={sessionsCount > 1 ? totalDue / sessionsCount : totalDue}
                      currency={quoteCurrency}
                    />
                  )}

                  {/* Multi-session & Recurrence controls */}
                  <div className="border-t border-border/70 pt-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h2 className="text-sm font-semibold text-foreground">
                          {t("booking.wizard.sessions_heading", "Number of sessions")}
                        </h2>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {t("booking.wizard.sessions_desc", "Book multiple follow-up sessions together.")}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {[1, 2, 3, 4, 5, 6].map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => {
                              userModifiedRef.current = true;
                              setSessionsCount(num);
                              setMaxReachedStep((prev) => (prev > 3 ? 3 : prev));
                              syncAdditionalSessions(num, recurrence, selectedDate);
                            }}
                            data-testid={`btn-sessions-${num}`}
                            className={cn(
                              "w-9 h-9 rounded-lg border text-sm font-semibold tabular-nums transition-colors",
                              sessionsCount === num
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-card text-foreground hover:border-primary/40",
                            )}
                          >
                            {num}
                          </button>
                        ))}
                      </div>
                    </div>

                    {sessionsCount > 1 && (
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-medium text-muted-foreground me-1">
                            {t("booking.wizard.recurrence_label", "Schedule")}:
                          </span>
                          {(
                            [
                              { key: "none", label: t("booking.wizard.recurrence_none", "One-off") },
                              { key: "weekly", label: t("booking.wizard.recurrence_weekly", "Weekly") },
                              {
                                key: "biweekly",
                                label: t("booking.wizard.recurrence_biweekly", "Every 2 weeks"),
                              },
                            ] as Array<{ key: RecurrenceType; label: string }>
                          ).map((opt) => (
                            <button
                              key={opt.key}
                              type="button"
                              onClick={() => {
                                userModifiedRef.current = true;
                                setRecurrence(opt.key);
                                setMaxReachedStep((prev) => (prev > 3 ? 3 : prev));
                                syncAdditionalSessions(sessionsCount, opt.key, selectedDate);
                              }}
                              data-testid={`btn-recurrence-${opt.key}`}
                              className={cn(
                                "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                                recurrence === opt.key
                                  ? "border-primary bg-primary/[0.06] text-primary"
                                  : "border-border bg-card text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>

                        <div className="space-y-3">
                          {additionalSessions.map((entry, idx) => {
                            const excluded = new Set<string>();
                            if (selectedSlot) {
                              excluded.add(`${selectedSlot.date}|${selectedSlot.startTime}`);
                            }
                            additionalSessions.forEach((other, j) => {
                              if (j !== idx && other.slot) {
                                excluded.add(`${other.slot.date}|${other.slot.startTime}`);
                              }
                            });
                            return (
                              <AdditionalSessionSlotPicker
                                key={idx}
                                sessionNumber={idx + 2}
                                providerId={selectedProvider.id}
                                serviceId={selectedService.id}
                                practitionerId={effectivePractitionerId}
                                visitType={visitType}
                                latitude={quoteLocation.latitude}
                                longitude={quoteLocation.longitude}
                                date={entry.date}
                                selectedSlot={entry.slot}
                                excludedKeys={excluded}
                                minDate={selectedDate}
                                onDateChange={(nextDate) => {
                                  userModifiedRef.current = true;
                                  setMaxReachedStep((prev) => (prev > 3 ? 3 : prev));
                                  setAdditionalSessions((prev) =>
                                    prev.map((item, j) =>
                                      j === idx ? { date: nextDate, slot: null } : item,
                                    ),
                                  );
                                }}
                                onSelectSlot={(slot) => {
                                  userModifiedRef.current = true;
                                  setAdditionalSessions((prev) =>
                                    prev.map((item, j) =>
                                      j === idx ? { ...item, slot } : item,
                                    ),
                                  );
                                }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Timing awareness panel (advances to Step 4 without locking 3-min hold yet) */}
                  {selectedSlot && allAdditionalSlotsPicked && (
                    <BookingAwarenessPanel
                      slot={selectedSlot}
                      onBeginCheckout={() => void goToStep(4)}
                      isLoading={false}
                    />
                  )}

                  {/* Step 3 Footer */}
                  <div className="flex items-center justify-between gap-3 pt-4 border-t border-border/70">
                    <Button type="button" variant="outline" onClick={() => void goToStep(2)}>
                      <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
                      {t("common.back", "Back")}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      disabled={!canLeaveStep3}
                      onClick={() => void goToStep(4)}
                      className="min-w-[180px]"
                      data-testid="button-step3-next"
                    >
                      {t("booking.wizard.continue_details", "Continue to Details")}
                      <ChevronRight className="h-4 w-4 ms-1.5 rtl:rotate-180" />
                    </Button>
                  </div>
                </section>
              )}

              {/* ══════════════════ STEP 4: Details & Intake ══════════════════ */}
              {step === 4 && selectedProvider && selectedService && selectedSlot && (
                <section className="space-y-8">
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                      {t("booking.wizard.step_4_heading", "Patient details & intake")}
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t(
                        "booking.wizard.step_4_desc",
                        "Tell us who this visit is for and share any helpful context before reviewing payment.",
                      )}
                    </p>
                  </div>

                  {/* Who is this appointment for? */}
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-foreground">
                      {t("booking.wizard.who_is_for", "Who is this appointment for?")}
                    </h2>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedFor("self");
                          const fullName = [user?.firstName, user?.lastName]
                            .filter(Boolean)
                            .join(" ")
                            .trim();
                          const mobile = (user as any)?.mobileNumber || (user as any)?.phone || "";
                          setContactName(fullName);
                          if (mobile) setContactMobile(mobile);
                        }}
                        data-testid="btn-for-self"
                        className={cn(
                          "rounded-xl border px-4 py-2.5 text-sm font-medium inline-flex items-center gap-2 transition-colors",
                          selectedFor === "self"
                            ? "border-primary bg-primary/[0.06] text-primary"
                            : "border-border bg-card text-foreground hover:border-primary/40",
                        )}
                      >
                        <User className="h-4 w-4" />
                        {t("patient_sweep.booking_myself", "Myself")}
                      </button>

                      {familyLoading ? (
                        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground self-center mx-2" />
                      ) : (
                        familyMembers.map((fm) => {
                          const active = selectedFor === fm.id;
                          return (
                            <button
                              key={fm.id}
                              type="button"
                              onClick={() => {
                                setSelectedFor(fm.id);
                                setContactName(`${fm.firstName} ${fm.lastName}`.trim());
                                setContactMobile(fm.phone || "");
                              }}
                              data-testid={`btn-for-member-${fm.id}`}
                              className={cn(
                                "rounded-xl border px-4 py-2.5 text-sm font-medium inline-flex items-center gap-2 transition-colors",
                                active
                                  ? "border-primary bg-primary/[0.06] text-primary"
                                  : "border-border bg-card text-foreground hover:border-primary/40",
                              )}
                            >
                              <Users className="h-4 w-4" />
                              <span>{`${fm.firstName} ${fm.lastName}`.trim()}</span>
                              <span className="text-xs text-muted-foreground">({fm.relationship})</span>
                            </button>
                          );
                        })
                      )}

                      <button
                        type="button"
                        onClick={() => setShowAddForm((prev) => !prev)}
                        data-testid="btn-toggle-add-family"
                        className="rounded-xl border border-dashed border-border px-4 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground hover:border-primary/50 inline-flex items-center gap-2 transition-colors"
                      >
                        <UserPlus className="h-4 w-4" />
                        {t("patient_sweep.booking_add_family", "Add family member")}
                      </button>
                    </div>

                    {/* Inline add family member form */}
                    {showAddForm && (
                      <div className="rounded-xl border border-border bg-muted/20 p-4 space-y-4">
                        <h3 className="text-sm font-semibold text-foreground">
                          {t("patient_sweep.booking_new_family_member", "New family member")}
                        </h3>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <Label className="text-xs">{t("common.first_name", "First name")}</Label>
                            <Input
                              value={newMember.firstName}
                              onChange={(e) =>
                                setNewMember((m) => ({ ...m, firstName: e.target.value }))
                              }
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">{t("common.last_name", "Last name")}</Label>
                            <Input
                              value={newMember.lastName}
                              onChange={(e) =>
                                setNewMember((m) => ({ ...m, lastName: e.target.value }))
                              }
                            />
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">{t("common.relationship", "Relationship")}</Label>
                            <Select
                              value={newMember.relationship}
                              onValueChange={(v) => setNewMember((m) => ({ ...m, relationship: v }))}
                            >
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="spouse">
                                  {t("patient_sweep.booking_spouse", "Spouse")}
                                </SelectItem>
                                <SelectItem value="child">
                                  {t("patient_sweep.booking_child", "Child")}
                                </SelectItem>
                                <SelectItem value="parent">
                                  {t("patient_sweep.booking_parent", "Parent")}
                                </SelectItem>
                                <SelectItem value="dependent">
                                  {t("patient_sweep.booking_dependent", "Dependent")}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>
                          <div className="space-y-1">
                            <Label className="text-xs">{t("common.dob", "Date of birth")}</Label>
                            <Input
                              type="date"
                              value={newMember.dateOfBirth}
                              onChange={(e) =>
                                setNewMember((m) => ({ ...m, dateOfBirth: e.target.value }))
                              }
                            />
                          </div>
                        </div>
                        {addMemberError && (
                          <p className="text-xs text-destructive">{addMemberError}</p>
                        )}
                        <div className="flex justify-end gap-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowAddForm(false)}
                          >
                            {t("common.cancel", "Cancel")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={
                              addMemberMut.isPending ||
                              !newMember.firstName.trim() ||
                              !newMember.lastName.trim()
                            }
                            onClick={() => addMemberMut.mutate(newMember)}
                          >
                            {addMemberMut.isPending && (
                              <Loader2 className="h-3.5 w-3.5 animate-spin me-1.5" />
                            )}
                            {t("common.save", "Save")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Contact Name & Mandatory Validated Mobile */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-border/70 pt-6">
                    <div className="space-y-1.5">
                      <Label htmlFor="wizard-contact-name" className="text-sm font-medium">
                        {t("booking.wizard.contact_name", "Full name")} *
                      </Label>
                      <Input
                        id="wizard-contact-name"
                        value={contactName}
                        onChange={(e) => setContactName(e.target.value)}
                        placeholder={t("booking.wizard.contact_name_placeholder", "Full name")}
                        data-testid="input-contact-name"
                      />
                      {detailsSubmitAttempted && !contactName.trim() && (
                        <p className="text-xs text-destructive">
                          {t("booking.wizard.name_required", "Please enter a contact name.")}
                        </p>
                      )}
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="wizard-contact-mobile" className="text-sm font-medium">
                        {t("booking.wizard.contact_mobile", "Mobile number")} *
                      </Label>
                      <Input
                        id="wizard-contact-mobile"
                        type="tel"
                        value={contactMobile}
                        onChange={(e) => setContactMobile(e.target.value)}
                        onBlur={() => setMobileTouched(true)}
                        placeholder={mobilePlaceholder}
                        className="tabular-nums"
                        data-testid="input-contact-mobile"
                      />
                      {(mobileTouched || detailsSubmitAttempted) && !isMobileValid && (
                        <p className="text-xs text-destructive" data-testid="text-mobile-error">
                          {t(
                            "booking.wizard.mobile_invalid",
                            "Please enter a valid mobile number with country code.",
                          )}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Reason for Visit */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="wizard-reason" className="text-sm font-medium">
                        {t("booking.wizard.reason_label", "Reason for visit")} *
                      </Label>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {reason.trim().length} / 3 {t("booking.wizard.min_chars", "min chars")}
                      </span>
                    </div>
                    <Textarea
                      id="wizard-reason"
                      rows={3}
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder={t(
                        "booking.wizard.reason_placeholder",
                        "Briefly describe your symptoms or what you'd like to discuss…",
                      )}
                      data-testid="input-visit-reason"
                    />
                    {detailsSubmitAttempted && !isReasonValid && (
                      <p className="text-xs text-destructive">
                        {t(
                          "booking.wizard.reason_required",
                          "Please provide at least 3 characters describing the reason for your visit.",
                        )}
                      </p>
                    )}
                  </div>

                  {/* Dynamic Service Intake Questions */}
                  {intakeFields.length > 0 && (
                    <div className="space-y-4 border-t border-border/70 pt-6">
                      <h2 className="text-sm font-semibold text-foreground">
                        {t("booking.wizard.intake_questions", "Additional intake questions")}
                      </h2>
                      <div className="space-y-4">
                        {intakeFields.map((field) => {
                          const val = intakeResponses[field.id];
                          return (
                            <div key={field.id} className="space-y-1.5">
                              {field.type !== "checkbox" && (
                                <Label className="text-sm font-medium">
                                  {localize(field.label)}
                                  {field.required ? " *" : ""}
                                </Label>
                              )}

                              {field.type === "textarea" ? (
                                <Textarea
                                  rows={2}
                                  placeholder={field.placeholder}
                                  value={String(val ?? "")}
                                  onChange={(e) =>
                                    setIntakeResponses((prev) => ({
                                      ...prev,
                                      [field.id]: e.target.value,
                                    }))
                                  }
                                />
                              ) : field.type === "select" ? (
                                <Select
                                  value={String(val ?? "")}
                                  onValueChange={(v) =>
                                    setIntakeResponses((prev) => ({ ...prev, [field.id]: v }))
                                  }
                                >
                                  <SelectTrigger>
                                    <SelectValue
                                      placeholder={field.placeholder || t("common.select", "Select…")}
                                    />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {(field.options ?? []).map((opt) => (
                                      <SelectItem key={opt} value={opt}>
                                        {localize(opt)}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              ) : field.type === "checkbox" ? (
                                <label className="flex items-center gap-2.5 cursor-pointer text-sm">
                                  <Checkbox
                                    checked={!!val}
                                    onCheckedChange={(checked) =>
                                      setIntakeResponses((prev) => ({
                                        ...prev,
                                        [field.id]: !!checked,
                                      }))
                                    }
                                  />
                                  <span>
                                    {localize(field.label)}
                                    {field.required ? " *" : ""}
                                  </span>
                                </label>
                              ) : (
                                <Input
                                  type={field.type === "number" ? "number" : "text"}
                                  placeholder={field.placeholder}
                                  value={String(val ?? "")}
                                  onChange={(e) =>
                                    setIntakeResponses((prev) => ({
                                      ...prev,
                                      [field.id]: e.target.value,
                                    }))
                                  }
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                      {detailsSubmitAttempted && missingRequiredIntake && (
                        <p className="text-xs text-destructive">
                          {t(
                            "booking.wizard.intake_required",
                            "Please complete all required intake questions.",
                          )}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Optional Notes */}
                  <div className="space-y-1.5">
                    <Label htmlFor="wizard-notes" className="text-sm font-medium">
                      {t("booking.wizard.notes_optional", "Notes for provider (optional)")}
                    </Label>
                    <Textarea
                      id="wizard-notes"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={t(
                        "booking.wizard.notes_placeholder",
                        "Parking instructions, accessibility needs, or anything else…",
                      )}
                      data-testid="input-booking-notes"
                    />
                  </div>

                  {/* Step 4 Footer — locks the 3-minute slot hold ONLY when entering Step 5 */}
                  <div className="flex items-center justify-between gap-3 pt-4 border-t border-border/70">
                    <Button type="button" variant="outline" onClick={() => void goToStep(3)}>
                      <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
                      {t("common.back", "Back")}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      disabled={createHoldMut.isPending}
                      onClick={() => {
                        setDetailsSubmitAttempted(true);
                        if (!canLeaveStep4) {
                          toast({
                            title: t(
                              "booking.wizard.complete_details_first",
                              "Please complete the required details above.",
                            ),
                            variant: "destructive",
                          });
                          return;
                        }
                        createHoldMut.mutate(selectedSlot);
                      }}
                      className="min-w-[210px]"
                      data-testid="button-step4-next"
                    >
                      {createHoldMut.isPending ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin me-2" />
                          {t("member_time.reserving_slot", "Reserving slot…")}
                        </>
                      ) : (
                        <>
                          {t("booking.wizard.continue_payment", "Continue to Payment & Review")}
                          <ChevronRight className="h-4 w-4 ms-1.5 rtl:rotate-180" />
                        </>
                      )}
                    </Button>
                  </div>
                </section>
              )}

              {/* ══════════════════ STEP 5: Payment & Review ══════════════════ */}
              {step === 5 && selectedProvider && selectedService && selectedSlot && (
                <section className="space-y-8">
                  <div>
                    <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
                      {t("booking.wizard.step_5_heading", "Payment & review")}
                    </h1>
                    <p className="text-sm text-muted-foreground mt-1">
                      {t(
                        "booking.wizard.step_5_desc",
                        "Apply a promo code, gift card, or wallet credit, accept the agreements, and confirm your booking.",
                      )}
                    </p>
                  </div>

                  {quoteBlockedMessage && (
                    <div
                      className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm text-destructive flex items-start gap-2.5"
                      data-testid="booking-quote-error"
                    >
                      <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-semibold">
                          {t("booking.wizard.quote_blocked_title", "Booking price unavailable")}
                        </p>
                        <p className="text-xs leading-relaxed opacity-90">{quoteBlockedMessage}</p>
                      </div>
                    </div>
                  )}

                  <BookingPaymentStep
                    providerId={selectedProvider.id}
                    visitType={visitType}
                    currency={quoteCurrency}
                    totalDue={totalDue}
                    taxableSubtotal={(quote as any)?.taxableSubtotal}
                    finalTotalUsd={quoteFinalTotalUsd}
                    walletBalanceUsd={walletBalanceUsd}
                    walletIsFrozen={walletIsFrozen}
                    payMethod={payMethod}
                    onPayMethodChange={handlePayMethodChange}
                    useWalletCredit={useWalletCredit}
                    onUseWalletCreditChange={setUseWalletCredit}
                    walletCreditLocal={walletCreditLocal}
                    onWalletCreditLocalChange={setWalletCreditLocal}
                    promoCode={promoCode}
                    promoDiscount={quoteDiscount}
                    onPromoCodeChange={setPromoCode}
                    consentTerms={consentTerms}
                    consentData={consentData}
                    onConsentTermsChange={setConsentTerms}
                    onConsentDataChange={setConsentData}
                    submitAttempted={paymentSubmitAttempted}
                    holdExpiresAt={holdExpiresAt}
                    secsLeft={secsLeft}
                    holdExpired={holdExpired}
                    onPickNewSlot={() => void goToStep(3)}
                  />

                  {/* Step 5 Footer */}
                  <div className="flex items-center justify-between gap-3 pt-4 border-t border-border/70">
                    <Button type="button" variant="outline" onClick={() => void goToStep(4)}>
                      <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
                      {t("common.back", "Back")}
                    </Button>
                    <Button
                      type="button"
                      size="lg"
                      disabled={bookMut.isPending || holdExpired || Boolean(quoteBlockedMessage)}
                      onClick={handleConfirmBooking}
                      className="min-w-[190px]"
                      data-testid="button-confirm-booking"
                    >
                      {bookMut.isPending ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin me-2" />
                          {t("booking.wizard.confirming", "Confirming…")}
                        </>
                      ) : (
                        t("booking.wizard.confirm_booking", "Confirm booking")
                      )}
                    </Button>
                  </div>
                </section>
              )}
            </div>

            {/* Right Sticky Sidebar (Desktop) */}
            <div className="hidden lg:block lg:col-span-4 lg:sticky lg:top-20">
              <BookingSummarySidebar {...summaryProps} />
            </div>
          </div>
        </div>
      </div>

      {/* Mobile Sticky Bottom Bar + Summary Sheet */}
      {selectedProvider && (
        <div
          className="lg:hidden fixed bottom-0 inset-x-0 z-20 border-t border-border bg-background/95 backdrop-blur-sm px-4 py-2.5 shadow-lg"
          data-testid="mobile-booking-summary-bar"
        >
          <div className="flex items-center justify-between gap-3 max-w-xl mx-auto">
            <button
              type="button"
              onClick={() => setMobileSummaryOpen(true)}
              className="text-start min-w-0 flex items-center gap-2"
              data-testid="button-open-mobile-summary"
            >
              <ReceiptText className="h-4 w-4 text-primary shrink-0" />
              <div className="min-w-0">
                <p className="text-[11px] text-muted-foreground truncate">
                  {t("booking.wizard.view_summary", "View summary")}
                </p>
                <p className="text-sm font-bold text-foreground tabular-nums truncate">
                  {totalDue > 0
                    ? formatConverted(
                        step >= 5 && effectiveWalletLocal > 0
                          ? Math.max(0, totalDue - effectiveWalletLocal)
                          : totalDue,
                        quoteCurrency,
                      )
                    : selectedServiceName || providerDisplayName(selectedProvider, activeLng)}
                </p>
              </div>
            </button>

            {step === 1 && (
              <Button
                type="button"
                size="sm"
                disabled={!canLeaveStep1}
                onClick={() => void goToStep(2)}
                className="min-h-[40px] px-4 shrink-0"
              >
                {t("booking.wizard.continue", "Continue")}
              </Button>
            )}
            {step === 2 && (
              <Button
                type="button"
                size="sm"
                disabled={!canLeaveStep2}
                onClick={() => void goToStep(3)}
                className="min-h-[40px] px-4 shrink-0"
              >
                {t("booking.wizard.continue", "Continue")}
              </Button>
            )}
            {step === 3 && (
              <Button
                type="button"
                size="sm"
                disabled={!canLeaveStep3}
                onClick={() => void goToStep(4)}
                className="min-h-[40px] px-4 shrink-0"
              >
                {t("booking.wizard.continue", "Continue")}
              </Button>
            )}
            {step === 4 && (
              <Button
                type="button"
                size="sm"
                disabled={createHoldMut.isPending}
                onClick={() => {
                  setDetailsSubmitAttempted(true);
                  if (!canLeaveStep4 || !selectedSlot) {
                    toast({
                      title: t(
                        "booking.wizard.complete_details_first",
                        "Please complete the required details above.",
                      ),
                      variant: "destructive",
                    });
                    return;
                  }
                  createHoldMut.mutate(selectedSlot);
                }}
                className="min-h-[40px] px-4 shrink-0"
              >
                {createHoldMut.isPending
                  ? t("member_time.reserving_slot", "Reserving…")
                  : t("booking.wizard.review_pay", "Review & Pay")}
              </Button>
            )}
            {step === 5 && (
              <Button
                type="button"
                size="sm"
                disabled={bookMut.isPending || holdExpired || Boolean(quoteBlockedMessage)}
                onClick={handleConfirmBooking}
                className="min-h-[40px] px-4 shrink-0"
              >
                {bookMut.isPending
                  ? t("booking.wizard.confirming", "Confirming…")
                  : t("booking.wizard.confirm_booking", "Confirm")}
              </Button>
            )}
          </div>
        </div>
      )}

      <Sheet open={mobileSummaryOpen} onOpenChange={setMobileSummaryOpen}>
        <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-2xl">
          <SheetHeader className="mb-3">
            <SheetTitle>{t("booking.wizard.sidebar_your_booking", "Your booking")}</SheetTitle>
          </SheetHeader>
          <BookingSummarySidebar {...summaryProps} className="border-0 rounded-none" />
        </SheetContent>
      </Sheet>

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
                "Your slot hold expired and someone else just claimed it. Pick a new available time to continue booking.",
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
              <AlertTriangle className="h-5 w-5 text-destructive" />
              {t("patient_sweep.booking_reservation_expired", "Your reservation has expired")}
            </DialogTitle>
            <DialogDescription>
              {t(
                "patient_sweep.booking_reservation_expired_desc",
                "Your 3-minute slot hold has timed out and the time has been released. Pick a fresh slot to continue with your booking.",
              )}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              onClick={() => {
                setHoldExpiredModalOpen(false);
                setSelectedSlot(null);
                void releaseHold();
                setStep(3);
              }}
              data-testid="button-hold-expired-pick-new"
            >
              {t("patient_sweep.booking_pick_new_slot", "Pick a new slot")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
