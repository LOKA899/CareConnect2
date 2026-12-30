/**
 * BookingCanvas — Express Step 2: Unified Review & Confirm checkout drawer.
 *
 * Presents all checkout essentials in one structured scrollable view:
 *  - Live slot reservation countdown & appointment context
 *  - Who is this for? (Self / Family member + inline add)
 *  - Contact Name & Mandatory Mobile Number (with validation)
 *  - Visit Reason, dynamic intake fields & optional notes (plus home address sync/edit)
 *  - Revenue Engine pricing breakdown, Membership benefits & Promo code
 *  - Payment method selection (Wallet / Card / Cash / Bank transfer) & Consents
 */

import { useState, useEffect, useRef, useCallback } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { motion, AnimatePresence } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  Clock,
  MapPin,
  Calendar,
  Wallet,
  CreditCard,
  User,
  Users,
  UserPlus,
  CheckCircle2,
  AlertCircle,
  Timer,
  Loader2,
  Tag,
  X,
  Crown,
  PlusCircle,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useCurrency, formatInCurrency } from "@/lib/currency";
import { formatDate } from "@/lib/datetime";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { PlacesAutocomplete, type StructuredAddress } from "@/components/location/PlacesAutocomplete";
import { GoogleMapEmbed } from "@/components/location/GoogleMapEmbed";
import { SavedAddressesPicker, formatSavedAddress, type SavedAddress } from "@/components/location/SavedAddressesPicker";
import { StandardAddressFields } from "@/components/location/StandardAddressFields";
import { WalletTopUpModal } from "@/components/patient/WalletTopUpModal";
import { useToast } from "@/hooks/use-toast";
import { QK } from "@/lib/query-keys";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { isValidPhoneNumber } from "@shared/phone";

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
  bookingCurrency?: string;
}

interface CoverageResult {
  isEligible: boolean;
  distanceKm: number;
  providerRadiusKm: number;
  message: string;
  providerLocation?: string;
  approximate?: boolean;
  providerCoordsMissing?: boolean;
}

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
  slot: BookingCanvasSlot | null;
  holdExpiresAt: Date | null;
  walletBalance: number;
  totalDue: number;
  currency: string;
  initialVisitType?: "clinic" | "home" | "online";
  initialPatientAddress?: string;
  initialPatientLatitude?: number;
  initialPatientLongitude?: number;
  initialSavedAddressId?: string | null;
  serviceName?: string | null;
  onConfirm: (values: BookingCanvasValues) => void;
  isSubmitting?: boolean;
  defaultContactName?: string;
  defaultContactMobile?: string;
  onHoldExpired?: () => void;
  subServiceId?: string | null;
  breakdown?: PricingBreakdownSnapshot | null;
  quoteLoading?: boolean;
  onVisitTypeChange?: (vt: "clinic" | "home" | "online") => void;
  onLocationChange?: (location: { latitude?: number; longitude?: number }) => void;
  onPaymentMethodChange?: (method: BookingCanvasValues["payMethod"]) => void;
  onPromoCodeChange?: (code: string | undefined) => void;
  serviceLocationMode?: string | null;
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

