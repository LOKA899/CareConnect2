import React, { useState, useEffect, Component } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth";
import { useTranslation } from "react-i18next";
import i18n from "@/lib/i18n";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeCatalogCategory, localizeCatalogGroup, localizeCatalogName } from "@/lib/catalog-localization";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, invalidateProviderProfile } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  Loader2, User, Briefcase, MapPin, Image as ImageIcon, Shield, Settings,
  CheckCircle, Globe, Lock, Bell, Mail, MessageSquare, Smartphone,
  Monitor, Banknote, Award, Edit, Eye, EyeOff, AlertTriangle, ChevronDown,
  LayoutDashboard, Stethoscope, FileCheck, ExternalLink, ChevronRight,
  Settings2, Info,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { AvatarSM } from "@/components/ui/provider-image";
import { ProviderGalleryManager } from "@/components/provider-gallery-manager";
import { ProviderDocumentsPanel } from "@/components/provider-documents-panel";
import { ProviderKYC } from "@/components/provider/dashboard/ProviderKYC";
import { showErrorModal } from "@/components/error-modal";
import { QK } from "@/lib/query-keys";
import { subscribeToPush, unsubscribeFromPush, getPushCapability, getCurrentPushSubscription } from "@/lib/push";
import { normalizePhoneNumber } from "@shared/phone";
import { MobileOtpVerify } from "@/components/mobile-otp-verify";
import { StandardAddressFields, formatStandardAddress } from "@/components/location/StandardAddressFields";
import { MfaSecurityCard } from "@/components/security/MfaSecurityCard";
import {
  getLatestDocsByType,
  getFlaggedProviderDocs,
  isDocCompleteForProfile,
  isDocActionRequired,
  getProviderDocLabel,
  getProviderDocActionStatusLabel,
  toDateInputValue,
} from "@/lib/provider-document-status";

// ── Constants ─────────────────────────────────────────────────────────────────
const LANGUAGE_OPTIONS = ["English", "Hungarian", "Persian", "Arabic", "German", "French", "Spanish", "Turkish", "Russian"];

const SERVICE_MODE_LABELS: Record<string, string> = {
  clinic_visit: "provider_dashboard.mode_clinic_visit",
  home_visit: "provider_dashboard.mode_home_visit",
  telemedicine: "provider_dashboard.mode_telemedicine",
};

// ── Provider Taxonomy — 3-level hierarchy ─────────────────────────────────
export const PROVIDER_TAXONOMY = [
  {
    category: "Medical Doctors & Specialists",
    subcategories: [
      { name: "Primary Care & General Medicine", specializations: ["General Practitioner (GP) / Family Physician", "Internal Medicine Specialist (Internist)", "Geriatrician (Elderly care specialist)"] },
      { name: "Dermatology & Aesthetics", specializations: ["General Dermatologist (Skin/Hair/Nails)", "Cosmetic Dermatologist / Aesthetic Doctor", "Trichologist (Hair and scalp specialist)"] },
      { name: "Pediatrics (Child Health)", specializations: ["General Pediatrician", "Neonatologist (Newborn specialist)", "Pediatric Developmental Specialist"] },
      { name: "Women's Health & Obstetrics", specializations: ["Gynecologist (Reproductive health)", "Obstetrician (Pregnancy & childbirth care)", "Fertility / IVF Specialist"] },
      { name: "Internal Medicine Sub-Specialists", specializations: ["Cardiologist (Heart specialist)", "Endocrinologist (Hormones & diabetes)", "Gastroenterologist (Digestive tract / stomach)", "Neurologist (Brain and nervous system)", "Oncologist (Cancer treatment specialist)", "Pulmonologist (Lungs & breathing)", "Nephrologist (Kidney care)", "Rheumatologist (Autoimmune & joint disorders)", "Allergist / Immunologist"] },
      { name: "Surgical Specialists", specializations: ["General Surgeon", "Orthopedic Surgeon (Bone and joint surgery)", "Plastic / Reconstructive Surgeon", "Ophthalmologist (Eye surgeon/specialist)", "ENT Specialist (Otolaryngologist)", "Urologist (Urinary tract & male reproductive)"] },
    ],
    displayTitles: ["Dr.", "Specialist", "Consultant", "Surgeon", "Physician", "Professor Dr."],
  },
  {
    category: "Mental Health & Behavioral Professionals",
    subcategories: [
      { name: "Psychiatry (Medical)", specializations: ["Adult Psychiatrist", "Child & Adolescent Psychiatrist", "Addiction Psychiatrist"] },
      { name: "Psychology & Therapy (Clinical)", specializations: ["Clinical Psychologist", "Neuropsychologist", "Cognitive Behavioral Therapist (CBT Specialist)"] },
      { name: "Counseling & Coaching (Supportive)", specializations: ["Licensed Professional Counselor (LPC)", "Marriage & Family Therapist (LMFT)", "Addiction / Substance Abuse Counselor", "Grief Counselor", "Career / Corporate Wellness Coach", "Life Coach / Motivational Coach"] },
    ],
    displayTitles: ["Dr.", "Psychologist", "Psychiatrist", "Therapist", "Counselor", "Coach"],
  },
  {
    category: "Nutrition, Dietetics & Metabolic Wellness",
    subcategories: [
      { name: "Clinical & Medical Nutrition", specializations: ["Clinical Dietitian (Diabetic, renal, oncological diets)", "Pediatric Nutritionist", "Bariatric Nutritionist (Weight loss surgery support)"] },
      { name: "Performance & Wellness", specializations: ["Sports Nutritionist / Fitness Dietitian", "Holistic Nutritionist", "Metabolic Health Coach"] },
    ],
    displayTitles: ["Dietitian", "Nutritionist", "Clinical Dietitian", "Metabolic Health Coach"],
  },
  {
    category: "Physical Therapy & Rehabilitation",
    subcategories: [
      { name: "Physical Therapy & Rehabilitation", specializations: ["Physiotherapist / Physical Therapist (General)", "Sports Physiotherapist (Athletic injuries)", "Pediatric / Geriatric Physical Therapist", "Occupational Therapist (Daily living/motor skills recovery)"] },
      { name: "Chiropractic & Osteopathic Care", specializations: ["Chiropractor (Spine and musculoskeletal alignment)", "Osteopath (Whole-body structural therapist)"] },
      { name: "Speech & Hearing", specializations: ["Speech-Language Pathologist (Speech therapist)", "Audiologist (Hearing loss specialist)"] },
    ],
    displayTitles: ["Physiotherapist", "Physical Therapist", "Chiropractor", "Osteopath", "Occupational Therapist", "Speech Therapist", "Audiologist"],
  },
  {
    category: "Dental Care Professionals",
    subcategories: [
      { name: "General & Cosmetic Dentistry", specializations: ["General Dentist", "Cosmetic Dentist (Veneers, teeth whitening)"] },
      { name: "Dental Sub-Specialties", specializations: ["Orthodontist (Braces & aligners)", "Endodontist (Root canal specialist)", "Pedodontist / Pediatric Dentist", "Periodontist (Gum disease specialist)", "Oral & Maxillofacial Surgeon (Jaw & mouth surgery)"] },
    ],
    displayTitles: ["Dr.", "Dentist", "Orthodontist", "Oral Surgeon", "Specialist"],
  },
  {
    category: "Alternative, Holistic & Integrative Medicine",
    subcategories: [
      { name: "Traditional & Natural Medicine", specializations: ["Ayurvedic Practitioner", "Homeopath / Homeopathic Doctor", "Naturopathic Doctor (ND)", "Traditional Chinese Medicine (TCM) Practitioner"] },
      { name: "Bodywork & Energy Therapies", specializations: ["Acupuncturist", "Licensed Massage Therapist (Clinical / Deep Tissue)", "Reflexologist", "Yoga Therapist / Meditation Instructor"] },
    ],
    displayTitles: ["Practitioner", "Therapist", "Doctor (ND)", "Instructor", "Coach"],
  },
  {
    category: "Maternal, Nursing & Allied Health Support",
    subcategories: [
      { name: "Nursing Professionals", specializations: ["Nurse Practitioner (NP)", "Registered Nurse (RN) / Home Care Nurse", "Certified Nursing Assistant (CNA) / Caregiver"] },
      { name: "Maternal & Newborn Support", specializations: ["Certified Doula (Birth support)", "Lactation Consultant (Breastfeeding support)", "Midwife (CNM)"] },
    ],
    displayTitles: ["Nurse Practitioner", "Registered Nurse (RN)", "Midwife", "Caregiver", "Doula", "Lactation Consultant"],
  },
] as const;

type TaxonomyEntry = typeof PROVIDER_TAXONOMY[number];

const CURRENCY_OPTIONS = [
  { code: "USD", labelKey: "provider_sweep.currency.usd", fallback: "USD ($) — US Dollar" },
  { code: "HUF", labelKey: "provider_sweep.currency.huf", fallback: "HUF (Ft) — Hungarian Forint" },
  { code: "IRR", labelKey: "provider_sweep.currency.irr", fallback: "IRR (﷼) — Iranian Rial" },
  { code: "GBP", labelKey: "provider_sweep.currency.gbp", fallback: "GBP (£) — British Pound" },
  { code: "EUR", labelKey: "provider_sweep.currency.eur", fallback: "EUR (€) — Euro" },
] as const;

// ── Types ─────────────────────────────────────────────────────────────────────
export type ProfileSubSection =
  | "overview"
  | "personal"
  | "professional"
  | "workplace"
  | "services"
  | "verification"
  | "settings";

/** @deprecated use ProfileSubSection */
export type ProfileSection =
  | ProfileSubSection
  | "service-delivery"
  | "preferences"
  | "security";

export function normalizeSection(s: ProfileSection | ProfileSubSection | undefined): ProfileSubSection {
  if (!s) return "overview";
  if (s === "service-delivery") return "services";
  if (s === "preferences" || s === "security") return "settings";
  return s as ProfileSubSection;
}

