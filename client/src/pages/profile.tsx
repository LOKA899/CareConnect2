import { ProviderGalleryManager } from "@/components/provider-gallery-manager";
import { StandardAddressFields, formatStandardAddress } from "@/components/location/StandardAddressFields";
import { SavedAddressesPicker } from "@/components/location/SavedAddressesPicker";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { useTranslation } from "react-i18next";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { useAuth } from "@/lib/auth";
import { buildLoginRedirectUrl } from "@/lib/navigation";
import { MfaSecurityCard } from "@/components/security/MfaSecurityCard";
import { useLocation, Link } from "wouter";
import { useEffect, useMemo, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AvatarLG } from "@/components/ui/provider-image";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import {
  User as UserIcon, Mail, Phone, MapPin, Save, Lock, Eye, EyeOff, Loader2,
  Activity, Settings, Heart, Shield, Camera, Briefcase, X, CheckCircle2, CheckCircle, Calendar,
} from "lucide-react";
import { Progress } from "@/components/ui/progress";
import { apiRequest, queryClient, invalidateProviderProfile } from "@/lib/queryClient";
import { changeAppLanguage } from "@/lib/i18n";
import { Textarea } from "@/components/ui/textarea";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { QK } from "@/lib/query-keys";
import { normalizePhoneNumber, samePhoneNumber } from "@shared/phone";
import { MobileOtpVerify } from "@/components/mobile-otp-verify";


type FormState = {
  firstName: string;
  lastName: string;
  phone: string;
  mobileNumber: string;
  address: string;
  addressLine2: string;
  city: string;
  state: string;
  zipCode: string;
  country: string;
  placeId: string;
  formattedAddress: string;
  savedLatitude: number | null;
  savedLongitude: number | null;
  gender: string;
  dateOfBirth: string;
  preferredPronouns: string;
  occupation: string;
  maritalStatus: string;
  socialNumber: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelation: string;
  bloodGroup: string;
  heightCm: string;
  weightKg: string;
  knownAllergies: string;
  medicalConditions: string;
  currentMedications: string;
  pastSurgeries: string;
  insuranceProvider: string;
  insurancePolicyNumber: string;
  primaryCarePhysician: string;
  avatarUrl: string;
  // Preferences
  languagePreference: string;
  preferredCurrency: string;
  timezone: string;
  // Provider fields
  professionalTitle: string;
  specialization: string;
  bio: string;
  yearsExperience: number;
  licenseNumber: string;
};

const emptyForm: FormState = {
  firstName: "", lastName: "", phone: "", mobileNumber: "",
  address: "", addressLine2: "", city: "", state: "", zipCode: "", country: "",
  placeId: "", formattedAddress: "", savedLatitude: null, savedLongitude: null,
  gender: "", dateOfBirth: "", preferredPronouns: "", occupation: "", maritalStatus: "",
  socialNumber: "",
  emergencyContactName: "", emergencyContactPhone: "", emergencyContactRelation: "",
  bloodGroup: "", heightCm: "", weightKg: "",
  knownAllergies: "", medicalConditions: "", currentMedications: "", pastSurgeries: "",
  insuranceProvider: "", insurancePolicyNumber: "", primaryCarePhysician: "",
  avatarUrl: "",
  languagePreference: "en", preferredCurrency: "", timezone: "",
  professionalTitle: "", specialization: "", bio: "",
  yearsExperience: 0, licenseNumber: "",
};

type FormErrors = Partial<Record<keyof FormState, string>>;

const PHONE_RE = /^[+\d][\d\s\-().]{4,}$/;

function validateProfile(data: FormState, countryHint?: string | null): FormErrors {
  const errors: FormErrors = {};
  if (!data.firstName.trim()) errors.firstName = "First name is required.";
  if (!data.lastName.trim()) errors.lastName = "Last name is required.";
  if (data.phone.trim() && !normalizePhoneNumber(data.phone, countryHint))
    errors.phone = "Enter a valid phone number including country code (e.g. +36201234567 or +989123456789).";
  if (!data.mobileNumber.trim())
    errors.mobileNumber = "Mobile number is required.";
  else if (!normalizePhoneNumber(data.mobileNumber, countryHint))
    errors.mobileNumber = "Enter a valid mobile number including country code (e.g. +36201234567 or +989123456789).";
  if (!data.emergencyContactName.trim())
    errors.emergencyContactName = "Emergency contact name is required.";
  if (!data.emergencyContactPhone.trim())
    errors.emergencyContactPhone = "Emergency contact phone is required.";
  else if (!PHONE_RE.test(data.emergencyContactPhone.trim()))
    errors.emergencyContactPhone = "Enter a valid phone number.";
  if (data.dateOfBirth) {
    const dob = new Date(data.dateOfBirth);
    const now = new Date();
    if (dob > now) {
      errors.dateOfBirth = "Date of birth cannot be in the future.";
    } else {
      const ageYears = (now.getTime() - dob.getTime()) / (365.25 * 24 * 3600 * 1000);
      if (ageYears > 130) errors.dateOfBirth = "Please enter a valid date of birth.";
    }
  }
  if (data.heightCm !== "") {
    const h = Number(data.heightCm);
    if (!Number.isFinite(h) || h < 30 || h > 300)
      errors.heightCm = "Height must be between 30 and 300 cm.";
  }
  if (data.weightKg !== "") {
    const w = Number(data.weightKg);
    if (!Number.isFinite(w) || w < 0.5 || w > 700)
      errors.weightKg = "Weight must be between 0.5 and 700 kg.";
  }
  return errors;
}

// Which tab owns each field (for auto-switching on error)
const FIELD_TAB: Partial<Record<keyof FormState, string>> = {
  firstName: "personal", lastName: "personal",
  dateOfBirth: "personal", phone: "personal", mobileNumber: "personal",
  heightCm: "medical", weightKg: "medical",
  emergencyContactPhone: "emergency",
};

