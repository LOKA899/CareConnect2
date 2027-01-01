/**
 * BookingCanvas — Premium fluid multi-step booking drawer.
 *
 * Three animated micro-steps:
 *   1. Appointment Intent (reason, visit type)
 *   2. Patient Profile Selector + Demographics & Consent
 *   3. Payment Route (Wallet vs Stripe) with booking summary recap
 *
 * Features:
 *  - "Who is this for?" family member selector in Step 2
 *  - Inline "+ Add New Family Member" sub-form with live cache invalidation
 *  - Sticky context bar: provider name, date/time, hold countdown
 *  - Horizontal slide transitions between steps (no page reload)
 *  - Controlled by parent via open/onClose props
 *  - Mobile-optimized: 100dvh flex layout, safe-area footer, >=44px tap targets,
 *    16px input text to avoid iOS zoom, single-column grids on narrow screens
 *
 * ARCHITECTURE NOTE (C18.4):
 *  All render helpers (renderContextBar, renderStepProgress, renderStep0,
 *  renderStep1, renderStep2) are plain functions called as {renderX()} — NOT
 *  React component instances (<X />). Defining components inside a render body
 *  and using them as JSX elements causes React to create a new type reference on
 *  every re-render, unmounting and remounting all DOM nodes which destroys focus.
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Calendar,
  Wallet,
  CreditCard,
  User,
  Users,
  UserPlus,
  Stethoscope,
  CheckCircle2,
  AlertCircle,
  Timer,
  Loader2,
  Tag,
  X,
  Crown,
  PlusCircle,
  Landmark,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useCurrency, formatInCurrency } from "@/lib/currency";
import { formatDate } from "@/lib/datetime";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { PlacesAutocomplete, type StructuredAddress } from "@/components/location/PlacesAutocomplete";
import { SavedAddressesPicker, type SavedAddress } from "@/components/location/SavedAddressesPicker";
import { WalletTopUpModal } from "@/components/patient/WalletTopUpModal";
import { useToast } from "@/hooks/use-toast";
import { QK } from "@/lib/query-keys";
import { localizeMedicalTerm } from "@/lib/medical-localization";

/* ── Types ───────────────────────────────────────────────────────── */
export interface BookingCanvasSlot {
  date: string;
  startTime: string;
  endTime: string;
}

export interface BookingCanvasProvider {
  id: string;
  displayName: string;
  title?: string | null;
  specialization?: string | null;
  rating?: string | null;
  reviewCount?: number | null;
  providerType?: string | null;
  avatarUrl?: string | null;
}

export interface BookingCanvasValues {
  visitType: "clinic" | "home" | "online";
  reason: string;
  notes: string;
  patientAddress: string;
  patientLatitude?: number;
  patientLongitude?: number;
  consentTerms: boolean;
  consentData: boolean;
  payMethod: "card" | "wallet" | "cash" | "bank_transfer";
  walletAmount: number;
  contactName: string;
  contactMobile: string;
  familyMemberId?: string | null;
  intakeResponses: Record<string, unknown>;
  promoCode?: string;
}

export interface PricingBreakdownSnapshot {
  base?: number;
  platformFee?: number;
  visitTypeFee?: number;
  tax?: number;
  serviceTaxRate?: number;
  serviceTaxAmount?: number;
  platformTaxRate?: number;
  platformTaxAmount?: number;
  discount?: number;
  membershipDiscount?: number;
  total?: number;
  currency?: string;
  lines?: Array<{ label: string; amount: number }>;
  paymentSurcharge?: number;
  patientPayable?: number;
  taxableSubtotal?: number;
  /** PRICE-DRIFT-FIX: native currency code for all amounts in this snapshot (e.g. "HUF") */
  bookingCurrency?: string;
}

/** Coverage check result from GET /api/locations/check-coverage */
interface CoverageResult {
  isEligible: boolean;
  distanceKm: number;
  providerRadiusKm: number;
  message: string;
}