// ── Error Boundary ─────────────────────────────────────────────────────────────
class SectionErrorBoundary extends Component<{ children: React.ReactNode; section: string }, { error: Error | null }> {
  constructor(props: { children: React.ReactNode; section: string }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          <strong>{i18n.t("provider_dashboard.error_loading_section", "Error loading {{section}} section.", { section: this.props.section })}</strong> {this.state.error.message}
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Section header (consistent per-panel header) ──────────────────────────────
function SectionHeader({
  icon: Icon,
  color,
  title,
  description,
}: {
  icon: React.ComponentType<{ className?: string }>;
  color: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-center gap-3 pb-4 border-b mb-5">
      <div className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${color}`}>
        <Icon className="h-5 w-5" />
      </div>
      <div>
        <h3 className="font-semibold text-base">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

// ── Profile Strength Indicator ────────────────────────────────────────────────
function ProfileStrength({
  provider: providerProp,
  user,
  onOpenSection,
  locked,
}: {
  provider: any;
  user: any;
  onOpenSection: (section: ProfileSubSection, docType?: string) => void;
  locked?: boolean;
}) {
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const { t } = useTranslation();
  const { toast } = useToast();
  // Always pull the freshest provider data directly — don't rely solely on the
  // prop which may be an older snapshot passed down before the cache updated.
  const { data: providerMe } = useQuery<any>({ queryKey: QK.providerMe() });
  const provider = providerMe ?? providerProp;

  const { data: docs = [] } = useQuery<any[]>({
    queryKey: ["/api/provider/documents"],
    staleTime: 30_000,
  });

  const BLOCKED_STATUSES = ["submitted", "pending_approval", "approved", "active", "suspended", "deactivated"];
  const [agreedToProvider, setAgreedToProvider] = useState(false);
  const [agreedToData, setAgreedToData] = useState(false);
  const consentComplete = agreedToProvider && agreedToData;
  const submitMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/provider/submit-review", {
        providerAgreementAccepted: true,
        dataProcessingAgreementAccepted: true,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw err;
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK.providerMe() });
      void invalidateProviderProfile();
      toast({ title: t("provider_dashboard.profile_submitted", "Submitted for review!"), description: t("provider_dashboard.profile_submitted_desc", "Our team will review your profile within 1–3 business days.") });
    },
    onError: (e: any) => {
    const msg = e?.message || t("provider_dashboard.submission_failed", "Submission failed");
    toast({ title: t("provider_dashboard.submission_failed", "Submission failed"), description: msg, variant: "destructive" });
    },
  });

  const latestDocs = getLatestDocsByType(docs);
  const flaggedDocs = getFlaggedProviderDocs(docs);
  const docByType = new Map(latestDocs.map((d: any) => [d.documentType, d]));
  const providerActionStatus = provider?.status === "action_required" || provider?.status === "rejected";
  const hasActionRequired = flaggedDocs.length > 0 || providerActionStatus;

  const mandatoryDocEntries = [
    { id: "medical-license", docType: "medical_license", label: t("provider_dashboard.strength_medical_license", "Medical / Professional Practising Licence"), pts: 10 },
    { id: "medical-degree", docType: "degree", label: t("provider_dashboard.strength_medical_degree", "Primary Medical Degree / Professional Qualification"), pts: 8 },
    { id: "government-id", docType: "id_card", label: t("provider_dashboard.strength_government_id", "Government-Issued Photo ID"), pts: 5 },
    { id: "residential-address", docType: "address_proof", label: t("provider_dashboard.strength_residential_address", "Proof of Residential Address"), pts: 5 },
  ];
  const mandatoryDocTypes = new Set(mandatoryDocEntries.map((d) => d.docType));
  const flaggedOptionalEntries = flaggedDocs
    .filter((doc: any) => !mandatoryDocTypes.has(doc.documentType))
    .map((doc: any) => ({
      id: `flagged-doc-${doc.documentType}`,
      label: getProviderDocLabel(doc.documentType, t),
      done: false,
      section: "verification" as ProfileSubSection,
      pts: 10,
      docType: doc.documentType,
      flaggedStatus: getProviderDocActionStatusLabel(doc.verificationStatus, t, doc.expiryDate),
      adminNote: doc.adminNote ?? null,
    }));

  const items: {
    id: string;
    label: string;
    done: boolean;
    section: ProfileSubSection;
    pts: number;
    docType?: string;
    flaggedStatus?: string;
    adminNote?: string | null;
  }[] = [
    { id: "first-last-name", label: t("provider_dashboard.strength_first_last_name", "First and last name"), done: !!(user?.firstName?.trim() && user?.lastName?.trim()), section: "personal", pts: 5 },
    { id: "phone-number", label: t("provider_dashboard.strength_phone_number", "Phone number"), done: !!((user as any)?.phone?.trim()), section: "personal", pts: 5 },
    { id: "profile-photo", label: t("provider_dashboard.strength_profile_photo", "Profile photo"), done: !!(user as any)?.avatarUrl, section: "verification", pts: 5 },
    { id: "mobile-number", label: t("provider_dashboard.strength_mobile_number", "Mobile number"), done: !!((user as any)?.mobileNumber?.trim()), section: "verification", pts: 5 },
    { id: "city-location", label: t("provider_dashboard.strength_city_location", "City / location"), done: !!((user as any)?.city?.trim() || provider?.city?.trim()), section: "personal", pts: 5 },
    { id: "professional-bio", label: t("provider_dashboard.strength_professional_bio", "Professional bio (50+ chars)"), done: (provider?.bio?.length ?? 0) >= 50, section: "professional", pts: 8 },
    { id: "category-specialization", label: t("provider_dashboard.strength_category_specialization", "Provider Category & Specialization"), done: !!provider?.providerCategory?.trim(), section: "professional", pts: 5 },
    { id: "languages-spoken", label: t("provider_dashboard.strength_languages_spoken", "Language(s) spoken"), done: Array.isArray(provider?.languages) && provider.languages.length > 0, section: "professional", pts: 4 },
    { id: "license-number", label: t("provider_dashboard.strength_license_number", "License number"), done: !!provider?.licenseNumber?.trim(), section: "professional", pts: 4 },
    { id: "years-experience", label: t("provider_dashboard.strength_years_experience", "Years of experience"), done: !!provider?.yearsExperience, section: "professional", pts: 4 },
    { id: "service-mode", label: t("provider_dashboard.strength_service_mode", "Service mode selected"), done: Array.isArray(provider?.serviceModes) && provider.serviceModes.length > 0, section: "services", pts: 10 },
    { id: "practice-city", label: t("provider_dashboard.strength_practice_city", "Practice city / location"), done: !!provider?.city?.trim(), section: "workplace", pts: 5 },
    { id: "permanent-address", label: t("provider_dashboard.strength_permanent_address", "Permanent address"), done: !!provider?.permanentAddressLine1?.trim(), section: "workplace", pts: 5 },
    ...(mandatoryDocEntries.map((entry) => {
      const doc = docByType.get(entry.docType);
      const flagged = isDocActionRequired(doc);
      return {
        ...entry,
        done: isDocCompleteForProfile(latestDocs, entry.docType),
        section: "verification" as ProfileSubSection,
        flaggedStatus: flagged ? getProviderDocActionStatusLabel(doc?.verificationStatus, t, doc?.expiryDate) : undefined,
        adminNote: flagged ? (doc?.adminNote ?? null) : null,
      };
    })),
    ...flaggedOptionalEntries,
    ...(providerActionStatus && flaggedDocs.length === 0
      ? [{
          id: "admin-requested-updates",
          label: t("provider_dashboard.requested_profile_updates", "Requested profile updates"),
          done: false,
          section: "verification" as ProfileSubSection,
          pts: 10,
          flaggedStatus: t("provider_dashboard.status_action_required", "Action Required"),
          adminNote: provider?.rejectionReason ?? null,
        }]
      : []),
    { id: "payment-methods", label: t("provider_dashboard.strength_payment_methods", "Payment methods accepted"), done: Array.isArray(provider?.paymentMethods) && provider.paymentMethods.length > 0, section: "settings", pts: 5 },
    { id: "emergency-contact", label: t("provider_dashboard.strength_emergency_contact", "Emergency contact"), done: !!provider?.emergencyContact?.trim(), section: "settings", pts: 5 },
  ];

  const totalPts = items.reduce((s, i) => s + i.pts, 0);
  const earnedPts = items.filter((i) => i.done).reduce((s, i) => s + i.pts, 0);
  const pct = Math.round((earnedPts / totalPts) * 100);
  const incomplete = items.filter((i) => !i.done);
  const canSubmit = !locked && pct >= 60 && flaggedDocs.length === 0 && !BLOCKED_STATUSES.includes(provider?.status ?? "");
  const isExpanded = expanded === null ? (pct < 80 || hasActionRequired) : expanded;

  const strengthLabel = hasActionRequired ? "Needs work" : pct >= 80 ? "Strong" : pct >= 50 ? "Good" : "Needs work";
  const ringColor = hasActionRequired ? "text-rose-500" : pct >= 80 ? "text-emerald-500" : pct >= 50 ? "text-amber-500" : "text-rose-500";
  const barColor = hasActionRequired ? "bg-rose-500" : pct >= 80 ? "bg-emerald-500" : pct >= 50 ? "bg-amber-500" : "bg-rose-500";
  const borderColor = hasActionRequired ? "border-rose-200 dark:border-rose-800" : pct >= 80 ? "border-emerald-200 dark:border-emerald-800" : pct >= 50 ? "border-amber-200 dark:border-amber-800" : "border-rose-200 dark:border-rose-800";
  const cardBg = hasActionRequired ? "bg-rose-50/50 dark:bg-rose-950/20" : pct >= 80 ? "bg-emerald-50/50 dark:bg-emerald-950/20" : pct >= 50 ? "bg-amber-50/50 dark:bg-amber-950/20" : "bg-rose-50/50 dark:bg-rose-950/20";
  const circumference = 2 * Math.PI * 15.5;

  if (pct === 100 && !hasActionRequired) {
    return (
      <div className={`rounded-xl border ${borderColor} ${cardBg} px-4 py-3 flex items-center gap-3`} data-testid="profile-strength-complete">
        <CheckCircle className="h-5 w-5 text-emerald-500 shrink-0" />
        <div>
          <p className="text-sm font-semibold text-emerald-700 dark:text-emerald-300">{t("provider_dashboard.profile_complete", "Profile 100% complete")}</p>
          <p className="text-xs text-muted-foreground mt-0.5">{t("provider_dashboard.profile_complete_desc", "All required information has been filled in. You're ready to submit for review.")}</p>
        </div>
      </div>
    );
  }

  return (
    <div className={`rounded-xl border ${borderColor} ${cardBg} overflow-hidden`} data-testid="profile-strength-card">
      <button
        className="w-full px-5 py-4 flex items-center justify-between gap-4 hover:bg-black/5 dark:hover:bg-white/5 transition-colors text-left"
        onClick={() => setExpanded(!isExpanded)}
        data-testid="button-profile-strength-toggle"
      >
        <div className="flex items-center gap-4">
          <div className="relative h-14 w-14 shrink-0">
            <svg viewBox="0 0 36 36" className="h-full w-full -rotate-90">
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" className="text-muted-foreground/20" strokeWidth="3" />
              <circle cx="18" cy="18" r="15.5" fill="none" stroke="currentColor" className={ringColor} strokeWidth="3"
                strokeDasharray={`${(pct / 100) * circumference} ${circumference}`} strokeLinecap="round" />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center">
              <span className={`text-xs font-bold tabular-nums leading-none ${ringColor}`}>{pct}%</span>
            </div>
          </div>
          <div>
            <p className="text-sm font-semibold">
              {hasActionRequired
                ? t("provider_dashboard.action_required_resubmit", "Action Required — Resubmission Needed")
                : <>{t("provider_dashboard.profile_strength", "Profile Strength")}: <span className={ringColor}>{t(`provider_dashboard.strength_${strengthLabel.toLowerCase().replace(" ", "_")}`, strengthLabel)}</span></>}
            </p>
             <p className="text-xs text-muted-foreground mt-0.5">
               {flaggedDocs.length > 0
                 ? t("provider_dashboard.flagged_docs_summary", "{{count}} document(s) require re-upload before review can continue.", { count: flaggedDocs.length })
                 : incomplete.length === 0
                   ? t("provider_dashboard.action_required_desc", "Our team has requested changes to your profile. Update the flagged items, then resubmit.")
                   : t(incomplete.length === 1 ? "provider_dashboard.strength_one_attention" : "provider_dashboard.strength_many_attention", { count: incomplete.length })}
            </p>
          </div>
        </div>
        <ChevronDown className={`h-4 w-4 text-muted-foreground shrink-0 transition-transform duration-200 ${isExpanded ? "rotate-180" : ""}`} />
      </button>

      {hasActionRequired && (
        <div className="border-t border-rose-200 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30 px-5 py-3.5 space-y-2.5" data-testid="profile-resubmit-details">
          {provider?.rejectionReason && (
            <p className="text-xs text-rose-800 dark:text-rose-300">
              <span className="font-semibold">{t("provider_dashboard.admin_feedback", "Admin feedback:")}</span> {provider.rejectionReason}
            </p>
          )}
          {flaggedDocs.length > 0 ? (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-rose-800 dark:text-rose-300">
                {t("provider_dashboard.docs_to_resubmit", "Items to re-upload / resubmit:")}
              </p>
              <ul className="space-y-1.5">
                {flaggedDocs.map((doc: any) => (
                  <li key={doc.documentType} className="rounded-lg border border-rose-200/80 dark:border-rose-800/80 bg-background/80 px-3 py-2 flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-semibold text-foreground">{getProviderDocLabel(doc.documentType, t)}</span>
                        <Badge variant="outline" className="text-[10px] border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300">
                          {getProviderDocActionStatusLabel(doc.verificationStatus, t, doc.expiryDate)}
                        </Badge>
                      </div>
                      {doc.adminNote && (
                        <p className="text-xs text-rose-700 dark:text-rose-400 italic">"{doc.adminNote}"</p>
                      )}
                    </div>
                    {!locked && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2.5 text-xs shrink-0 border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-700 dark:text-rose-300"
                        onClick={() => onOpenSection("verification", doc.documentType)}
                        data-testid={`button-resubmit-doc-${doc.documentType}`}
                      >
                        {t("provider_dashboard.reupload", "Re-upload")} →
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-rose-700 dark:text-rose-400">
                {t("provider_dashboard.review_documents_and_resubmit", "Please review your profile details and documents, update any flagged items, and resubmit.")}
              </p>
              {!locked && (
                <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs shrink-0" onClick={() => onOpenSection("verification")}>
                  {t("provider_dashboard.check_documents", "Check Documents")} →
                </Button>
              )}
            </div>
          )}
        </div>
      )}

      {isExpanded && (
        <div className="border-t border-border/60 px-5 pb-5 pt-4">
          <div className="space-y-1.5">
            {items.map((item) => (
              <div key={item.id}
                className={`flex items-start gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
                  item.done
                    ? "opacity-50"
                    : item.flaggedStatus
                      ? "bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200 dark:border-rose-800"
                      : "bg-background/70 border border-border/50 hover:border-primary/30"
                }`}
                 data-testid={`strength-item-${item.id}`}>
                <div className={`h-5 w-5 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${
                  item.done ? "bg-emerald-500/10" : item.flaggedStatus ? "bg-rose-500/10" : "bg-muted"
                }`}>
                  {item.done
                    ? <CheckCircle className="h-3.5 w-3.5 text-emerald-500" />
                    : item.flaggedStatus
                      ? <AlertTriangle className="h-3 w-3 text-rose-600 dark:text-rose-400" />
                      : <div className="h-2 w-2 rounded-full bg-muted-foreground/40" />}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className={item.done ? "line-through text-muted-foreground" : "font-medium"}>{item.label}</span>
                    {item.flaggedStatus && (
                      <Badge variant="outline" className="text-[10px] border-orange-300 bg-orange-50 text-orange-700 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-300">
                        {item.flaggedStatus}
                      </Badge>
                    )}
                  </div>
                  {item.adminNote && (
                    <p className="text-xs text-rose-700 dark:text-rose-400 mt-0.5 italic">
                      {t("provider_dashboard.admin_note", "Admin note:")} "{item.adminNote}"
                    </p>
                  )}
                </div>
                 <span className="text-xs text-muted-foreground tabular-nums shrink-0 mt-0.5">+{item.pts} {t("provider_dashboard.points", "pts")}</span>
                {!item.done && !locked && (
                  <Button size="sm" variant="ghost" className={`h-6 px-2 text-xs shrink-0 ${item.flaggedStatus ? "text-rose-700 hover:text-rose-800 dark:text-rose-300" : "text-primary hover:text-primary"}`}
                    onClick={(e) => { e.stopPropagation(); onOpenSection(item.section, item.docType); }}
                    data-testid={`button-strength-fix-${item.section}`}>
                     {item.flaggedStatus ? `${t("provider_dashboard.reupload", "Re-upload")} →` : `${t("provider_dashboard.fix", "Fix")} →`}
                  </Button>
                )}
              </div>
            ))}
          </div>

          <div className="mt-4 pt-3 border-t border-border/60">
            <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
              <span>{t("provider_dashboard.overall_progress", "Overall progress")}</span>
               <span className={`font-semibold tabular-nums ${ringColor}`}>{earnedPts} / {totalPts} {t("provider_dashboard.points", "pts")}</span>
            </div>
            <div className="h-2 rounded-full bg-muted overflow-hidden">
              <div className={`h-full ${barColor} rounded-full transition-all duration-700`} style={{ width: `${pct}%` }} />
            </div>
          </div>

          {!locked && !BLOCKED_STATUSES.includes(provider?.status ?? "") && (
            <div className="mt-3 pt-3 border-t border-border/60 space-y-3">
              {canSubmit ? (
                <>
                  <div className="space-y-2.5 px-0.5">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none" data-testid="label-strength-consent-provider">
                      <Checkbox
                        id="strength-consent-provider"
                        checked={agreedToProvider}
                        onCheckedChange={(v) => setAgreedToProvider(!!v)}
                        className="mt-0.5 shrink-0"
                        data-testid="checkbox-strength-provider-agreement"
                      />
                      <span className="text-xs leading-snug text-muted-foreground">
                         {t("provider_dashboard.agree_to", "I agree to the")}{" "}
                        <a href="/legal/provider-agreement" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 font-medium">{t("provider_dashboard.provider_agreement", "Provider Agreement")}</a>
                      </span>
                    </label>
                    <label className="flex items-start gap-2.5 cursor-pointer select-none" data-testid="label-strength-consent-data">
                      <Checkbox
                        id="strength-consent-data"
                        checked={agreedToData}
                        onCheckedChange={(v) => setAgreedToData(!!v)}
                        className="mt-0.5 shrink-0"
                        data-testid="checkbox-strength-data-processing"
                      />
                      <span className="text-xs leading-snug text-muted-foreground">
                         {t("provider_dashboard.agree_to", "I agree to the")}{" "}
                        <a href="/legal/data-processing-agreement" target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 font-medium">{t("provider_dashboard.data_processing_agreement", "Data Processing Agreement")}</a>
                      </span>
                    </label>
                  </div>
                   <Button
                    className="w-full"
                    onClick={() => submitMutation.mutate()}
                    disabled={submitMutation.isPending || !consentComplete}
                    data-testid="button-profile-strength-submit"
                  >
                    {submitMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-2 shrink-0" />}
                     {t("provider_dashboard.submit_profile_review", "Submit Profile for Review")}
                  </Button>
                  {!consentComplete && (
                    <p className="text-[10px] text-center text-muted-foreground">{t("provider_dashboard.accept_agreements", "Accept both agreements above to enable submission.")}</p>
                  )}
                </>
              ) : flaggedDocs.length > 0 ? (
                <p className="text-xs text-center text-rose-700 dark:text-rose-400 font-medium">
                  {t("provider_dashboard.reupload_before_resubmit", "Re-upload the flagged document(s) above before resubmitting for review.")}
                </p>
              ) : (
                <p className="text-xs text-center text-muted-foreground">
                  {t("provider_dashboard.complete_sections_to_submit", "Complete more sections to reach 60% and unlock the")} <span className="font-medium">{t("provider_dashboard.submit_review", "Submit for Review")}</span> {t("provider_dashboard.button", "button")}.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Overview Panel ─────────────────────────────────────────────────────────────
function OverviewPanel({
  provider,
  user,
  locked,
  onNavigate,
}: {
  provider: any;
  user: any;
  locked: boolean;
  onNavigate: (section: ProfileSubSection, docType?: string) => void;
}) {
  const { t } = useTranslation();
  const { data: overviewDocs = [] } = useQuery<any[]>({
    queryKey: ["/api/provider/documents"],
    staleTime: 30_000,
  });
  const flaggedCount = getFlaggedProviderDocs(overviewDocs).length;
  const statusColors: Record<string, string> = {
    draft: "bg-muted text-muted-foreground",
    action_required: "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400",
    pending_approval: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
    under_review: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
    approved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
    active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
    rejected: "bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400",
    suspended: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400",
    deactivated: "bg-muted text-muted-foreground",
  };

  const statusLabels: Record<string, string> = {
    draft: t("provider_dashboard.status_draft", "Draft"),
    action_required: t("provider_dashboard.status_action_required", "Action Required"),
    pending_approval: t("provider_dashboard.status_under_review", "Under Review"),
    under_review: t("provider_dashboard.status_documents_approved", "Documents Approved"),
    approved: t("provider_dashboard.status_approved", "Approved"),
    active: t("provider_dashboard.status_active", "Active"),
    rejected: t("provider_dashboard.status_changes_required", "Changes Required"),
    suspended: t("provider_dashboard.status_suspended", "Suspended"),
    deactivated: t("provider_dashboard.status_deactivated", "Deactivated"),
  };

  const status = provider?.status ?? "draft";

  const quickSections: {
    id: ProfileSubSection;
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    description: string;
    color: string;
  }[] = [
    { id: "personal", icon: User, label: t("provider_dashboard.profile_personal", "Personal Info"), description: t("provider_dashboard.profile_personal_desc", "Name, phone, photo, city"), color: "bg-blue-500/10 text-blue-600 dark:text-blue-400" },
    { id: "professional", icon: Briefcase, label: t("provider_dashboard.profile_professional", "Professional"), description: t("provider_dashboard.profile_professional_desc", "Bio, category, experience, languages"), color: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400" },
    { id: "workplace", icon: MapPin, label: t("provider_dashboard.profile_workplace", "Workplace"), description: t("provider_dashboard.profile_workplace_desc", "Clinic address, location"), color: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" },
    { id: "services", icon: Stethoscope, label: t("provider_dashboard.services", "Services"), description: t("provider_dashboard.profile_services_desc", "Service modes & delivery"), color: "bg-cyan-500/10 text-cyan-600 dark:text-cyan-400" },
    { id: "verification", icon: FileCheck, label: t("provider_dashboard.documents", "Documents"), description: t("provider_dashboard.profile_documents_desc", "KYC, license, identity"), color: "bg-rose-500/10 text-rose-600 dark:text-rose-400" },
    { id: "settings", icon: Settings2, label: t("provider_dashboard.settings_button", "Settings"), description: t("provider_dashboard.profile_settings_desc", "Notifications, currency, security"), color: "bg-slate-500/10 text-slate-600 dark:text-slate-400" },
  ];

  return (
    <div className="space-y-5">
      {/* Profile header card */}
      <div className="rounded-xl border bg-card shadow-sm overflow-hidden">
        <div className="bg-gradient-to-br from-primary/10 via-primary/5 to-transparent px-4 sm:px-6 pt-5 sm:pt-6 pb-4">
          <div className="flex flex-col sm:flex-row sm:items-start gap-4">
            <div className="flex items-start gap-4 flex-1 min-w-0">
              <div className="relative shrink-0">
                <AvatarSM
                  src={(user as any)?.avatarUrl}
                  name={`${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim()}
                  className="h-14 w-14 sm:h-16 sm:w-16 text-xl border-2 border-background shadow-sm"
                />
                {provider?.isVerified && (
                  <div className="absolute -bottom-1 -right-1 h-5 w-5 rounded-full bg-emerald-500 border-2 border-background flex items-center justify-center">
                    <CheckCircle className="h-2.5 w-2.5 text-white" />
                  </div>
                )}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-lg font-bold truncate">
                    {user?.firstName} {user?.lastName}
                  </h2>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${statusColors[status] ?? statusColors.draft}`}>
                    {statusLabels[status] ?? status}
                  </span>
                </div>
                <p className="text-sm text-muted-foreground mt-0.5 truncate">{user?.email}</p>
                {(provider?.displayTitle || provider?.providerCategory) ? (
                  <p className="text-xs text-primary mt-1 font-medium">
                    {[
                      provider?.displayTitle ? localizeMedicalTerm(provider.displayTitle, t, i18n.language) : null,
                      provider?.providerSubcategory
                        ? localizeCatalogGroup(t, provider.providerSubcategory)
                        : provider?.providerCategory
                          ? localizeCatalogCategory(t, provider.providerCategory, provider.providerCategory)
                          : null,
                    ].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
                {provider?.city && (
                  <p className="text-xs text-muted-foreground mt-0.5 flex items-center gap-1">
                    <MapPin className="h-3 w-3" />{provider.city}
                  </p>
                )}
              </div>
            </div>
            <Button size="sm" variant="outline" className="shrink-0 self-start gap-1.5 text-xs min-h-[36px]" onClick={() => onNavigate("personal")} data-testid="button-overview-edit-profile">
               <Edit className="h-3.5 w-3.5" />{t("provider_dashboard.edit", "Edit")}
            </Button>
          </div>
        </div>

        {/* Verification / visibility pills */}
        <div className="px-6 pb-4 flex flex-wrap gap-2">
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${provider?.isVerified ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400" : "border-border bg-muted/50 text-muted-foreground"}`}>
             <Shield className="h-3 w-3" />{provider?.isVerified ? t("provider_dashboard.verified_provider", "Verified provider") : t("provider_dashboard.not_yet_verified", "Not yet verified")}
          </span>
          <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${provider?.isPubliclyVisible !== false && ["approved", "active"].includes(status) ? "border-blue-300 bg-blue-50 text-blue-700 dark:border-blue-700 dark:bg-blue-950/40 dark:text-blue-400" : "border-border bg-muted/50 text-muted-foreground"}`}>
            <Globe className="h-3 w-3" />
             {provider?.isPubliclyVisible !== false && ["approved", "active"].includes(status) ? t("provider_dashboard.visible_to_patients", "Visible to members") : t("provider_dashboard.not_publicly_visible", "Not publicly visible")}
          </span>
          {provider?.licenseNumber && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border border-purple-300 bg-purple-50 text-purple-700 dark:border-purple-700 dark:bg-purple-950/40 dark:text-purple-400">
               <Award className="h-3 w-3" />{t("provider_dashboard.licensed", "Licensed")}
            </span>
          )}
        </div>
      </div>

      {/* Profile strength widget */}
      <ProfileStrength provider={provider} user={user} locked={locked} onOpenSection={onNavigate} />

      {/* Quick section navigation */}
      <div>
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">{t("provider_dashboard.profile_sections", "Profile Sections")}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {quickSections.map((sec) => {
            const isDocAlert = sec.id === "verification" && (flaggedCount > 0 || status === "action_required");
            return (
            <button
              key={sec.id}
              onClick={() => onNavigate(sec.id)}
              className={`flex items-center gap-3 p-3 rounded-xl border bg-card hover:shadow-sm transition-all text-left group ${
                isDocAlert
                  ? "border-rose-300 bg-rose-50/40 dark:border-rose-800 dark:bg-rose-950/20 hover:border-rose-400"
                  : "hover:border-primary/40"
              }`}
              data-testid={`button-overview-nav-${sec.id}`}
            >
              <div className={`h-9 w-9 rounded-lg flex items-center justify-center shrink-0 ${sec.color}`}>
                <sec.icon className="h-4 w-4" />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <p className="text-sm font-medium truncate">{sec.label}</p>
                  {flaggedCount > 0 && sec.id === "verification" && (
                    <Badge className="h-4 px-1.5 text-[10px] bg-rose-500 text-white border-0">{flaggedCount}</Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground truncate">{sec.description}</p>
              </div>
              <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/50 shrink-0 group-hover:text-primary transition-colors" />
            </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ── Main Component ─────────────────────────────────────────────────────────────
export function ProviderProfileTab({
  providerData,
  isUnderReview,
  activeSection: activeSectionProp,
  onSectionChange,
  openSection, // legacy compat
  focusDocType: focusDocTypeProp,
  onFocusDocHandled: onFocusDocHandledProp,
}: {
  providerData: any;
  isUnderReview?: boolean;
  activeSection?: ProfileSubSection;
  onSectionChange?: (s: ProfileSubSection) => void;
  openSection?: ProfileSection;
  focusDocType?: string | null;
  onFocusDocHandled?: () => void;
}) {
  const { user, refreshUser } = useAuth();
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const [localFocusDocType, setLocalFocusDocType] = useState<string | null>(null);
  const activeFocusDocType = focusDocTypeProp ?? localFocusDocType;
  const handleFocusDocHandled = () => {
    setLocalFocusDocType(null);
    onFocusDocHandledProp?.();
  };

  const { data: providerMe } = useQuery<any>({ queryKey: QK.providerMe(), staleTime: 30_000 });
  const provider = providerMe ?? providerData;

  // Normalize legacy openSection prop
  const activeSection = activeSectionProp ?? normalizeSection(openSection) ?? "overview";

  // Providers can always edit their profile — even during review.
  // Changes during review are flagged for the admin team automatically.
  const complianceLocked = false;

  // ── Push notification capability ─────────────────────────────────────────
  const [pushCap, setPushCap] = useState<{ supported: boolean; configured: boolean }>({ supported: false, configured: false });
  const [pushSubscribed, setPushSubscribed] = useState(false);

  useEffect(() => {
    getPushCapability().then((c) => setPushCap({ supported: c.supported, configured: c.configured }));
    getCurrentPushSubscription().then((sub) => setPushSubscribed(!!sub));
  }, []);

  // ── Queries ───────────────────────────────────────────────────────────────
  const { data: notifPrefs } = useQuery<any>({ queryKey: QK.notificationPreferences() });
  const { data: commsCaps } = useQuery<any>({ queryKey: QK.commsCapabilities() });
  type DbCategoryRow = {
    id: string;
    slug: string;
    name: string;
    isActive?: boolean;
    deletedAt?: string | null;
    specializations?: string[] | null;
    displayTitles?: string[] | null;
  };
  type DbCatalogGroupRow = {
    id: string;
    categoryId?: string | null;
    name: string;
    nameEn?: string | null;
    nameHu?: string | null;
    nameFa?: string | null;
    sortOrder?: number | null;
    isActive?: boolean;
    deletedAt?: string | null;
  };
  type DbSubServiceRow = {
    id: string;
    category?: string | null;
    catalogServiceId?: string | null;
    name: string;
    nameEn?: string | null;
    nameHu?: string | null;
    nameFa?: string | null;
    isActive?: boolean;
    deletedAt?: string | null;
  };
  const { data: dbCategories = [] } = useQuery<DbCategoryRow[]>({
    queryKey: ["/api/categories"],
    staleTime: 60_000,
  });
  const { data: dbCatalogGroups = [] } = useQuery<DbCatalogGroupRow[]>({
    queryKey: ["/api/catalog-services"],
    staleTime: 60_000,
  });
  const { data: dbSubServices = [] } = useQuery<DbSubServiceRow[]>({
    queryKey: ["/api/sub-services"],
    staleTime: 60_000,
  });
  const activeDbCategories = dbCategories.filter((c) => c && !c.deletedAt && c.isActive !== false && c.name?.trim());
  const activeDbGroups = dbCatalogGroups.filter((g) => g && !g.deletedAt && g.isActive !== false && g.name?.trim());
  const activeDbSubServices = dbSubServices.filter((s) => s && !s.deletedAt && s.isActive !== false && s.name?.trim());

  const findDbCategory = (nameOrSlug?: string | null) => {
    const key = String(nameOrSlug ?? "").trim().toLowerCase();
    if (!key) return undefined;
    return activeDbCategories.find(
      (c) => c.name?.trim().toLowerCase() === key || c.slug?.trim().toLowerCase() === key,
    );
  };
  const mergeUniqueOptions = (primary: readonly string[], extra: readonly string[], current?: string | null): string[] => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of [...primary, ...extra, ...(current ? [current] : [])]) {
      const val = String(raw ?? "").trim();
      if (!val) continue;
      const key = val.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(val);
    }
    return out;
  };
  const getGroupsForCategory = (cat?: DbCategoryRow): DbCatalogGroupRow[] => {
    if (!cat) return [];
    return activeDbGroups
      .filter((g) => g.categoryId === cat.id)
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name));
  };
  const findGroupInCategory = (cat?: DbCategoryRow, groupName?: string | null): DbCatalogGroupRow | undefined => {
    const key = String(groupName ?? "").trim().toLowerCase();
    if (!key) return undefined;
    return getGroupsForCategory(cat).find((g) => g.name.trim().toLowerCase() === key);
  };
  const getSubServicesForSelection = (cat?: DbCategoryRow, groupName?: string | null): DbSubServiceRow[] => {
    if (!cat) return [];
    const matchedGroup = findGroupInCategory(cat, groupName);
    if (matchedGroup) {
      const byGroup = activeDbSubServices.filter((s) => s.catalogServiceId === matchedGroup.id);
      if (byGroup.length > 0) return byGroup;
    }
    const catGroupIds = new Set(getGroupsForCategory(cat).map((g) => g.id));
    const slugKey = cat.slug.trim().toLowerCase();
    return activeDbSubServices.filter(
      (s) =>
        (s.catalogServiceId && catGroupIds.has(s.catalogServiceId)) ||
        (s.category?.trim().toLowerCase() === slugKey),
    );
  };
  const getCategoryLabel = (nameOrSlug?: string | null): string => {
    const raw = String(nameOrSlug ?? "").trim();
    if (!raw) return "";
    const cat = dbCategories.find(
      (c) => c.name?.trim().toLowerCase() === raw.toLowerCase() || c.slug?.trim().toLowerCase() === raw.toLowerCase(),
    );
    return cat
      ? localizeCatalogCategory(t, cat.slug, cat.name)
      : localizeCatalogCategory(t, raw, raw);
  };
  const getGroupLabel = (groupName?: string | null, cat?: DbCategoryRow): string => {
    const raw = String(groupName ?? "").trim();
    if (!raw) return "";
    const grp = cat
      ? findGroupInCategory(cat, raw)
      : activeDbGroups.find((g) => g.name.trim().toLowerCase() === raw.toLowerCase());
    if (grp) {
      return grp.nameEn || grp.nameHu || grp.nameFa
        ? localizeCatalogName(t, grp, i18n.language)
        : localizeCatalogGroup(t, grp.name);
    }
    return localizeCatalogGroup(t, raw);
  };
  const getSubServiceLabel = (subName?: string | null, cat?: DbCategoryRow): string => {
    const raw = String(subName ?? "").trim();
    if (!raw) return "";
    const slugKey = cat?.slug?.trim().toLowerCase();
    const sub = activeDbSubServices.find(
      (s) =>
        s.name.trim().toLowerCase() === raw.toLowerCase() &&
        (!slugKey || s.category?.trim().toLowerCase() === slugKey),
    ) ?? activeDbSubServices.find((s) => s.name.trim().toLowerCase() === raw.toLowerCase());
    return sub ? localizeCatalogName(t, sub, i18n.language) : localizeMedicalTerm(raw, t, i18n.language);
  };
  const providerCategoryOptions = mergeUniqueOptions(
    activeDbCategories.map((c) => c.name.trim()),
    [],
    provider?.providerCategory || null,
  );

  // ── Password form ─────────────────────────────────────────────────────────
  const [passwordForm, setPasswordForm] = useState({ currentPassword: "", newPassword: "", confirmPassword: "" });
  const [showPasswords, setShowPasswords] = useState({ current: false, new: false, confirm: false });

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 1 — Personal Information
  // Note: personal fields are NEVER locked (even under review)
  // ═══════════════════════════════════════════════════════════════════════════
  const [personalDraft, setPersonalDraft] = useState<{
    firstName: string; lastName: string; phone: string; city: string; timezone: string;
  } | null>(null);

  const personalData = personalDraft ?? {
    firstName: user?.firstName ?? "",
    lastName: user?.lastName ?? "",
    phone: (user as any)?.phone ?? "",
    city: (user as any)?.city ?? "",
    timezone: (user as any)?.timezone ?? "",
  };

  const savePersonalMutation = useMutation({
    mutationFn: async (data: typeof personalData) => {
      const res = await apiRequest("PATCH", "/api/auth/profile", data);
      return res.json();
    },
    onSuccess: async () => {
      await refreshUser();
      setPersonalDraft(null);
      toast({ title: t("provider_dashboard.personal_saved", "Personal info saved") });
    },
    onError: (e: any) => showErrorModal({ title: t("provider_dashboard.personal_save_failed", "Couldn't save personal info"), description: e?.message, context: "profile.personal" }),
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 1b — Mobile Number Verification
  // Stored separately on users.mobileNumber (required before submit-review)
  // ═══════════════════════════════════════════════════════════════════════════
  const [mobileDraft, setMobileDraft] = useState<string | null>(null);
  const [mobileValidationError, setMobileValidationError] = useState<string | null>(null);
  const currentMobile = (user as any)?.mobileNumber ?? "";
  const currentMobileVerified = Boolean((user as any)?.mobileVerified);
  const userCountryHint = (user as any)?.countryCode || "HU";
  const mobileValue = mobileDraft !== null ? mobileDraft : currentMobile;

  const saveMobileMutation = useMutation({
    mutationFn: async (rawMobileNumber: string) => {
      const normalized = normalizePhoneNumber(rawMobileNumber, userCountryHint);
      if (!normalized) {
        throw new Error(
          t(
            "mobile_verify.invalid_format",
            "Enter a valid mobile number including country code (e.g. +36201234567 or +989123456789).",
          ),
        );
      }
      const res = await apiRequest("PATCH", "/api/auth/profile", { mobileNumber: normalized });
      return res.json();
    },
    onSuccess: async (data: any) => {
      await refreshUser();
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/verify-mobile/status"] });
      setMobileDraft(null);
      setMobileValidationError(null);
      if (data?.mobileVerificationReset) {
        toast({
          title: t("provider_dashboard.mobile_saved", "Mobile number saved"),
          description: t(
            "mobile_verify.reset_notice",
            "Your previous verification was reset because you changed your number. Please verify the new number.",
          ),
        });
      } else {
        toast({ title: t("provider_dashboard.mobile_saved", "Mobile number saved") });
      }
    },
    onError: (e: any) => {
      setMobileValidationError(e?.message || null);
      toast({
        title: t("provider_dashboard.mobile_save_failed", "Couldn't save mobile number"),
        description: e?.message,
        variant: "destructive",
      });
    },
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 2 — Professional Information
  // License credentials are locked during review; soft fields are always editable
  // ═══════════════════════════════════════════════════════════════════════════
  const [proBioDraft, setProBioDraft] = useState<{
    bio: string; languages: string[]; yearsExperience: string; education: string;
    licenseNumber: string; licensingAuthority: string; licenseExpiryDate: string;
  } | null>(null);

  const proBioData = proBioDraft ?? {
    bio: provider?.bio ?? "",
    languages: Array.isArray(provider?.languages) ? provider.languages : [],
    yearsExperience: provider?.yearsExperience != null ? String(provider.yearsExperience) : "",
    education: provider?.education ?? "",
    licenseNumber: provider?.licenseNumber ?? "",
    licensingAuthority: provider?.licensingAuthority ?? "",
    licenseExpiryDate: toDateInputValue(provider?.licenseExpiryDate),
  };

  // ── Category / Specialization state ──────────────────────────────────────
  const [categoryDraft, setCategoryDraft] = useState<{
    providerCategory: string;
    providerSubcategory: string;
    providerSpecialization: string;
    displayTitle: string;
  } | null>(null);

  const categoryData = categoryDraft ?? {
    providerCategory: provider?.providerCategory ?? "",
    providerSubcategory: provider?.providerSubcategory ?? "",
    providerSpecialization: provider?.specialization ?? "",
    displayTitle: provider?.displayTitle ?? "",
  };

  // Category is locked once the provider is approved — changes require admin approval
  const providerStatus = provider?.status ?? "draft";
  const isCategoryLocked = ["approved", "active", "suspended", "deactivated"].includes(providerStatus);

  // ── Category change request (approved providers only) ─────────────────────
  // categoryUnlocked = true means the card is in inline-edit mode
  const [categoryUnlocked, setCategoryUnlocked] = useState(false);
  const [categoryChangeDraft, setCategoryChangeDraft] = useState<{
    newCategory: string; newSubcategory: string; newSpecialization: string; newDisplayTitle: string; reason: string;
  }>({ newCategory: "", newSubcategory: "", newSpecialization: "", newDisplayTitle: "", reason: "" });

  const requestCategoryChangeMutation = useMutation({
    mutationFn: async (data: { newCategory: string; newSubcategory: string; newSpecialization: string; newDisplayTitle: string; reason: string }) => {
      const res = await apiRequest("POST", "/api/provider/request-category-change", {
        requestedCategory: data.newCategory,
        requestedSubcategory: data.newSubcategory,
        requestedSpecialization: data.newSpecialization,
        requestedDisplayTitle: data.newDisplayTitle,
        reason: data.reason,
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error((err as any).message || "Request failed");
      }
      return res.json();
    },
    onSuccess: () => {
      void invalidateProviderProfile();
      setCategoryUnlocked(false);
      setCategoryChangeDraft({ newCategory: "", newSubcategory: "", newSpecialization: "", newDisplayTitle: "", reason: "" });
      toast({ title: t("provider_dashboard.change_request_submitted", "Change request submitted"), description: t("provider_dashboard.change_request_desc", "An admin will review and respond within 1–3 business days.") });
    },
    onError: (e: any) => toast({ title: t("provider_dashboard.request_failed", "Request failed"), description: e?.message, variant: "destructive" }),
  });

  const saveCategoryMutation = useMutation({
    mutationFn: async (data: typeof categoryData) => {
      const [setupRes, prefRes] = await Promise.all([
        apiRequest("POST", "/api/provider/setup", {
          providerCategory: data.providerCategory || null,
          providerSubcategory: data.providerSubcategory || null,
          specialization: data.providerSpecialization || null,
        }),
        apiRequest("PATCH", "/api/provider/preferences", {
          displayTitle: data.displayTitle || null,
        }),
      ]);
      if (!setupRes.ok) {
        const err = await setupRes.json().catch(() => ({}));
        throw new Error((err as any).message || "Failed to save category");
      }
      if (!prefRes.ok) {
        const err = await prefRes.json().catch(() => ({}));
        throw new Error((err as any).message || "Failed to save display title");
      }
      return { setup: await setupRes.json(), pref: await prefRes.json() };
    },
    onSuccess: () => {
      void invalidateProviderProfile();
      setCategoryDraft(null);
      toast({ title: t("provider_dashboard.category_saved", "Category & specialization saved") });
    },
    onError: (e: any) => toast({ title: t("provider_dashboard.category_save_failed", "Couldn't save category"), description: e?.message, variant: "destructive" }),
  });

  const saveProfessionalMutation = useMutation({
    mutationFn: async (data: typeof proBioData) => {
      const normalizedExpiry = data.licenseExpiryDate ? toDateInputValue(data.licenseExpiryDate) : "";
      const payload = {
        ...data,
        licenseExpiryDate: normalizedExpiry || null,
        yearsExperience: data.yearsExperience ? parseInt(data.yearsExperience) : 0,
      };
      const res = await apiRequest("POST", "/api/provider/setup", payload);
      return res.json();
    },
    onSuccess: async (_, variables) => {
      void invalidateProviderProfile();
      setProBioDraft(null);
      // Detect if license credentials changed — inform user that admin team will be notified
      const credentialsChanged =
        variables.licenseNumber !== (provider?.licenseNumber ?? "") ||
        variables.licensingAuthority !== (provider?.licensingAuthority ?? "") ||
        toDateInputValue(variables.licenseExpiryDate) !== toDateInputValue(provider?.licenseExpiryDate);
      if (credentialsChanged) {
        toast({
          title: t("provider_dashboard.professional_saved", "Professional info & credentials saved"),
          description: t("provider_dashboard.professional_saved_desc", "License credential changes have been recorded and the admin team will be informed."),
        });
      } else {
        toast({ title: t("provider_dashboard.professional_saved_short", "Professional info saved") });
      }
    },
    onError: (e: any) => showErrorModal({ title: t("provider_dashboard.professional_save_failed", "Couldn't save professional info"), description: e?.message, context: "profile.professional" }),
  });

  const toggleLanguage = (lang: string) => {
    setProBioDraft((d) => {
      const base = d ?? proBioData;
      const langs = base.languages.includes(lang) ? base.languages.filter((l: string) => l !== lang) : [...base.languages, lang];
      return { ...base, languages: langs };
    });
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 3 — Workplace & Location
  // ═══════════════════════════════════════════════════════════════════════════
  const [workplaceDraft, setWorkplaceDraft] = useState<{
    clinicName: string; primaryServiceLocation: string;
    clinicAddressLine1: string; clinicAddressLine2: string; city: string;
    state: string; clinicPostalCode: string; country: string;
    clinicFormattedAddress: string; clinicPlaceId: string;
    latitude: number | null; longitude: number | null;
    permanentAddressLine1: string; permanentAddressLine2: string; permanentCity: string;
    permanentStateRegion: string; permanentPostalCode: string; permanentCountry: string;
    taxId: string; invoicePrefix: string;
    maxTravelDistanceKm: string;
  } | null>(null);

  const parsedProviderLat = provider?.latitude != null ? Number(provider.latitude) : NaN;
  const parsedProviderLng = provider?.longitude != null ? Number(provider.longitude) : NaN;

  const workplaceData = workplaceDraft ?? {
    clinicName: provider?.clinicName ?? "",
    primaryServiceLocation: provider?.primaryServiceLocation ?? provider?.clinicFormattedAddress ?? "",
    clinicAddressLine1: provider?.clinicAddressLine1 ?? provider?.primaryServiceLocation ?? "",
    clinicAddressLine2: provider?.clinicAddressLine2 ?? "",
    city: provider?.city ?? (user as any)?.city ?? "",
    state: provider?.state ?? "",
    clinicPostalCode: provider?.clinicPostalCode ?? "",
    country: provider?.country ?? provider?.countryCode ?? user?.countryCode ?? "",
    clinicFormattedAddress: provider?.clinicFormattedAddress ?? "",
    clinicPlaceId: provider?.clinicPlaceId ?? "",
    latitude: Number.isFinite(parsedProviderLat) ? parsedProviderLat : null,
    longitude: Number.isFinite(parsedProviderLng) ? parsedProviderLng : null,
    permanentAddressLine1: provider?.permanentAddressLine1 ?? "",
    permanentAddressLine2: provider?.permanentAddressLine2 ?? "",
    permanentCity: provider?.permanentCity ?? "",
    permanentStateRegion: provider?.permanentStateRegion ?? "",
    permanentPostalCode: provider?.permanentPostalCode ?? "",
    permanentCountry: provider?.permanentCountry ?? "",
    taxId: (provider as any)?.taxId ?? "",
    invoicePrefix: (provider as any)?.invoicePrefix ?? "",
    maxTravelDistanceKm: provider?.maxTravelDistanceKm != null ? String(provider.maxTravelDistanceKm) : "",
  };

  const saveWorkplaceMutation = useMutation({
    mutationFn: async (data: typeof workplaceData) => {
      const assembledPractice =
        data.clinicFormattedAddress?.trim() ||
        formatStandardAddress({
          addressLine1: data.clinicAddressLine1,
          addressLine2: data.clinicAddressLine2,
          city: data.city,
          state: data.state,
          postalCode: data.clinicPostalCode,
          country: data.country,
        });
      const [setupRes, addrRes] = await Promise.all([
        apiRequest("POST", "/api/provider/setup", {
          clinicName: data.clinicName,
          primaryServiceLocation: assembledPractice || data.primaryServiceLocation,
          clinicAddressLine1: data.clinicAddressLine1.trim() || null,
          clinicAddressLine2: data.clinicAddressLine2.trim() || null,
          city: data.city.trim(),
          state: data.state.trim() || null,
          clinicPostalCode: data.clinicPostalCode.trim() || null,
          country: data.country.trim(),
          clinicFormattedAddress: assembledPractice || null,
          clinicPlaceId: data.clinicPlaceId || null,
          latitude: data.latitude != null ? String(data.latitude) : null,
          longitude: data.longitude != null ? String(data.longitude) : null,
          maxTravelDistanceKm: data.maxTravelDistanceKm ? parseInt(data.maxTravelDistanceKm, 10) : null,
        }),
        apiRequest("PATCH", "/api/provider/preferences", {
          permanentAddressLine1: data.permanentAddressLine1.trim() || null,
          permanentAddressLine2: data.permanentAddressLine2.trim() || null,
          permanentCity: data.permanentCity.trim() || null,
          permanentStateRegion: data.permanentStateRegion.trim() || null,
          permanentPostalCode: data.permanentPostalCode.trim() || null,
          permanentCountry: data.permanentCountry.trim() || null,
          taxId: data.taxId || null,
          invoicePrefix: data.invoicePrefix || null,
        }),
      ]);
      return { setup: await setupRes.json(), addr: await addrRes.json() };
    },
    onSuccess: async () => {
      void invalidateProviderProfile();
      setWorkplaceDraft(null);
      toast({ title: t("provider_dashboard.workplace_saved", "Workplace & location saved") });
    },
    onError: (e: any) => showErrorModal({ title: t("provider_dashboard.workplace_save_failed", "Couldn't save workplace"), description: e?.message, context: "profile.workplace" }),
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 4 — Service Delivery
  // ═══════════════════════════════════════════════════════════════════════════
  const [servicesDraft, setServicesDraft] = useState<{
    serviceModes: string[];
  } | null>(null);

  const servicesData = servicesDraft ?? {
    serviceModes: Array.isArray(provider?.serviceModes) ? provider.serviceModes : [],
  };

  const saveServicesMutation = useMutation({
    mutationFn: async (data: typeof servicesData) => {
      const res = await apiRequest("POST", "/api/provider/setup", { serviceModes: data.serviceModes });
      return res.json();
    },
    onSuccess: async () => {
      void invalidateProviderProfile();
      setServicesDraft(null);
      toast({ title: t("provider_dashboard.service_delivery_saved", "Service delivery settings saved") });
    },
    onError: (e: any) => showErrorModal({ title: t("provider_dashboard.service_delivery_failed", "Couldn't save service delivery"), description: e?.message, context: "profile.services" }),
  });

  const toggleServiceMode = (mode: string) => {
    setServicesDraft((d) => {
      const base = d ?? servicesData;
      const modes = base.serviceModes.includes(mode) ? base.serviceModes.filter((m: string) => m !== mode) : [...base.serviceModes, mode];
      return { ...base, serviceModes: modes };
    });
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 6 — Settings & Preferences
  // Settings fields are NEVER locked — always editable
  // Currency: users.preferredCurrency is the single source of truth (display currency)
  // ═══════════════════════════════════════════════════════════════════════════
  const PAYMENT_METHOD_OPTIONS = [
    { value: "card", labelKey: "provider_sweep.payment.card", fallback: "Credit / Debit Card" },
    { value: "cash", labelKey: "provider_sweep.payment.cash", fallback: "Cash" },
    { value: "bank_transfer", labelKey: "provider_sweep.payment.bank_transfer", fallback: "Bank Transfer" },
    { value: "insurance", labelKey: "provider_sweep.payment.insurance", fallback: "Insurance" },
  ];

  const [prefDraft, setPrefDraft] = useState<{
    paymentMethods: string[];
    preferredContactMethod: string;
    onCallAvailability: boolean;
    maxPatientsPerDay: string;
    emergencyContact: string;
  } | null>(null);

  const prefData = prefDraft ?? {
    paymentMethods: Array.isArray(provider?.paymentMethods) ? provider.paymentMethods : [],
    preferredContactMethod: provider?.preferredContactMethod || "email",
    onCallAvailability: !!provider?.onCallAvailability,
    maxPatientsPerDay: provider?.maxPatientsPerDay ? String(provider.maxPatientsPerDay) : "",
    emergencyContact: provider?.emergencyContact || "",
  };

  const savePreferencesMutation = useMutation({
    mutationFn: async (data: Record<string, unknown>) => {
      const res = await apiRequest("PATCH", "/api/provider/preferences", data);
      return res.json();
    },
    onSuccess: async () => {
      await refreshUser();
      void invalidateProviderProfile();
      toast({ title: t("provider_dashboard.practice_settings_saved", "Practice settings saved") });
      setPrefDraft(null);
    },
    onError: (err: any) => toast({ title: t("common.error", "Error"), description: err?.message || t("provider_dashboard.preferences_save_failed", "Failed to save preferences"), variant: "destructive" }),
  });

  const updateNotifPrefs = useMutation({
    mutationFn: async (patch: Record<string, any>) => apiRequest("PATCH", "/api/notification-preferences", patch),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: QK.notificationPreferences() }),
    onError: () => showErrorModal({ title: t("provider_dashboard.notification_save_failed", "Failed to save notification preference"), context: "provider.updateNotifPrefs" }),
  });

  // Display currency — users.preferredCurrency is the single authority
  const updateCurrencyMutation = useMutation({
    mutationFn: async (preferredCurrency: string) => {
      await apiRequest("PATCH", "/api/auth/profile", { preferredCurrency });
      return preferredCurrency;
    },
    onSuccess: async (preferredCurrency: string) => {
      try {
        window.localStorage.setItem("preferredCurrency", preferredCurrency);
        window.dispatchEvent(new Event("goldenlife:currency-change"));
      } catch {
        // ignore storage errors
      }
      await refreshUser();
      toast({ title: t("provider_dashboard.currency_updated", "Display currency updated") });
    },
    onError: (e: any) => showErrorModal({ title: t("provider_dashboard.currency_update_failed", "Failed to update currency"), description: e?.message, context: "provider.updateCurrency" }),
  });

  const updateCountryMutation = useMutation({
    mutationFn: async (countryCode: "HU" | "IR") => apiRequest("PATCH", "/api/auth/profile", { countryCode }),
    onSuccess: () => {
      queryClient.invalidateQueries();
      toast({ title: t("provider_dashboard.country_updated", "Country updated") });
    },
    onError: (e: any) => showErrorModal({ title: t("provider_dashboard.country_update_failed", "Failed to switch country"), description: e?.message, context: "provider.updateCountry" }),
  });

  const togglePush = async (on: boolean) => {
    try {
      if (on) {
        const r = await subscribeToPush();
        if (!r.ok) {
          toast({
            title: t("provider_dashboard.push_not_enabled", "Browser push unavailable"),
            description: r.reason,
            variant: "destructive",
          });
          return;
        }
        setPushSubscribed(true);
        updateNotifPrefs.mutate({ pushEnabled: true });
        toast({ title: t("provider_dashboard.push_enabled", "Push notifications enabled") });
      } else {
        await unsubscribeFromPush();
        setPushSubscribed(false);
        updateNotifPrefs.mutate({ pushEnabled: false });
        toast({ title: t("provider_dashboard.push_disabled", "Push notifications disabled") });
      }
    } catch (e: any) {
      showErrorModal({ title: t("provider_dashboard.push_toggle_failed", "Push toggle failed"), description: e?.message, context: "provider.togglePush" });
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 7 — Account Security
  // ═══════════════════════════════════════════════════════════════════════════
  const isGoogleOnly = (user as any)?.authProvider === "google";

  const changePasswordMutation = useMutation({
    mutationFn: async (data: typeof passwordForm) => {
      const payload = isGoogleOnly
        ? { newPassword: data.newPassword }
        : { currentPassword: data.currentPassword, newPassword: data.newPassword };
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to change password");
      }
      return response.json();
    },
    onSuccess: async () => {
      setPasswordForm({ currentPassword: "", newPassword: "", confirmPassword: "" });
      await refreshUser();
      toast({
        title: isGoogleOnly
          ? t("provider_dashboard.password_set", "Password set")
          : t("provider_dashboard.password_changed", "Password changed"),
        description: isGoogleOnly
          ? t("provider_dashboard.password_set_desc", "You can now sign in with Google or your email and password.")
          : t("provider_dashboard.password_changed_desc", "Your password has been updated."),
      });
    },
    onError: (error: any) => showErrorModal({ title: t("provider_dashboard.password_change_failed", "Couldn't change password"), description: error.message, context: "provider.changePassword" }),
  });

  const handlePasswordSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      showErrorModal({ title: t("provider_dashboard.passwords_mismatch", "Passwords don't match"), description: t("provider_dashboard.passwords_mismatch_desc", "New passwords do not match."), context: "provider.passwordMismatch" });
      return;
    }
    if (passwordForm.newPassword.length < 8) {
      showErrorModal({ title: t("provider_dashboard.password_too_short", "Password too short"), description: t("provider_dashboard.password_too_short_desc", "Password must be at least 8 characters."), context: "provider.passwordTooShort" });
      return;
    }
    changePasswordMutation.mutate(passwordForm);
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // RENDER HELPERS
  // ═══════════════════════════════════════════════════════════════════════════
  const navigate = onSectionChange;

  // ── Under-review banner ───────────────────────────────────────────────────
  const ReviewBanner = () => (
    <div className="flex items-start gap-3 rounded-xl border border-blue-500/40 bg-blue-500/8 px-4 py-3.5 text-sm mb-4" data-testid="banner-profile-review">
      <Info className="h-4 w-4 text-blue-600 dark:text-blue-400 mt-0.5 shrink-0" />
      <div>
        <p className="font-semibold text-blue-700 dark:text-blue-300">{t("provider_dashboard.profile_under_review", "Profile is under review")}</p>
        <p className="text-blue-700/80 dark:text-blue-400/80 text-xs mt-0.5">
          {t("provider_dashboard.profile_under_review_desc", "You can still update any section. Changes you make will be flagged for the admin team to re-check.")}
        </p>
      </div>
    </div>
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION PANELS
  // ═══════════════════════════════════════════════════════════════════════════

  const renderPersonal = () => (
    <div>
      <SectionHeader icon={User} color="bg-blue-500/10 text-blue-600" title={t("provider_dashboard.personal_information", "Personal Information")} description={t("provider_dashboard.personal_information_desc", "Your name, contact details, profile photo, and city")} />
      <div className="space-y-5">
        {/* Avatar — display only; upload via Documents → Profile Photo */}
        <div className="flex items-center gap-4">
          <AvatarSM
            src={(user as any)?.avatarUrl}
            name={`${user?.firstName ?? ""} ${user?.lastName ?? ""}`.trim()}
            className="h-16 w-16 text-lg shrink-0"
          />
          <div>
            <p className="text-sm font-medium">{user?.firstName} {user?.lastName}</p>
            <p className="text-xs text-muted-foreground">{user?.email}</p>
            <p className="text-xs text-muted-foreground mt-1">{t("provider_dashboard.change_photo_hint", "To change your photo, go to")} <strong>{t("provider_dashboard.documents_profile_photo", "Documents → Profile Photo")}</strong></p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label htmlFor="firstName">{t("provider_dashboard.first_name", "First Name")}</Label>
            <Input id="firstName" value={personalData.firstName}
              onChange={(e) => setPersonalDraft((d) => ({ ...(d ?? personalData), firstName: e.target.value }))}
              data-testid="input-first-name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="lastName">{t("provider_dashboard.last_name", "Last Name")}</Label>
            <Input id="lastName" value={personalData.lastName}
              onChange={(e) => setPersonalDraft((d) => ({ ...(d ?? personalData), lastName: e.target.value }))}
              data-testid="input-last-name" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="phone">{t("provider_dashboard.phone_number", "Phone Number")}</Label>
            <Input id="phone" value={personalData.phone}
              onChange={(e) => setPersonalDraft((d) => ({ ...(d ?? personalData), phone: e.target.value }))}
              placeholder="+1 555 000 0000" data-testid="input-phone" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="city">{t("provider_dashboard.city", "City")}</Label>
            <Input id="city" value={personalData.city}
              onChange={(e) => setPersonalDraft((d) => ({ ...(d ?? personalData), city: e.target.value }))}
              placeholder={t("provider_dashboard.city_placeholder", "Budapest")} data-testid="input-city" />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="timezone">{t("provider_dashboard.timezone", "Timezone")}</Label>
            <p className="text-xs text-muted-foreground">
              {t("provider_dashboard.timezone_help", "Used for accurate slot scheduling and appointment times. Select the timezone where you practice.")}
            </p>
            <Select
              value={personalData.timezone || "_none"}
              onValueChange={(v) =>
                setPersonalDraft((d) => ({ ...(d ?? personalData), timezone: v === "_none" ? "" : v }))
              }
            >
              <SelectTrigger id="timezone" data-testid="select-timezone">
                <SelectValue placeholder={t("provider_dashboard.select_timezone", "Select your timezone…")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="_none">{t("provider_dashboard.timezone_not_set", "— Not set (platform will infer from country) —")}</SelectItem>
                <SelectItem value="Europe/Budapest">{t("provider_dashboard.tz_budapest", "Europe/Budapest — Hungary (CEST/CET)")}</SelectItem>
                <SelectItem value="Asia/Tehran">{t("provider_dashboard.tz_tehran", "Asia/Tehran — Iran (IRST/IRDT)")}</SelectItem>
                <SelectItem value="UTC">{t("provider_dashboard.tz_utc", "UTC — Coordinated Universal Time")}</SelectItem>
                <SelectItem value="Europe/London">{t("provider_dashboard.tz_london", "Europe/London — UK (GMT/BST)")}</SelectItem>
                <SelectItem value="Europe/Berlin">{t("provider_dashboard.tz_berlin", "Europe/Berlin — Germany/Central Europe (CET/CEST)")}</SelectItem>
                <SelectItem value="Europe/Paris">{t("provider_dashboard.tz_paris", "Europe/Paris — France/Belgium (CET/CEST)")}</SelectItem>
                <SelectItem value="Europe/Rome">{t("provider_dashboard.tz_rome", "Europe/Rome — Italy (CET/CEST)")}</SelectItem>
                <SelectItem value="Europe/Athens">{t("provider_dashboard.tz_athens", "Europe/Athens — Greece/Eastern Europe (EET/EEST)")}</SelectItem>
                <SelectItem value="Europe/Istanbul">{t("provider_dashboard.tz_istanbul", "Europe/Istanbul — Turkey (TRT)")}</SelectItem>
                <SelectItem value="Asia/Dubai">{t("provider_dashboard.tz_dubai", "Asia/Dubai — UAE/Gulf (GST)")}</SelectItem>
                <SelectItem value="Asia/Riyadh">{t("provider_dashboard.tz_riyadh", "Asia/Riyadh — Saudi Arabia (AST)")}</SelectItem>
                <SelectItem value="Asia/Kolkata">{t("provider_dashboard.tz_kolkata", "Asia/Kolkata — India (IST)")}</SelectItem>
                <SelectItem value="Asia/Singapore">{t("provider_dashboard.tz_singapore", "Asia/Singapore — Singapore/Malaysia (SGT)")}</SelectItem>
                <SelectItem value="Asia/Tokyo">{t("provider_dashboard.tz_tokyo", "Asia/Tokyo — Japan (JST)")}</SelectItem>
                <SelectItem value="Australia/Sydney">{t("provider_dashboard.tz_sydney", "Australia/Sydney — Sydney (AEDT/AEST)")}</SelectItem>
                <SelectItem value="America/New_York">{t("provider_dashboard.tz_new_york", "America/New_York — US Eastern (ET)")}</SelectItem>
                <SelectItem value="America/Chicago">{t("provider_dashboard.tz_chicago", "America/Chicago — US Central (CT)")}</SelectItem>
                <SelectItem value="America/Denver">{t("provider_dashboard.tz_denver", "America/Denver — US Mountain (MT)")}</SelectItem>
                <SelectItem value="America/Los_Angeles">{t("provider_dashboard.tz_los_angeles", "America/Los_Angeles — US Pacific (PT)")}</SelectItem>
                <SelectItem value="America/Toronto">{t("provider_dashboard.tz_toronto", "America/Toronto — Canada Eastern (ET)")}</SelectItem>
                <SelectItem value="America/Sao_Paulo">{t("provider_dashboard.tz_sao_paulo", "America/Sao_Paulo — Brazil (BRT)")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button size="sm" onClick={() => savePersonalMutation.mutate(personalData)}
            disabled={savePersonalMutation.isPending || !personalDraft} data-testid="button-save-personal">
            {savePersonalMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
             {t("provider_dashboard.save_personal_info", "Save Personal Info")}
          </Button>
        </div>
      </div>
    </div>
  );

  const renderProfessional = () => {
    return (
    <div>
       <SectionHeader icon={Briefcase} color="bg-indigo-500/10 text-indigo-600" title={t("provider_dashboard.professional_information", "Professional Information")} description={t("provider_dashboard.professional_information_desc", "Bio, specialization, experience, languages, and credential titles")} />
      <div className="space-y-6">

        {/* ── Provider Category and Specialization ─────────────────────── */}
        {(() => {
          // ── LOCKED: approved / active / suspended / deactivated ─────────
          if (isCategoryLocked) {
            const pendingCategory = (provider as any)?.pendingProviderCategory as string | undefined;
            const pendingSubcat = (provider as any)?.pendingProviderSubcategory as string | undefined;
            const pendingSpecialization = (provider as any)?.pendingSpecialization as string | undefined;
            const pendingDisplayTitle = (provider as any)?.pendingDisplayTitle as string | undefined;
            const hasPending = !!(pendingCategory || pendingSubcat || pendingSpecialization || pendingDisplayTitle);
            // Fall back to the provider's current category so the Group (Sub-Category),
            // Sub-Service (Specialization), and Display Title selects stay visible even
            // when the provider only wants to change those fields.
            const effectiveEditCategory = categoryChangeDraft.newCategory || provider?.providerCategory || "";
            const effectiveEditSubcat   = categoryChangeDraft.newSubcategory || provider?.providerSubcategory || "";
            const editDbCat = findDbCategory(effectiveEditCategory);
            const editGroupRows = getGroupsForCategory(editDbCat);
            const editSubServiceRows = getSubServicesForSelection(editDbCat, effectiveEditSubcat);
            const editAdminSpecs = Array.isArray(editDbCat?.specializations) ? editDbCat.specializations : [];
            const editAdminTitles = Array.isArray(editDbCat?.displayTitles) ? editDbCat.displayTitles : [];
            const isSameEditCategory = effectiveEditCategory === (provider?.providerCategory ?? "");
            const editGroupOptions = mergeUniqueOptions(
              editGroupRows.map((g) => g.name),
              [],
              categoryChangeDraft.newSubcategory || (isSameEditCategory ? provider?.providerSubcategory : ""),
            );
            const editSpecOptions = mergeUniqueOptions(
              editAdminSpecs,
              editSubServiceRows.map((s) => s.name),
              categoryChangeDraft.newSpecialization || (isSameEditCategory ? (provider as any)?.specialization : ""),
            );
            const editTitleOptions = mergeUniqueOptions(
              editAdminTitles,
              [],
              categoryChangeDraft.newDisplayTitle || (isSameEditCategory ? (provider as any)?.displayTitle : ""),
            );

            return (
              <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 p-4 space-y-4 bg-indigo-50/30 dark:bg-indigo-950/10">

                {/* ── Header row ─────────────────────────────────────────── */}
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold flex items-center gap-2">
                      <Stethoscope className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                       {t("provider_dashboard.category_specialization", "Provider Category and Specialization")}
                      {!categoryUnlocked && <Lock className="h-3.5 w-3.5 text-amber-500" />}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {categoryUnlocked
                         ? t("provider_dashboard.category_edit_help", "Edit any combination of category, specialization, or display title below, then click Submit for admin review.")
                         : t("provider_dashboard.category_locked_help", "Category, specialization, and display title are locked after approval. Click Unlock to request a change — an admin will review within 1–3 business days.")}
                    </p>
                  </div>
                  {!categoryUnlocked && (
                    <Button size="sm" variant="outline"
                      onClick={() => {
                        setCategoryChangeDraft({
                          newCategory: provider?.providerCategory ?? "",
                          newSubcategory: provider?.providerSubcategory ?? "",
                          newSpecialization: (provider as any)?.specialization ?? "",
                          newDisplayTitle: (provider as any)?.displayTitle ?? "",
                          reason: "",
                        });
                        setCategoryUnlocked(true);
                      }}
                      disabled={hasPending}
                      data-testid="button-unlock-category"
                    >
                      <Lock className="h-3.5 w-3.5 mr-1.5" />
                       {hasPending ? t("provider_dashboard.change_pending", "Change Pending…") : t("provider_dashboard.unlock", "Unlock")}
                    </Button>
                  )}
                </div>

                {/* ── Pending banner (always visible if pending) ─────────── */}
                {hasPending && (
                  <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-800 p-3">
                    <AlertTriangle className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
                    <div className="space-y-0.5">
                       <p className="text-xs font-semibold text-amber-800 dark:text-amber-200">{t("provider_dashboard.profile_change_pending", "Profile change pending admin review")}</p>
                      {pendingCategory && (
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                           {t("provider_dashboard.category_label", "Category")}: <span className="font-medium">{getCategoryLabel(pendingCategory)}</span>
                          {pendingSubcat && <> → <span className="font-medium">{getGroupLabel(pendingSubcat, findDbCategory(pendingCategory))}</span></>}
                        </p>
                      )}
                      {!pendingCategory && pendingSubcat && (
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                           {t("provider_dashboard.subcategory", "Sub-Category")}: <span className="font-medium">{getGroupLabel(pendingSubcat, findDbCategory(provider?.providerCategory))}</span>
                        </p>
                      )}
                      {pendingSpecialization && (
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                           {t("provider_dashboard.specialization", "Specialization")}: <span className="font-medium">{getSubServiceLabel(pendingSpecialization, findDbCategory(pendingCategory || provider?.providerCategory))}</span>
                        </p>
                      )}
                      {pendingDisplayTitle && (
                        <p className="text-xs text-amber-700 dark:text-amber-300">
                           {t("provider_dashboard.display_title", "Display Title")}: <span className="font-medium">{pendingDisplayTitle}</span>
                        </p>
                      )}
                       <p className="text-xs text-amber-700/70 dark:text-amber-400/70 pt-0.5">{t("provider_dashboard.current_values_until_approved", "Your current values stay active until this is approved.")}</p>
                    </div>
                  </div>
                )}

                {categoryUnlocked ? (
                  /* ── Inline edit mode ──────────────────────────────────── */
                  <div className="space-y-3">
                    <div className="space-y-1.5">
                       <Label>{t("provider_dashboard.new_category", "New Category")} <span className="text-muted-foreground text-xs">({t("provider_dashboard.optional_specialization_title", "optional if only changing specialization/title")})</span></Label>
                      <Select
                        value={categoryChangeDraft.newCategory || "__none__"}
                        onValueChange={(v) => setCategoryChangeDraft(d => {
                          const nextCategory = v === "__none__" ? "" : v;
                          const changed = nextCategory !== d.newCategory;
                          return {
                            ...d,
                            newCategory: nextCategory,
                            newSubcategory: changed ? "" : d.newSubcategory,
                            newSpecialization: changed ? "" : d.newSpecialization,
                            newDisplayTitle: changed ? "" : d.newDisplayTitle,
                          };
                        })}
                      >
                        <SelectTrigger data-testid="select-new-category">
                           <SelectValue placeholder={t("provider_dashboard.select_new_category", "Select new category...")} />
                        </SelectTrigger>
                        <SelectContent>
                           <SelectItem value="__none__">— {t("provider_dashboard.select_category", "Select category")} —</SelectItem>
                          {providerCategoryOptions.map((catName) => (
                            <SelectItem key={catName} value={catName}>{getCategoryLabel(catName)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>

                    {effectiveEditCategory && (
                      <div className="space-y-3">
                        <div className="space-y-1.5">
                          <Label>{t("provider_dashboard.new_subcategory", "New Sub-Category")}</Label>
                          {editGroupRows.length > 0 ? (
                            <Select
                              value={categoryChangeDraft.newSubcategory || "__none__"}
                              onValueChange={(v) => setCategoryChangeDraft(d => ({ ...d, newSubcategory: v === "__none__" ? "" : v, newSpecialization: "" }))}
                            >
                              <SelectTrigger data-testid="select-new-subcategory">
                                <SelectValue placeholder={t("provider_dashboard.select_subcategory", "Select sub-category...")} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">— {t("provider_dashboard.none", "None")} —</SelectItem>
                                {editGroupOptions.map((grpName) => (
                                  <SelectItem key={grpName} value={grpName}>{getGroupLabel(grpName, editDbCat)}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              value={categoryChangeDraft.newSubcategory}
                              onChange={(e) => setCategoryChangeDraft(d => ({ ...d, newSubcategory: e.target.value }))}
                              placeholder={t("provider_dashboard.enter_subcategory", "Enter sub-category")}
                              data-testid="input-new-subcategory"
                            />
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <Label>{t("provider_dashboard.new_specialization", "New Specialization")}</Label>
                          {editAdminSpecs.length > 0 || editSubServiceRows.length > 0 ? (
                            <Select
                              value={categoryChangeDraft.newSpecialization || "__none__"}
                              onValueChange={(v) => setCategoryChangeDraft(d => ({ ...d, newSpecialization: v === "__none__" ? "" : v }))}
                            >
                              <SelectTrigger data-testid="select-new-specialization">
                                <SelectValue placeholder={t("provider_dashboard.select_specialization", "Select specialization...")} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">— {t("provider_dashboard.none", "None")} —</SelectItem>
                                {editSpecOptions.map((sp) => (
                                  <SelectItem key={sp} value={sp}>{getSubServiceLabel(sp, editDbCat)}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              value={categoryChangeDraft.newSpecialization}
                              onChange={(e) => setCategoryChangeDraft(d => ({ ...d, newSpecialization: e.target.value }))}
                              placeholder={t("provider_dashboard.enter_specialization", "Enter specialization")}
                              data-testid="input-new-specialization"
                            />
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <Label>{t("provider_dashboard.new_display_title", "New Display Title")}</Label>
                          <p className="text-xs text-muted-foreground">{t("provider_dashboard.display_title_help", 'Title shown on your public provider card (e.g. "Dr.", "Physiotherapist").')}</p>
                          {editAdminTitles.length > 0 ? (
                            <Select
                              value={categoryChangeDraft.newDisplayTitle || "__none__"}
                              onValueChange={(v) => setCategoryChangeDraft(d => ({ ...d, newDisplayTitle: v === "__none__" ? "" : v }))}
                            >
                              <SelectTrigger data-testid="select-new-display-title">
                                <SelectValue placeholder={t("provider_dashboard.select_display_title", "Select display title...")} />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="__none__">— {t("provider_dashboard.none", "None")} —</SelectItem>
                                {editTitleOptions.map((titleOpt) => (
                                  <SelectItem key={titleOpt} value={titleOpt}>{localizeMedicalTerm(titleOpt, t, i18n.language)}</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          ) : (
                            <Input
                              value={categoryChangeDraft.newDisplayTitle}
                              onChange={(e) => setCategoryChangeDraft(d => ({ ...d, newDisplayTitle: e.target.value }))}
                              placeholder={t("provider_dashboard.enter_display_title", "e.g. Specialist, Optometrist")}
                              data-testid="input-new-display-title"
                            />
                          )}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                       <Label>{t("provider_dashboard.reason", "Reason")} <span className="text-muted-foreground text-xs">({t("provider_dashboard.optional_helpful", "optional but helpful")})</span></Label>
                      <Textarea rows={2}
                         placeholder={t("provider_dashboard.category_reason_placeholder", "e.g. completed additional training, expanding scope of practice...")}
                        value={categoryChangeDraft.reason}
                        onChange={(e) => setCategoryChangeDraft(d => ({ ...d, reason: e.target.value }))}
                        data-testid="input-category-change-reason"
                      />
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <Button size="sm" variant="outline"
                        onClick={() => { setCategoryUnlocked(false); setCategoryChangeDraft({ newCategory: "", newSubcategory: "", newSpecialization: "", newDisplayTitle: "", reason: "" }); }}
                        data-testid="button-cancel-category-change"
                      >
                         {t("common.cancel", "Cancel")}
                      </Button>
                      <Button size="sm"
                        onClick={() => requestCategoryChangeMutation.mutate(categoryChangeDraft)}
                        disabled={
                          requestCategoryChangeMutation.isPending ||
                          (
                            categoryChangeDraft.newCategory === (provider?.providerCategory ?? "") &&
                            categoryChangeDraft.newSubcategory === (provider?.providerSubcategory ?? "") &&
                            categoryChangeDraft.newSpecialization === ((provider as any)?.specialization ?? "") &&
                            categoryChangeDraft.newDisplayTitle === ((provider as any)?.displayTitle ?? "")
                          )
                        }
                        data-testid="button-submit-category-change"
                      >
                        {requestCategoryChangeMutation.isPending
                          ? <Loader2 className="h-4 w-4 animate-spin mr-2" />
                          : <CheckCircle className="h-4 w-4 mr-2" />}
                         {t("provider_dashboard.submit_admin_review", "Submit for Admin Review")}
                      </Button>
                    </div>
                  </div>
                ) : (
                  /* ── Read-only view ─────────────────────────────────────── */
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                       <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t("provider_dashboard.category_label", "Category")}</p>
                       <p className="text-sm font-medium">{provider?.providerCategory ? getCategoryLabel(provider.providerCategory) : <span className="italic text-muted-foreground/60">{t("provider_dashboard.not_set", "Not set")}</span>}</p>
                    </div>
                    <div>
                       <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t("provider_dashboard.subcategory", "Sub-Category")}</p>
                       <p className="text-sm font-medium">{provider?.providerSubcategory ? getGroupLabel(provider.providerSubcategory, findDbCategory(provider?.providerCategory)) : <span className="italic text-muted-foreground/60">{t("provider_dashboard.not_set", "Not set")}</span>}</p>
                    </div>
                    <div>
                       <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t("provider_dashboard.specialization", "Specialization")}</p>
                       <p className="text-sm font-medium">{provider?.specialization ? getSubServiceLabel(provider.specialization, findDbCategory(provider?.providerCategory)) : <span className="italic text-muted-foreground/60">{t("provider_dashboard.not_set", "Not set")}</span>}</p>
                    </div>
                    <div>
                       <p className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t("provider_dashboard.display_title", "Display Title")}</p>
                       <p className="text-sm font-medium">{provider?.displayTitle ? localizeMedicalTerm(provider.displayTitle, t, i18n.language) : <span className="italic text-muted-foreground/60">{t("provider_dashboard.not_set", "Not set")}</span>}</p>
                    </div>
                  </div>
                )}
              </div>
            );
          }

          // ── UNLOCKED: editable selects (not yet approved) ───────────────
          const selDbCat = findDbCategory(categoryData.providerCategory);
          const selGroupRows = getGroupsForCategory(selDbCat);
          const selSubServiceRows = getSubServicesForSelection(selDbCat, categoryData.providerSubcategory);
          const selAdminSpecs = Array.isArray(selDbCat?.specializations) ? selDbCat.specializations : [];
          const selAdminTitles = Array.isArray(selDbCat?.displayTitles) ? selDbCat.displayTitles : [];
          const selGroupOptions = mergeUniqueOptions(
            selGroupRows.map((g) => g.name),
            [],
            categoryData.providerSubcategory,
          );
          const selSpecOptions = mergeUniqueOptions(
            selAdminSpecs,
            selSubServiceRows.map((s) => s.name),
            categoryData.providerSpecialization,
          );
          const selTitleOptions = mergeUniqueOptions(
            selAdminTitles,
            [],
            categoryData.displayTitle,
          );
          return (
            <div className="rounded-xl border border-indigo-200 dark:border-indigo-800 p-4 space-y-4 bg-indigo-50/30 dark:bg-indigo-950/10">
              <div>
                <p className="text-sm font-semibold flex items-center gap-2">
                  <Stethoscope className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
                   {t("provider_dashboard.category_specialization", "Provider Category and Specialization")}
                </p>
                 <p className="text-xs text-muted-foreground mt-0.5">{t("provider_dashboard.category_help", "Select your professional category, sub-category, and specialization. This appears on your public profile and helps members find you.")}</p>
              </div>

              <div className="space-y-1.5">
                 <Label>{t("provider_dashboard.provider_category", "Provider Category")} <span className="text-destructive">*</span></Label>
                <Select
                  value={categoryData.providerCategory || "__none__"}
                  onValueChange={(v) => {
                    const val = v === "__none__" ? "" : v;
                    const changed = val !== categoryData.providerCategory;
                    setCategoryDraft((_d) => ({
                      providerCategory: val,
                      providerSubcategory: changed ? "" : categoryData.providerSubcategory,
                      providerSpecialization: changed ? "" : categoryData.providerSpecialization,
                      displayTitle: changed ? "" : categoryData.displayTitle,
                    }));
                  }}
                >
                  <SelectTrigger data-testid="select-provider-category">
                   <SelectValue placeholder={t("provider_dashboard.select_your_category", "Select your category...")} />
                  </SelectTrigger>
                  <SelectContent>
                   <SelectItem value="__none__">— {t("provider_dashboard.select_category", "Select category")} —</SelectItem>
                    {providerCategoryOptions.map((catName) => (
                      <SelectItem key={catName} value={catName}>{getCategoryLabel(catName)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {categoryData.providerCategory && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label>{t("provider_dashboard.subcategory", "Sub-Category")} {selGroupRows.length > 0 && <span className="text-destructive">*</span>}</Label>
                    {selGroupRows.length > 0 ? (
                      <Select
                        value={categoryData.providerSubcategory || "__none__"}
                        onValueChange={(v) => {
                          const val = v === "__none__" ? "" : v;
                          setCategoryDraft((_d) => ({ ...(categoryDraft ?? categoryData), providerSubcategory: val, providerSpecialization: "" }));
                        }}
                      >
                        <SelectTrigger data-testid="select-provider-subcategory">
                          <SelectValue placeholder={t("provider_dashboard.select_subcategory", "Select sub-category...")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">— {t("provider_dashboard.select_subcategory", "Select sub-category")} —</SelectItem>
                          {selGroupOptions.map((grpName) => (
                            <SelectItem key={grpName} value={grpName}>{getGroupLabel(grpName, selDbCat)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={categoryData.providerSubcategory}
                        onChange={(e) => setCategoryDraft((_d) => ({ ...(categoryDraft ?? categoryData), providerSubcategory: e.target.value }))}
                        placeholder={t("provider_dashboard.enter_subcategory", "Enter sub-category")}
                        data-testid="input-provider-subcategory"
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label>{t("provider_dashboard.specialization", "Specialization")} <span className="text-destructive">*</span></Label>
                    {selAdminSpecs.length > 0 || selSubServiceRows.length > 0 ? (
                      <Select
                        value={categoryData.providerSpecialization || "__none__"}
                        onValueChange={(v) => {
                          const val = v === "__none__" ? "" : v;
                          setCategoryDraft((_d) => ({ ...(categoryDraft ?? categoryData), providerSpecialization: val }));
                        }}
                      >
                        <SelectTrigger data-testid="select-provider-specialization">
                          <SelectValue placeholder={t("provider_dashboard.select_specialization", "Select specialization...")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">— {t("provider_dashboard.select_specialization", "Select specialization")} —</SelectItem>
                          {selSpecOptions.map((sp) => (
                            <SelectItem key={sp} value={sp}>{getSubServiceLabel(sp, selDbCat)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={categoryData.providerSpecialization}
                        onChange={(e) => setCategoryDraft((_d) => ({ ...(categoryDraft ?? categoryData), providerSpecialization: e.target.value }))}
                        placeholder={t("provider_dashboard.enter_specialization", "Enter specialization")}
                        data-testid="input-provider-specialization"
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label>{t("provider_dashboard.display_title", "Display Title")}</Label>
                    <p className="text-xs text-muted-foreground">{t("provider_dashboard.display_title_category_help", 'Title shown on your public provider card (e.g. "Dr.", "Physiotherapist"). Options are tailored to your category.')}</p>
                    {selAdminTitles.length > 0 ? (
                      <Select
                        value={categoryData.displayTitle || "__none__"}
                        onValueChange={(v) => {
                          const val = v === "__none__" ? "" : v;
                          setCategoryDraft((_d) => ({ ...(categoryDraft ?? categoryData), displayTitle: val }));
                        }}
                      >
                        <SelectTrigger data-testid="select-display-title">
                          <SelectValue placeholder={`— ${t("provider_dashboard.select_display_title", "Select display title")} —`} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">— {t("provider_dashboard.none", "None")} —</SelectItem>
                          {selTitleOptions.map((titleOpt) => (
                            <SelectItem key={titleOpt} value={titleOpt}>{localizeMedicalTerm(titleOpt, t, i18n.language)}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        value={categoryData.displayTitle}
                        onChange={(e) => setCategoryDraft((_d) => ({ ...(categoryDraft ?? categoryData), displayTitle: e.target.value }))}
                        placeholder={t("provider_dashboard.enter_display_title", "e.g. Specialist, Optometrist")}
                        data-testid="input-display-title"
                      />
                    )}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <Button size="sm" onClick={() => saveCategoryMutation.mutate(categoryData)}
                  disabled={saveCategoryMutation.isPending || !categoryDraft} data-testid="button-save-category">
                  {saveCategoryMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
                   {t("provider_dashboard.save_category", "Save Category")}
                </Button>
              </div>
            </div>
          );
        })()}

        <div className="space-y-1.5">
           <Label htmlFor="bio">{t("provider_dashboard.professional_bio", "Professional Bio")}</Label>
           <p className="text-xs text-muted-foreground">{t("provider_dashboard.bio_help", "Minimum 20 characters. Shown on your public profile.")}</p>
          <Textarea id="bio" rows={5} value={proBioData.bio}
            onChange={(e) => setProBioDraft((d) => ({ ...(d ?? proBioData), bio: e.target.value }))}
             placeholder={t("provider_dashboard.bio_placeholder", "Describe your expertise, approach, and what members can expect...")} data-testid="input-bio" />
           <p className="text-xs text-muted-foreground text-right">{proBioData.bio.length} {t("provider_dashboard.characters", "characters")}</p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
             <Label htmlFor="yearsExperience">{t("provider_dashboard.years_experience", "Years of Experience")}</Label>
            <Input id="yearsExperience" type="number" min={0} max={60}
              value={proBioData.yearsExperience}
              onChange={(e) => setProBioDraft((d) => ({ ...(d ?? proBioData), yearsExperience: e.target.value }))}
              placeholder="5" data-testid="input-years-experience" />
          </div>
          <div className="space-y-1.5">
             <Label htmlFor="education">{t("provider_dashboard.education_degree", "Education / Degree")}</Label>
            <Input id="education" value={proBioData.education}
              onChange={(e) => setProBioDraft((d) => ({ ...(d ?? proBioData), education: e.target.value }))}
               placeholder={t("provider_dashboard.education_placeholder", "e.g. M.D., University of Budapest")} data-testid="input-education" />
          </div>
        </div>

        {/* License credentials */}
        <div className="rounded-xl border border-border/60 p-4 space-y-4 bg-muted/20">
          <div className="flex items-center gap-2">
            <Award className="h-4 w-4 text-primary" />
             <p className="text-sm font-semibold">{t("provider_dashboard.license_credentials", "License Credentials")}</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
               <Label htmlFor="licenseNumber">{t("provider_dashboard.license_number", "License Number")}</Label>
              <Input id="licenseNumber" value={proBioData.licenseNumber}
                onChange={(e) => setProBioDraft((d) => ({ ...(d ?? proBioData), licenseNumber: e.target.value }))}
                 disabled={complianceLocked} placeholder={t("provider_dashboard.license_number_placeholder", "e.g. HU-12345")} data-testid="input-license-number" />
            </div>
            <div className="space-y-1.5">
               <Label htmlFor="licenseExpiryDate">{t("provider_dashboard.license_expiry_date", "License Expiry Date")}</Label>
              <Input id="licenseExpiryDate" type="date" value={proBioData.licenseExpiryDate}
                onChange={(e) => setProBioDraft((d) => ({ ...(d ?? proBioData), licenseExpiryDate: e.target.value }))}
                disabled={complianceLocked} data-testid="input-license-expiry" />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
               <Label htmlFor="licensingAuthority">{t("provider_dashboard.licensing_authority", "Licensing Authority")}</Label>
              <Input id="licensingAuthority" value={proBioData.licensingAuthority}
                onChange={(e) => setProBioDraft((d) => ({ ...(d ?? proBioData), licensingAuthority: e.target.value }))}
                 disabled={complianceLocked} placeholder={t("provider_dashboard.licensing_authority_placeholder", "e.g. Hungarian Medical Chamber")} data-testid="input-licensing-authority" />
            </div>
          </div>
          {!complianceLocked && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 dark:bg-amber-950/20 dark:border-amber-800">
              <Info className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
               <p className="text-xs text-amber-700 dark:text-amber-400">{t("provider_dashboard.license_change_notice", "Changes to license credentials are logged and the admin team is notified for compliance tracking.")}</p>
            </div>
          )}
        </div>

        <div className="space-y-2">
           <Label>{t("provider_dashboard.languages_spoken", "Languages Spoken")}</Label>
           <p className="text-xs text-muted-foreground">{t("provider_dashboard.languages_help", "Select all languages you can consult in.")}</p>
          <div className="flex flex-wrap gap-2">
            {LANGUAGE_OPTIONS.map((lang) => {
              const selected = proBioData.languages.includes(lang);
              return (
                <button key={lang} type="button" onClick={() => toggleLanguage(lang)}
                  data-testid={`lang-toggle-${lang}`}
                  className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${selected ? "bg-primary text-primary-foreground border-primary" : "bg-background text-muted-foreground border-border hover:border-primary/50"}`}>
                  {lang}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end">
          <Button size="sm" onClick={() => saveProfessionalMutation.mutate(proBioData)}
            disabled={saveProfessionalMutation.isPending || !proBioDraft} data-testid="button-save-professional">
            {saveProfessionalMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
             {t("provider_dashboard.save_professional_info", "Save Professional Info")}
          </Button>
        </div>


        <Separator />

        {/* ── Practice Currency — Required for approval ─────────────────── */}
        <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 p-4 space-y-3">
          <div className="flex items-center gap-2">
            <Banknote className="h-4 w-4 text-amber-600 dark:text-amber-400" />
             <p className="text-sm font-semibold">{t("provider_dashboard.practice_currency", "Practice Currency")}</p>
             <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-50 text-red-600 border border-red-200 dark:bg-red-950/40 dark:text-red-400 dark:border-red-800">{t("provider_dashboard.required_for_approval", "Required for approval")}</span>
          </div>
          <p className="text-xs text-muted-foreground">
             {t("provider_dashboard.practice_currency_help", "Select the currency you will charge members in. This affects all service prices, wallet balance, payouts, and invoicing. You must set this before submitting for review.")}
          </p>
          <Select
            value={(user as any)?.preferredCurrency || ""}
            onValueChange={(v) => updateCurrencyMutation.mutate(v)}
            disabled={updateCurrencyMutation.isPending}
          >
            <SelectTrigger data-testid="select-provider-practice-currency">
               <SelectValue placeholder={`— ${t("provider_dashboard.select_practice_currency", "Select your practice currency")} —`} />
            </SelectTrigger>
            <SelectContent>
              {CURRENCY_OPTIONS.map((opt) => <SelectItem key={opt.code} value={opt.code}>{t(opt.labelKey, opt.fallback)}</SelectItem>)}
            </SelectContent>
          </Select>
          {!(user as any)?.preferredCurrency && (
            <p className="text-xs text-amber-700 dark:text-amber-400 flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
               {t("provider_dashboard.currency_required_review", "Currency must be set before submitting for review.")}
            </p>
          )}
           {updateCurrencyMutation.isPending && <p className="text-xs text-muted-foreground">{t("common.saving", "Saving…")}</p>}
           {updateCurrencyMutation.isSuccess && <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1"><CheckCircle className="h-3.5 w-3.5" />{t("provider_dashboard.currency_saved", "Currency saved.")}</p>}
        </div>

        <Separator />

        {/* Profile Gallery */}
        <div className="space-y-3">
          <div>
             <p className="text-sm font-semibold flex items-center gap-2"><ImageIcon className="h-4 w-4 text-primary" />{t("provider_dashboard.profile_gallery", "Profile Gallery")}</p>
             <p className="text-xs text-muted-foreground mt-0.5">{t("provider_dashboard.profile_gallery_desc", "Photos of your clinic or practice space shown on your public profile.")}</p>
          </div>
          <SectionErrorBoundary section="gallery"><ProviderGalleryManager /></SectionErrorBoundary>
        </div>
      </div>
    </div>
  );
  };