export default function Profile() {
  const { t, i18n } = useTranslation();
  const { isAuthenticated, user, isLoading: authLoading, refreshUser } = useAuth();
  const [, navigate] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: providerData } = useQuery<any>({
    queryKey: QK.providerMe(),
    enabled: user?.role === "provider",
  });


  const [formData, setFormData] = useState<FormState>(emptyForm);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [touched, setTouched] = useState<Set<keyof FormState>>(new Set());
  const [passwordData, setPasswordData] = useState({
    currentPassword: "", newPassword: "", confirmPassword: "",
  });
  const [showPasswords, setShowPasswords] = useState({
    current: false, new: false, confirm: false,
  });
  const [isUploading, setIsUploading] = useState(false);
  const [isGalleryUploading, setIsGalleryUploading] = useState(false);
  const [activeTab, setActiveTab] = useState("personal");

  useEffect(() => {
    if (!authLoading && !isAuthenticated) navigate(buildLoginRedirectUrl(), { replace: true });
  }, [isAuthenticated, authLoading, navigate]);

  useEffect(() => {
    if (user) {
      const u = user as any;
      setFormData({
        firstName: u.firstName || "",
        lastName: u.lastName || "",
        phone: u.phone || "",
        mobileNumber: u.mobileNumber || "",
        address: u.address || "",
        addressLine2: u.addressLine2 || "",
        city: u.city || "",
        state: u.state || "",
        zipCode: u.zipCode || "",
        country: u.country || "",
        placeId: u.placeId || "",
        formattedAddress: u.formattedAddress || "",
        savedLatitude: u.savedLatitude ?? null,
        savedLongitude: u.savedLongitude ?? null,
        gender: u.gender || "",
        dateOfBirth: u.dateOfBirth ? new Date(u.dateOfBirth).toISOString().slice(0, 10) : "",
        preferredPronouns: u.preferredPronouns || "",
        occupation: u.occupation || "",
        maritalStatus: u.maritalStatus || "",
        socialNumber: u.socialNumber || "",
        emergencyContactName: u.emergencyContactName || "",
        emergencyContactPhone: u.emergencyContactPhone || "",
        emergencyContactRelation: u.emergencyContactRelation || "",
        bloodGroup: u.bloodGroup || "",
        heightCm: u.heightCm != null ? String(u.heightCm) : "",
        weightKg: u.weightKg != null ? String(u.weightKg) : "",
        knownAllergies: u.knownAllergies || "",
        medicalConditions: u.medicalConditions || "",
        currentMedications: u.currentMedications || "",
        pastSurgeries: u.pastSurgeries || "",
        insuranceProvider: u.insuranceProvider || "",
        insurancePolicyNumber: u.insurancePolicyNumber || "",
        primaryCarePhysician: u.primaryCarePhysician || "",
        avatarUrl: u.avatarUrl || "",
        languagePreference: u.languagePreference || "en",
        preferredCurrency: u.preferredCurrency || "",
        timezone: u.timezone || "",
        professionalTitle: providerData?.professionalTitle || "",
        specialization: providerData?.specialization || "",
        bio: providerData?.bio || "",
        yearsExperience: providerData?.yearsExperience || 0,
        licenseNumber: providerData?.licenseNumber || "",
      });
    }
  }, [user, providerData]);

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/upload", { method: "POST", body: formData, credentials: "include" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Upload failed");
      await apiRequest("PATCH", "/api/auth/profile", { avatarUrl: data.url });
      queryClient.invalidateQueries({ queryKey: QK.authMe() });
      setFormData(prev => ({ ...prev, avatarUrl: data.url }));
      toast({
        title: t("profile_page.toast_image_uploaded", "Photo updated"),
        description: t("profile_page.toast_image_uploaded_desc", "Your profile photo has been updated."),
      });
    } catch (error: any) {
      showErrorModal({
        title: t("profile_page.toast_upload_failed", "Upload failed"),
        description: error?.message,
        context: "profile.uploadAvatar",
      });
    } finally {
      setIsUploading(false);
    }
  };

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsGalleryUploading(true);
    try {
      const uploadPromises = Array.from(files).map(async (file) => {
        const formData = new FormData();
        formData.append("file", file);
        const res = await fetch("/api/upload", { method: "POST", body: formData, credentials: "include" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || "Upload failed");
        return data.url as string;
      });
      const urls = await Promise.all(uploadPromises);
      const currentGallery = (user as any)?.gallery || [];
      const updatedGallery = [...currentGallery, ...urls];
      await apiRequest("PATCH", "/api/auth/profile", { gallery: updatedGallery });
      queryClient.invalidateQueries({ queryKey: QK.authMe() });
      toast({
        title: t("profile_page.toast_gallery_updated", "Gallery updated"),
        description: t("profile_page.toast_gallery_updated_desc", "{{count}} image(s) uploaded successfully.", { count: urls.length }),
      });
    } catch (error: any) {
      showErrorModal({
        title: t("profile_page.toast_upload_failed", "Upload failed"),
        description: error?.message,
        context: "profile.uploadGallery",
      });
    } finally {
      setIsGalleryUploading(false);
    }
  };

  const handleRemoveGalleryImage = async (index: number) => {
    try {
      const currentGallery = (user as any)?.gallery || [];
      const updatedGallery = currentGallery.filter((_: any, i: number) => i !== index);
      await apiRequest("PATCH", "/api/auth/profile", { gallery: updatedGallery });
      queryClient.invalidateQueries({ queryKey: QK.authMe() });
      toast({ title: t("profile_page.toast_image_removed", "Image removed") });
    } catch (error: any) {
      showErrorModal({
        title: t("profile_page.toast_failed_remove", "Failed to remove image"),
        description: error?.message,
        context: "profile.removeGalleryImage",
      });
    }
  };

  const updateProfileMutation = useMutation({
    mutationFn: async (data: FormState) => {
      // Send only the user-profile fields (not provider-specific ones — those are
      // managed in the provider dashboard).
      const countryHint = (user as any)?.countryCode || "HU";
      const normalizedPhone = data.phone.trim()
        ? normalizePhoneNumber(data.phone, countryHint) || data.phone.trim()
        : "";
      const normalizedMobile = data.mobileNumber.trim()
        ? normalizePhoneNumber(data.mobileNumber, countryHint) || data.mobileNumber.trim()
        : "";
      const payload: any = {
        firstName: data.firstName,
        lastName: data.lastName,
        phone: normalizedPhone,
        mobileNumber: normalizedMobile,
        address: data.address,
        addressLine2: data.addressLine2,
        city: data.city,
        state: data.state,
        zipCode: data.zipCode,
        country: data.country,
        placeId: data.placeId || null,
        formattedAddress:
          data.formattedAddress ||
          formatStandardAddress({
            addressLine1: data.address,
            addressLine2: data.addressLine2,
            city: data.city,
            state: data.state,
            postalCode: data.zipCode,
            country: data.country,
          }) ||
          null,
        savedLatitude: data.savedLatitude,
        savedLongitude: data.savedLongitude,
        gender: data.gender || null,
        dateOfBirth: data.dateOfBirth || null,
        preferredPronouns: data.preferredPronouns || null,
        occupation: data.occupation || null,
        maritalStatus: data.maritalStatus || null,
        socialNumber: data.socialNumber,
        emergencyContactName: data.emergencyContactName,
        emergencyContactPhone: data.emergencyContactPhone,
        emergencyContactRelation: data.emergencyContactRelation || null,
        bloodGroup: data.bloodGroup,
        heightCm: data.heightCm === "" ? null : data.heightCm,
        weightKg: data.weightKg === "" ? null : data.weightKg,
        knownAllergies: data.knownAllergies,
        medicalConditions: data.medicalConditions,
        currentMedications: data.currentMedications,
        pastSurgeries: data.pastSurgeries,
        insuranceProvider: data.insuranceProvider || null,
        insurancePolicyNumber: data.insurancePolicyNumber || null,
        primaryCarePhysician: data.primaryCarePhysician || null,
        languagePreference: data.languagePreference || null,
        // Send empty string instead of null so the server normalises it cleanly
        preferredCurrency: data.preferredCurrency || "",
        timezone: data.timezone || null,
      };
      const response = await apiRequest("PATCH", "/api/auth/profile", payload);
      return response.json();
    },
    onSuccess: (data: any, variables: any) => {
      // Refresh the auth context user (useState) so the form re-populates with
      // saved values instead of reverting to stale pre-save state.
      void refreshUser();
      queryClient.invalidateQueries({ queryKey: QK.authMe() });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/verify-mobile/status"] });
      // Apply the new preferred language right away so the UI reflects it
      // without forcing a refresh.
      if (variables?.languagePreference) {
        void changeAppLanguage(variables.languagePreference);
      }
      toast({
        title: t("profile_page.toast_profile_updated", "Profile updated"),
        description: data?.mobileVerificationReset
          ? t(
              "mobile_verify.reset_notice",
              "Your previous verification was reset because you changed your number. Please verify the new number.",
            )
          : t("profile_page.toast_profile_updated_desc", "Your profile has been updated successfully."),
      });
    },
    onError: (err: any) => {
      showErrorModal({
        title: t("dashboard.error", "Error"),
        description: err?.message || t("profile_page.toast_profile_failed", "Failed to update profile. Please try again."),
        context: "profile.updateProfile",
      });
    },
  });

  const isGoogleOnly = (user as any)?.authProvider === "google";

  const updatePasswordMutation = useMutation({
    mutationFn: async (data: typeof passwordData) => {
      if (data.newPassword !== data.confirmPassword) {
        throw new Error(t("profile_page.toast_passwords_no_match", "New passwords do not match"));
      }
      const payload = isGoogleOnly
        ? { newPassword: data.newPassword }
        : { currentPassword: data.currentPassword, newPassword: data.newPassword };
      const response = await apiRequest("POST", "/api/auth/reset-password", payload);
      if (!response.ok) {
        const error = await response.json();
        throw new Error(error.message || "Failed to reset password");
      }
      return response.json();
    },
    onSuccess: async () => {
      setPasswordData({ currentPassword: "", newPassword: "", confirmPassword: "" });
      await refreshUser();
      toast({
        title: isGoogleOnly
          ? t("profile_page.toast_password_set", "Password set")
          : t("profile_page.toast_password_reset", "Password reset"),
        description: isGoogleOnly
          ? t("profile_page.toast_password_set_desc", "You can now sign in with Google or your email and password.")
          : t("profile_page.toast_password_reset_desc", "Your password has been reset successfully."),
      });
    },
    onError: (error: Error) => {
      showErrorModal({ title: t("dashboard.error", "Error"), description: error.message, context: "profile.updateProfile" });
    },
  });


  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const errors = validateProfile(formData, (user as any)?.countryCode);
    setFormErrors(errors);
    if (Object.keys(errors).length > 0) {
      // Mark all errored fields as touched so they all turn red
      setTouched((prev) => {
        const next = new Set(prev);
        (Object.keys(errors) as (keyof FormState)[]).forEach((k) => next.add(k));
        return next;
      });
      // Auto-switch to the tab that contains the first error
      const TAB_ORDER = ["personal", "address", "medical", "insurance", "emergency"];
      const firstErrorField = (Object.keys(errors) as (keyof FormState)[]).find(
        (k) => FIELD_TAB[k],
      );
      const targetTab = firstErrorField ? FIELD_TAB[firstErrorField] : undefined;
      if (targetTab && TAB_ORDER.includes(targetTab)) setActiveTab(targetTab);
      return;
    }
    updateProfileMutation.mutate(formData);
  };

  const getInitials = (firstName?: string, lastName?: string) =>
    `${firstName?.charAt(0) || ""}${lastName?.charAt(0) || ""}`.toUpperCase() || "U";

  const set = <K extends keyof FormState>(k: K, v: FormState[K]) =>
    setFormData((p) => ({ ...p, [k]: v }));

  // Mark a field touched on blur and re-validate immediately
  const touch = (k: keyof FormState) => {
    setTouched((prev) => {
      const next = new Set(prev);
      next.add(k);
      return next;
    });
    setFormErrors(validateProfile(formData, (user as any)?.countryCode));
  };

  // Helper: error message for a field (only shown after it's been touched)
  const fieldError = (k: keyof FormState) =>
    touched.has(k) && formErrors[k] ? (
      <p className="text-xs text-destructive mt-1" data-testid={`error-${k}`}>{formErrors[k]}</p>
    ) : null;

  // Helper: add destructive border when field has a visible error
  const errClass = (k: keyof FormState) =>
    touched.has(k) && formErrors[k] ? "border-destructive focus-visible:ring-destructive" : "";

  const { completion, missingFields } = useMemo(() => {
    if (!user) return { completion: 0, missingFields: [] as string[] };
    const fields: { value: string | undefined; label: string }[] = [
      { value: formData.firstName, label: t("profile_page.first_name", "First name") },
      { value: formData.lastName, label: t("profile_page.last_name", "Last name") },
      { value: formData.mobileNumber, label: t("profile_page.mobile_number", "Mobile number") },
      { value: formData.address, label: t("profile_page.address", "Address") },
      { value: formData.city, label: t("profile_page.city", "City") },
      { value: formData.gender, label: t("profile_page.gender", "Gender") },
      { value: formData.dateOfBirth, label: t("profile_page.date_of_birth", "Date of birth") },
      { value: formData.emergencyContactName, label: t("profile_page.emergency_contact_name", "Emergency contact name") },
      { value: formData.emergencyContactPhone, label: t("profile_page.emergency_contact_phone", "Emergency contact phone") },
    ];
    if (user.role === "patient") {
      fields.push(
        { value: formData.bloodGroup, label: t("profile_page.blood_group", "Blood group") },
        { value: formData.knownAllergies, label: t("profile_page.allergies", "Allergies") },
        { value: formData.medicalConditions, label: t("profile_page.medical_conditions", "Medical conditions") },
      );
    }
    const missing = fields.filter((f) => !f.value || String(f.value).trim().length === 0);
    const filled = fields.length - missing.length;
    return {
      completion: Math.round((filled / fields.length) * 100),
      missingFields: missing.slice(0, 4).map((f) => f.label),
    };
  }, [formData, user, t]);

  if (authLoading) {
    return (
      <div className="min-h-screen flex flex-col">
        <Header />
        <main className="flex-1 container mx-auto px-4 py-8 max-w-4xl">
          <Skeleton className="h-8 w-48 mb-8" />
          <Skeleton className="h-96 w-full" />
        </main>
        <Footer />
      </div>
    );
  }

  if (!isAuthenticated || !user) return null;

  const isPatient = user.role === "patient";
  const isProvider = user.role === "provider";

  return (
    <div className="min-h-screen flex flex-col bg-muted/30">
      <Header />
      <main className="flex-1 container mx-auto px-4 py-8 max-w-5xl">
        <PageBreadcrumbs
          items={[{ label: t("common.home", "Home"), href: "/" }, { label: t("common.profile_label", "Profile") }]}
          fallback="/"
        />
        <div className="mb-6">
          <h1 className="text-3xl font-bold tracking-tight" data-testid="text-profile-title">
            {t("common.profile_label", "Profile")}
          </h1>
          <p className="text-muted-foreground mt-1">
            {t("profile_page.subtitle", "Manage your personal information, medical details, and account settings.")}
          </p>
        </div>

        {/* Profile header card */}
        <Card className="mb-6 overflow-hidden">
          <div className="h-24 bg-gradient-to-r from-primary/20 via-primary/10 to-transparent" />
          <CardContent className="pt-0 pb-6">
            <div className="flex flex-col sm:flex-row gap-6 items-start sm:items-end -mt-12">
              <div className="relative group shrink-0">
                <AvatarLG
                  src={formData.avatarUrl || user.avatarUrl}
                  name={`${user.firstName ?? ""} ${user.lastName ?? ""}`.trim()}
                  className="ring-4 ring-background shadow-lg"
                />
                <label
                  htmlFor="avatar-upload"
                  className="absolute bottom-0 right-0 h-8 w-8 rounded-full bg-primary text-primary-foreground flex items-center justify-center cursor-pointer shadow-md hover:bg-primary/90 transition-colors"
                  data-testid="label-avatar-upload"
                >
                  {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera className="h-4 w-4" />}
                  <input
                    id="avatar-upload"
                    type="file"
                    className="hidden"
                    accept="image/*"
                    onChange={handleImageUpload}
                    disabled={isUploading}
                    data-testid="input-avatar-upload"
                  />
                </label>
              </div>

              <div className="flex-1 min-w-0">
                <h2 className="text-2xl font-semibold truncate" data-testid="text-user-name">
                  {user.firstName} {user.lastName}
                </h2>
                <div className="flex items-center gap-1 text-sm text-muted-foreground mt-1">
                  <Mail className="h-3.5 w-3.5" />
                  <span className="truncate" data-testid="text-user-email">{user.email}</span>
                </div>
                <div className="flex items-center gap-2 mt-3 flex-wrap">
                  <Badge variant="secondary" className="capitalize" data-testid="badge-user-role">
                    {user.role === "patient" ? t("profile_page.patient", "Member") :
                     user.role === "provider" ? t("profile_page.healthcare_provider", "Healthcare Provider") :
                     user.role}
                  </Badge>
                  {isProvider && providerData?.isVerified && (
                    <Badge className="bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
                      <CheckCircle2 className="h-3 w-3 mr-1" />
                      {t("profile_page.verified", "Verified")}
                    </Badge>
                  )}
                  {(user as any).isEmailVerified && (
                    <Badge variant="outline" className="text-green-700 border-green-300 dark:text-green-400 dark:border-green-800">
                      <Mail className="h-3 w-3 mr-1" />
                      {t("profile_page.email_verified", "Email Verified")}
                    </Badge>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-2 w-full sm:w-auto">
                <div className="text-xs text-muted-foreground">
                  {t("profile_page.profile_completion", "Profile completion")}
                </div>
                <div className="flex items-center gap-2">
                  <div className="h-2 w-32 bg-muted rounded-full overflow-hidden">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${completion}%` }}
                      data-testid="bar-completion"
                    />
                  </div>
                  <span className="text-sm font-semibold tabular-nums" data-testid="text-completion-pct">{completion}%</span>
                </div>
                <div className="flex flex-wrap gap-2 mt-2">
                  <Button variant="outline" size="sm" asChild>
                    <Link href="/settings" data-testid="link-go-to-settings">
                      <Settings className="h-4 w-4 mr-2" />
                      {t("profile_page.go_to_settings", "Settings")}
                    </Link>
                  </Button>
                  {isProvider && (
                    <Button variant="outline" size="sm" asChild>
                      <Link href="/provider/dashboard" data-testid="link-provider-dashboard">
                        <Briefcase className="h-4 w-4 mr-2" />
                        {t("profile_page.go_to_provider_dashboard", "Provider Dashboard")}
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Provider summary (read-only) */}
        {isProvider && providerData && (
          <Card className="mb-6">
            <CardHeader className="pb-3">
              <CardTitle className="text-base flex items-center gap-2">
                <Briefcase className="h-4 w-4" />
                {t("profile_page.professional_information", "Professional Information")}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
                <div>
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">{t("profile_page.specialization", "Specialization")}</p>
                  <p className="font-medium mt-0.5">{providerData.specialization ? localizeMedicalTerm(providerData.specialization, t, i18n.language) : "—"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">{t("profile_page.experience", "Experience")}</p>
                  <p className="font-medium mt-0.5">{providerData.yearsExperience || 0} {t("profile_page.years", "yrs")}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">{t("profile_page.license_number", "License")}</p>
                  <p className="font-medium mt-0.5 truncate">{providerData.licenseNumber || "—"}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs uppercase tracking-wide">{t("profile_page.consultation_fee", "Fee")}</p>
                  <p className="font-medium mt-0.5">{providerData.currency} {providerData.consultationFee || "0"}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        )}

        {completion < 100 && (
          <Card className="mb-6 border-primary/30 bg-primary/5" data-testid="card-profile-completeness">
            <CardContent className="p-5">
              <div className="flex items-center justify-between gap-4 mb-3">
                <div>
                  <p className="text-sm font-semibold flex items-center gap-2">
                    <CheckCircle className="h-4 w-4 text-primary" />
                    {t("profile_page.completeness_title", "Profile completeness")}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t(
                      "profile_page.completeness_desc",
                      "A complete profile helps providers serve you better.",
                    )}
                  </p>
                </div>
                <div
                  className="text-2xl font-bold text-primary tabular-nums"
                  data-testid="text-completeness-percent"
                >
                  {completion}%
                </div>
              </div>
              <Progress value={completion} className="h-2" data-testid="progress-completeness" />
              {missingFields.length > 0 && (
                <p className="text-xs text-muted-foreground mt-3" data-testid="text-completeness-missing">
                  {t("profile_page.completeness_missing", "Still to fill:")}{" "}
                  <span className="font-medium text-foreground">{missingFields.join(", ")}</span>
                </p>
              )}
            </CardContent>
          </Card>
        )}

        <form onSubmit={handleSubmit}>
          <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
            <TabsList className="w-full justify-start h-auto p-1 overflow-x-auto whitespace-nowrap flex-nowrap bg-card border" data-testid="tabs-profile">
              <TabsTrigger value="personal" data-testid="tab-personal">
                <UserIcon className="h-4 w-4 mr-2" />
                {t("profile_page.tab_personal", "Personal")}
              </TabsTrigger>
              <TabsTrigger value="address" data-testid="tab-address">
                <MapPin className="h-4 w-4 mr-2" />
                {t("profile_page.tab_address", "Address")}
              </TabsTrigger>
              {isPatient && (
                <TabsTrigger value="medical" data-testid="tab-medical">
                  <Heart className="h-4 w-4 mr-2" />
                  {t("profile_page.tab_medical", "Medical")}
                </TabsTrigger>
              )}
              {isPatient && (
                <TabsTrigger value="insurance" data-testid="tab-insurance">
                  <Shield className="h-4 w-4 mr-2" />
                  {t("profile_page.tab_insurance", "Insurance")}
                </TabsTrigger>
              )}
              <TabsTrigger value="emergency" data-testid="tab-emergency">
                <Phone className="h-4 w-4 mr-2" />
                {t("profile_page.tab_emergency", "Emergency")}
              </TabsTrigger>
              {isProvider && (
                <TabsTrigger value="provider" data-testid="tab-provider">
                  <Briefcase className="h-4 w-4 mr-2" />
                  {t("profile_page.tab_provider", "Professional")}
                </TabsTrigger>
              )}
              {isProvider && (
                <TabsTrigger value="gallery" data-testid="tab-gallery">
                  <Camera className="h-4 w-4 mr-2" />
                  {t("profile_page.tab_gallery", "Gallery")}
                </TabsTrigger>
              )}
              <TabsTrigger value="security" data-testid="tab-security">
                <Lock className="h-4 w-4 mr-2" />
                {t("profile_page.tab_security", "Security")}
              </TabsTrigger>
            </TabsList>

            {/* PERSONAL */}
            <TabsContent value="personal" className="mt-4">
              <Card>
                <CardHeader>
                  <CardTitle>{t("profile_page.personal_info", "Personal Information")}</CardTitle>
                  <CardDescription>{t("profile_page.personal_info_desc", "Basic details about you used across appointments and communications.")}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="firstName">
                        {t("common.first_name")} <span className="text-destructive">*</span>
                      </Label>
                      <Input id="firstName" value={formData.firstName}
                        onChange={(e) => set("firstName", e.target.value)}
                        onBlur={() => touch("firstName")}
                        className={errClass("firstName")}
                        data-testid="input-first-name" />
                      {fieldError("firstName")}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="lastName">
                        {t("common.last_name")} <span className="text-destructive">*</span>
                      </Label>
                      <Input id="lastName" value={formData.lastName}
                        onChange={(e) => set("lastName", e.target.value)}
                        onBlur={() => touch("lastName")}
                        className={errClass("lastName")}
                        data-testid="input-last-name" />
                      {fieldError("lastName")}
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="dateOfBirth">{t("profile_page.dob", "Date of Birth")}</Label>
                      <div className="relative">
                        <Calendar className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                        <Input id="dateOfBirth" type="date" className={`pl-10 ${errClass("dateOfBirth")}`}
                          value={formData.dateOfBirth}
                          onChange={(e) => set("dateOfBirth", e.target.value)}
                          onBlur={() => touch("dateOfBirth")}
                          data-testid="input-dob" />
                      </div>
                      {fieldError("dateOfBirth")}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="gender">{t("profile_page.gender", "Gender")}</Label>
                      <Select value={formData.gender} onValueChange={(v) => set("gender", v)}>
                        <SelectTrigger id="gender" data-testid="select-gender">
                          <SelectValue placeholder={t("profile_page.select_gender", "Select gender")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="male">{t("profile_page.male", "Male")}</SelectItem>
                          <SelectItem value="female">{t("profile_page.female", "Female")}</SelectItem>
                          <SelectItem value="other">{t("profile_page.other", "Other")}</SelectItem>
                          <SelectItem value="prefer_not_to_say">{t("profile_page.prefer_not_to_say", "Prefer not to say")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="preferredPronouns">{t("profile_page.pronouns", "Preferred Pronouns")}</Label>
                      <Select value={formData.preferredPronouns} onValueChange={(v) => set("preferredPronouns", v)}>
                        <SelectTrigger id="preferredPronouns" data-testid="select-pronouns">
                          <SelectValue placeholder={t("profile_page.select_pronouns", "Select pronouns")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="he/him">{t("profile_page.pronoun_he", "he/him")}</SelectItem>
                          <SelectItem value="she/her">{t("profile_page.pronoun_she", "she/her")}</SelectItem>
                          <SelectItem value="they/them">{t("profile_page.pronoun_they", "they/them")}</SelectItem>
                          <SelectItem value="other">{t("profile_page.other", "Other")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="maritalStatus">{t("profile_page.marital_status", "Marital Status")}</Label>
                      <Select value={formData.maritalStatus} onValueChange={(v) => set("maritalStatus", v)}>
                        <SelectTrigger id="maritalStatus" data-testid="select-marital">
                          <SelectValue placeholder={t("profile_page.select_marital", "Select status")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="single">{t("profile_page.single", "Single")}</SelectItem>
                          <SelectItem value="married">{t("profile_page.married", "Married")}</SelectItem>
                          <SelectItem value="divorced">{t("profile_page.divorced", "Divorced")}</SelectItem>
                          <SelectItem value="widowed">{t("profile_page.widowed", "Widowed")}</SelectItem>
                          <SelectItem value="prefer_not_to_say">{t("profile_page.prefer_not_to_say", "Prefer not to say")}</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="occupation">{t("profile_page.occupation", "Occupation")}</Label>
                      <Input id="occupation" value={formData.occupation}
                        onChange={(e) => set("occupation", e.target.value)}
                        placeholder={t("profile_page.occupation_placeholder", "e.g. Teacher")}
                        data-testid="input-occupation" />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="socialNumber">{t("profile_page.social_id", "Social Security / ID Number")}</Label>
                      <Input id="socialNumber" value={formData.socialNumber}
                        onChange={(e) => set("socialNumber", e.target.value)}
                        placeholder={t("profile_page.id_placeholder", "ID Number")}
                        data-testid="input-social" />
                    </div>
                  </div>

                  <Separator />

                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="phone">{t("profile_page.phone_number", "Phone Number")}</Label>
                      <div className="relative">
                        <Phone className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                        <Input id="phone" type="tel" className={`pl-10 ${errClass("phone")}`}
                          value={formData.phone}
                          onChange={(e) => set("phone", e.target.value)}
                          onBlur={() => touch("phone")}
                          placeholder={t("profile_page.phone_placeholder", "Phone number")}
                          data-testid="input-phone" />
                      </div>
                      {fieldError("phone")}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="mobileNumber">
                        {t("profile_page.mobile_number", "Mobile Number")}
                        <span className="text-destructive ml-1">*</span>
                      </Label>
                      <div className="relative">
                        <Phone className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                        <Input id="mobileNumber" type="tel" dir="ltr" className={`ps-10 ${errClass("mobileNumber")}`}
                          value={formData.mobileNumber}
                          onChange={(e) => set("mobileNumber", e.target.value)}
                          onBlur={() => touch("mobileNumber")}
                          placeholder={(user as any)?.countryCode === "IR" ? "+98 912 345 6789" : "+36 20 000 0000"}
                          data-testid="input-mobile" />
                      </div>
                      {fieldError("mobileNumber")}
                      {(user as any)?.mobileNumber && (
                        <MobileOtpVerify
                          savedMobileNumber={(user as any).mobileNumber}
                          isVerified={Boolean((user as any).mobileVerified)}
                          hasUnsavedChanges={
                            !samePhoneNumber(
                              (user as any).mobileNumber,
                              formData.mobileNumber,
                              (user as any)?.countryCode,
                            )
                          }
                          onVerified={async () => { await refreshUser(); }}
                          compact
                        />
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* ADDRESS */}
            <TabsContent value="address" className="mt-4">
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>{t("profile_page.address_info", "Address")}</CardTitle>
                    <CardDescription>{t("profile_page.address_info_desc", "Where we can reach you for in-person visits and correspondence.")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <StandardAddressFields
                      key={`profile-addr-${(user as any)?.id ?? "anon"}-${(user as any)?.placeId ?? ""}`}
                      idPrefix="profile-addr"
                      value={{
                        addressLine1: formData.address,
                        addressLine2: formData.addressLine2,
                        city: formData.city,
                        state: formData.state,
                        postalCode: formData.zipCode,
                        country: formData.country,
                        latitude: formData.savedLatitude,
                        longitude: formData.savedLongitude,
                        placeId: formData.placeId || undefined,
                        formattedAddress: formData.formattedAddress || undefined,
                      }}
                      onChange={(next) => {
                        setFormData((prev) => ({
                          ...prev,
                          address: next.addressLine1,
                          addressLine2: next.addressLine2,
                          city: next.city,
                          state: next.state,
                          zipCode: next.postalCode,
                          country: next.country,
                          placeId: next.placeId ?? "",
                          formattedAddress: next.formattedAddress ?? "",
                          savedLatitude: next.latitude ?? null,
                          savedLongitude: next.longitude ?? null,
                        }));
                      }}
                      showSearch
                      showCoordsStatus
                      testIds={{
                        search: "input-address-search",
                        addressLine1: "input-address",
                        addressLine2: "input-address-line2",
                        city: "input-city",
                        state: "input-state",
                        postalCode: "input-zip",
                        country: "input-country",
                      }}
                    />
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">{t("patient_sweep.profile_saved_addresses", "Saved addresses")}</CardTitle>
                    <CardDescription>{t("patient_sweep.profile_saved_addresses_desc", "Store frequently used addresses for quick booking.")}</CardDescription>
                  </CardHeader>
                  <CardContent>
                    <SavedAddressesPicker
                      selectedId={null}
                      onSelect={() => {}}
                      showManageOnly
                    />
                  </CardContent>
                </Card>
              </div>
            </TabsContent>

            {/* MEDICAL (patient) */}
            {isPatient && (
              <TabsContent value="medical" className="mt-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Heart className="h-5 w-5 text-rose-500" />
                      {t("profile_page.medical_information", "Medical Information")}
                    </CardTitle>
                    <CardDescription>
                      {t("profile_page.medical_information_desc", "This information helps our healthcare professionals provide safe and personalized care.")}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="bloodGroup">{t("profile_page.blood_group", "Blood Group")}</Label>
                        <Select value={formData.bloodGroup} onValueChange={(v) => set("bloodGroup", v)}>
                          <SelectTrigger id="bloodGroup" data-testid="select-blood-group">
                            <SelectValue placeholder={t("profile_page.select_blood_group", "Select")} />
                          </SelectTrigger>
                          <SelectContent>
                            {["A+","A-","B+","B-","AB+","AB-","O+","O-","Unknown"].map(g => (
                              <SelectItem key={g} value={g}>{g}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="heightCm">{t("profile_page.height_cm", "Height (cm)")}</Label>
                        <Input id="heightCm" type="number" min={30} max={300} value={formData.heightCm}
                          onChange={(e) => set("heightCm", e.target.value)}
                          onBlur={() => touch("heightCm")}
                          className={errClass("heightCm")}
                          placeholder="170"
                          data-testid="input-height" />
                        {fieldError("heightCm")}
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="weightKg">{t("profile_page.weight_kg", "Weight (kg)")}</Label>
                        <Input id="weightKg" type="number" min={0.5} max={700} step="0.1" value={formData.weightKg}
                          onChange={(e) => set("weightKg", e.target.value)}
                          onBlur={() => touch("weightKg")}
                          className={errClass("weightKg")}
                          placeholder="70"
                          data-testid="input-weight" />
                        {fieldError("weightKg")}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="knownAllergies">{t("profile_page.known_allergies", "Known Allergies")}</Label>
                      <Textarea id="knownAllergies" value={formData.knownAllergies}
                        onChange={(e) => set("knownAllergies", e.target.value)}
                        placeholder={t("profile_page.allergies_placeholder", "List any allergies (medications, food, substances). Write \u201CNone\u201D if not applicable.")}
                        className="min-h-[80px]"
                        data-testid="input-allergies" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="medicalConditions">{t("profile_page.existing_conditions", "Existing Medical Conditions")}</Label>
                      <Textarea id="medicalConditions" value={formData.medicalConditions}
                        onChange={(e) => set("medicalConditions", e.target.value)}
                        placeholder={t("profile_page.conditions_placeholder", "Chronic conditions like diabetes, hypertension, asthma, etc.")}
                        className="min-h-[80px]"
                        data-testid="input-conditions" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="currentMedications">{t("profile_page.current_medications", "Current Medications")}</Label>
                      <Textarea id="currentMedications" value={formData.currentMedications}
                        onChange={(e) => set("currentMedications", e.target.value)}
                        placeholder={t("profile_page.medications_placeholder", "Medications you take regularly (with dosage if known).")}
                        className="min-h-[80px]"
                        data-testid="input-medications" />
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="pastSurgeries">{t("profile_page.past_surgeries", "Past Surgeries / Hospitalizations")}</Label>
                      <Textarea id="pastSurgeries" value={formData.pastSurgeries}
                        onChange={(e) => set("pastSurgeries", e.target.value)}
                        placeholder={t("profile_page.surgeries_placeholder", "Major surgeries or hospital stays with approximate dates.")}
                        className="min-h-[80px]"
                        data-testid="input-surgeries" />
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            )}

            {/* INSURANCE (patient) */}
            {isPatient && (
              <TabsContent value="insurance" className="mt-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Shield className="h-5 w-5 text-blue-500" />
                      {t("profile_page.insurance_info", "Insurance & Care Provider")}
                    </CardTitle>
                    <CardDescription>{t("profile_page.insurance_info_desc", "Optional information that may be useful during visits.")}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label htmlFor="insuranceProvider">{t("profile_page.insurance_provider", "Insurance Provider")}</Label>
                        <Input id="insuranceProvider" value={formData.insuranceProvider}
                          onChange={(e) => set("insuranceProvider", e.target.value)}
                          placeholder={t("profile_page.insurance_provider_placeholder", "e.g. Blue Cross")}
                          data-testid="input-insurance-provider" />
                      </div>
                      <div className="space-y-2">
                        <Label htmlFor="insurancePolicyNumber">{t("profile_page.policy_number", "Policy Number")}</Label>
                        <Input id="insurancePolicyNumber" value={formData.insurancePolicyNumber}
                          onChange={(e) => set("insurancePolicyNumber", e.target.value)}
                          data-testid="input-policy-number" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="primaryCarePhysician">{t("profile_page.pcp", "Primary Care Physician")}</Label>
                      <Input id="primaryCarePhysician" value={formData.primaryCarePhysician}
                        onChange={(e) => set("primaryCarePhysician", e.target.value)}
                        placeholder={t("profile_page.pcp_placeholder", "Name of your usual doctor")}
                        data-testid="input-pcp" />
                    </div>
                  </CardContent>
                </Card>
              </TabsContent>
            )}

            {/* EMERGENCY */}
            <TabsContent value="emergency" className="mt-4">
              <Card>
                <CardHeader>
                  <CardTitle>{t("profile_page.emergency_contact", "Emergency Contact")}</CardTitle>
                  <CardDescription>{t("profile_page.emergency_contact_desc", "Who to call if there's an emergency during a visit.")}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-5">
                  <div className="grid sm:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <Label htmlFor="emergencyContactName">
                        {t("profile_page.contact_name", "Contact Name")}
                        <span className="text-destructive ml-1">*</span>
                      </Label>
                      <Input id="emergencyContactName" value={formData.emergencyContactName}
                        onChange={(e) => set("emergencyContactName", e.target.value)}
                        onBlur={() => touch("emergencyContactName")}
                        className={errClass("emergencyContactName")}
                        placeholder={t("profile_page.contact_name_placeholder", "Full name")}
                        data-testid="input-emergency-name" />
                      {fieldError("emergencyContactName")}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="emergencyContactPhone">
                        {t("profile_page.contact_phone", "Contact Phone")}
                        <span className="text-destructive ml-1">*</span>
                      </Label>
                      <Input id="emergencyContactPhone" type="tel"
                        value={formData.emergencyContactPhone}
                        onChange={(e) => set("emergencyContactPhone", e.target.value)}
                        onBlur={() => touch("emergencyContactPhone")}
                        className={errClass("emergencyContactPhone")}
                        placeholder={t("profile_page.contact_phone_placeholder", "Phone number")}
                        data-testid="input-emergency-phone" />
                      {fieldError("emergencyContactPhone")}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="emergencyContactRelation">{t("profile_page.contact_relation", "Relationship")}</Label>
                    <Select value={formData.emergencyContactRelation} onValueChange={(v) => set("emergencyContactRelation", v)}>
                      <SelectTrigger id="emergencyContactRelation" data-testid="select-emergency-relation">
                        <SelectValue placeholder={t("profile_page.select_relation", "Select relationship")} />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="spouse">{t("profile_page.spouse", "Spouse / Partner")}</SelectItem>
                        <SelectItem value="parent">{t("profile_page.parent", "Parent")}</SelectItem>
                        <SelectItem value="sibling">{t("profile_page.sibling", "Sibling")}</SelectItem>
                        <SelectItem value="child">{t("profile_page.child", "Child")}</SelectItem>
                        <SelectItem value="friend">{t("profile_page.friend", "Friend")}</SelectItem>
                        <SelectItem value="other">{t("profile_page.other", "Other")}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            {/* PROVIDER */}
            {isProvider && (
              <TabsContent value="provider" className="mt-4 space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle>{t("profile_page.professional_information", "Professional Information")}</CardTitle>
                    <CardDescription>
                      {t("profile_page.professional_info_edit_desc", "These details are managed in the Provider Dashboard. View-only here.")}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    <div className="grid sm:grid-cols-2 gap-4">
                      <div className="space-y-2">
                        <Label>{t("profile_page.professional_title_label", "Professional Title")}</Label>
                        <Input value={formData.professionalTitle} disabled data-testid="readonly-pro-title" />
                      </div>
                      <div className="space-y-2">
                        <Label>{t("profile_page.specialization", "Specialization")}</Label>
                        <Input value={formData.specialization} disabled data-testid="readonly-specialization" />
                      </div>
                    </div>
                    <div className="space-y-2">
                      <Label>{t("profile_page.years_experience", "Years of Experience")}</Label>
                      <Input value={formData.yearsExperience} disabled data-testid="readonly-experience" />
                    </div>
                    <div className="space-y-2">
                      <Label>{t("profile_page.license_label", "License Number")}</Label>
                      <Input value={formData.licenseNumber} disabled data-testid="readonly-license" />
                    </div>
                    <div className="space-y-2">
                      <Label>{t("profile_page.bio_label", "Professional Bio")}</Label>
                      <Textarea value={formData.bio} disabled className="min-h-[100px]" data-testid="readonly-bio" />
                    </div>
                    <Button type="button" asChild>
                      <Link href="/provider/dashboard?tab=profile" data-testid="link-edit-provider">
                        <Settings className="h-4 w-4 mr-2" />
                        {t("profile_page.edit_professional_info", "Edit Professional Info")}
                      </Link>
                    </Button>
                  </CardContent>
                </Card>

              </TabsContent>
            )}

            {/* GALLERY */}
            {isProvider && (
              <TabsContent value="gallery" className="mt-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                      <Camera className="h-5 w-5" />
                      {t("profile_page.gallery_certificates", "Gallery & Certificates")}
                    </CardTitle>
                    <CardDescription>
                      {t("profile_page.gallery_desc", "Upload clinic photos, certificates, and other documents")}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <ProviderGalleryManager />
                  </CardContent>
                </Card>
              </TabsContent>
            )}


            <TabsContent value="security" className="mt-4 space-y-6">
              <MfaSecurityCard
                isAdmin={Boolean(user && ["admin", "global_admin", "country_admin"].includes((user as any).role))}
                testId="card-profile-mfa"
              />

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Lock className="h-5 w-5" />
                    {isGoogleOnly
                      ? t("profile_page.set_password_title", "Set Password")
                      : t("profile_page.reset_password_title", "Reset Password")}
                  </CardTitle>
                  <CardDescription>
                    {isGoogleOnly
                      ? t(
                          "profile_page.set_password_desc",
                          "You signed up with Google. Set a password so you can also sign in with your email and password.",
                        )
                      : t("profile_page.reset_password_desc", "Change your login password")}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="space-y-4 max-w-md">
                    {(isGoogleOnly ? (["new", "confirm"] as const) : (["current", "new", "confirm"] as const)).map((field) => (
                      <div key={field} className="space-y-2">
                        <Label htmlFor={`${field}Password`}>
                          {field === "current" ? t("profile_page.current_password", "Current Password")
                            : field === "new" ? t("profile_page.new_password", "New Password")
                            : t("profile_page.confirm_password", "Confirm New Password")}
                        </Label>
                        <div className="relative">
                          <Lock className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
                          <Input
                            id={`${field}Password`}
                            type={showPasswords[field] ? "text" : "password"}
                            value={field === "current" ? passwordData.currentPassword
                              : field === "new" ? passwordData.newPassword
                              : passwordData.confirmPassword}
                            onChange={(e) => setPasswordData({
                              ...passwordData,
                              [`${field}Password`]: e.target.value,
                            } as any)}
                            className="pl-10 pr-10"
                            data-testid={`input-${field}-password`}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
                            onClick={() => setShowPasswords({ ...showPasswords, [field]: !showPasswords[field] })}
                            data-testid={`button-toggle-${field}-password`}
                          >
                            {showPasswords[field] ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                          </Button>
                        </div>
                      </div>
                    ))}

                    <Button
                      type="button"
                      onClick={() => updatePasswordMutation.mutate(passwordData)}
                      disabled={updatePasswordMutation.isPending}
                      data-testid="button-reset-password"
                    >
                      {updatePasswordMutation.isPending ? (
                        <><Loader2 className="h-4 w-4 mr-2 animate-spin" />{t("profile_page.resetting", "Saving...")}</>
                      ) : isGoogleOnly ? (
                        t("profile_page.set_password_btn", "Set Password")
                      ) : (
                        t("profile_page.reset_password_btn", "Reset Password")
                      )}
                    </Button>
                  </div>
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>

          {/* Sticky save bar (hidden on Security/Gallery/Provider tabs which have their own buttons) */}
          {activeTab !== "security" && activeTab !== "gallery" && activeTab !== "provider" && (
            <div className="sticky bottom-[max(1rem,env(safe-area-inset-bottom))] mt-6 z-10">
              <Card className={`shadow-lg ${Object.keys(formErrors).length > 0 && touched.size > 0 ? "border-destructive/40" : "border-primary/20"}`}>
                <CardContent className="py-3 flex items-center justify-between gap-4">
                  {Object.keys(formErrors).length > 0 && touched.size > 0 ? (
                    <p className="text-sm text-destructive hidden sm:flex items-center gap-1.5">
                      <CheckCircle2 className="h-4 w-4 shrink-0" />
                      {Object.keys(formErrors).length === 1
                        ? "1 field needs attention before saving."
                        : `${Object.keys(formErrors).length} fields need attention before saving.`}
                    </p>
                  ) : (
                    <p className="text-sm text-muted-foreground hidden sm:block">
                      {t("profile_page.save_hint", "Don't forget to save your changes.")}
                    </p>
                  )}
                  <Button
                    type="submit"
                    disabled={updateProfileMutation.isPending}
                    data-testid="button-save-profile"
                    className="ml-auto"
                  >
                    <Save className="h-4 w-4 mr-2" />
                    {updateProfileMutation.isPending
                      ? t("profile_page.saving", "Saving...")
                      : t("profile_page.save_changes", "Save Changes")}
                  </Button>
                </CardContent>
              </Card>
            </div>
          )}
        </form>
      </main>
      <Footer />
    </div>
  );
}