function formatCountdown(secs: number): string {
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function BookingCanvas({
  open,
  onClose,
  provider,
  slot,
  holdExpiresAt,
  walletBalance,
  totalDue,
  currency,
  initialVisitType = "clinic",
  initialPatientAddress = "",
  initialPatientLatitude,
  initialPatientLongitude,
  initialSavedAddressId = null,
  serviceName,
  onConfirm,
  isSubmitting = false,
  defaultContactName = "",
  defaultContactMobile = "",
  onHoldExpired,
  subServiceId,
  breakdown,
  quoteLoading = false,
  onVisitTypeChange,
  onLocationChange,
  onPaymentMethodChange,
  onPromoCodeChange,
}: Props) {
  const { t } = useTranslation();
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  const { format: formatPrice, formatConverted, convert: convertToLocal } = useCurrency();
  const isNativePricing = !!(breakdown?.bookingCurrency && breakdown.bookingCurrency !== "USD");
  const nativeCurrency = breakdown?.bookingCurrency ?? breakdown?.currency ?? currency;

  const [values, setValues] = useState<BookingCanvasValues>({
    visitType: initialVisitType,
    reason: "",
    notes: "",
    patientAddress: initialPatientAddress,
    patientLatitude: initialPatientLatitude,
    patientLongitude: initialPatientLongitude,
    consentTerms: false,
    consentData: false,
    payMethod: "wallet",
    walletAmount: 0,
    contactName: defaultContactName,
    contactMobile: defaultContactMobile,
    familyMemberId: null,
    intakeResponses: {},
  });

  const [selectedSavedAddressId, setSelectedSavedAddressId] = useState<string | null>(initialSavedAddressId);
  const [editingHomeAddress, setEditingHomeAddress] = useState(false);
  const [showManualFields, setShowManualFields] = useState(false);
  const [manualAddr, setManualAddr] = useState({
    addressLine1: "",
    addressLine2: "",
    city: "",
    state: "",
    postalCode: "",
    country: "",
  });
  const [geocodingManual, setGeocodingManual] = useState(false);
  const [geocodeFailed, setGeocodeFailed] = useState(false);
  const [mobileTouched, setMobileTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);

  const countryHint =
    nativeCurrency === "HUF" || currency === "HUF"
      ? "HU"
      : nativeCurrency === "IRR" || currency === "IRR"
        ? "IR"
        : undefined;
  const isMobileValid = Boolean(
    values.contactMobile.trim() && isValidPhoneNumber(values.contactMobile, countryHint)
  );

  const [selectedFor, setSelectedFor] = useState<"self" | string>("self");
  const [showAddForm, setShowAddForm] = useState(false);
  const [newMember, setNewMember] = useState<NewMemberForm>(BLANK_NEW_MEMBER);
  const [addError, setAddError] = useState("");

  const secsLeft = useCountdown(holdExpiresAt);
  const holdExpired = holdExpiresAt !== null && secsLeft === 0;
  const holdCritical = secsLeft > 0 && secsLeft < 120;

  const { data: familyMembers = [], isLoading: familyLoading } = useQuery<FamilyMember[]>({
    queryKey: ["/api/family-members"],
    enabled: open,
  });

  const { data: intakeSchemaData } = useQuery<{ schema: IntakeField[] }>({
    queryKey: ["/api/services", subServiceId, "intake-schema"],
    queryFn: async () => {
      if (!subServiceId) return { schema: [] };
      const r = await fetch(`/api/services/${subServiceId}/intake-schema`, {
        credentials: "include",
        headers: { Authorization: `Bearer ${localStorage.getItem("token") ?? ""}` },
      });
      if (!r.ok) return { schema: [] };
      return r.json();
    },
    enabled: open && !!subServiceId,
    staleTime: 5 * 60 * 1000,
  });
  const intakeFields: IntakeField[] = intakeSchemaData?.schema ?? [];

  const { data: activePkgs } = useQuery<
    { id: string; packageName: string; benefits: Array<{ key: string; value: string }> }[]
  >({
    queryKey: ["/api/patient/package-summary"],
    enabled: open,
    staleTime: 60_000,
  });

  const hasPatientCoords =
    typeof values.patientLatitude === "number" &&
    typeof values.patientLongitude === "number" &&
    Number.isFinite(values.patientLatitude) &&
    Number.isFinite(values.patientLongitude);

  const { data: coverageResult, isFetching: coverageChecking } = useQuery<CoverageResult | null>({
    queryKey: ["/api/locations/check-coverage", provider?.id, values.patientLatitude, values.patientLongitude],
    queryFn: async () => {
      if (!provider?.id || !hasPatientCoords) return null;
      const url = `/api/locations/check-coverage?providerId=${encodeURIComponent(provider.id)}&patientLat=${values.patientLatitude}&patientLng=${values.patientLongitude}`;
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: open && values.visitType === "home" && !!provider?.id && hasPatientCoords,
    staleTime: 30_000,
  });

  const geocodeInlineAddress = useCallback(
    async (queryText: string) => {
      const trimmed = queryText.trim();
      if (trimmed.length < 4) return;
      setGeocodingManual(true);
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
          setValues((v) => ({
            ...v,
            patientLatitude: geo.latitude,
            patientLongitude: geo.longitude,
          }));
          onLocationChange?.({ latitude: geo.latitude, longitude: geo.longitude });
          setGeocodeFailed(false);
        } else {
          setGeocodeFailed(true);
        }
      } catch {
        setGeocodeFailed(true);
      } finally {
        setGeocodingManual(false);
      }
    },
    [onLocationChange]
  );

  const { data: registryProviders = [] } = useQuery<
    Array<{
      key: string;
      label: string;
      description: string;
      environment: string;
      priority: number;
      maintenanceMode: boolean;
    }>
  >({
    queryKey: ["/api/payment-providers/available"],
    enabled: open,
    staleTime: 60_000,
  });

  const [promoEntry, setPromoEntry] = useState("");
  const [promoResult, setPromoResult] = useState<{
    code: string;
    discount: number;
    discountType: string;
    discountValue: string;
  } | null>(null);
  const [promoError, setPromoError] = useState("");

  const addMemberMut = useMutation({
    mutationFn: (data: NewMemberForm) =>
      apiRequest("POST", "/api/family-members", data).then((r) => r.json()),
    onSuccess: (created: FamilyMember) => {
      queryClient.invalidateQueries({ queryKey: ["/api/family-members"] });
      const name = `${created.firstName} ${created.lastName}`.trim();
      setSelectedFor(created.id);
      setValues((v) => ({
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
      setAddError(
        e?.message ??
          t("patient_sweep.booking_failed_add_member", "Failed to add family member. Please try again.")
      );
    },
  });

  const validatePromoMut = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/promo-codes/validate", {
        code,
        amount: Number(
          (breakdown as any)?.taxableSubtotal ?? (breakdown as any)?.total ?? totalDue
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
      setValues((v) => ({ ...v, promoCode: data.code }));
      onPromoCodeChange?.(data.code);
    },
    onError: (e: any) => {
      setPromoResult(null);
      setPromoError(e?.message ?? t("patient_sweep.booking_invalid_promo", "Invalid promo code"));
      setValues((v) => ({ ...v, promoCode: undefined }));
      onPromoCodeChange?.(undefined);
    },
  });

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
        description: t(
          "patient_sweep.booking_balance_updated",
          "Your balance has been updated. You can now pay with your wallet."
        ),
      });
      [800, 2500, 5000].forEach((ms) =>
        setTimeout(() => {
          queryClient.invalidateQueries({ queryKey: QK.wallet() });
          queryClient.invalidateQueries({ queryKey: QK.walletTransactions() });
        }, ms)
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
  }, [open]);

  // Reset & sync initial Step 1 selections whenever sheet opens
  useEffect(() => {
    if (open) {
      setSelectedFor("self");
      setShowAddForm(false);
      setNewMember(BLANK_NEW_MEMBER);
      setAddError("");
      setPromoEntry("");
      setPromoResult(null);
      setPromoError("");
      setSelectedSavedAddressId(initialSavedAddressId ?? null);
      setEditingHomeAddress(initialVisitType === "home" && !initialPatientAddress.trim());
      setShowManualFields(false);
      setManualAddr({ addressLine1: "", addressLine2: "", city: "", state: "", postalCode: "", country: "" });
      setGeocodeFailed(false);
      setMobileTouched(false);
      setSubmitAttempted(false);
      setValues((v) => ({
        ...v,
        visitType: initialVisitType,
        reason: "",
        notes: "",
        patientAddress: initialPatientAddress || "",
        patientLatitude: initialPatientLatitude,
        patientLongitude: initialPatientLongitude,
        consentTerms: false,
        consentData: false,
        walletAmount: 0,
        contactName: defaultContactName || v.contactName,
        contactMobile: defaultContactMobile || v.contactMobile,
        familyMemberId: null,
        intakeResponses: {},
        promoCode: undefined,
      }));
      if (typeof initialPatientLatitude === "number" && typeof initialPatientLongitude === "number") {
        onLocationChange?.({ latitude: initialPatientLatitude, longitude: initialPatientLongitude });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    setValues((v) => ({ ...v, visitType: initialVisitType }));
  }, [initialVisitType]);

  useEffect(() => {
    if (values.visitType === "online" && values.payMethod === "cash") {
      const fallback: BookingCanvasValues["payMethod"] =
        walletBalance > 0 && totalDue > 0 ? "wallet" : "card";
      setValues((v) => ({ ...v, payMethod: fallback }));
      onPaymentMethodChange?.(fallback);
    }
  }, [values.visitType, values.payMethod, walletBalance, totalDue, onPaymentMethodChange]);

  const expiredFiredRef = useRef(false);
  useEffect(() => {
    if (holdExpired && !expiredFiredRef.current && onHoldExpired) {
      expiredFiredRef.current = true;
      const timer = setTimeout(onHoldExpired, 2500);
      return () => clearTimeout(timer);
    }
    if (!holdExpired) expiredFiredRef.current = false;
  }, [holdExpired, onHoldExpired]);

  const missingIntake = intakeFields.some((field) => {
    if (!field.required) return false;
    const val = values.intakeResponses[field.id];
    if (field.type === "checkbox") return !val;
    return val === undefined || val === null || String(val).trim() === "";
  });

  const homeCoverageIneligible = Boolean(
    values.visitType === "home" &&
      coverageResult &&
      !coverageResult.isEligible &&
      coverageResult.providerRadiusKm > 0
  );

  const isHomeAddressMissing = values.visitType === "home" && !values.patientAddress.trim();
  const isReasonValid = values.reason.trim().length >= 3;
  const isContactNameValid = values.contactName.trim().length >= 2;

  const canConfirm = Boolean(
    isReasonValid &&
      !isHomeAddressMissing &&
      !homeCoverageIneligible &&
      !missingIntake &&
      values.consentTerms &&
      values.consentData &&
      isContactNameValid &&
      isMobileValid &&
      !holdExpired &&
      !quoteLoading &&
      breakdown &&
      totalDue > 0 &&
      !(values.visitType === "online" && values.payMethod === "cash")
  );

  const handleConfirmClick = () => {
    setSubmitAttempted(true);
    setMobileTouched(true);
    if (!canConfirm) return;
    onConfirm(values);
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
  const walletUserAmt =
    values.walletAmount > 0
      ? isNativePricing
        ? _finalTotalUsd && _finalTotalUsd > 0 && totalDue > 0
          ? values.walletAmount * (totalDue / _finalTotalUsd)
          : convertToLocal(values.walletAmount)
        : values.walletAmount
      : walletInUnits;
  const walletApplied = Math.min(walletInUnits, discountedTotal, walletUserAmt);
  const remainder = Math.max(
    0,
    discountedTotal - (values.payMethod === "wallet" ? walletApplied : 0)
  );

  const selectSelf = () => {
    setSelectedFor("self");
    setShowAddForm(false);
    setValues((v) => ({
      ...v,
      contactName: defaultContactName,
      contactMobile: defaultContactMobile,
      familyMemberId: null,
    }));
  };

  const selectMember = (m: FamilyMember) => {
    setSelectedFor(m.id);
    setShowAddForm(false);
    setValues((v) => ({
      ...v,
      contactName: `${m.firstName} ${m.lastName}`.trim(),
      contactMobile: m.phone ?? "",
      familyMemberId: m.id,
    }));
  };

  const handleAddMemberSubmit = () => {
    setAddError("");
    if (!newMember.firstName.trim() || !newMember.lastName.trim() || !newMember.relationship) {
      setAddError(
        t(
          "patient_sweep.booking_member_required",
          "First name, last name, and relationship are required."
        )
      );
      return;
    }
    addMemberMut.mutate(newMember);
  };

  const fmt = (n: number) =>
    isNativePricing
      ? formatConverted(n, nativeCurrency)
      : formatPrice
        ? formatPrice(n)
        : formatConverted(n, nativeCurrency || currency);
  const quoteLines = Array.isArray(breakdown?.lines)
    ? breakdown.lines.filter((line) => line?.label?.trim())
    : [];

  return (
    <>
      <Sheet open={open} onOpenChange={(v) => !v && onClose()}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-xl flex flex-col p-0 gap-0 overflow-hidden"
        >
          <SheetHeader className="px-5 pt-5 pb-3.5 border-b border-border/60 shrink-0 bg-gradient-to-b from-primary/[0.06] to-transparent">
            <div className="flex items-center justify-between gap-2 pe-6">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                  {t("booking.express.step2_eyebrow", "Step 2 of 2 · Review & Confirm")}
                </p>
                <SheetTitle className="text-base sm:text-lg font-bold mt-0.5">
                  {t("patient_sweep.booking_confirm_title", "Confirm appointment")}
                </SheetTitle>
              </div>
              {holdExpiresAt && (
                <div
                  className={cn(
                    "flex items-center gap-1.5 text-xs font-medium rounded-xl px-2.5 py-1.5 tabular-nums shrink-0",
                    holdExpired
                      ? "bg-red-100 dark:bg-red-950 text-red-600 dark:text-red-400"
                      : holdCritical
                        ? "bg-amber-100 dark:bg-amber-950 text-amber-600 dark:text-amber-400"
                        : "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400"
                  )}
                >
                  {holdExpired ? (
                    <AlertCircle className="h-3.5 w-3.5" />
                  ) : (
                    <Timer className="h-3.5 w-3.5 animate-pulse" />
                  )}
                  <span>{holdExpired ? "0:00" : formatCountdown(secsLeft)}</span>
                </div>
              )}
            </div>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-5 pt-4 pb-28 space-y-5">
            {/* ── Summary Card ─────────────────────────────────────────── */}
            <div className="rounded-2xl border border-border/80 bg-muted/30 p-4 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <User className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground truncate">
                      {provider?.displayName ?? "—"}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {[serviceName, provider?.specialization ? localize(provider.specialization) : null]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onClose}
                  className="h-7 px-2 text-xs text-primary shrink-0"
                >
                  {t("common.change", "Change")}
                </Button>
              </div>

              {slot && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-2 border-t border-border/60 text-xs text-muted-foreground tabular-nums">
                  <span className="inline-flex items-center gap-1 text-foreground font-medium">
                    <Calendar className="h-3.5 w-3.5 text-primary" />
                    {formatDate(`${slot.date}T12:00:00`, {
                      weekday: "short",
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-foreground font-medium">
                    <Clock className="h-3.5 w-3.5 text-primary" />
                    {slot.startTime} – {slot.endTime}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-foreground font-medium">
                    <MapPin className="h-3.5 w-3.5 text-primary" />
                    {localizeBookingEnum(values.visitType, t)}
                  </span>
                </div>
              )}

              {values.visitType === "home" && (
                <div className="pt-2 border-t border-border/60 space-y-2">
                  <div className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <span className="text-muted-foreground">
                        {t("patient_sweep.booking_home_address", "Home address")}:{" "}
                      </span>
                      <span className="font-medium text-foreground break-words">
                        {values.patientAddress || t("saved_addresses.none_selected", "Required for home visit")}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setEditingHomeAddress((v) => !v)}
                      className="text-primary font-medium hover:underline shrink-0"
                    >
                      {editingHomeAddress ? t("common.done", "Done") : t("common.edit", "Edit")}
                    </button>
                  </div>

                  {editingHomeAddress && (
                    <div className="space-y-3 pt-2">
                      <SavedAddressesPicker
                        selectedId={selectedSavedAddressId}
                        onSelect={(addr: SavedAddress | null) => {
                          setSelectedSavedAddressId(addr?.id ?? null);
                          setGeocodeFailed(false);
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
                            setShowManualFields(false);
                            setValues((v) => ({
                              ...v,
                              patientAddress: display,
                              patientLatitude: lat,
                              patientLongitude: lng,
                            }));
                            onLocationChange?.({ latitude: lat, longitude: lng });
                            if (lat === undefined && lng === undefined && display.length >= 4) {
                              void geocodeInlineAddress(display);
                            }
                          } else {
                            setValues((v) => ({
                              ...v,
                              patientAddress: "",
                              patientLatitude: undefined,
                              patientLongitude: undefined,
                            }));
                            onLocationChange?.({});
                          }
                        }}
                      />

                      <PlacesAutocomplete
                        value={selectedSavedAddressId ? "" : values.patientAddress}
                        onChange={(text, structured?: StructuredAddress) => {
                          setSelectedSavedAddressId(null);
                          setGeocodeFailed(false);
                          if (structured) {
                            setManualAddr({
                              addressLine1: structured.addressLine1 ?? "",
                              addressLine2: structured.addressLine2 ?? "",
                              city: structured.city ?? "",
                              state: structured.state ?? "",
                              postalCode: structured.postalCode ?? "",
                              country: structured.country ?? "",
                            });
                          }
                          setValues((v) => ({
                            ...v,
                            patientAddress: text,
                            patientLatitude: structured?.latitude,
                            patientLongitude: structured?.longitude,
                          }));
                          onLocationChange?.({
                            latitude: structured?.latitude,
                            longitude: structured?.longitude,
                          });
                        }}
                        placeholder={
                          selectedSavedAddressId
                            ? t("patient_sweep.booking_different_address", "Or search a different address…")
                            : t("patient_sweep.booking_full_home_address", "Search full address for home visit")
                        }
                        data-testid="input-patient-address"
                      />

                      <button
                        type="button"
                        onClick={() => setShowManualFields((prev) => !prev)}
                        className="text-xs font-medium text-primary hover:underline"
                        data-testid="btn-toggle-manual-address-fields"
                      >
                        {showManualFields
                          ? t("saved_addresses.hide_fields", "Hide address fields")
                          : t("saved_addresses.enter_fields", "Enter full address fields manually")}
                      </button>

                      {showManualFields && (
                        <div className="rounded-xl border border-border bg-card p-3 space-y-2.5">
                          <StandardAddressFields
                            idPrefix="booking-inline-addr"
                            value={{
                              ...manualAddr,
                              latitude: values.patientLatitude,
                              longitude: values.patientLongitude,
                            }}
                            onChange={(next) => {
                              setManualAddr({
                                addressLine1: next.addressLine1,
                                addressLine2: next.addressLine2,
                                city: next.city,
                                state: next.state,
                                postalCode: next.postalCode,
                                country: next.country,
                              });
                              setSelectedSavedAddressId(null);
                              const assembled = formatSavedAddress(next);
                              setValues((v) => ({
                                ...v,
                                patientAddress: assembled,
                                patientLatitude: undefined,
                                patientLongitude: undefined,
                              }));
                              onLocationChange?.({});
                            }}
                            showSearch={false}
                            compact
                            requiredFields={{ addressLine1: true, city: true, country: true }}
                            testIds={{
                              addressLine1: "input-inline-address-line1",
                              addressLine2: "input-inline-address-line2",
                              city: "input-inline-address-city",
                              state: "input-inline-address-state",
                              postalCode: "input-inline-address-postal",
                              country: "input-inline-address-country",
                            }}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="w-full h-8 text-xs"
                            disabled={geocodingManual || !manualAddr.addressLine1.trim() || !manualAddr.city.trim()}
                            onClick={() => void geocodeInlineAddress(formatSavedAddress(manualAddr))}
                            data-testid="btn-check-inline-distance"
                          >
                            {geocodingManual
                              ? t("patient_sweep.booking_checking_coverage", "Checking distance…")
                              : t("saved_addresses.verify_distance", "Verify location & distance")}
                          </Button>
                        </div>
                      )}
                    </div>
                  )}

                  {hasPatientCoords && !coverageChecking && coverageResult && !coverageResult.isEligible && coverageResult.providerRadiusKm > 0 && (
                    <div
                      className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/5 p-2.5 text-xs text-destructive"
                      data-testid="banner-coverage-ineligible"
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

                  {hasPatientCoords &&
                    values.patientLatitude &&
                    values.patientLongitude &&
                    editingHomeAddress &&
                    !(values.patientLatitude === 0 && values.patientLongitude === 0) && (
                      <GoogleMapEmbed
                        latitude={values.patientLatitude}
                        longitude={values.patientLongitude}
                        address={values.patientAddress}
                        title={t("booking.home_visit_preview", "Home visit location preview")}
                        height={180}
                        zoom={15}
                        showDirections={false}
                        data-testid="booking-home-map-preview"
                      />
                    )}
                </div>
              )}
            </div>

            {/* ── Section 1: Who & Contact Information ─────────────────── */}
            <div className="space-y-3">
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
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={selectSelf}
                    data-testid="btn-patient-self"
                    className={cn(
                      "rounded-xl border p-3 flex flex-col items-start gap-1 text-start transition-all",
                      selectedFor === "self"
                        ? "border-primary bg-primary/[0.05] ring-1 ring-primary"
                        : "border-border hover:border-primary/40"
                    )}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-xs font-semibold">
                        {t("patient_sweep.booking_myself", "Myself")}
                      </span>
                      {selectedFor === "self" && <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />}
                    </div>
                    {defaultContactName && (
                      <p className="text-[11px] text-muted-foreground truncate w-full">{defaultContactName}</p>
                    )}
                  </button>

                  {familyMembers.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => selectMember(m)}
                      data-testid={`btn-patient-member-${m.id}`}
                      className={cn(
                        "rounded-xl border p-3 flex flex-col items-start gap-1 text-start transition-all",
                        selectedFor === m.id
                          ? "border-primary bg-primary/[0.05] ring-1 ring-primary"
                          : "border-border hover:border-primary/40"
                      )}
                    >
                      <div className="flex items-center justify-between w-full gap-1">
                        <span className="text-xs font-semibold truncate">
                          {m.firstName} {m.lastName}
                        </span>
                        {selectedFor === m.id && <CheckCircle2 className="h-3.5 w-3.5 text-primary shrink-0" />}
                      </div>
                      <p className="text-[11px] text-muted-foreground truncate w-full">
                        {localizeBookingEnum(m.relationship, t)}
                      </p>
                    </button>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      setShowAddForm((f) => !f);
                      setAddError("");
                    }}
                    data-testid="btn-add-family-member"
                    className={cn(
                      "rounded-xl border border-dashed p-3 flex items-center justify-center gap-1.5 text-xs font-medium transition-all",
                      showAddForm
                        ? "border-primary bg-primary/5 text-primary"
                        : "border-border hover:border-primary/40 text-muted-foreground"
                    )}
                  >
                    <UserPlus className="h-4 w-4 shrink-0" />
                    <span className="truncate">
                      {showAddForm
                        ? t("patient_sweep.booking_cancel", "Cancel")
                        : t("patient_sweep.booking_add_family", "Add family")}
                    </span>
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
                    <div className="rounded-xl border border-primary/30 bg-primary/5 p-3.5 space-y-3 mt-1">
                      <p className="text-xs font-semibold text-primary">
                        {t("patient_sweep.booking_new_family", "New family member")}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          placeholder={t("patient_sweep.booking_first_name", "First name")}
                          value={newMember.firstName}
                          onChange={(e) => setNewMember((m) => ({ ...m, firstName: e.target.value }))}
                          data-testid="input-new-member-firstname"
                        />
                        <Input
                          placeholder={t("patient_sweep.booking_last_name", "Last name")}
                          value={newMember.lastName}
                          onChange={(e) => setNewMember((m) => ({ ...m, lastName: e.target.value }))}
                          data-testid="input-new-member-lastname"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          type="date"
                          value={newMember.dateOfBirth}
                          onChange={(e) => setNewMember((m) => ({ ...m, dateOfBirth: e.target.value }))}
                          data-testid="input-new-member-dob"
                        />
                        <select
                          value={newMember.relationship}
                          onChange={(e) => setNewMember((m) => ({ ...m, relationship: e.target.value }))}
                          data-testid="select-new-member-relationship"
                          className="w-full h-9 rounded-md border border-input bg-background px-3 text-xs"
                        >
                          <option value="spouse">{t("patient_sweep.booking_spouse", "Spouse")}</option>
                          <option value="child">{t("patient_sweep.booking_child", "Child")}</option>
                          <option value="parent">{t("patient_sweep.booking_parent", "Parent")}</option>
                          <option value="dependent">{t("patient_sweep.booking_dependent", "Dependent")}</option>
                        </select>
                      </div>
                      {addError && <p className="text-xs text-destructive">{addError}</p>}
                      <Button
                        size="sm"
                        onClick={handleAddMemberSubmit}
                        disabled={addMemberMut.isPending}
                        className="w-full rounded-xl"
                        data-testid="btn-save-new-member"
                      >
                        {addMemberMut.isPending
                          ? t("common.saving", "Saving…")
                          : t("patient_sweep.booking_save_select", "Save & select")}
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Contact info — Mobile Number stays strictly mandatory */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <Label className="text-xs text-muted-foreground mb-1 block">
                    {t("patient_sweep.booking_full_name", "Full name")} <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    placeholder={t("patient_sweep.booking_your_full_name", "Your full name")}
                    value={values.contactName}
                    onChange={(e) => setValues((v) => ({ ...v, contactName: e.target.value }))}
                    className={cn(
                      submitAttempted && !isContactNameValid && "border-destructive"
                    )}
                    data-testid="input-contact-name"
                  />
                </div>
                <div>
                  <Label className="text-xs text-muted-foreground mb-1 block">
                    {t("patient_sweep.booking_mobile_number", "Mobile number")}{" "}
                    <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    type="tel"
                    placeholder="+1 555 000 0000"
                    value={values.contactMobile}
                    onChange={(e) => {
                      setMobileTouched(true);
                      setValues((v) => ({ ...v, contactMobile: e.target.value }));
                    }}
                    onBlur={() => setMobileTouched(true)}
                    className={cn(
                      (mobileTouched || submitAttempted) &&
                        !isMobileValid &&
                        "border-destructive focus-visible:ring-destructive"
                    )}
                    data-testid="input-contact-mobile"
                  />
                  {(mobileTouched || submitAttempted) && !values.contactMobile.trim() && (
                    <p className="text-[11px] text-destructive mt-1">
                      {t("patient_sweep.mobile_required", "Mobile number is required.")}
                    </p>
                  )}
                  {(mobileTouched || submitAttempted) && values.contactMobile.trim() && !isMobileValid && (
                    <p className="text-[11px] text-destructive mt-1">
                      {t("patient_sweep.mobile_invalid", "Please enter a valid mobile number with country code.")}
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* ── Section 2: Reason & Intake ───────────────────────────── */}
            <div className="space-y-3">
              <div>
                <Label className="text-sm font-semibold mb-1.5 block">
                  {t("patient_sweep.booking_reason_label", "Reason for visit")}{" "}
                  <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  placeholder={t(
                    "patient_sweep.booking_reason_placeholder",
                    "Briefly describe what you'd like to be seen for…"
                  )}
                  value={values.reason}
                  onChange={(e) => setValues((v) => ({ ...v, reason: e.target.value }))}
                  rows={2}
                  className={cn(
                    "resize-none rounded-xl",
                    submitAttempted && !isReasonValid && "border-destructive"
                  )}
                  data-testid="input-booking-reason"
                />
                <div className="flex items-center justify-between text-[11px] text-muted-foreground mt-1">
                  <span>
                    {t("patient_sweep.booking_char_min", "{{count}}/3 characters minimum", {
                      count: values.reason.trim().length,
                    })}
                  </span>
                  {submitAttempted && !isReasonValid && (
                    <span className="text-destructive font-medium">
                      {t("patient_sweep.reason_required", "Please enter at least 3 characters")}
                    </span>
                  )}
                </div>
              </div>

              {intakeFields.length > 0 && (
                <div className="space-y-3 rounded-xl border border-border/70 bg-muted/25 p-3.5">
                  <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    {t("patient_sweep.booking_intake_questions", "Service intake questions")}
                  </p>
                  {intakeFields.map((field) => {
                    const fieldVal = values.intakeResponses[field.id];
                    const setFieldVal = (val: unknown) =>
                      setValues((v) => ({
                        ...v,
                        intakeResponses: { ...v.intakeResponses, [field.id]: val },
                      }));
                    return (
                      <div key={field.id}>
                        <Label className="text-xs font-medium mb-1 block">
                          {field.label}
                          {field.required && <span className="text-destructive ms-0.5">*</span>}
                        </Label>
                        {field.type === "textarea" && (
                          <Textarea
                            placeholder={field.placeholder ?? ""}
                            value={String(fieldVal ?? "")}
                            onChange={(e) => setFieldVal(e.target.value)}
                            rows={2}
                            className="resize-none"
                            data-testid={`intake-${field.id}`}
                          />
                        )}
                        {(field.type === "text" || field.type === "number") && (
                          <Input
                            type={field.type}
                            placeholder={field.placeholder ?? ""}
                            value={String(fieldVal ?? "")}
                            onChange={(e) =>
                              setFieldVal(
                                field.type === "number" ? Number(e.target.value) : e.target.value
                              )
                            }
                            data-testid={`intake-${field.id}`}
                          />
                        )}
                        {field.type === "select" && field.options && (
                          <div className="grid gap-1.5">
                            {field.options.map((opt) => (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => setFieldVal(opt)}
                                className={cn(
                                  "rounded-lg border px-3 py-2 text-xs text-start transition-all",
                                  fieldVal === opt
                                    ? "border-primary bg-primary/10 text-primary font-medium"
                                    : "border-border text-muted-foreground hover:border-primary/40"
                                )}
                                data-testid={`intake-${field.id}-${opt}`}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        )}
                        {field.type === "checkbox" && (
                          <div className="flex items-center gap-2">
                            <Checkbox
                              id={`intake-${field.id}`}
                              checked={!!fieldVal}
                              onCheckedChange={(checked) => setFieldVal(!!checked)}
                              data-testid={`intake-${field.id}`}
                            />
                            <label htmlFor={`intake-${field.id}`} className="text-xs text-muted-foreground">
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
                <Label className="text-xs text-muted-foreground mb-1 block">
                  {t("patient_sweep.booking_additional_notes", "Additional notes (optional)")}
                </Label>
                <Input
                  placeholder={t(
                    "patient_sweep.booking_notes_placeholder",
                    "Anything else the provider should know…"
                  )}
                  value={values.notes}
                  onChange={(e) => setValues((v) => ({ ...v, notes: e.target.value }))}
                  className="rounded-xl"
                  data-testid="input-booking-notes"
                />
              </div>
            </div>

            {/* ── Section 3: Price Breakdown & Promo ───────────────────── */}
            <div className="rounded-2xl border border-border/80 bg-card p-4 space-y-3">
              {activePkgs && activePkgs.length > 0 && (
                <div className="rounded-xl border border-violet-200 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/30 px-3 py-2 text-xs">
                  <div className="flex items-center gap-1.5">
                    <Crown className="h-3.5 w-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                    <span className="font-semibold text-violet-700 dark:text-violet-300">
                      {activePkgs[0].packageName}
                    </span>
                    <span className="text-violet-600/80 dark:text-violet-400">
                      · {t("patient_sweep.booking_active_membership", "Active membership")}
                    </span>
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                {quoteLines.length > 0 ? (
                  quoteLines.map((line, index) => {
                    const amount = Number(line.amount) || 0;
                    const isDiscount = amount < 0;
                    const isZero = amount === 0;
                    return (
                      <div
                        key={`${line.label}-${index}`}
                        className={cn(
                          "flex items-center justify-between text-xs",
                          isDiscount
                            ? "text-emerald-600 dark:text-emerald-400 font-medium"
                            : "text-muted-foreground"
                        )}
                      >
                        <span>{localizeBookingLine(line.label, t)}</span>
                        <span className="tabular-nums">
                          {isZero
                            ? t("patient_sweep.booking_included", "Included")
                            : `${isDiscount ? "−" : ""}${fmt(Math.abs(amount))}`}
                        </span>
                      </div>
                    );
                  })
                ) : (
                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>{t("patient_sweep.booking_base_price", "Base price")}</span>
                    <span className="tabular-nums">{fmt(breakdown?.base ?? totalDue)}</span>
                  </div>
                )}

                <div className="border-t border-border/60 pt-2.5 flex items-center justify-between">
                  <span className="text-sm font-semibold text-foreground">
                    {t("patient_sweep.booking_total_due", "Total due")}
                  </span>
                  <span className="text-xl font-bold text-primary tabular-nums">
                    {fmt(totalDue)}
                  </span>
                </div>
              </div>

              {/* Promo code */}
              <div className="pt-2 border-t border-border/60">
                {promoResult ? (
                  <div className="flex items-center gap-2 rounded-xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 px-3 py-2 text-xs">
                    <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="font-medium text-emerald-700 dark:text-emerald-300 flex-1 tabular-nums">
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
                        setValues((v) => ({ ...v, promoCode: undefined }));
                        onPromoCodeChange?.(undefined);
                      }}
                      className="text-emerald-700 dark:text-emerald-400"
                      data-testid="button-remove-promo"
                      aria-label={t("patient_sweep.booking_remove_promo", "Remove promo code")}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <Input
                      placeholder={t("patient_sweep.booking_enter_promo", "Promo code (optional)")}
                      value={promoEntry}
                      onChange={(e) => {
                        setPromoEntry(e.target.value.toUpperCase());
                        setPromoError("");
                      }}
                      className="font-mono uppercase tracking-wider h-9 text-xs rounded-xl"
                      data-testid="input-promo-code"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="shrink-0 rounded-xl h-9"
                      disabled={promoEntry.trim().length < 2 || validatePromoMut.isPending}
                      onClick={() => validatePromoMut.mutate(promoEntry.trim())}
                      data-testid="button-apply-promo"
                    >
                      {validatePromoMut.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        t("patient_sweep.booking_apply", "Apply")
                      )}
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

              <div className="flex items-center justify-between text-xs text-muted-foreground pt-1">
                <span className="tabular-nums">
                  {t("patient_sweep.booking_wallet_balance", "Wallet balance")}:{" "}
                  {formatPrice ? formatPrice(walletBalance) : formatInCurrency(walletBalance, "USD")}
                </span>
                <button
                  type="button"
                  onClick={() => setTopUpOpen(true)}
                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                  data-testid="button-topup-wallet"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  {t("patient_sweep.booking_top_up", "Top up")}
                </button>
              </div>
            </div>

            {/* ── Section 4: Payment Method ────────────────────────────── */}
            <div className="space-y-2.5">
              <h3 className="text-sm font-semibold">
                {t("patient_sweep.booking_payment_method", "Payment method")}
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {registryProviders.map((reg) => {
                  const isWallet = reg.key === "wallet";
                  const isCash = reg.key === "cash";
                  const isBankTransfer = reg.key === "bank_transfer";
                  const isCard = reg.key === "stripe";

                  if (isWallet && !(walletBalance > 0 && discountedTotal > 0)) return null;

                  const payKey = isWallet
                    ? "wallet"
                    : isCash
                      ? "cash"
                      : isBankTransfer
                        ? "bank_transfer"
                        : "card";
                  const isCashDisabled = isCash && values.visitType === "online";
                  const isSelected = values.payMethod === payKey && !isCashDisabled;

                  const Icon = isWallet ? Wallet : isCard ? CreditCard : isCash ? Tag : AlertCircle;
                  const title = isWallet
                    ? t("patient_sweep.booking_pay_wallet", "Pay with Wallet")
                    : isCash
                      ? t("patient_sweep.booking_pay_cash", "Pay Cash")
                      : isBankTransfer
                        ? t("patient_sweep.booking_bank_transfer", "Bank Transfer")
                        : isCard
                          ? t("patient_sweep.booking_pay_card", "Pay by Card")
                          : reg.label;

                  return (
                    <button
                      key={reg.key}
                      type="button"
                      disabled={isCashDisabled}
                      aria-disabled={isCashDisabled}
                      onClick={() => {
                        if (isCashDisabled) return;
                        setValues((v) => ({ ...v, payMethod: payKey }));
                        onPaymentMethodChange?.(payKey);
                      }}
                      className={cn(
                        "rounded-xl border p-3 flex items-center gap-2.5 text-start transition-all",
                        isCashDisabled
                          ? "border-border bg-muted/40 text-muted-foreground opacity-60 cursor-not-allowed"
                          : isSelected
                            ? "border-primary bg-primary/[0.05] ring-1 ring-primary"
                            : "border-border hover:border-primary/40"
                      )}
                      data-testid={`btn-pay-${reg.key}`}
                    >
                      <div
                        className={cn(
                          "h-8 w-8 rounded-lg flex items-center justify-center shrink-0",
                          isSelected ? "bg-primary text-primary-foreground" : "bg-muted"
                        )}
                      >
                        <Icon className="h-4 w-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-xs font-semibold truncate">{title}</p>
                        <p className="text-[11px] text-muted-foreground truncate">
                          {isCashDisabled
                            ? t("patient_sweep.booking_cash_online_disabled", "Not available online")
                            : isWallet
                              ? fmt(Math.min(walletInUnits, discountedTotal))
                              : reg.description}
                        </p>
                      </div>
                      {isSelected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                    </button>
                  );
                })}

                {registryProviders.length === 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setValues((v) => ({ ...v, payMethod: "card" }));
                      onPaymentMethodChange?.("card");
                    }}
                    className="rounded-xl border border-primary bg-primary/[0.05] ring-1 ring-primary p-3 flex items-center gap-2.5 text-start sm:col-span-2"
                    data-testid="btn-pay-card"
                  >
                    <div className="h-8 w-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                      <CreditCard className="h-4 w-4" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold">{t("patient_sweep.booking_pay_card", "Pay by Card")}</p>
                      <p className="text-[11px] text-muted-foreground">{t("patient_sweep.booking_secure_checkout", "Secure checkout")}</p>
                    </div>
                    <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />
                  </button>
                )}
              </div>

              {values.payMethod === "wallet" && walletInUnits < discountedTotal && (
                <div className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded-xl p-3">
                  {t("patient_sweep.booking_wallet_covers", "Your wallet covers {{amount}} of the total.", {
                    amount: fmt(walletInUnits),
                  })}{" "}
                  {t("patient_sweep.booking_remaining_card", "The remaining {{amount}} will be charged by card.", {
                    amount: fmt(remainder),
                  })}
                </div>
              )}

              {values.payMethod === "cash" && (
                <div className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 rounded-xl p-3 flex items-start gap-2">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    {t(
                      "patient_sweep.booking_cash_pending",
                      "Your booking will be pending until the provider confirms receipt of payment at the appointment."
                    )}
                  </span>
                </div>
              )}

              {values.payMethod === "bank_transfer" && (
                <div className="text-xs text-blue-700 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/30 rounded-xl p-3 space-y-1">
                  <p className="font-semibold">
                    {t("patient_sweep.booking_bank_instructions", "Bank Transfer Instructions")}
                  </p>
                  <p>
                    {t(
                      "patient_sweep.booking_bank_details",
                      "Transfer {{amount}} to the bank account details provided in your confirmation.",
                      { amount: fmt(discountedTotal) }
                    )}
                  </p>
                </div>
              )}
            </div>

            {/* ── Section 5: Consent & Agreements ──────────────────────── */}
            <div className="space-y-2.5 pt-1">
              <label className="flex items-start gap-2.5 cursor-pointer group" data-testid="check-consent-terms">
                <Checkbox
                  checked={values.consentTerms}
                  onCheckedChange={(v) => setValues((s) => ({ ...s, consentTerms: !!v }))}
                  className="mt-0.5 shrink-0"
                />
                <span className="text-xs text-muted-foreground group-hover:text-foreground transition-colors leading-relaxed">
                  {t("patient_sweep.booking_agree_to", "I agree to the")}{" "}
                  <a href="/terms" target="_blank" className="text-primary underline underline-offset-2">
                    {t("patient_sweep.booking_terms", "Terms of Service")}
                  </a>{" "}
                  {t("patient_sweep.booking_cancellation_policy", "and cancellation policy.")}
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer group" data-testid="check-consent-data">
                <Checkbox
                  checked={values.consentData}
                  onCheckedChange={(v) => setValues((s) => ({ ...s, consentData: !!v }))}
                  className="mt-0.5 shrink-0"
                />
                <span className="text-xs text-muted-foreground group-hover:text-foreground transition-colors leading-relaxed">
                  {t(
                    "patient_sweep.booking_health_consent",
                    "I consent to my health information being shared with this provider under our"
                  )}{" "}
                  <a href="/privacy" target="_blank" className="text-primary underline underline-offset-2">
                    {t("patient_sweep.booking_privacy", "Privacy Policy")}
                  </a>
                  .
                </span>
              </label>

              {submitAttempted && (!values.consentTerms || !values.consentData) && (
                <p className="text-xs text-destructive font-medium flex items-center gap-1.5 pt-1">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {t("patient_sweep.consent_required", "Please accept both required consent agreements to confirm.")}
                </p>
              )}
            </div>
          </div>

          {/* ── Sticky Express Confirm Bar ───────────────────────────────── */}
          <div className="absolute bottom-0 inset-x-0 border-t border-border/80 bg-background/95 backdrop-blur-sm px-5 py-3 flex items-center justify-between gap-3 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="default"
              className="rounded-xl min-h-[42px]"
              onClick={onClose}
              disabled={isSubmitting}
              data-testid="btn-booking-back"
            >
              <ChevronLeft className="h-4 w-4 me-1 rtl:rotate-180" />
              {t("patient_sweep.booking_back", "Back")}
            </Button>

            <Button
              type="button"
              size="default"
              className="rounded-xl min-h-[42px] px-5 font-semibold whitespace-nowrap shrink-0"
              onClick={handleConfirmClick}
              disabled={isSubmitting || holdExpired || quoteLoading}
              data-testid="btn-booking-confirm"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="h-4 w-4 me-1.5 animate-spin" />
                  {t("patient_sweep.booking_confirming", "Confirming…")}
                </>
              ) : quoteLoading ? (
                t("patient_sweep.booking_updating_price", "Updating price…")
              ) : (
                <>
                  {t("patient_sweep.booking_confirm", "Confirm booking")}
                  <CheckCircle2 className="h-4 w-4 ms-1.5" />
                </>
              )}
            </Button>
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