  const renderWorkplace = () => (
    <div>
       <SectionHeader icon={MapPin} color="bg-emerald-500/10 text-emerald-600" title={t("provider_dashboard.workplace_location", "Workplace & Location")} description={t("provider_dashboard.workplace_location_desc", "Clinic/practice address and your permanent legal address")} />
      <div className="space-y-5">
        <div className="space-y-4">
          <p className="text-sm font-semibold">{t("provider_dashboard.practice_clinic", "Practice / Clinic")}</p>
          <div className="space-y-1.5">
            <Label htmlFor="clinicName">{t("provider_dashboard.clinic_practice_name", "Clinic / Practice Name")}</Label>
            <Input id="clinicName" value={workplaceData.clinicName}
              onChange={(e) => setWorkplaceDraft((d) => ({ ...(d ?? workplaceData), clinicName: e.target.value }))}
              placeholder={t("provider_dashboard.clinic_name_placeholder", "e.g. HealthFirst Physiotherapy")} data-testid="input-clinic-name" />
          </div>
          <StandardAddressFields
            key={`clinic-addr-${provider?.id ?? "anon"}-${provider?.clinicPlaceId ?? ""}`}
            idPrefix="clinic-addr"
            value={{
              addressLine1: workplaceData.clinicAddressLine1,
              addressLine2: workplaceData.clinicAddressLine2,
              city: workplaceData.city,
              state: workplaceData.state,
              postalCode: workplaceData.clinicPostalCode,
              country: workplaceData.country,
              latitude: workplaceData.latitude,
              longitude: workplaceData.longitude,
              placeId: workplaceData.clinicPlaceId || undefined,
              formattedAddress: workplaceData.clinicFormattedAddress || undefined,
            }}
            onChange={(next) => {
              const assembled = next.formattedAddress || formatStandardAddress(next);
              setWorkplaceDraft((d) => ({
                ...(d ?? workplaceData),
                clinicAddressLine1: next.addressLine1,
                clinicAddressLine2: next.addressLine2,
                city: next.city,
                state: next.state,
                clinicPostalCode: next.postalCode,
                country: next.country,
                clinicFormattedAddress: next.formattedAddress ?? "",
                clinicPlaceId: next.placeId ?? "",
                primaryServiceLocation: assembled,
                latitude: next.latitude ?? null,
                longitude: next.longitude ?? null,
              }));
            }}
            showSearch
            showCoordsStatus
            requiredFields={{
              addressLine1: servicesData.serviceModes.includes("clinic_visit"),
              city: servicesData.serviceModes.includes("clinic_visit"),
            }}
            testIds={{
              search: "input-practice-address-search",
              addressLine1: "input-practice-address",
              addressLine2: "input-practice-address-line2",
              city: "input-workplace-city",
              state: "input-workplace-state",
              postalCode: "input-workplace-postal",
              country: "input-workplace-country",
            }}
          />
        </div>

        <Separator />

        <div>
          <p className="text-sm font-semibold mb-1 flex items-center gap-2">
             <span className="text-lg">🏠</span> {t("provider_dashboard.home_visit_coverage", "Home Visit Coverage")}
          </p>
          <p className="text-xs text-muted-foreground mb-3">
             {t("provider_dashboard.home_visit_coverage_desc", "Set the maximum distance (km) you are willing to travel for home visits, measured from your practice address. Leave blank for no distance restriction.")}
          </p>
          <div className="flex items-center gap-3 max-w-xs">
            <Input
              type="number"
              min={0}
              max={500}
                 placeholder={t("provider_dashboard.distance_placeholder", "e.g. 20")}
              value={workplaceData.maxTravelDistanceKm}
              onChange={(e) => setWorkplaceDraft((d) => ({ ...(d ?? workplaceData), maxTravelDistanceKm: e.target.value }))}
              data-testid="input-max-travel-distance"
              className="w-36"
            />
            <span className="text-sm text-muted-foreground">{t("provider_dashboard.kilometers", "km")}</span>
            {workplaceData.maxTravelDistanceKm && Number(workplaceData.maxTravelDistanceKm) > 0 && (
              <Badge variant="secondary" className="text-xs">
                 {t("provider_dashboard.up_to_km", "Up to {{distance}} km", { distance: workplaceData.maxTravelDistanceKm })}
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-2">
            {t("provider_dashboard.travel_fee_per_service_note", "Note: Per-service travel / home visit fees are configured on each service inside the Services tab (Home Visit / Travel Fee field).")}
          </p>
        </div>

        <Separator />

        <div>
           <p className="text-sm font-semibold mb-1">{t("provider_dashboard.permanent_legal_address", "Permanent / Legal Address")}</p>
           <p className="text-xs text-muted-foreground mb-3">{t("provider_dashboard.permanent_address_desc", "Your home address for invoicing and compliance. Not shown publicly.")}</p>
          <div className="space-y-4">
            <StandardAddressFields
              idPrefix="permanent-addr"
              value={{
                addressLine1: workplaceData.permanentAddressLine1,
                addressLine2: workplaceData.permanentAddressLine2,
                city: workplaceData.permanentCity,
                state: workplaceData.permanentStateRegion,
                postalCode: workplaceData.permanentPostalCode,
                country: workplaceData.permanentCountry,
              }}
              onChange={(next) =>
                setWorkplaceDraft((d) => ({
                  ...(d ?? workplaceData),
                  permanentAddressLine1: next.addressLine1,
                  permanentAddressLine2: next.addressLine2,
                  permanentCity: next.city,
                  permanentStateRegion: next.state,
                  permanentPostalCode: next.postalCode,
                  permanentCountry: next.country,
                }))
              }
              showSearch={false}
              testIds={{
                addressLine1: "input-permanent-address-line1",
                addressLine2: "input-permanent-address-line2",
                city: "input-permanent-city",
                state: "input-permanent-state-region",
                postalCode: "input-permanent-postal-code",
                country: "input-permanent-country",
              }}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                 <Label>{t("split_invoice.provider_tax_id", "Tax ID / VAT Number")}</Label>
                 <Input placeholder={t("split_invoice.ph_tax_id", "e.g. HU12345678")} value={workplaceData.taxId}
                  onChange={(e) => setWorkplaceDraft((d) => ({ ...(d ?? workplaceData), taxId: e.target.value }))}
                  data-testid="input-provider-tax-id" />
              </div>
              <div className="space-y-1.5">
                 <Label>{t("split_invoice.invoice_prefix", "Invoice Number Prefix")} <span className="text-muted-foreground font-normal text-xs">({t("provider_dashboard.optional", "optional")})</span></Label>
                 <Input placeholder={t("split_invoice.ph_invoice_prefix", "e.g. DRSMITH")} maxLength={12} value={workplaceData.invoicePrefix}
                  onChange={(e) => setWorkplaceDraft((d) => ({ ...(d ?? workplaceData), invoicePrefix: e.target.value.toUpperCase().replace(/[^A-Z0-9-]/g, "") }))}
                  data-testid="input-provider-invoice-prefix" />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              {t("split_invoice.provider_invoicing_note", "These details appear on the legal Service Invoices issued on your behalf for completed appointments.")}
            </p>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button size="sm"
            onClick={() => {
              const isClinicMode = servicesData.serviceModes.includes("clinic_visit");
              if (isClinicMode && !workplaceData.clinicAddressLine1.trim() && !workplaceData.primaryServiceLocation.trim()) {
                 toast({ title: t("provider_dashboard.practice_address_required", "Practice address required"), description: t("provider_dashboard.practice_address_required_desc", "You have Clinic Visit enabled — please provide a practice address."), variant: "destructive" });
                return;
              }
              if (isClinicMode && !workplaceData.city.trim()) {
                 toast({ title: t("provider_dashboard.city_required", "City required"), description: t("provider_dashboard.city_required_desc", "You have Clinic Visit enabled — please provide a city."), variant: "destructive" });
                return;
              }
              saveWorkplaceMutation.mutate(workplaceData);
            }}
            disabled={saveWorkplaceMutation.isPending || !workplaceDraft} data-testid="button-save-workplace">
            {saveWorkplaceMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
             {t("provider_dashboard.save_workplace", "Save Workplace")}
          </Button>
        </div>
      </div>
    </div>
  );

  const renderServices = () => (
    <div>
       <SectionHeader icon={Stethoscope} color="bg-cyan-500/10 text-cyan-600" title={t("provider_dashboard.service_delivery", "Service Delivery")} description={t("provider_dashboard.service_delivery_desc", "How you see members — in-clinic, home visit, or video — and consultation fees")} />
      <div className="space-y-5">
        {complianceLocked && (
          <div className="flex items-start gap-2 p-3 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
            <Lock className="h-4 w-4 text-amber-600 dark:text-amber-400 mt-0.5 shrink-0" />
            <p className="text-xs text-amber-700 dark:text-amber-400">{t("provider_dashboard.service_modes_locked", "Service modes and fees are locked during compliance review.")}</p>
          </div>
        )}
        <p className="text-xs text-muted-foreground">{t("provider_dashboard.service_modes_help", "Select the modes you offer. Pricing is set per-service in the Services tab.")}</p>
        <div className="space-y-3">
          {[
            { key: "clinic_visit", icon: "🏥" },
            { key: "home_visit", icon: "🏠" },
            { key: "telemedicine", icon: "💻" },
          ].map(({ key, icon }) => {
            const active = servicesData.serviceModes.includes(key);
            return (
              <div key={key} className={`flex items-center gap-3 p-3 rounded-xl border transition-colors ${active ? "border-primary/40 bg-primary/5" : "border-border"}`}>
                <button type="button" onClick={() => toggleServiceMode(key)}
                  data-testid={`toggle-mode-${key}`}
                  className={`flex-shrink-0 h-10 w-10 rounded-lg flex items-center justify-center text-lg border-2 transition-colors ${active ? "border-primary bg-primary/10" : "border-border bg-muted"}`}>
                  {icon}
                </button>
                <div className="flex-1">
                  <p className="text-sm font-medium">{t(SERVICE_MODE_LABELS[key], key)}</p>
                  <p className="text-xs text-muted-foreground">{active ? t("provider_dashboard.active", "Active") : t("provider_dashboard.inactive", "Inactive")}</p>
                </div>
              </div>
            );
          })}
        </div>
        <div className="flex justify-end">
          <Button size="sm" onClick={() => saveServicesMutation.mutate(servicesData)}
            disabled={saveServicesMutation.isPending || !servicesDraft} data-testid="button-save-services">
            {saveServicesMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <CheckCircle className="h-4 w-4 mr-2" />}
            {t("provider_dashboard.save_service_delivery", "Save Service Delivery")}
          </Button>
        </div>
      </div>
    </div>
  );

  const renderVerification = () => (
    <div>
       <SectionHeader icon={FileCheck} color="bg-rose-500/10 text-rose-600" title={t("provider_dashboard.verification_documents", "Verification & Documents")} description={t("provider_dashboard.verification_documents_desc", "Upload your professional documents, ID, and track your verification status")} />
      <div className="space-y-6">

        {/* ── Mobile Number Verification ─────────────────────────────── */}
        <div className="rounded-xl border bg-card p-4 space-y-3" data-testid="section-mobile-verification">
          <div className="flex items-center gap-2">
            <div className="rounded-lg p-1.5 bg-primary/10 shrink-0">
              <Smartphone className="h-4 w-4 text-primary" />
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold">{t("provider_dashboard.mobile_number", "Mobile Number")}</p>
              <p className="text-xs text-muted-foreground">{t("provider_dashboard.mobile_number_help", "Required before submitting for review. Used for appointment alerts and compliance notifications.")}</p>
            </div>
            {currentMobile && mobileDraft === null && currentMobileVerified && (
              <Badge className="bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 gap-1 text-xs shrink-0">
                <CheckCircle className="h-3 w-3" />{t("mobile_verify.verified", "Verified")}
              </Badge>
            )}
          </div>

          <div className="flex gap-2">
            <Input
              type="tel"
              dir="ltr"
              value={mobileValue}
              onChange={(e) => {
                setMobileDraft(e.target.value);
                setMobileValidationError(null);
              }}
              placeholder={userCountryHint === "IR" ? "+98 912 345 6789" : "+36 20 000 0000"}
              className={`flex-1 ${mobileValidationError ? "border-destructive focus-visible:ring-destructive" : ""}`}
              data-testid="input-mobile-number"
            />
            <Button
              size="sm"
              onClick={() => {
                const normalized = normalizePhoneNumber(mobileValue, userCountryHint);
                if (!normalized) {
                  setMobileValidationError(
                    t(
                      "mobile_verify.invalid_format",
                      "Enter a valid mobile number including country code (e.g. +36201234567 or +989123456789).",
                    ),
                  );
                  return;
                }
                saveMobileMutation.mutate(normalized);
              }}
              disabled={
                saveMobileMutation.isPending ||
                !mobileValue.trim() ||
                (mobileDraft === null && !!currentMobile && mobileValue === currentMobile)
              }
              data-testid="button-save-mobile"
            >
              {saveMobileMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("common.save", "Save")}
            </Button>
          </div>

          {mobileValidationError && (
            <p className="text-xs text-destructive" data-testid="error-mobile-format">{mobileValidationError}</p>
          )}

          {currentMobile && (
            <MobileOtpVerify
              savedMobileNumber={currentMobile}
              isVerified={currentMobileVerified}
              hasUnsavedChanges={mobileDraft !== null && mobileDraft.trim() !== currentMobile.trim()}
              onVerified={async () => { await refreshUser(); }}
              compact
            />
          )}
        </div>

        <Separator />
        <SectionErrorBoundary section="kyc"><ProviderKYC /></SectionErrorBoundary>
        <Separator />
        <SectionErrorBoundary section="documents">
          <ProviderDocumentsPanel
            focusDocType={activeFocusDocType}
            onFocusDocHandled={handleFocusDocHandled}
          />
        </SectionErrorBoundary>
      </div>
    </div>
  );

  const renderSettings = () => (
    <div>
       <SectionHeader icon={Settings2} color="bg-slate-500/10 text-slate-600" title={t("provider_dashboard.settings", "Settings")} description={t("provider_dashboard.settings_desc", "Practice settings, notifications, language, and account security")} />
      <div className="space-y-6">
        <SectionErrorBoundary section="preferences">
          <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/20 px-4 py-3 text-xs text-blue-700 dark:text-blue-400 flex items-start gap-2">
            <Banknote className="h-3.5 w-3.5 shrink-0 mt-0.5" />
             <span>{t("provider_dashboard.currency_navigation_help", "To change your")} <strong>{t("provider_dashboard.practice_currency", "Practice Currency")}</strong>, {t("provider_dashboard.go_to", "go to")} <strong>{t("provider_dashboard.professional_information", "Professional Information")}</strong> → {t("provider_dashboard.practice_currency", "Practice Currency")}.</span>
          </div>
          <Separator />

          {/* Interface Language */}
          <div className="space-y-1.5">
             <p className="text-sm font-semibold">{t("provider_dashboard.interface_language", "Interface Language")}</p>
             <p className="text-xs text-muted-foreground">{t("provider_dashboard.interface_language_desc", "Choose the language for the platform UI.")}</p>
            <select data-testid="select-provider-language"
              className="w-full border border-input rounded-md h-10 px-3 bg-background text-sm"
              defaultValue={notifPrefs?.language || i18n.language?.slice(0, 2) || "en"}
              onChange={(e) => updateNotifPrefs.mutate({ language: e.target.value })}>
               <option value="en">{t("provider_dashboard.language_english", "English")}</option>
               <option value="hu">{t("provider_dashboard.language_hungarian", "Magyar (Hungarian)")}</option>
               <option value="fa">{t("provider_dashboard.language_persian", "فارسی (Persian)")}</option>
            </select>
          </div>

          <Separator />

          {/* Country Context */}
          <div className="space-y-1.5">
             <p className="text-sm font-semibold flex items-center gap-2"><Globe className="h-4 w-4 text-primary" />{t("provider_dashboard.country_context", "Country Context")}</p>
             <p className="text-xs text-muted-foreground">{t("provider_dashboard.country_context_desc", "Switch your active country — affects which providers and services you see.")}</p>
            <select data-testid="select-provider-country"
              className="w-full border border-input rounded-md h-10 px-3 bg-background text-sm"
              value={(user as any)?.countryCode || "HU"}
              disabled={updateCountryMutation.isPending}
              onChange={(e) => updateCountryMutation.mutate(e.target.value as "HU" | "IR")}>
               <option value="HU">🇭🇺 {t("provider_dashboard.hungary", "Hungary")}</option>
               <option value="IR">🇮🇷 {t("provider_dashboard.iran", "Iran")}</option>
            </select>
          </div>

          <Separator />

          {/* Practice Settings */}
          <div className="space-y-4">
             <p className="text-sm font-semibold">{t("provider_dashboard.practice_settings", "Practice Settings")}</p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                 <Label>{t("provider_dashboard.max_clients_per_day", "Max Members Per Day")}</Label>
                <Input type="number" min={1} max={100} placeholder={t("provider_dashboard.example_max_clients", "e.g. 10")}
                  value={prefData.maxPatientsPerDay}
                  onChange={(e) => setPrefDraft(p => ({ ...(p ?? prefData), maxPatientsPerDay: e.target.value }))}
                  data-testid="input-pref-max-patients" />
              </div>
              <div className="space-y-1.5">
                 <Label>{t("provider_dashboard.preferred_contact_method", "Preferred Contact Method")}</Label>
                <Select value={prefData.preferredContactMethod}
                  onValueChange={(v) => setPrefDraft(p => ({ ...(p ?? prefData), preferredContactMethod: v }))}>
                  <SelectTrigger data-testid="select-pref-contact"><SelectValue /></SelectTrigger>
                  <SelectContent>
                     <SelectItem value="email">{t("provider_dashboard.email", "Email")}</SelectItem>
                     <SelectItem value="phone">{t("provider_dashboard.phone", "Phone")}</SelectItem>
                     <SelectItem value="both">{t("provider_dashboard.both", "Both")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
               <Label>{t("provider_dashboard.emergency_contact_number", "Emergency Contact Number")}</Label>
              <Input placeholder="+36 …" value={prefData.emergencyContact}
                onChange={(e) => setPrefDraft(p => ({ ...(p ?? prefData), emergencyContact: e.target.value }))}
                data-testid="input-pref-emergency-contact" />
            </div>

            <div className="space-y-2">
               <Label>{t("provider_dashboard.payment_methods_accepted", "Payment Methods Accepted")}</Label>
              <div className="grid grid-cols-2 gap-2">
                {PAYMENT_METHOD_OPTIONS.map(opt => {
                  const checked = prefData.paymentMethods.includes(opt.value);
                  return (
                    <button key={opt.value} type="button"
                      onClick={() => {
                        const next = checked ? prefData.paymentMethods.filter((v: string) => v !== opt.value) : [...prefData.paymentMethods, opt.value];
                        setPrefDraft(p => ({ ...(p ?? prefData), paymentMethods: next }));
                      }}
                      className={`flex items-center gap-2.5 px-3 py-3 rounded-xl border text-sm font-medium transition-all text-left ${checked ? "border-primary bg-primary/10 text-primary" : "border-border bg-background text-muted-foreground hover:border-primary/40"}`}
                      data-testid={`button-pref-payment-${opt.value}`}>
                      <div className={`w-4 h-4 rounded-[4px] border flex items-center justify-center flex-shrink-0 ${checked ? "bg-primary border-primary" : "border-muted-foreground/40"}`}>
                        {checked && <CheckCircle className="w-3 h-3 text-white" />}
                      </div>
                      {t(opt.labelKey, opt.fallback)}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className={`flex items-center gap-3 p-4 rounded-xl border transition-colors cursor-pointer ${prefData.onCallAvailability ? "border-primary bg-primary/5" : "border-border hover:border-primary/40"}`}
              onClick={() => setPrefDraft(p => ({ ...(p ?? prefData), onCallAvailability: !prefData.onCallAvailability }))}
              data-testid="toggle-pref-oncall">
              <Checkbox checked={prefData.onCallAvailability} onCheckedChange={() => {}} />
              <div>
                 <p className="text-sm font-medium">{t("provider_dashboard.on_call_availability", "On-call Availability")}</p>
                 <p className="text-xs text-muted-foreground">{t("provider_dashboard.on_call_availability_desc", "Available for emergency or after-hours calls")}</p>
              </div>
            </div>

            <div className="flex justify-end">
              <Button size="sm" disabled={savePreferencesMutation.isPending || !prefDraft}
                onClick={() => savePreferencesMutation.mutate({
                  paymentMethods: prefData.paymentMethods,
                  preferredContactMethod: prefData.preferredContactMethod,
                  onCallAvailability: prefData.onCallAvailability,
                  maxPatientsPerDay: prefData.maxPatientsPerDay ? Number(prefData.maxPatientsPerDay) : undefined,
                  emergencyContact: prefData.emergencyContact,
                })}
                data-testid="button-save-preferences">
                {savePreferencesMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                 {t("provider_dashboard.save_practice_settings", "Save Practice Settings")}
              </Button>
            </div>
          </div>

          <Separator />

          {/* Notifications */}
          <div className="space-y-3">
            <p className="text-sm font-semibold">{t("provider_dashboard.notifications", "Notifications")}</p>
            {[
              { icon: Mail, label: t("provider_dashboard.email", "Email"), desc: t("provider_dashboard.email_notifications_desc", "Appointment confirmations and reminders"), key: "emailEnabled", cap: commsCaps?.email, capLabel: t("provider_dashboard.not_configured", "(not configured)"), checked: notifPrefs?.emailEnabled !== false },
              { icon: MessageSquare, label: t("provider_dashboard.sms", "SMS"), desc: t("provider_dashboard.sms_notifications_desc", "Text message alerts"), key: "smsEnabled", cap: commsCaps?.sms, capLabel: t("provider_dashboard.not_configured", "(not configured)"), checked: !!notifPrefs?.smsEnabled },
              { icon: MessageSquare, label: t("provider_dashboard.whatsapp", "WhatsApp"), desc: t("provider_dashboard.whatsapp_notifications_desc", "WhatsApp notifications"), key: "whatsappEnabled", cap: commsCaps?.whatsapp, capLabel: t("provider_dashboard.not_configured", "(not configured)"), checked: !!notifPrefs?.whatsappEnabled },
              { icon: Monitor, label: t("provider_dashboard.in_app", "In-App"), desc: t("provider_dashboard.in_app_notifications_desc", "Notifications inside the platform"), key: "inAppEnabled", cap: true, capLabel: "", checked: notifPrefs?.inAppEnabled !== false },
            ].map(({ icon: Icon, label, desc, key, cap, capLabel, checked }) => (
              <div key={key}>
                <div className="flex items-center justify-between py-2">
                  <div className="flex items-start gap-3">
                    <Icon className="h-4 w-4 text-muted-foreground mt-0.5" />
                    <div>
                      <p className="text-sm font-medium">{label}</p>
                      <p className="text-xs text-muted-foreground">{desc} {cap === false && capLabel}</p>
                    </div>
                  </div>
                  <Switch data-testid={`switch-provider-${key}`} checked={checked} disabled={cap === false}
                    onCheckedChange={(c) => updateNotifPrefs.mutate({ [key]: c })} />
                </div>
                <Separator />
              </div>
            ))}
            <div className="flex items-center justify-between py-2">
              <div className="flex items-start gap-3">
                <Smartphone className="h-4 w-4 text-muted-foreground mt-0.5" />
                <div>
                  <p className="text-sm font-medium">{t("provider_dashboard.browser_push", "Browser Push")}</p>
                  <p className="text-xs text-muted-foreground">
                    {pushCap.supported ? (pushCap.configured ? t("provider_dashboard.realtime_push_alerts", "Real-time push alerts") : t("provider_dashboard.push_not_configured", "(push not configured on server)")) : t("provider_dashboard.push_not_supported", "(not supported in this browser)")}
                  </p>
                </div>
              </div>
              <Switch data-testid="switch-provider-push" checked={pushSubscribed}
                disabled={!pushCap.supported || !pushCap.configured} onCheckedChange={togglePush} />
            </div>
            <Separator />
            <div className="space-y-2">
                <p className="text-sm font-medium">{t("provider_dashboard.quiet_hours", "Quiet Hours")}</p>
                <p className="text-xs text-muted-foreground">{t("provider_dashboard.quiet_hours_desc", "No notifications will be sent during these hours")}</p>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="provQhStart" className="text-xs">{t("provider_dashboard.from", "From")}</Label>
                  <Input id="provQhStart" type="time" data-testid="input-provider-quiet-start"
                    defaultValue={notifPrefs?.quietHoursStart || ""}
                    onBlur={(e) => updateNotifPrefs.mutate({ quietHoursStart: e.target.value || null })} />
                </div>
                <div>
                  <Label htmlFor="provQhEnd" className="text-xs">{t("provider_dashboard.to", "To")}</Label>
                  <Input id="provQhEnd" type="time" data-testid="input-provider-quiet-end"
                    defaultValue={notifPrefs?.quietHoursEnd || ""}
                    onBlur={(e) => updateNotifPrefs.mutate({ quietHoursEnd: e.target.value || null })} />
                </div>
              </div>
            </div>
          </div>
        </SectionErrorBoundary>

        <Separator />

        {/* Two-Factor Authentication (MFA) */}
        <MfaSecurityCard testId="card-provider-mfa" />

        <Separator />

        {/* Account Security */}
        <div className="space-y-4">
          <p className="text-sm font-semibold flex items-center gap-2"><Lock className="h-4 w-4 text-primary" />{t("provider_dashboard.account_security", "Account Security")}</p>
          <p className="text-xs text-muted-foreground">
            {isGoogleOnly
              ? t("provider_dashboard.set_password_desc", "You signed up with Google. Set a password so you can also sign in with your email and password.")
              : t("provider_dashboard.account_security_desc", "Choose a strong password of at least 8 characters.")}
          </p>
          <form onSubmit={handlePasswordSubmit} className="space-y-3">
            {(isGoogleOnly
              ? (["newPassword", "confirmPassword"] as const)
              : (["currentPassword", "newPassword", "confirmPassword"] as const)
            ).map((field) => {
              const labels = {
                currentPassword: t("provider_dashboard.current_password", "Current Password"),
                newPassword: t("provider_dashboard.new_password", "New Password"),
                confirmPassword: t("provider_dashboard.confirm_new_password", "Confirm New Password"),
              };
              const ids = { currentPassword: "input-current-password", newPassword: "input-new-password", confirmPassword: "input-confirm-password" };
              const showKey = field === "currentPassword" ? "current" : field === "newPassword" ? "new" : "confirm";
              return (
                <div key={field} className="space-y-1.5">
                  <Label htmlFor={field}>{labels[field]}</Label>
                  <div className="relative">
                    <Input id={field} type={showPasswords[showKey] ? "text" : "password"}
                      value={passwordForm[field]}
                      onChange={(e) => setPasswordForm(f => ({ ...f, [field]: e.target.value }))}
                      className="pr-10" data-testid={ids[field]} />
                    <button type="button"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      onClick={() => setShowPasswords(s => ({ ...s, [showKey]: !s[showKey] }))}>
                      {showPasswords[showKey] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              );
            })}
            <div className="flex justify-end pt-1">
              <Button type="submit" size="sm"
                disabled={changePasswordMutation.isPending || (!isGoogleOnly && !passwordForm.currentPassword) || !passwordForm.newPassword}
                data-testid="button-change-password">
                {changePasswordMutation.isPending && <Loader2 className="h-4 w-4 animate-spin mr-1" />}
                {isGoogleOnly
                  ? t("provider_dashboard.set_password", "Set Password")
                  : t("provider_dashboard.change_password", "Change Password")}
              </Button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );

  // ═══════════════════════════════════════════════════════════════════════════
  // MAIN RENDER
  // ═══════════════════════════════════════════════════════════════════════════
  return (
    <div className="max-w-3xl mx-auto space-y-4">
      {!!isUnderReview && activeSection !== "overview" && <ReviewBanner />}

      {activeSection === "overview" && (
        <OverviewPanel
          provider={provider}
          user={user}
          locked={complianceLocked}
          onNavigate={(s, docType) => {
            if (docType) setLocalFocusDocType(docType);
            navigate?.(s);
          }}
        />
      )}
      {activeSection === "personal" && renderPersonal()}
      {activeSection === "professional" && renderProfessional()}
      {activeSection === "workplace" && renderWorkplace()}
      {activeSection === "services" && renderServices()}
      {activeSection === "verification" && renderVerification()}
      {activeSection === "settings" && renderSettings()}
    </div>
  );
}