/** A single intake-form field descriptor returned by the server. */
interface IntakeField {
  id: string;
  type: "text" | "textarea" | "select" | "checkbox" | "number";
  label: string;
  required?: boolean;
  options?: string[];
  placeholder?: string;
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

interface Props {
  open: boolean;
  onClose: () => void;
  provider: BookingCanvasProvider | null;
  serviceName?: string | null;
  slot: BookingCanvasSlot | null;
  holdExpiresAt: Date | null;
  walletBalance: number;
  totalDue: number;
  currency: string;
  initialVisitType?: "clinic" | "home" | "online";
  onConfirm: (values: BookingCanvasValues) => void;
  isSubmitting?: boolean;
  defaultContactName?: string;
  defaultContactMobile?: string;
  /** Called ~2.5 s after the hold expires so the parent can reset slot selection */
  onHoldExpired?: () => void;
  /** C21.0 — sub-service ID used to fetch the dynamic intake schema */
  subServiceId?: string | null;
  /** Full pricing breakdown from /api/pricing/quote for the summary display */
  breakdown?: PricingBreakdownSnapshot | null;
  /** Prevent confirmation while a promo/payment-method quote is refreshing. */
  quoteLoading?: boolean;
  /** Optional message when quote calculation fails */
  quoteErrorMessage?: string | null;
  /** Called when the user changes visit type inside the canvas, so the parent can re-fetch the quote */
  onVisitTypeChange?: (vt: "clinic" | "home" | "online") => void;
  onLocationChange?: (location: { latitude?: number; longitude?: number }) => void;
  /** Keep the parent pricing quote aligned with checkout selections. */
  onPaymentMethodChange?: (method: BookingCanvasValues["payMethod"]) => void;
  onPromoCodeChange?: (code: string | undefined) => void;
  /** locationMode of the selected service — used to hide unsupported visit types */
  serviceLocationMode?: string | null;
  /** explicit list of supported visit types (e.g. intersection across a bundled package) */
  supportedVisitTypes?: Array<"clinic" | "home" | "online"> | null;
  /** Total booked sessions (1 for single, 2..6 for multi-session) */
  sessionsCount?: number;
  /** Scheduled slots for sessions 2..N */
  additionalSlots?: BookingCanvasSlot[];
}

const BLANK_NEW_MEMBER: NewMemberForm = {
  firstName: "",
  lastName: "",
  dateOfBirth: "",
  gender: "",
  relationship: "spouse",
};

type BookingTranslate = (
  key: string,
  defaultValue: string,
  options?: Record<string, unknown>,
) => unknown;

function localizeBookingEnum(value: string | null | undefined, t: BookingTranslate): string {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const keyMap: Record<string, [string, string]> = {
    clinic: ["booking.wizard.visit_clinic", "In-clinic"],
    clinic_visit: ["booking.wizard.visit_clinic", "In-clinic"],
    home: ["booking.wizard.visit_home", "Home visit"],
    home_visit: ["booking.wizard.visit_home", "Home visit"],
    online: ["booking.wizard.visit_online", "Online"],
    telemedicine: ["booking.wizard.visit_online", "Online"],
    spouse: ["patient_sweep.booking_spouse", "Spouse"],
    child: ["patient_sweep.booking_child", "Child"],
    parent: ["patient_sweep.booking_parent", "Parent"],
    dependent: ["patient_sweep.booking_dependent", "Dependent"],
  };
  const match = keyMap[normalized];
  return match ? String(t(match[0], match[1])) : String(value ?? "");
}

function localizeBookingLine(label: string, t: BookingTranslate): string {
  const trimmed = String(label ?? "").trim();
  const normalized = trimmed.toLowerCase();
  const exact: Record<string, [string, string]> = {
    "base price": ["patient_sweep.booking_base_price", "Base price"],
    "package price": ["patient_sweep.booking_package_price", "Package price"],
    "platform fee": ["patient_sweep.booking_platform_fee", "Platform fee"],
    "service tax": ["patient_sweep.booking_service_tax_label", "Service tax"],
    "platform tax": ["patient_sweep.booking_platform_tax_label", "Platform tax"],
    "total tax": ["patient_sweep.booking_total_tax", "Total tax"],
    tax: ["patient_sweep.booking_total_tax", "Tax"],
    subtotal: ["patient_sweep.booking_subtotal", "Subtotal"],
    "member discount": ["patient_sweep.booking_member_discount", "Member discount"],
    "promo discount": ["patient_sweep.booking_promo_discount", "Promo discount"],
    discount: ["patient_sweep.booking_discount", "Discount"],
    "visit type fee": ["patient_sweep.booking_visit_type_fee", "Visit type fee"],
    "clinic fee": ["patient_sweep.booking_clinic_fee", "Clinic fee"],
    "home visit fee": ["patient_sweep.booking_home_visit_fee", "Home visit fee"],
    "telemedicine fee": ["patient_sweep.booking_telemedicine_fee", "Telemedicine fee"],
    "emergency fee": ["patient_sweep.booking_emergency_fee", "Emergency fee"],
    "travel fee": ["patient_sweep.booking_travel_fee", "Travel fee"],
    "payment surcharge": ["patient_sweep.booking_payment_surcharge", "Payment surcharge"],
    "payment discount": ["patient_sweep.booking_payment_discount", "Payment discount"],
  };
  if (exact[normalized]) {
    const [key, fallback] = exact[normalized];
    return String(t(key, fallback));
  }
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
  const discount = trimmed.match(/^discount\s*\((.+)\)$/i);
  if (discount) return `${t("patient_sweep.booking_discount", "Discount")} (${discount[1]})`;
  const baseMulti = trimmed.match(/^base\s*\((.+)\)$/i);
  if (baseMulti) return `${t("patient_sweep.booking_base_price", "Base price")} (${baseMulti[1]})`;
  return trimmed;
}

/* ── Countdown hook ──────────────────────────────────────────────── */
function useCountdown(target: Date | null): number {
  const [secsLeft, setSecsLeft] = useState(0);
  useEffect(() => {
    if (!target) return;
    const tick = () => {
      const diff = Math.max(0, Math.floor((target.getTime() - Date.now()) / 1000));
      setSecsLeft(diff);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [target]);
  return secsLeft;
}

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

/* ── Step labels ─────────────────────────────────────────────────── */
type Step = 0 | 1 | 2;

/* ── Slide variants ──────────────────────────────────────────────── */
const slideVariants = {
  enter: (dir: number) => ({ x: dir > 0 ? "60%" : "-60%", opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir > 0 ? "-60%" : "60%", opacity: 0 }),
};

/* ── Main component ──────────────────────────────────────────────── */
export function BookingCanvas({
  open,
  onClose,
  provider,
  serviceName,
  slot,
  holdExpiresAt,
  walletBalance,
  totalDue,
  currency,
  initialVisitType = "clinic",
  onConfirm,
  isSubmitting = false,
  defaultContactName = "",
  defaultContactMobile = "",
  onHoldExpired,
  subServiceId,
  breakdown,
  quoteLoading = false,
  quoteErrorMessage,
  onVisitTypeChange,
  onLocationChange,
  onPaymentMethodChange,
  onPromoCodeChange,
  serviceLocationMode,
  supportedVisitTypes,
  sessionsCount = 1,
  additionalSlots = [],
}: Props) {
  const { t } = useTranslation();
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  const { format: formatPrice, formatConverted, convert: convertToLocal } = useCurrency();
  const isNativePricing = !!(breakdown?.bookingCurrency && breakdown.bookingCurrency !== "USD");
  const nativeCurrency = breakdown?.bookingCurrency ?? breakdown?.currency ?? currency;

  /* ── Core form state ──────────────────────────────────────────── */
  const [step, setStep] = useState<Step>(0);
  const [dir, setDir] = useState(1);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [values, setValues] = useState<BookingCanvasValues>({
    visitType: initialVisitType,
    reason: "",
    notes: "",
    patientAddress: "",
    patientLatitude: undefined,
    patientLongitude: undefined,
    consentTerms: false,
    consentData: false,
    payMethod: "wallet",
    walletAmount: 0,
    contactName: defaultContactName,
    contactMobile: defaultContactMobile,
    familyMemberId: null,
    intakeResponses: {},
  });

  /* ── Saved-address picker state (home visits) ─────────────────── */
  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState<string | null>(null);

  /* ── Family member selector state ────────────────────────────── */
  const [selectedFor, setSelectedFor] = useState<"self" | string>("self");
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMember, setNewMember] = useState<NewMemberForm>(BLANK_NEW_MEMBER);
  const [addError, setAddError] = useState("");

  /* ── Countdown ───────────────────────────────────────────────── */
  const secsLeft = useCountdown(holdExpiresAt);
  const holdExpired = holdExpiresAt !== null && secsLeft === 0;
  const holdCritical = secsLeft > 0 && secsLeft < 120;

  /* ── Family members query ─────────────────────────────────────── */
  const { data: familyMembers = [], isLoading: familyLoading } = useQuery<FamilyMember[]>({
    queryKey: ["/api/family-members"],
    enabled: open,
  });

  /* ── C21.0: Dynamic intake schema ────────────────────────────── */
  const { data: intakeSchemaData } = useQuery<{ schema: IntakeField[] }>({
    queryKey: ["/api/services", subServiceId, "intake-schema"],
    queryFn: async () => {
      if (!subServiceId) return { schema: [] };
      const r = await fetch(`/api/services/${subServiceId}/intake-schema`, {
        headers: { Authorization: `Bearer ${localStorage.getItem("token") ?? ""}` },
      });
      if (!r.ok) return { schema: [] };
      return r.json();
    },
    enabled: open && !!subServiceId,
    staleTime: 5 * 60 * 1000,
  });
  const intakeFields: IntakeField[] = intakeSchemaData?.schema ?? [];

  /* ── Active packages for membership discount badge ────────────── */
  const { data: activePkgs } = useQuery<{ id: string; packageName: string; benefits: Array<{ key: string; value: string }> }[]>({
    queryKey: ["/api/patient/package-summary"],
    enabled: open,
    staleTime: 60_000,
  });

  /* ── Home visit coverage check ───────────────────────────────── */
  const { data: coverageResult, isFetching: coverageChecking } = useQuery<CoverageResult | null>({
    queryKey: ["/api/locations/check-coverage", provider?.id, values.patientLatitude, values.patientLongitude],
    queryFn: async () => {
      if (!provider?.id || !values.patientLatitude || !values.patientLongitude) return null;
      const token = localStorage.getItem("token") ?? "";
      const url = `/api/locations/check-coverage?providerId=${provider.id}&patientLat=${values.patientLatitude}&patientLng=${values.patientLongitude}`;
      const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: open && values.visitType === "home" && !!provider?.id && !!values.patientLatitude && !!values.patientLongitude,
    staleTime: 30_000,
  });

  /* ── Payment providers from registry ─────────────────────────── */
  const { data: registryProviders = [] } = useQuery<Array<{
    key: string;
    label: string;
    description: string;
    environment: string;
    priority: number;
    maintenanceMode: boolean;
  }>>({
    queryKey: ["/api/payment-providers/available"],
    enabled: open,
    staleTime: 60_000,
  });

  /* ── Promo code state ─────────────────────────────────────────── */
  const [promoEntry, setPromoEntry] = useState("");
  const [promoResult, setPromoResult] = useState<{
    code: string;
    discount: number;
    discountType: string;
    discountValue: string;
  } | null>(null);
  const [promoError, setPromoError] = useState("");

  /* ── Add family member mutation ───────────────────────────────── */
  const addMemberMut = useMutation({
    mutationFn: (data: NewMemberForm) =>
      apiRequest("POST", "/api/family-members", data).then(r => r.json()),
    onSuccess: (created: FamilyMember) => {
      queryClient.invalidateQueries({ queryKey: ["/api/family-members"] });
      const name = `${created.firstName} ${created.lastName}`.trim();
      setSelectedFor(created.id);
      setValues(v => ({
        ...v,
        contactName: name,
        contactMobile: created.phone ?? "",
        familyMemberId: created.id,
      }));
      setShowAddForm(false);
      setNewMember(BLANK_NEW_MEMBER);
      setAddError("");
    },
    onError: (e: any) => {
      setAddError(e?.message ?? t("patient_sweep.booking_failed_add_member", "Failed to add family member. Please try again."));
    },
  });

  /* ── Promo validation mutation ────────────────────────────────── */
  const validatePromoMut = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/promo-codes/validate", {
        code,
        amount: Number(
          (breakdown as any)?.taxableSubtotal ??
          (breakdown as any)?.total ??
          totalDue,
        ),
        currency: breakdown?.bookingCurrency ?? nativeCurrency,
        providerId: provider?.id,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).message || t("patient_sweep.booking_invalid_promo", "Invalid promo code"));
      }
      return res.json();
    },
    onSuccess: (data: any) => {
      setPromoResult(data);
      setPromoError("");
      setValues(v => ({ ...v, promoCode: data.code }));
      onPromoCodeChange?.(data.code);
    },
    onError: (e: any) => {
      setPromoResult(null);
      setPromoError(e?.message ?? t("patient_sweep.booking_invalid_promo", "Invalid promo code"));
      setValues(v => ({ ...v, promoCode: undefined }));
      onPromoCodeChange?.(undefined);
    },
  });

  /* ── Wallet top-up (from payment step) ───────────────────────── */
  const { toast } = useToast();
  const [topUpOpen, setTopUpOpen] = useState(false);
  const topUpMut = useMutation({
    mutationFn: async (amountUSD: number) => {
      const returnPath = window.location.pathname + window.location.search;
      const res = await apiRequest("POST", "/api/wallet/topup", { amount: amountUSD, returnPath });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).message || t("patient_sweep.booking_topup_failed", "Failed to start top-up"));
      }
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: (data) => {
      if (data.url) window.location.href = data.url;
    },
    onError: (e: any) => {
      toast({
        title: t("patient_sweep.booking_topup_unavailable", "Top-up unavailable"),
        description: e?.message ?? t("patient_sweep.booking_try_again_later", "Please try again later."),
        variant: "destructive",
      });
    },
  });

  useEffect(() => {
    if (!open) return;
    const params = new URLSearchParams(window.location.search);
    const status = params.get("topup");
    if (status === "success") {
      toast({
        title: t("patient_sweep.booking_wallet_topped_up", "Wallet topped up!"),
        description: t("patient_sweep.booking_balance_updated", "Your balance has been updated. You can now pay with your wallet."),
      });
      const tries = [800, 2500, 5000];
      tries.forEach(ms => setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: QK.wallet() });
        queryClient.invalidateQueries({ queryKey: QK.walletTransactions() });
      }, ms));
      const clean = window.location.pathname + window.location.search.replace(/[?&]topup=[^&]*/g, "").replace(/\?$/, "");
      window.history.replaceState({}, "", clean);
    } else if (status === "cancelled") {
      toast({
        title: t("patient_sweep.booking_topup_cancelled", "Top-up cancelled"),
        description: t("patient_sweep.booking_no_charge", "No charge was made."),
        variant: "destructive",
      });
      const clean = window.location.pathname + window.location.search.replace(/[?&]topup=[^&]*/g, "").replace(/\?$/, "");
      window.history.replaceState({}, "", clean);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  /* ── Reset on open ────────────────────────────────────────────── */
  useEffect(() => {
    if (open) {
      setStep(0);
      setDir(1);
      setSelectedFor("self");
      setShowAddForm(false);
      setNewMember(BLANK_NEW_MEMBER);
      setAddError("");
      setPromoEntry("");
      setPromoResult(null);
      setPromoError("");
      setValues(v => ({
        ...v,
        reason: "",
        notes: "",
        patientAddress: "",
        consentTerms: false,
        consentData: false,
        walletAmount: 0,
        contactName: defaultContactName || v.contactName,
        contactMobile: defaultContactMobile || v.contactMobile,
        familyMemberId: null,
        intakeResponses: {},
        promoCode: undefined,
      }));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Sync visitType from parent
  useEffect(() => {
    setValues(v => ({ ...v, visitType: initialVisitType }));
  }, [initialVisitType]);

  // Cash payment is not allowed for online consultations — auto-switch away.
  useEffect(() => {
    if (values.visitType === "online" && values.payMethod === "cash") {
      const fallback: BookingCanvasValues["payMethod"] =
        walletBalance > 0 && totalDue > 0 ? "wallet" : "card";
      setValues(v => ({ ...v, payMethod: fallback }));
      onPaymentMethodChange?.(fallback);
    }
  }, [values.visitType, values.payMethod, walletBalance, totalDue, onPaymentMethodChange]);

  // Scroll drawer to top whenever step changes on mobile/desktop
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [step]);

  // Fire onHoldExpired 2.5 s after the hold expires
  const expiredFiredRef = useRef(false);
  useEffect(() => {
    if (holdExpired && !expiredFiredRef.current && onHoldExpired) {
      expiredFiredRef.current = true;
      const timer = setTimeout(onHoldExpired, 2500);
      return () => clearTimeout(timer);
    }
    if (!holdExpired) expiredFiredRef.current = false;
  }, [holdExpired, onHoldExpired]);

  const go = useCallback((next: Step) => {
    setDir(next > step ? 1 : -1);
    setStep(next);
  }, [step]);

  const canAdvance = (s: Step): boolean => {
    if (s === 0) {
      if (values.reason.trim().length < 3) return false;
      if (values.visitType === "home" && !values.patientAddress.trim()) return false;
      if (
        values.visitType === "home" &&
        coverageResult &&
        !coverageResult.isEligible &&
        coverageResult.providerRadiusKm > 0
      ) return false;
      for (const field of intakeFields) {
        if (!field.required) continue;
        const val = values.intakeResponses[field.id];
        if (field.type === "checkbox") {
          if (!val) return false;
        } else {
          if (val === undefined || val === null || String(val).trim() === "") return false;
        }
      }
      return true;
    }
    if (s === 1) return values.consentTerms && values.consentData && values.contactName.trim().length >= 2;
    return true;
  };

  const promoDiscount = Number(breakdown?.discount ?? 0) || 0;
  const discountedTotal = totalDue;
  const quoteIncludesPromo = !!values.promoCode && promoDiscount > 0;
  const _finalTotalUsd = (breakdown as any)?.finalTotalUsd as number | undefined;
  const walletInUnits = (() => {
    if (!isNativePricing) return walletBalance;
    if (_finalTotalUsd && _finalTotalUsd > 0 && totalDue > 0) {
      return walletBalance * (totalDue / _finalTotalUsd);
    }
    return convertToLocal(walletBalance);
  })();
  const walletUserAmt = values.walletAmount > 0
    ? (isNativePricing
        ? (_finalTotalUsd && _finalTotalUsd > 0 && totalDue > 0
            ? values.walletAmount * (totalDue / _finalTotalUsd)
            : convertToLocal(values.walletAmount))
        : values.walletAmount)
    : walletInUnits;
  const walletApplied = Math.min(walletInUnits, discountedTotal, walletUserAmt);
  const remainder = Math.max(0, discountedTotal - (values.payMethod === "wallet" ? walletApplied : 0));

  const attendingName =
    selectedFor !== "self"
      ? (familyMembers.find(m => m.id === selectedFor)
          ? `${familyMembers.find(m => m.id === selectedFor)!.firstName} ${familyMembers.find(m => m.id === selectedFor)!.lastName}`
          : String(t("patient_sweep.booking_family_member", "family member")))
      : null;

  /* ── Selector helper ─────────────────────────────────────────── */
  const selectSelf = () => {
    setSelectedFor("self");
    setShowAddForm(false);
    setValues(v => ({
      ...v,
      contactName: defaultContactName,
      contactMobile: defaultContactMobile,
      familyMemberId: null,
    }));
  };

  const selectMember = (m: FamilyMember) => {
    setSelectedFor(m.id);
    setShowAddForm(false);
    setValues(v => ({
      ...v,
      contactName: `${m.firstName} ${m.lastName}`.trim(),
      contactMobile: m.phone ?? "",
      familyMemberId: m.id,
    }));
  };

  const handleAddMemberSubmit = () => {
    setAddError("");
    if (!newMember.firstName.trim() || !newMember.lastName.trim() || !newMember.relationship) {
      setAddError(t("patient_sweep.booking_member_required", "First name, last name, and relationship are required."));
      return;
    }
    addMemberMut.mutate(newMember);
  };

  /* ── Booking Summary Card (reused in Details and Payment steps) ── */
  const renderSummaryCard = (compact = false) => (
    <div
      className={cn(
        "rounded-xl bg-muted/50 border border-border/60 space-y-2.5",
        compact ? "p-3.5" : "p-4",
      )}
      data-testid={compact ? "booking-summary-payment" : "booking-summary-details"}
    >
      <div className="flex items-center gap-2">
        <Stethoscope className="h-4 w-4 text-primary shrink-0" />
        <h3 className="text-sm font-semibold">
          {t("patient_sweep.booking_summary", "Booking summary")}
        </h3>
      </div>
      <div className="grid grid-cols-[minmax(88px,auto)_1fr] gap-x-3 gap-y-1.5 text-xs">
        <span className="text-muted-foreground">{t("patient_sweep.booking_provider", "Provider")}</span>
        <span className="text-foreground font-medium text-end break-words min-w-0">{provider?.displayName}</span>

        {serviceName && (
          <>
            <span className="text-muted-foreground">{t("booking.wizard.sidebar_service", "Service")}</span>
            <span className="text-foreground font-medium text-end break-words min-w-0">{serviceName}</span>
          </>
        )}

        {slot && (
          <>
            <span className="text-muted-foreground">{t("patient_sweep.booking_date", "Date")}</span>
            <span className="text-foreground font-medium text-end tabular-nums">
              {formatDate(`${slot.date}T12:00:00`, { weekday: "short", month: "short", day: "numeric" })}
            </span>
            <span className="text-muted-foreground">{t("patient_sweep.booking_time", "Time")}</span>
            <span className="text-foreground font-medium text-end tabular-nums">
              {slot.startTime} – {slot.endTime}
            </span>
          </>
        )}

        {sessionsCount > 1 && (
          <>
            <span className="text-muted-foreground">{t("booking.wizard.sidebar_sessions", "Sessions")}</span>
            <span className="text-foreground font-medium text-end tabular-nums">
              {sessionsCount} {t("booking.wizard.session_plural", "sessions")}
            </span>
            {additionalSlots.map((extra, idx) => (
              <span key={`${extra.date}-${extra.startTime}-${idx}`} className="col-span-2 flex items-center justify-between gap-2 text-[11px] text-muted-foreground ps-2 border-s-2 border-primary/30">
                <span>{t("booking.wizard.session_label", "Session {{n}}", { n: idx + 2 })}</span>
                <span className="tabular-nums text-foreground font-medium">
                  {formatDate(`${extra.date}T12:00:00`, { weekday: "short", month: "short", day: "numeric" })} · {extra.startTime}
                </span>
              </span>
            ))}
          </>
        )}

        <span className="text-muted-foreground">{t("patient_sweep.booking_visit_type", "Visit type")}</span>
        <span className="text-foreground font-medium text-end">{localizeBookingEnum(values.visitType, t)}</span>

        {values.visitType === "home" && values.patientAddress.trim() && (
          <>
            <span className="text-muted-foreground">{t("patient_sweep.booking_home_address", "Home address")}</span>
            <span className="text-foreground font-medium text-end break-words min-w-0">{values.patientAddress}</span>
          </>
        )}

        {values.reason.trim() && (
          <>
            <span className="text-muted-foreground">{t("patient_sweep.booking_reason", "Reason")}</span>
            <span className="text-foreground font-medium text-end break-words min-w-0 line-clamp-2">{values.reason}</span>
          </>
        )}

        {attendingName && (
          <>
            <span className="text-muted-foreground">{t("booking.wizard.who_for_short", "For")}</span>
            <span className="text-foreground font-medium text-end break-words min-w-0">{attendingName}</span>
          </>
        )}
      </div>
    </div>
  );

  /* ── Context bar ───────────────────────────────────────────────── */
  const renderContextBar = () => (
    <div className="rounded-xl border border-border/60 bg-muted/40 p-3 mb-4 space-y-2">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="h-9 w-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0 overflow-hidden">
          {provider?.avatarUrl ? (
            <img src={provider.avatarUrl} alt={provider.displayName} className="h-full w-full object-cover" />
          ) : (
            <User className="h-4 w-4 text-primary" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold truncate">{provider?.displayName ?? "—"}</p>
          {(serviceName || provider?.specialization) && (
            <p className="text-xs text-muted-foreground truncate">
              {[serviceName, provider?.specialization ? localize(provider.specialization) : null].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
      </div>

      {slot && (
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="flex items-center gap-1 tabular-nums">
            <Calendar className="h-3 w-3 shrink-0" />
            {formatDate(`${slot.date}T12:00:00`, { weekday: "short", month: "short", day: "numeric" })}
          </span>
          <span className="flex items-center gap-1 tabular-nums">
            <Clock className="h-3 w-3 shrink-0" />
            {slot.startTime} – {slot.endTime}
          </span>
          <span className="flex items-center gap-1">
            <MapPin className="h-3 w-3 shrink-0" />
            <span>{localizeBookingEnum(values.visitType, t)}</span>
          </span>
          {sessionsCount > 1 && (
            <span className="flex items-center gap-1 font-medium text-primary tabular-nums">
              · {sessionsCount} {t("booking.wizard.session_plural", "sessions")}
            </span>
          )}
        </div>
      )}

      {holdExpiresAt && (
        <div
          className={cn(
            "flex items-center gap-1.5 text-xs font-medium rounded-md px-2 py-1 w-fit tabular-nums",
            holdExpired
              ? "bg-red-100 dark:bg-red-950 text-red-600 dark:text-red-400"
              : holdCritical
              ? "bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400"
              : "bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400",
          )}
        >
          {holdExpired ? (
            <AlertCircle className="h-3 w-3 shrink-0" />
          ) : (
            <Timer className="h-3 w-3 shrink-0 animate-pulse" />
          )}
          {holdExpired
            ? t("patient_sweep.booking_hold_expired", "Hold expired — please reselect a slot")
            : t("patient_sweep.booking_slot_reserved", "Slot reserved · {{time}} remaining", {
                time: formatCountdown(secsLeft),
              })}
        </div>
      )}
    </div>
  );

  /* ── Step progress ─────────────────────────────────────────────── */
  const renderStepProgress = () => (
    <div className="flex items-center gap-1.5 sm:gap-2 mb-5">
      {([
        t("patient_sweep.booking_step_intent", "Intent"),
        t("patient_sweep.booking_step_details", "Details"),
        t("patient_sweep.booking_step_payment", "Payment"),
      ] as const).map((label, i) => (
        <div key={label} className={cn("flex items-center gap-1.5 sm:gap-2", i < 2 ? "flex-1" : "shrink-0")}>
          <button
            type="button"
            onClick={() => i < step && go(i as Step)}
            disabled={i >= step}
            className={cn(
              "flex items-center gap-1.5 text-xs font-medium transition-colors min-h-[32px] shrink-0",
              i === step
                ? "text-primary"
                : i < step
                ? "text-emerald-600 dark:text-emerald-400 cursor-pointer"
                : "text-muted-foreground cursor-default",
            )}
          >
            <span
              className={cn(
                "h-5 w-5 rounded-full text-[10px] flex items-center justify-center font-bold shrink-0",
                i === step
                  ? "bg-primary text-primary-foreground"
                  : i < step
                  ? "bg-emerald-600 text-white"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {i < step ? <CheckCircle2 className="h-3 w-3" /> : i + 1}
            </span>
            <span className={cn(i === step ? "inline" : "hidden sm:inline")}>{label}</span>
          </button>
          {i < 2 && (
            <div
              className={cn(
                "flex-1 h-px min-w-[12px]",
                i < step ? "bg-emerald-400" : "bg-border",
              )}
            />
          )}
        </div>
      ))}
    </div>
  );

  /* ── Step 0: Intent (with optional dynamic intake fields) ───────── */
  const renderStep0 = () => (
    <div className="space-y-4">
      <div>
        <Label className="text-sm font-medium mb-1.5 block">
          {t("patient_sweep.booking_reason_label", "Reason for visit")} <span className="text-destructive">*</span>
        </Label>
        <Textarea
          placeholder={t("patient_sweep.booking_reason_placeholder", "Briefly describe what you'd like to be seen for…")}
          value={values.reason}
          onChange={e => setValues(v => ({ ...v, reason: e.target.value }))}
          rows={4}
          className="resize-none text-base sm:text-sm"
          data-testid="input-booking-reason"
        />
        <p className="text-xs text-muted-foreground mt-1">
          {t("patient_sweep.booking_char_min", "{{count}}/3 characters minimum", {
            count: values.reason.trim().length,
          })}
        </p>
      </div>

      {/* ── C21.0 Dynamic Intake Fields ──────────────────────────── */}
      {intakeFields.length > 0 && (
        <div className="space-y-3 rounded-lg border border-border/60 bg-muted/30 p-3">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            {t("patient_sweep.booking_intake_questions", "Service intake questions")}
          </p>
          {intakeFields.map(field => {
            const fieldVal = values.intakeResponses[field.id];
            const setFieldVal = (val: unknown) =>
              setValues(v => ({ ...v, intakeResponses: { ...v.intakeResponses, [field.id]: val } }));
            return (
              <div key={field.id}>
                <Label className="text-sm font-medium mb-1 block">
                  {field.label}
                  {field.required && <span className="text-destructive ml-0.5">*</span>}
                </Label>
                {field.type === "textarea" && (
                  <Textarea
                    placeholder={field.placeholder ?? ""}
                    value={String(fieldVal ?? "")}
                    onChange={e => setFieldVal(e.target.value)}
                    rows={3}
                    className="resize-none text-base sm:text-sm"
                    data-testid={`intake-${field.id}`}
                  />
                )}
                {(field.type === "text" || field.type === "number") && (
                  <Input
                    type={field.type}
                    placeholder={field.placeholder ?? ""}
                    value={String(fieldVal ?? "")}
                    onChange={e => setFieldVal(field.type === "number" ? Number(e.target.value) : e.target.value)}
                    className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px]"
                    data-testid={`intake-${field.id}`}
                  />
                )}
                {field.type === "select" && field.options && (
                  <div className="grid gap-1.5">
                    {field.options.map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setFieldVal(opt)}
                        className={cn(
                          "min-h-[44px] rounded-md border px-3 py-2 text-sm text-start transition-all",
                          fieldVal === opt
                            ? "border-primary bg-primary/10 text-primary font-medium"
                            : "border-border text-muted-foreground hover:border-primary/40",
                        )}
                        data-testid={`intake-${field.id}-${opt}`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                )}
                {field.type === "checkbox" && (
                  <div className="flex items-center gap-2.5 py-1">
                    <Checkbox
                      id={`intake-${field.id}`}
                      checked={!!fieldVal}
                      onCheckedChange={checked => setFieldVal(!!checked)}
                      data-testid={`intake-${field.id}`}
                    />
                    <label htmlFor={`intake-${field.id}`} className="text-sm text-muted-foreground">
                      {field.placeholder ?? t("patient_sweep.booking_yes", "Yes")}
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div>
        <Label className="text-sm font-medium mb-1.5 block">
          {t("patient_sweep.booking_visit_type", "Visit type")}
        </Label>
        <div className="grid grid-cols-3 gap-2">
          {(["clinic", "home", "online"] as const).filter(vt => {
            if (supportedVisitTypes && supportedVisitTypes.length > 0) {
              return supportedVisitTypes.includes(vt);
            }
            if (!serviceLocationMode) return true;
            const m = serviceLocationMode;
            if (vt === "clinic") return m === "both" || m === "all" || m.includes("clinic");
            if (vt === "home")   return m === "both" || m === "all" || m.includes("home");
            if (vt === "online") return m === "all"  || m.includes("online");
            return true;
          }).map(vt => (
            <button
              key={vt}
              type="button"
              onClick={() => { setValues(v => ({ ...v, visitType: vt })); onVisitTypeChange?.(vt); }}
              className={cn(
                "min-h-[44px] rounded-lg border py-2 px-2 text-xs font-medium transition-all",
                values.visitType === vt
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border text-muted-foreground hover:border-primary/50",
              )}
              data-testid={`btn-visit-type-${vt}`}
            >
              {localizeBookingEnum(vt, t)}
            </button>
          ))}
        </div>
      </div>

      <div>
        <Label className="text-sm font-medium mb-1.5 block">
          {t("patient_sweep.booking_additional_notes", "Additional notes")}
        </Label>
        <Textarea
          placeholder={t("patient_sweep.booking_notes_placeholder", "Anything else the provider should know (optional)…")}
          value={values.notes}
          onChange={e => setValues(v => ({ ...v, notes: e.target.value }))}
          rows={3}
          className="resize-none text-base sm:text-sm"
          data-testid="input-booking-notes"
        />
      </div>

      {values.visitType === "home" && (
        <div className="space-y-3">
          <Label className="text-sm font-medium mb-1.5 block">
            {t("patient_sweep.booking_home_address", "Home address")} <span className="text-destructive">*</span>
          </Label>
          <SavedAddressesPicker
            selectedId={selectedSavedAddressId}
            onSelect={(addr: SavedAddress | null) => {
              setSelectedSavedAddressId(addr?.id ?? null);
              if (addr) {
                const display = addr.formattedAddress ||
                  [addr.addressLine1, addr.city, addr.state, addr.postalCode].filter(Boolean).join(", ");
                setValues(v => ({
                  ...v,
                  patientAddress: display,
                  patientLatitude: addr.latitude ?? undefined,
                  patientLongitude: addr.longitude ?? undefined,
                }));
                onLocationChange?.({ latitude: addr.latitude ?? undefined, longitude: addr.longitude ?? undefined });
              } else {
                setValues(v => ({ ...v, patientAddress: "", patientLatitude: undefined, patientLongitude: undefined }));
                onLocationChange?.({});
              }
            }}
            className="mb-1"
          />
          <PlacesAutocomplete
            value={selectedSavedAddressId ? "" : values.patientAddress}
            onChange={(text, structured?: StructuredAddress) => {
              setSelectedSavedAddressId(null);
              setValues(v => ({
                ...v,
                patientAddress: text,
                patientLatitude: structured?.latitude,
                patientLongitude: structured?.longitude,
              }));
              onLocationChange?.({ latitude: structured?.latitude, longitude: structured?.longitude });
            }}
            placeholder={selectedSavedAddressId
              ? t("patient_sweep.booking_different_address", "Or type a different address…")
              : t("patient_sweep.booking_full_home_address", "Full address for home visit")}
            data-testid="input-patient-address"
          />
          <p className="text-xs text-muted-foreground">
            {t("patient_sweep.booking_address_shared", "We'll share this with your provider once the booking is confirmed.")}
          </p>

          {(values.patientLatitude && values.patientLongitude) ? (
            <div>
              {coverageChecking && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground py-1">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t("patient_sweep.booking_checking_coverage", "Checking coverage…")}
                </div>
              )}
              {!coverageChecking && coverageResult && coverageResult.isEligible && (
                <div
                  className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/20 dark:border-emerald-800 p-3"
                  data-testid="banner-coverage-eligible"
                >
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-emerald-700 dark:text-emerald-400">
                    <p className="font-medium">
                      {t("patient_sweep.booking_coverage_ok", "Provider covers your location")}
                    </p>
                    {coverageResult.distanceKm > 0 && coverageResult.providerRadiusKm > 0 && (
                      <p className="text-emerald-600/80 dark:text-emerald-500">
                        {t("patient_sweep.booking_within_area", "{{distance}} km away · within {{radius}} km service area", {
                          distance: coverageResult.distanceKm.toFixed(1),
                          radius: coverageResult.providerRadiusKm,
                        })}
                      </p>
                    )}
                    {coverageResult.providerRadiusKm === 0 && coverageResult.distanceKm > 0 && (
                      <p className="text-emerald-600/80 dark:text-emerald-500">
                        {t("patient_sweep.booking_no_distance_limit", "{{distance}} km away · no distance restriction", {
                          distance: coverageResult.distanceKm.toFixed(1),
                        })}
                      </p>
                    )}
                  </div>
                </div>
              )}
              {!coverageChecking && coverageResult && !coverageResult.isEligible && coverageResult.providerRadiusKm > 0 && (
                <div
                  className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
                  data-testid="banner-coverage-ineligible"
                >
                  <AlertCircle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                  <div className="text-xs text-destructive">
                    <p className="font-medium">{t("patient_sweep.booking_outside_area", "Outside provider's service area")}</p>
                    <p className="text-destructive/80">
                      {t("patient_sweep.booking_outside_area_desc", "You are {{distance}} km away — this provider covers up to {{radius}} km. Please enter a closer address or choose a different provider.", {
                        distance: coverageResult.distanceKm.toFixed(1),
                        radius: coverageResult.providerRadiusKm,
                      })}
                    </p>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );

  /* ── Step 1: Patient selector + Demographics & Consent ────────── */
  const renderStep1 = () => (
    <div className="space-y-5">
      {renderSummaryCard(false)}

      {/* ── Who is this appointment for? ─────────────────────────── */}
      <div className="space-y-2">
        <h3 className="text-sm font-semibold flex items-center gap-2">
          <Users className="h-4 w-4 text-primary" />
          {t("patient_sweep.booking_for", "Who is this appointment for?")}
        </h3>

        {familyLoading ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground py-2">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t("patient_sweep.booking_loading_profiles", "Loading profiles…")}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={selectSelf}
              data-testid="btn-patient-self"
              className={cn(
                "rounded-xl border p-3 flex flex-col items-start gap-1 text-start transition-all min-h-[90px]",
                selectedFor === "self"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border hover:border-primary/40",
              )}
            >
              <div className={cn(
                "h-8 w-8 rounded-full flex items-center justify-center shrink-0",
                selectedFor === "self" ? "bg-primary text-primary-foreground" : "bg-muted",
              )}>
                <User className="h-4 w-4" />
              </div>
              <p className="text-xs font-semibold mt-0.5">{t("patient_sweep.booking_myself", "Myself")}</p>
              {defaultContactName && (
                <p className="text-[11px] text-muted-foreground truncate w-full">{defaultContactName}</p>
              )}
              {selectedFor === "self" && (
                <CheckCircle2 className="h-3.5 w-3.5 text-primary self-end mt-auto" />
              )}
            </button>

            {familyMembers.map(m => (
              <button
                key={m.id}
                type="button"
                onClick={() => selectMember(m)}
                data-testid={`btn-patient-member-${m.id}`}
                className={cn(
                  "rounded-xl border p-3 flex flex-col items-start gap-1 text-start transition-all min-h-[90px]",
                  selectedFor === m.id
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border hover:border-primary/40",
                )}
              >
                <div className={cn(
                  "h-8 w-8 rounded-full flex items-center justify-center shrink-0",
                  selectedFor === m.id ? "bg-primary text-primary-foreground" : "bg-muted",
                )}>
                  <User className="h-4 w-4" />
                </div>
                <p className="text-xs font-semibold mt-0.5 truncate w-full">
                  {m.firstName} {m.lastName}
                </p>
                <p className="text-[11px] text-muted-foreground">{localizeBookingEnum(m.relationship, t)}</p>
                {selectedFor === m.id && (
                  <CheckCircle2 className="h-3.5 w-3.5 text-primary self-end mt-auto" />
                )}
              </button>
            ))}

            <button
              type="button"
              onClick={() => { setShowAddForm(f => !f); setAddError(""); }}
              data-testid="btn-add-family-member"
              className={cn(
                "rounded-xl border border-dashed p-3 flex flex-col items-center justify-center gap-1.5 text-center transition-all min-h-[90px]",
                showAddForm
                  ? "border-primary bg-primary/5"
                  : "border-border hover:border-primary/40 text-muted-foreground",
              )}
            >
              <UserPlus className="h-5 w-5" />
              <p className="text-xs font-medium leading-tight">
                {showAddForm
                  ? t("patient_sweep.booking_cancel", "Cancel")
                  : t("patient_sweep.booking_add_family", "+ Add new family member")}
              </p>
            </button>
          </div>
        )}

        <AnimatePresence>
          {showAddForm && (
            <motion.div
              key="add-form"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: "auto" }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2 }}
              className="overflow-hidden"
            >
              <div className="rounded-xl border border-primary/30 bg-primary/5 p-4 space-y-3 mt-2">
                <p className="text-xs font-semibold text-primary">
                  {t("patient_sweep.booking_new_family", "New family member")}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">
                      {t("patient_sweep.booking_first_name", "First name")} <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      placeholder={t("patient_sweep.booking_first_name", "First name")}
                      value={newMember.firstName}
                      onChange={e => setNewMember(m => ({ ...m, firstName: e.target.value }))}
                      className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px]"
                      data-testid="input-new-member-firstname"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">
                      {t("patient_sweep.booking_last_name", "Last name")} <span className="text-destructive">*</span>
                    </Label>
                    <Input
                      placeholder={t("patient_sweep.booking_last_name", "Last name")}
                      value={newMember.lastName}
                      onChange={e => setNewMember(m => ({ ...m, lastName: e.target.value }))}
                      className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px]"
                      data-testid="input-new-member-lastname"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">
                      {t("patient_sweep.booking_date_of_birth", "Date of birth")}
                    </Label>
                    <Input
                      type="date"
                      value={newMember.dateOfBirth}
                      onChange={e => setNewMember(m => ({ ...m, dateOfBirth: e.target.value }))}
                      className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px]"
                      data-testid="input-new-member-dob"
                    />
                  </div>
                  <div>
                    <Label className="text-xs text-muted-foreground mb-1 block">
                      {t("patient_sweep.booking_gender", "Gender")}
                    </Label>
                    <select
                      value={newMember.gender}
                      onChange={e => setNewMember(m => ({ ...m, gender: e.target.value }))}
                      data-testid="select-new-member-gender"
                      className="w-full min-h-[44px] sm:min-h-[40px] rounded-md border border-input bg-background px-3 text-base sm:text-xs ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
                    >
                      <option value="">{t("patient_sweep.booking_select", "Select…")}</option>
                      <option value="male">{t("patient_sweep.booking_male", "Male")}</option>
                      <option value="female">{t("patient_sweep.booking_female", "Female")}</option>
                      <option value="other">{t("patient_sweep.booking_other", "Other")}</option>
                    </select>
                  </div>
                </div>

                <div>
                  <Label className="text-xs text-muted-foreground mb-1 block">
                    {t("patient_sweep.booking_relationship", "Relationship")} <span className="text-destructive">*</span>
                  </Label>
                  <select
                    value={newMember.relationship}
                    onChange={e => setNewMember(m => ({ ...m, relationship: e.target.value }))}
                    data-testid="select-new-member-relationship"
                    className="w-full min-h-[44px] sm:min-h-[40px] rounded-md border border-input bg-background px-3 text-base sm:text-xs ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring"
                  >
                    <option value="spouse">{t("patient_sweep.booking_spouse", "Spouse")}</option>
                    <option value="child">{t("patient_sweep.booking_child", "Child")}</option>
                    <option value="parent">{t("patient_sweep.booking_parent", "Parent")}</option>
                    <option value="dependent">{t("patient_sweep.booking_dependent", "Dependent")}</option>
                  </select>
                </div>

                {addError && (
                  <p className="text-xs text-destructive">{addError}</p>
                )}

                <Button
                  type="button"
                  size="sm"
                  onClick={handleAddMemberSubmit}
                  disabled={addMemberMut.isPending}
                  className="w-full min-h-[44px]"
                  data-testid="btn-save-new-member"
                >
                  {addMemberMut.isPending ? (
                    <><Loader2 className="h-3.5 w-3.5 animate-spin mr-2" />{t("common.saving", "Saving…")}</>
                  ) : (
                    <><CheckCircle2 className="h-3.5 w-3.5 mr-2" />{t("patient_sweep.booking_save_select", "Save & select")}</>
                  )}
                </Button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Contact information */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">
          {t("patient_sweep.booking_contact_information", "Contact information")}
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <Label className="text-xs text-muted-foreground mb-1 block">
              {t("patient_sweep.booking_full_name", "Full name")} <span className="text-destructive">*</span>
            </Label>
            <Input
              placeholder={t("patient_sweep.booking_your_full_name", "Your full name")}
              value={values.contactName}
              onChange={e => setValues(v => ({ ...v, contactName: e.target.value }))}
              className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px]"
              data-testid="input-contact-name"
            />
          </div>
          <div>
            <Label className="text-xs text-muted-foreground mb-1 block">
              {t("patient_sweep.booking_mobile_number", "Mobile number")}
            </Label>
            <Input
              type="tel"
              placeholder="+1 555 000 0000"
              value={values.contactMobile}
              onChange={e => setValues(v => ({ ...v, contactMobile: e.target.value }))}
              className="text-base sm:text-sm min-h-[44px] sm:min-h-[40px] tabular-nums"
              data-testid="input-contact-mobile"
            />
          </div>
        </div>
        {attendingName && (
          <p className="text-xs text-primary/80 flex items-center gap-1">
            <CheckCircle2 className="h-3 w-3 shrink-0" />
            {t("patient_sweep.booking_on_behalf", "Booking on behalf of")}{" "}
            <span className="font-semibold">{attendingName}</span>
          </p>
        )}
      </div>

      {/* Consent */}
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">
          {t("patient_sweep.booking_consent_agreements", "Consent & agreements")}
        </h3>

        <label className="flex items-start gap-3 cursor-pointer group py-1" data-testid="check-consent-terms">
          <Checkbox
            checked={values.consentTerms}
            onCheckedChange={v => setValues(s => ({ ...s, consentTerms: !!v }))}
            className="mt-0.5 shrink-0"
          />
          <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors leading-snug">
            {t("patient_sweep.booking_agree_to", "I agree to the")}{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
              {t("patient_sweep.booking_terms", "Terms of Service")}
            </a>{" "}
            {t("patient_sweep.booking_cancellation_policy", "and cancellation policy for this appointment.")}
          </span>
        </label>

        <label className="flex items-start gap-3 cursor-pointer group py-1" data-testid="check-consent-data">
          <Checkbox
            checked={values.consentData}
            onCheckedChange={v => setValues(s => ({ ...s, consentData: !!v }))}
            className="mt-0.5 shrink-0"
          />
          <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors leading-snug">
            {t("patient_sweep.booking_health_consent", "I consent to my health information being shared with this provider for the purpose of this appointment, in accordance with our")}{" "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
              {t("patient_sweep.booking_privacy", "Privacy Policy")}
            </a>.
          </span>
        </label>
      </div>
    </div>
  );

  /* ── Step 2: Payment ────────────────────────────────────────────── */
  const renderStep2 = () => {
    const fmt = (n: number) =>
      isNativePricing
        ? formatConverted(n, nativeCurrency)
        : (formatPrice ? formatPrice(n) : formatConverted(n, nativeCurrency || currency));
    const quoteLines = Array.isArray(breakdown?.lines)
      ? breakdown.lines.filter(line => line?.label?.trim())
      : [];

    return (
      <div className="space-y-4">
        {/* Full booking summary right on the payment/confirm step (essential on mobile) */}
        {renderSummaryCard(true)}

        {quoteErrorMessage && (
          <div className="rounded-xl border border-destructive/40 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive flex items-start gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{quoteErrorMessage}</span>
          </div>
        )}

        <div className="rounded-xl bg-muted/50 border border-border/60 p-4 space-y-2.5">
          {/* Active membership badge */}
          {activePkgs && activePkgs.length > 0 && (
            <div className="rounded-lg border border-violet-200 dark:border-violet-800 bg-violet-50 dark:bg-violet-950/30 px-3 py-2 space-y-1">
              <div className="flex items-center gap-1.5 text-xs flex-wrap">
                <Crown className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                <span className="font-medium text-violet-700 dark:text-violet-300">{activePkgs[0].packageName}</span>
                <span className="text-violet-500 dark:text-violet-400">
                  {t("patient_sweep.booking_active_membership", "— active membership")}
                </span>
              </div>
              {activePkgs[0].benefits && activePkgs[0].benefits.length > 0 && (
                <ul className="pl-5 space-y-0.5">
                  {activePkgs[0].benefits.map((b) => {
                    const val = Number(b.value);
                    const label =
                      b.key === "service_discount_percent"
                        ? t("patient_sweep.booking_service_discount", "{{value}}% service discount", { value: val }) :
                      b.key === "platform_fee_discount"
                        ? `${val}% ${t("patient_sweep.booking_fee_discount", "platform fee discount")}` :
                      b.key === "wallet_bonus"             ? t("patient_sweep.booking_wallet_bonus", "{{value}} wallet bonus", { value: fmt(val) }) :
                      b.key === "reduced_commission"       ? t("patient_sweep.booking_reduced_commission", "{{value}}% reduced commission", { value: val }) :
                      b.key === "free_cancellations"       ? t("common.free_cancellations", "Free cancellations") :
                      b.key === "priority_support"         ? t("common.priority_support", "Priority support") :
                      b.key === "featured_provider"        ? t("common.featured_listing", "Featured listing") :
                      `${b.key}: ${b.value}`;
                    return (
                      <li key={b.key} className="text-[11px] text-violet-600 dark:text-violet-400 list-disc">
                        {label}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}

          {/* Price breakdown — render the exact Revenue Engine line snapshot. */}
          <div className="space-y-1.5">
            {quoteLines.length > 0 ? quoteLines.map((line, index) => {
              const amount = Number(line.amount) || 0;
              const isDiscount = amount < 0;
              const isZero = amount === 0;
              return (
                <div
                  key={`${line.label}-${index}`}
                  className={cn(
                    "flex items-center justify-between gap-3 text-xs",
                    isDiscount
                      ? "text-emerald-600 dark:text-emerald-400"
                      : "text-muted-foreground",
                  )}
                >
                  <span className="min-w-0 truncate">{localizeBookingLine(line.label, t)}</span>
                  <span className={cn(
                    "tabular-nums shrink-0",
                    isDiscount && "font-medium",
                    isZero && "italic",
                  )}>
                    {isZero
                      ? t("patient_sweep.booking_included", "Included")
                      : `${isDiscount ? "−" : ""}${fmt(Math.abs(amount))}`}
                  </span>
                </div>
              );
            }) : (
              <>
                <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                  <span>{t("patient_sweep.booking_base_price", "Base price")}</span>
                  <span className="tabular-nums">{fmt(breakdown?.base ?? totalDue)}</span>
                </div>
                {(breakdown?.platformFee ?? 0) > 0 && (
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>{t("patient_sweep.booking_platform_fee", "Platform fee")}</span>
                    <span className="tabular-nums">{fmt(breakdown!.platformFee!)}</span>
                  </div>
                )}
                {(breakdown?.serviceTaxAmount ?? 0) > 0 && (
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>{t("patient_sweep.booking_service_tax", "Service tax ({{rate}}%)", {
                      rate: Number(breakdown?.serviceTaxRate ?? 0),
                    })}</span>
                    <span className="tabular-nums">{fmt(breakdown!.serviceTaxAmount!)}</span>
                  </div>
                )}
                {(breakdown?.platformTaxAmount ?? 0) > 0 && (
                  <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                    <span>{t("patient_sweep.booking_platform_tax", "Platform tax ({{rate}}%)", {
                      rate: Number(breakdown?.platformTaxRate ?? 0),
                    })}</span>
                    <span className="tabular-nums">{fmt(breakdown!.platformTaxAmount!)}</span>
                  </div>
                )}
                {(breakdown?.tax ?? 0) > 0 &&
                  (breakdown?.serviceTaxAmount ?? 0) === 0 &&
                  (breakdown?.platformTaxAmount ?? 0) === 0 && (
                    <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
                      <span>{t("patient_sweep.booking_total_tax", "Total tax")}</span>
                      <span className="tabular-nums">{fmt(breakdown!.tax!)}</span>
                    </div>
                  )}
              </>
            )}
            {quoteLines.length > 0 && (
              <div className="border-t border-border/60 pt-1.5" />
            )}
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-semibold">
                {t("patient_sweep.booking_total_due", "Total due")}
              </span>
              <span className="text-lg font-bold text-primary tabular-nums">
                {fmt(totalDue)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground pt-0.5">
            <span className="min-w-0 truncate tabular-nums">
              {t("patient_sweep.booking_wallet_balance", "Wallet balance")}:{" "}
              {formatPrice ? formatPrice(walletBalance) : formatInCurrency(walletBalance, "USD")}
            </span>
            <button
              type="button"
              onClick={() => setTopUpOpen(true)}
              className="flex items-center gap-1 text-primary hover:underline font-medium shrink-0 py-1"
              data-testid="button-topup-wallet"
            >
              <PlusCircle className="h-3.5 w-3.5" />
              {t("patient_sweep.booking_top_up", "Top up")}
            </button>
          </div>

          {walletInUnits < discountedTotal && discountedTotal > 0 && (
            <div className="rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/30 px-3 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="text-xs text-amber-800 dark:text-amber-300">
                <p className="font-medium">
                  {t("patient_sweep.booking_not_enough_balance", "Not enough balance to cover this booking")}
                </p>
                <p className="mt-0.5 text-amber-700 dark:text-amber-400">
                  {t("patient_sweep.booking_need_more", "You need {{amount}} more to pay fully with wallet.", {
                    amount: fmt(discountedTotal - walletInUnits),
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTopUpOpen(true)}
                className="shrink-0 min-h-[38px] rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold px-3 py-1.5 transition-colors flex items-center justify-center gap-1"
                data-testid="button-topup-wallet-nudge"
              >
                <PlusCircle className="h-3.5 w-3.5" />
                {t("patient_sweep.booking_top_up", "Top up")}
              </button>
            </div>
          )}
        </div>

        {/* Promo code input */}
        <div className="space-y-1.5">
          <p className="text-sm font-medium">
            {t("patient_sweep.booking_promo_code", "Promo code")}
          </p>
          {promoResult ? (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2.5">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-sm font-medium text-emerald-700 dark:text-emerald-300 flex-1 min-w-0 truncate">
                {quoteIncludesPromo
                  ? t("patient_sweep.booking_code_saving", "Code {{code}} — saving {{amount}}", {
                      code: promoResult.code,
                      amount: fmt(promoDiscount),
                    })
                  : t("patient_sweep.booking_recalculating", "recalculating…")}
              </span>
              <button
                type="button"
                onClick={() => {
                  setPromoResult(null);
                  setPromoEntry("");
                  setPromoError("");
                  setValues(v => ({ ...v, promoCode: undefined }));
                  onPromoCodeChange?.(undefined);
                }}
                className="p-1 text-emerald-600 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-200 shrink-0"
                data-testid="button-remove-promo"
                aria-label={t("patient_sweep.booking_remove_promo", "Remove promo code")}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Input
                placeholder={t("patient_sweep.booking_enter_promo", "Enter promo code")}
                value={promoEntry}
                onChange={e => { setPromoEntry(e.target.value.toUpperCase()); setPromoError(""); }}
                className="font-mono uppercase tracking-widest text-base sm:text-sm min-h-[44px] sm:min-h-[40px] min-w-0"
                data-testid="input-promo-code"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 min-h-[44px] sm:min-h-[40px] px-4"
                disabled={promoEntry.trim().length < 2 || validatePromoMut.isPending}
                onClick={() => validatePromoMut.mutate(promoEntry.trim())}
                data-testid="button-apply-promo"
              >
                {validatePromoMut.isPending
                  ? <Loader2 className="h-4 w-4 animate-spin" />
                  : t("patient_sweep.booking_apply", "Apply")}
              </Button>
            </div>
          )}
          {promoError && (
            <p className="text-xs text-destructive flex items-center gap-1 mt-1" data-testid="text-promo-error">
              <AlertCircle className="h-3 w-3 shrink-0" />
              {promoError}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            {t("patient_sweep.booking_payment_method", "Payment method")}
          </h3>

          {registryProviders.map(rp => {
            const isWallet = rp.key === "wallet";
            const isCash = rp.key === "cash";
            const isBankTransfer = rp.key === "bank_transfer";
            const isCard = rp.key === "stripe";

            if (isWallet && !(walletBalance > 0 && discountedTotal > 0)) return null;

            const payKey = isWallet ? "wallet" : isCash ? "cash" : isBankTransfer ? "bank_transfer" : "card";
            const isCashDisabled = isCash && values.visitType === "online";
            const isSelected = values.payMethod === payKey && !isCashDisabled;

            const Icon = isWallet ? Wallet : isCard ? CreditCard : isBankTransfer ? Landmark : isCash ? Tag : AlertCircle;
            const title = isWallet
              ? t("patient_sweep.booking_pay_wallet", "Pay with Wallet")
              : isCash
              ? t("patient_sweep.booking_pay_cash", "Pay Cash")
              : isBankTransfer
              ? t("patient_sweep.booking_net_banking", "Net Banking")
              : isCard
              ? t("patient_sweep.booking_pay_card", "Pay by Card")
              : rp.label;
            const subtitle = isWallet
              ? walletInUnits >= discountedTotal
                ? t("patient_sweep.booking_wallet_use", "Use {{amount}} from your balance — instant confirmation", {
                    amount: fmt(discountedTotal),
                  })
                : t("patient_sweep.booking_wallet_apply", "Apply {{amount}} wallet credit — remainder via card", {
                    amount: fmt(walletInUnits),
                  })
              : isCard
              ? t("patient_sweep.booking_secure_checkout", "Secure checkout")
              : isCash
              ? isCashDisabled
                ? t("patient_sweep.booking_cash_online_disabled", "Not available for online consultations")
                : t("patient_sweep.booking_cash_subtitle", "Pay at appointment — provider confirms receipt")
              : isBankTransfer
              ? t("patient_sweep.booking_net_banking_subtitle", "Pay online via Net Banking — collected securely by the platform")
              : rp.description;

            return (
              <button
                key={rp.key}
                type="button"
                disabled={isCashDisabled}
                aria-disabled={isCashDisabled}
                onClick={() => {
                  if (isCashDisabled) return;
                  setValues(v => ({ ...v, payMethod: payKey }));
                  onPaymentMethodChange?.(payKey);
                }}
                className={cn(
                  "w-full min-h-[60px] rounded-xl border p-3.5 sm:p-4 flex items-center gap-3 text-start transition-all",
                  isCashDisabled
                    ? "border-border bg-muted/40 text-muted-foreground opacity-60 cursor-not-allowed"
                    : isSelected
                    ? "border-primary bg-primary/5 ring-1 ring-primary"
                    : "border-border hover:border-primary/50",
                )}
                data-testid={`btn-pay-${rp.key}`}
              >
                <div className={cn(
                  "h-9 w-9 rounded-lg flex items-center justify-center shrink-0",
                  isSelected ? "bg-primary text-primary-foreground" : "bg-muted",
                )}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-xs text-muted-foreground leading-snug">{subtitle}</p>
                </div>
                {isSelected && (
                  <CheckCircle2 className="h-4 w-4 text-primary ms-auto shrink-0" />
                )}
              </button>
            );
          })}

          {walletBalance > 0 && discountedTotal > 0 && !registryProviders.some(p => p.key === "wallet") && (
            <button
              type="button"
              onClick={() => {
                setValues(v => ({ ...v, payMethod: "wallet" }));
                onPaymentMethodChange?.("wallet");
              }}
              className={cn(
                "w-full min-h-[60px] rounded-xl border p-3.5 sm:p-4 flex items-center gap-3 text-start transition-all",
                values.payMethod === "wallet"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border hover:border-primary/50",
              )}
              data-testid="btn-pay-wallet"
            >
              <div className={cn(
                "h-9 w-9 rounded-lg flex items-center justify-center shrink-0",
                values.payMethod === "wallet" ? "bg-primary text-primary-foreground" : "bg-muted",
              )}>
                <Wallet className="h-4 w-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">
                  {t("patient_sweep.booking_pay_wallet", "Pay with Wallet")}
                </p>
                <p className="text-xs text-muted-foreground leading-snug">
                  {walletInUnits >= discountedTotal
                    ? t("patient_sweep.booking_wallet_use", "Use {{amount}} from your balance — instant confirmation", {
                        amount: fmt(discountedTotal),
                      })
                    : t("patient_sweep.booking_wallet_apply", "Apply {{amount}} wallet credit — remainder via card", {
                        amount: fmt(walletInUnits),
                      })}
                </p>
              </div>
              {values.payMethod === "wallet" && (
                <CheckCircle2 className="h-4 w-4 text-primary ms-auto shrink-0" />
              )}
            </button>
          )}

          {registryProviders.length === 0 && (
            <button
              type="button"
              onClick={() => {
                setValues(v => ({ ...v, payMethod: "card" }));
                onPaymentMethodChange?.("card");
              }}
              className={cn(
                "w-full min-h-[60px] rounded-xl border p-3.5 sm:p-4 flex items-center gap-3 text-start transition-all",
                values.payMethod === "card"
                  ? "border-primary bg-primary/5 ring-1 ring-primary"
                  : "border-border hover:border-primary/50",
              )}
              data-testid="btn-pay-card"
            >
              <div className={cn(
                "h-9 w-9 rounded-lg flex items-center justify-center shrink-0",
                values.payMethod === "card" ? "bg-primary text-primary-foreground" : "bg-muted",
              )}>
                <CreditCard className="h-4 w-4" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium">
                  {t("patient_sweep.booking_pay_card", "Pay by Card")}
                </p>
                <p className="text-xs text-muted-foreground">
                  {t("patient_sweep.booking_secure_checkout", "Secure checkout")}
                </p>
              </div>
              {values.payMethod === "card" && (
                <CheckCircle2 className="h-4 w-4 text-primary ms-auto shrink-0" />
              )}
            </button>
          )}
        </div>

        {values.payMethod === "cash" && (
          <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-3 flex items-start gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>{t("patient_sweep.booking_cash_pending", "Your booking will be pending until the provider confirms receipt of payment at the appointment.")}</span>
          </div>
        )}

        {values.payMethod === "bank_transfer" && (
          <div className="text-xs text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/30 rounded-lg p-3 flex items-start gap-2">
            <Landmark className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-medium">
                {t("patient_sweep.booking_net_banking_title", "Online Net Banking")}
              </p>
              <p>{t("patient_sweep.booking_net_banking_details", "You'll be redirected to securely complete your {{amount}} payment via Net Banking directly to the platform. Your appointment is confirmed automatically once payment succeeds.", {
                amount: fmt(discountedTotal),
              })}</p>
            </div>
          </div>
        )}

        {values.payMethod === "wallet" && walletInUnits < discountedTotal && (
          <div className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded-lg p-3">
            {t("patient_sweep.booking_wallet_covers", "Your wallet covers {{amount}} of the total.", {
              amount: fmt(walletInUnits),
            })}{" "}
            {t("patient_sweep.booking_remaining_card", "The remaining {{amount}} will be charged by card.", {
              amount: fmt(remainder),
            })}
          </div>
        )}
      </div>
    );
  };

  /* ── Render ─────────────────────────────────────────────────────── */
  const stepContent = [renderStep0(), renderStep1(), renderStep2()];

  return (
    <>
      <Sheet open={open} onOpenChange={v => !v && onClose()}>
        <SheetContent
          side="right"
          className="w-full max-w-full sm:max-w-xl h-[100dvh] flex flex-col p-0 gap-0 overflow-hidden"
        >
          <SheetHeader className="px-4 sm:px-5 pt-4 sm:pt-5 pb-3.5 border-b border-border/60 shrink-0 text-start">
            <SheetTitle className="text-base font-semibold pr-8">
              {t("patient_sweep.booking_confirm_title", "Confirm appointment")}
            </SheetTitle>
          </SheetHeader>

          <div
            ref={scrollRef}
            className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-4 sm:px-5 pt-4 pb-6 overscroll-contain"
          >
            {renderContextBar()}
            {renderStepProgress()}

            <div className="relative overflow-x-hidden">
              <AnimatePresence initial={false} custom={dir} mode="wait">
                <motion.div
                  key={step}
                  custom={dir}
                  variants={slideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={{ type: "spring", stiffness: 320, damping: 30 }}
                >
                  {stepContent[step]}
                </motion.div>
              </AnimatePresence>
            </div>
          </div>

          {/* Non-overlapping flex footer with mobile safe-area inset */}
          <div className="shrink-0 border-t border-border/60 bg-background/95 backdrop-blur-sm px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-[44px] px-3"
              onClick={() => step === 0 ? onClose() : go((step - 1) as Step)}
              disabled={isSubmitting}
              data-testid="btn-booking-back"
            >
              <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
              {step === 0
                ? t("patient_sweep.booking_cancel", "Cancel")
                : t("patient_sweep.booking_back", "Back")}
            </Button>

            {step < 2 ? (
              <Button
                type="button"
                size="sm"
                className="min-h-[44px] px-5"
                onClick={() => go((step + 1) as Step)}
                disabled={!canAdvance(step)}
                data-testid="btn-booking-next"
              >
                {t("patient_sweep.booking_continue", "Continue")}
                <ChevronRight className="h-4 w-4 ms-1 rtl:rotate-180" />
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                className="min-h-[44px] px-5"
                onClick={() => onConfirm(values)}
                disabled={
                  isSubmitting ||
                  holdExpired ||
                  quoteLoading ||
                  !breakdown ||
                  totalDue <= 0 ||
                  (values.visitType === "online" && values.payMethod === "cash")
                }
                data-testid="btn-booking-confirm"
              >
                {isSubmitting
                  ? t("patient_sweep.booking_confirming", "Confirming…")
                  : quoteLoading
                    ? t("patient_sweep.booking_updating_price", "Updating price…")
                    : t("patient_sweep.booking_confirm", "Confirm booking")}
                {!isSubmitting && <CheckCircle2 className="h-4 w-4 ms-1.5" />}
              </Button>
            )}
          </div>
        </SheetContent>
      </Sheet>

      <WalletTopUpModal
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        onTopUp={(amountUSD) => topUpMut.mutate(amountUSD)}
        isPending={topUpMut.isPending}
      />
    </>
  );
}
