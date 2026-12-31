import { useEffect, useState } from "react";
import { useParams, useLocation } from "wouter";
import { useRecentlyViewed } from "@/hooks/use-recently-viewed";
import { useQuery } from "@tanstack/react-query";
import { QK } from "@/lib/query-keys";
import { useTranslation } from "react-i18next";
import { reportCredentialTypeLabel, reportProviderTypeLabel } from "@/lib/report-localization";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ProfileHeroImage, GalleryThumbnail, AvatarSM } from "@/components/ui/provider-image";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Star,
  MapPin,
  Clock,
  CheckCircle2,
  Video,
  Home,
  GraduationCap,
  Award,
  Languages,
  Calendar as CalendarIcon,
  ChevronRight,
  Building2,
  ShieldCheck,
  Briefcase,
  Landmark,
  Share2,
  Image as ImageIcon,
} from "lucide-react";
import { WaitlistJoinButton } from "@/components/waitlist-join-button";
import { PageBreadcrumbs } from "@/components/page-breadcrumbs";
import { useToast } from "@/hooks/use-toast";
import type { ProviderWithServices, Service, ReviewWithPatient, ServicePackageWithServices } from "@shared/schema";
import {
  isServicePackageBookable,
  getPackageSupportedVisitTypes,
  getServicePackageDurationMinutes,
} from "@shared/service-package-utils";
import { useAuth } from "@/lib/auth";
import { useCurrency, convertBetweenCurrencies } from "@/lib/currency";
import type { SupportedCurrency } from "@/lib/currency";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { localizeClinicName, localizePersonName, localizePlace, localizeTitle } from "@shared/display-localization";
import { GoogleMapEmbed } from "@/components/location/GoogleMapEmbed";
import { getCategorySurface } from "@/lib/category-theme";
import { cn } from "@/lib/utils";

interface GalleryImage {
  id: string;
  imageUrl: string;
  caption: string | null;
  sortOrder: number;
}

function ProviderGallerySection({ providerId }: { providerId: string }) {
  const { t } = useTranslation();
  const { data: images = [] } = useQuery<GalleryImage[]>({
    queryKey: QK.providerGalleryById(providerId),
    enabled: !!providerId,
  });

  if (images.length === 0) return null;

  return (
    <Card className="rounded-2xl border-border/80">
      <CardHeader className="pb-3">
        <CardTitle className="text-base sm:text-lg flex items-center gap-2">
          <ImageIcon className="h-4.5 w-4.5 text-primary" />
          {t("profile.gallery", "Gallery")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {images.map((img, idx) => (
            <div key={img.id} className="flex flex-col gap-1">
              <GalleryThumbnail
                src={img.imageUrl}
                alt={img.caption ?? `Gallery photo ${idx + 1}`}
                caption={null}
                data-testid={`img-gallery-${img.id}`}
              />
              {img.caption && (
                <p className="text-xs text-muted-foreground break-words sm:truncate" data-testid={`text-gallery-caption-${img.id}`}>
                  {img.caption}
                </p>
              )}
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function VerifiedCredentialsSection({ providerId }: { providerId: string }) {
  const { t } = useTranslation();
  const { data: credentials = [], isLoading } = useQuery<any[]>({
    queryKey: QK.providerPublicCredentials(providerId!),
    queryFn: () => fetch(`/api/providers/${providerId}/credentials`).then((r) => (r.ok ? r.json() : [])),
  });

  if (isLoading) return null;
  if (!credentials || credentials.length === 0) return null;

  const CRED_LABELS: Record<string, string> = {
    medical_license: "Medical / Professional License",
    academic_degree: "Academic Degree / Diploma",
    specialization_certificate: "Specialization Certificate",
    professional_membership: "Professional Membership",
    extra_certification: "Additional Certification",
    license: "Professional License",
    degree: "Academic Degree / Diploma",
    certification: "Certification",
    other: "Credential",
  };

  return (
    <Card className="rounded-2xl border-border/80" data-testid="card-verified-credentials">
      <CardHeader className="pb-3">
        <CardTitle className="text-base sm:text-lg flex items-center gap-2">
          <Award className="h-4.5 w-4.5 text-primary" />
          {t("profile.verified_credentials", "Verified Credentials")}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {credentials.map((cred: any) => (
            <div
              key={cred.id}
              className="flex items-start gap-3 p-3.5 rounded-xl border border-border/60 bg-muted/25"
              data-testid={`cred-${cred.id}`}
            >
              <GraduationCap className="h-4 w-4 text-primary mt-0.5 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">{cred.title}</p>
                <div className="flex items-center gap-2 mt-1 flex-wrap text-xs text-muted-foreground">
                  <span>
                    {reportCredentialTypeLabel(t, cred.credentialType, CRED_LABELS[cred.credentialType] ?? "")}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t("profile.verified_badge", "Verified")}
                  </span>
                </div>
                {(cred.licenseNumber || cred.issuingBody) && (
                  <p className="text-xs text-muted-foreground mt-1">
                    {cred.issuingBody && <span>{cred.issuingBody}</span>}
                    {cred.licenseNumber && cred.issuingBody && " · "}
                    {cred.licenseNumber && <span>#{cred.licenseNumber}</span>}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

export default function ProviderProfile() {
  const { t, i18n } = useTranslation();
  const { format: formatUsd, formatConverted } = useCurrency();
  const localize = (value: unknown) => localizeMedicalTerm(value, t);
  const { id } = useParams<{ id: string }>();
  const [, navigate] = useLocation();
  const { isAuthenticated, user } = useAuth();
  const { toast } = useToast();
  const canBook = !user || user.role === "patient";

  const { data: provider, isLoading: providerLoading } = useQuery<ProviderWithServices>({
    queryKey: QK.provider(id!),
    enabled: !!id,
  });

  const { add: trackRecentlyViewed } = useRecentlyViewed();
  useEffect(() => {
    if (provider?.id) trackRecentlyViewed(provider.id);
  }, [provider?.id, trackRecentlyViewed]);

  const { data: reviews } = useQuery<ReviewWithPatient[]>({
    queryKey: QK.providerReviewsById(id!),
    enabled: !!id,
  });

  const { data: providerPackages = [] } = useQuery<ServicePackageWithServices[]>({
    queryKey: QK.providerPackagesById(id!),
    enabled: !!id,
  });

  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [selectedPackage, setSelectedPackage] = useState<ServicePackageWithServices | null>(null);

  const handleBooking = () => {
    if (!isAuthenticated) {
      navigate("/login?redirect=/provider/" + id);
      return;
    }

    const params = new URLSearchParams({ providerId: id! });
    if (selectedPackage) {
      params.append("servicePackageId", selectedPackage.id);
    } else if (selectedService) {
      params.append("serviceId", selectedService.id);
    }

    navigate(`/book?${params.toString()}`);
  };

  if (providerLoading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 py-8">
          <div className="container mx-auto px-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
              <div className="lg:col-span-2 space-y-6">
                <Skeleton className="h-52 w-full rounded-2xl" />
                <Skeleton className="h-64 w-full rounded-2xl" />
              </div>
              <Skeleton className="h-96 w-full rounded-2xl" />
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (!provider) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main className="flex-1 flex items-center justify-center px-4">
          <div className="text-center max-w-md">
            <h1 className="text-2xl font-bold mb-2">{t("profile.not_found")}</h1>
            <p className="text-muted-foreground mb-5">{t("profile.not_found_desc")}</p>
            <Button className="rounded-xl" onClick={() => navigate("/providers")}>
              {t("profile.browse_providers")}
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const providerNativeCur =
    (provider as any).countryCode === "HU"
      ? "HUF"
      : (provider as any).countryCode === "IR"
        ? "IRR"
        : "USD";

  const activeLng = (i18n.language || "en").split("-")[0];
  const isClinic = (provider as any).accountType === "clinic";
  const clinicName = (provider as any).clinicName as string | undefined;
  const displayName =
    isClinic && clinicName
      ? localizeClinicName(clinicName, activeLng)
      : localizePersonName(`${provider.user.firstName ?? ""} ${provider.user.lastName ?? ""}`.trim(), activeLng);

  const getTypeLabel = (type: string) => {
    switch (type) {
      case "physician":
        return t("common.physicians", "Medical Doctors & Specialists");
      case "mental_health":
        return t("common.mental_health_pros", "Mental Health & Behavioral Professionals");
      case "nutrition":
        return t("common.nutrition_pros", "Nutrition, Dietetics & Metabolic Wellness");
      case "rehabilitation":
        return t("common.rehabilitation_pros", "Physical Therapy & Rehabilitation");
      case "dental":
        return t("common.dental_pros", "Dental Care Professionals");
      case "alternative_medicine":
        return t("common.alternative_medicine_pros", "Alternative, Holistic & Integrative Medicine");
      case "nursing":
        return t("common.nursing_pros", "Maternal, Nursing & Allied Health Support");
      default:
        if (!type) return provider.providerCategory || t("common.healthcare", "Healthcare");
        return type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
    }
  };

  const providerServiceModes: string[] = Array.isArray((provider as any).serviceModes)
    ? (provider as any).serviceModes
    : [];
  const offersOnline =
    providerServiceModes.includes("telemedicine") || providerServiceModes.includes("online");
  const offersHome = providerServiceModes.includes("home_visit");
  const offersClinic = providerServiceModes.includes("clinic_visit");

  const surface = getCategorySurface(provider.providerType || (provider as any).providerCategory);

  // Starting price / selected price computation shared between sticky card and mobile bar
  const computeWidgetPrice = () => {
    if (selectedPackage) {
      const nativeCur = providerNativeCur as SupportedCurrency;
      const pkgPriceNative =
        nativeCur === "USD"
          ? Number(selectedPackage.price)
          : convertBetweenCurrencies(Number(selectedPackage.price), "USD", nativeCur);
      if (Number.isFinite(pkgPriceNative)) {
        return pkgPriceNative <= 0
          ? t("profile.free", "Free")
          : formatConverted(pkgPriceNative, providerNativeCur);
      }
    }
    if (selectedService) {
      const p = Number(selectedService.adminPriceOverride ?? selectedService.price ?? 0);
      if (Number.isFinite(p)) {
        return p <= 0
          ? t("profile.free", "Free")
          : formatConverted(p, (selectedService as any).currency ?? providerNativeCur);
      }
    }
    const bookable = ((provider.services as any[]) ?? []).filter(
      (s) => s.isActive !== false && s.pendingChangeStatus !== "pending"
    );
    let minVal: number | null = null;
    let minCur = providerNativeCur;
    if (bookable.length > 0) {
      let best = Number.POSITIVE_INFINITY;
      for (const s of bookable) {
        const p = Number(s.price ?? 0);
        if (Number.isFinite(p) && p < best) {
          best = p;
          minCur = s.currency ?? providerNativeCur;
        }
      }
      if (Number.isFinite(best)) minVal = best;
    }
    const legacyFee = minVal == null ? Number((provider as any).minServicePrice ?? 0) : null;
    return minVal != null
      ? minVal <= 0
        ? t("profile.free", "Free")
        : formatConverted(minVal, minCur)
      : legacyFee && Number.isFinite(legacyFee) && legacyFee > 0
        ? formatUsd(legacyFee)
        : t("profile.contact_for_pricing", "Contact for pricing");
  };

  const widgetPriceLabel = computeWidgetPrice();

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Header />

      <main className={cn("flex-1", canBook ? "pb-24 lg:pb-12" : "pb-12")}>
        {/* Warm atmospheric top backdrop matching services & providers */}
        <div className="border-b bg-gradient-to-b from-primary/[0.06] via-background to-background">
          <div className="container mx-auto px-4 pt-4 pb-6">
            <PageBreadcrumbs
              items={[
                { label: t("common.home", "Home"), href: "/" },
                { label: t("common.providers", "Providers"), href: "/providers" },
                { label: displayName },
              ]}
              fallback="/providers"
            />
          </div>
        </div>

        <div className="container mx-auto px-3 sm:px-4 pt-5 sm:pt-6">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 lg:gap-8 items-start">
            <div className="lg:col-span-2 space-y-5 sm:space-y-6">
              {/* ── Provider Header Card ─────────────────────────────────── */}
              <div
                className="relative rounded-2xl border border-border/80 bg-card p-4 sm:p-6 overflow-hidden"
                data-testid="card-provider-header"
              >
                <div
                  className={cn(
                    "pointer-events-none absolute inset-x-0 top-0 h-28 bg-gradient-to-b opacity-60",
                    surface.subtleBg
                  )}
                />

                <div className="relative flex flex-col md:flex-row gap-5 sm:gap-6">
                  <ProfileHeroImage
                    src={provider.user.avatarUrl}
                    name={`${provider.user.firstName ?? ""} ${provider.user.lastName ?? ""}`.trim()}
                  />

                  <div className="flex-1 min-w-0 space-y-3">
                    <div className="flex items-start justify-between gap-3 flex-wrap">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground mb-1">
                          <span className={cn("font-semibold", surface.accentText)}>
                            {getTypeLabel(provider.providerType)}
                          </span>
                          {isClinic && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-foreground">
                                {t("profile.clinic_badge", "Clinic")}
                              </span>
                            </>
                          )}
                          {provider.isVerified && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                {t("profile.verified_badge", "Verified")}
                              </span>
                            </>
                          )}
                        </div>

                        <h1
                          className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground text-balance"
                          data-testid="text-provider-display-name"
                          dir="auto"
                        >
                          {displayName}
                        </h1>

                        {(provider.providerSubcategory || provider.specialization) && (
                          <p
                            className="text-sm sm:text-base text-muted-foreground mt-0.5"
                            data-testid="text-provider-subcategory"
                          >
                            {localize(provider.providerSubcategory || provider.specialization)}
                          </p>
                        )}

                        {(provider as any).displayTitle && (
                          <p
                            className="text-xs font-medium text-foreground/80 mt-1"
                            data-testid="badge-provider-displaytitle"
                          >
                            {localizeTitle(localize((provider as any).displayTitle), activeLng)}
                          </p>
                        )}
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="rounded-xl whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-0"
                        onClick={async () => {
                          const url = window.location.href;
                          const title = `${displayName} – ${localize(provider.specialization || "")}`.trim();
                          try {
                            if (navigator.share) {
                              await navigator.share({ title, url });
                            } else {
                              await navigator.clipboard.writeText(url);
                              toast({
                                title: t("profile.link_copied", "Link copied"),
                                description: t(
                                  "profile.link_copied_desc",
                                  "Provider link copied to your clipboard."
                                ),
                              });
                            }
                          } catch {
                            /* user cancelled share dialog */
                          }
                        }}
                        data-testid="button-share-provider"
                      >
                        <Share2 className="h-4 w-4 me-1.5" />
                        {t("profile.share", "Share")}
                      </Button>
                    </div>

                    {Array.isArray((provider as any).practitioners) && (provider as any).practitioners.length > 0 && (
                      <div className="pt-1">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1">
                          {t("profile.our_specialists")}
                        </p>
                        <p className="text-xs text-foreground/85 leading-relaxed">
                          {(provider as any).practitioners
                            .map((p: any) =>
                              `${localizePersonName(p.name, activeLng)}${p.specialization ? ` (${localize(p.specialization)})` : ""}`
                            )
                            .join(" · ")}
                        </p>
                      </div>
                    )}

                    {/* Rating · City · Experience */}
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground tabular-nums">
                      <span className="inline-flex items-center gap-1 text-foreground">
                        <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                        <span className="font-semibold">{Number(provider.rating).toFixed(1)}</span>
                        <span className="text-muted-foreground text-xs">
                          {t("profile.reviews_count", { count: provider.totalReviews || 0 })}
                        </span>
                      </span>
                      {provider.user.city && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5 shrink-0" />
                            <span>{localizePlace(provider.user.city, activeLng)}</span>
                          </span>
                        </>
                      )}
                      {provider.yearsExperience !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 shrink-0" />
                            <span>{t("profile.years_experience", { count: provider.yearsExperience })}</span>
                          </span>
                        </>
                      )}
                    </div>

                    {/* Visit mode availability */}
                    {(offersOnline || offersClinic || offersHome) && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2 border-t border-border/60 text-xs font-medium text-foreground/85">
                        {offersOnline && (
                          <span className="inline-flex items-center gap-1.5">
                            <Video className="h-3.5 w-3.5 text-primary" />
                            {t("profile.online_consultation")}
                          </span>
                        )}
                        {offersClinic && (
                          <span className="inline-flex items-center gap-1.5">
                            <Building2 className="h-3.5 w-3.5 text-primary" />
                            {t("profile.visit_clinic")}
                          </span>
                        )}
                        {offersHome && (
                          <span className="inline-flex items-center gap-1.5">
                            <Home className="h-3.5 w-3.5 text-primary" />
                            {t("profile.home_visit")}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* ── Profile Tabs ─────────────────────────────────────────── */}
              <Tabs defaultValue="about" className="w-full">
                <TabsList className="w-full grid grid-cols-3 rounded-xl p-1 h-auto bg-muted/60">
                  <TabsTrigger value="about" className="rounded-lg py-2 text-xs sm:text-sm" data-testid="tab-about">
                    {t("profile.tabs.about")}
                  </TabsTrigger>
                  <TabsTrigger value="services" className="rounded-lg py-2 text-xs sm:text-sm" data-testid="tab-services">
                    {t("profile.tabs.services")}
                  </TabsTrigger>
                  <TabsTrigger value="reviews" className="rounded-lg py-2 text-xs sm:text-sm" data-testid="tab-reviews">
                    {t("profile.tabs.reviews")}
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="about" className="mt-6 space-y-5">
                  <ProviderGallerySection providerId={provider.id} />

                  <Card className="rounded-2xl border-border/80">
                    <CardHeader className="pb-2">
                      <CardTitle className="text-base sm:text-lg">{t("profile.tabs.about")}</CardTitle>
                    </CardHeader>
                    <CardContent>
                      <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
                        {provider.bio || t("profile.no_bio")}
                      </p>
                    </CardContent>
                  </Card>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {provider.education && (
                      <Card className="rounded-2xl border-border/80">
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            <GraduationCap className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div>
                              <h4 className="font-semibold text-sm mb-1">{t("profile.education")}</h4>
                              <p className="text-sm text-muted-foreground">{provider.education}</p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {provider.certifications && provider.certifications.length > 0 && (
                      <Card className="rounded-2xl border-border/80">
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            <Award className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div>
                              <h4 className="font-semibold text-sm mb-1">{t("profile.certifications")}</h4>
                              <ul className="text-sm text-muted-foreground space-y-1">
                                {provider.certifications.map((cert, i) => (
                                  <li key={i}>{cert}</li>
                                ))}
                              </ul>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {provider.languages && provider.languages.length > 0 && (
                      <Card className="rounded-2xl border-border/80">
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            <Languages className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div>
                              <h4 className="font-semibold text-sm mb-1">{t("profile.languages")}</h4>
                              <p className="text-sm text-muted-foreground">{provider.languages.join(", ")}</p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {provider.licenseNumber && (
                      <Card className="rounded-2xl border-border/80">
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            <Landmark className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div>
                              <h4 className="font-semibold text-sm mb-1">
                                {t("profile.license_credentials", "License & Credentials")}
                              </h4>
                              <p className="text-sm text-muted-foreground leading-relaxed">
                                {t("profile.license", "License")}: {provider.licenseNumber}
                                <br />
                                {t("profile.authority", "Authority")}: {provider.licensingAuthority}
                                {provider.nationalProviderId && (
                                  <>
                                    <br />
                                    {`${t("profile.npi", "NPI")}: ${provider.nationalProviderId}`}
                                  </>
                                )}
                              </p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {provider.secondarySpecialties && provider.secondarySpecialties.length > 0 && (
                      <Card className="rounded-2xl border-border/80">
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            <Briefcase className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div>
                              <h4 className="font-semibold text-sm mb-1">
                                {t("profile.secondary_specialties", "Secondary Specialties")}
                              </h4>
                              <p className="text-sm text-muted-foreground leading-relaxed">
                                {provider.secondarySpecialties.join(" · ")}
                              </p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {(provider.backgroundCheckStatus === "completed" ||
                      provider.identityVerificationStatus === "completed" ||
                      provider.isVerified) && (
                      <Card className="rounded-2xl border-border/80">
                        <CardContent className="p-4">
                          <div className="flex items-start gap-3">
                            <ShieldCheck className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div>
                              <h4 className="font-semibold text-sm mb-1">
                                {t("profile.verification_status", "Verification Status")}
                              </h4>
                              <p className="text-sm text-muted-foreground leading-relaxed">
                                {[
                                  provider.isVerified && t("profile.verified_provider", "Verified Provider"),
                                  provider.backgroundCheckStatus === "completed" &&
                                    t("profile.background_checked", "Background Checked"),
                                  provider.identityVerificationStatus === "completed" &&
                                    t("profile.identity_verified", "Identity Verified"),
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    )}

                    {(provider.primaryServiceLocation ||
                      (provider as any).maxTravelDistanceKm ||
                      ((provider as any).latitude != null && (provider as any).longitude != null)) && (
                      <Card className="rounded-2xl border-border/80 md:col-span-2">
                        <CardContent className="p-4 space-y-3">
                          <div className="flex items-start gap-3">
                            <MapPin className="h-5 w-5 text-primary mt-0.5 shrink-0" />
                            <div className="space-y-1">
                              <h4 className="font-semibold text-sm">{t("profile.service_area", "Service Area")}</h4>
                              {provider.primaryServiceLocation && (
                                <p className="text-sm text-muted-foreground">
                                  {localizePlace(provider.primaryServiceLocation, activeLng)}
                                </p>
                              )}
                              {(provider as any).maxTravelDistanceKm &&
                                Number((provider as any).maxTravelDistanceKm) > 0 && (
                                  <div className="flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums">
                                    <Home className="h-3.5 w-3.5 text-primary" />
                                    <span>
                                      {t("profile.home_visit_radius", "Home visits up to")}{" "}
                                      <strong className="text-foreground">{(provider as any).maxTravelDistanceKm} km</strong>
                                    </span>
                                  </div>
                                )}
                            </div>
                          </div>
                          {(provider.primaryServiceLocation ||
                            ((provider as any).latitude != null && (provider as any).longitude != null)) && (
                            <GoogleMapEmbed
                              latitude={(provider as any).latitude}
                              longitude={(provider as any).longitude}
                              address={provider.primaryServiceLocation}
                              title={t("profile.service_area", "Service Area")}
                              height={220}
                              zoom={13}
                              showFallbackAddress={!provider.primaryServiceLocation}
                              data-testid="provider-profile-map"
                            />
                          )}
                        </CardContent>
                      </Card>
                    )}
                  </div>

                  <VerifiedCredentialsSection providerId={provider.id} />
                </TabsContent>

                <TabsContent value="services" className="mt-6 space-y-5">
                  {providerPackages.length > 0 && (
                    <Card className="rounded-2xl border-border/80" data-testid="card-profile-packages">
                      <CardHeader className="pb-3">
                        <CardTitle className="text-base sm:text-lg flex items-center gap-2">
                          <Award className="h-4.5 w-4.5 text-primary" />
                          {t("profile.packages", "Packages")}
                        </CardTitle>
                      </CardHeader>
                      <CardContent className="space-y-4">
                        {providerPackages.map((pkg) => {
                          const nativeCur = providerNativeCur as SupportedCurrency;
                          const pkgPriceNative =
                            nativeCur === "USD"
                              ? Number(pkg.price)
                              : convertBetweenCurrencies(Number(pkg.price), "USD", nativeCur);
                          const fullPriceNative = (pkg.services as any[]).reduce((sum, s) => {
                            const n = Number(s.price ?? 0);
                            const sc = (s.currency ?? providerNativeCur) as SupportedCurrency;
                            const inNative = sc === nativeCur ? n : convertBetweenCurrencies(n, sc, nativeCur);
                            return sum + inNative;
                          }, 0);
                          const savings = Math.max(0, fullPriceNative - pkgPriceNative);
                          const supportedModes = getPackageSupportedVisitTypes(pkg.services as any[], providerServiceModes);
                          const pkgBookable = isServicePackageBookable(pkg as any) && supportedModes.length > 0;
                          const isSelected = selectedPackage?.id === pkg.id;
                          const totalDuration = getServicePackageDurationMinutes(pkg as any);
                          return (
                            <button
                              key={pkg.id}
                              type="button"
                              disabled={!pkgBookable}
                              onClick={() => {
                                if (!pkgBookable) return;
                                setSelectedService(null);
                                setSelectedPackage((prev) => (prev?.id === pkg.id ? null : pkg));
                              }}
                              className={cn(
                                "w-full text-start p-4 rounded-2xl border transition-all duration-150 bg-gradient-to-b from-primary/[0.04] to-transparent",
                                isSelected
                                  ? "border-primary ring-1 ring-primary/20 bg-primary/[0.06]"
                                  : "border-border/80 hover:border-primary/40 hover:shadow-sm",
                                !pkgBookable && "opacity-50 grayscale pointer-events-none"
                              )}
                              data-testid={`profile-package-${pkg.id}`}
                            >
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5 sm:gap-4 mb-2">
                                <div className="flex-1 min-w-0">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <h4 className="font-semibold text-base" data-testid={`text-profile-package-name-${pkg.id}`}>
                                      {pkg.name}
                                    </h4>
                                    {isSelected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                                    {savings > 0 && (
                                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                                        · {t("profile.save", "Save")} {formatConverted(savings, providerNativeCur)}
                                      </span>
                                    )}
                                  </div>
                                  {pkg.description && (
                                    <p className="text-sm text-muted-foreground mt-1">{pkg.description}</p>
                                  )}
                                </div>
                                <div className="sm:text-end shrink-0 tabular-nums">
                                  <p
                                    className="text-xl font-bold text-foreground"
                                    data-testid={`text-profile-package-price-${pkg.id}`}
                                  >
                                    {formatConverted(pkgPriceNative, providerNativeCur)}
                                  </p>
                                  {savings > 0 && (
                                    <p className="text-xs text-muted-foreground line-through">
                                      {formatConverted(fullPriceNative, providerNativeCur)}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="space-y-1.5 mt-3 pt-3 border-t border-border/60">
                                <p className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
                                  {t("profile.includes", "Includes")}
                                </p>
                                {pkg.services.map((s) => (
                                  <div
                                    key={s.id}
                                    className="flex items-start sm:items-center justify-between text-sm py-0.5 gap-2"
                                    data-testid={`profile-package-service-${pkg.id}-${s.id}`}
                                  >
                                    <span className="flex items-start sm:items-center gap-2 min-w-0">
                                      <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 sm:mt-0 text-emerald-600 dark:text-emerald-400 shrink-0" />
                                      <span className="break-words sm:truncate">{localize(s.name)}</span>
                                    </span>
                                    <span className="text-muted-foreground text-xs shrink-0 ms-2 tabular-nums">
                                      {t("profile.minutes", "{{count}} min", { count: s.duration })}
                                    </span>
                                  </div>
                                ))}
                              </div>

                              <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1 tabular-nums">
                                <Clock className="h-3.5 w-3.5" />
                                {t("profile.total_duration", "Total duration:")}{" "}
                                {t("profile.minutes", "{{count}} min", { count: totalDuration })}
                              </p>
                            </button>
                          );
                        })}
                      </CardContent>
                    </Card>
                  )}

                  <Card className="rounded-2xl border-border/80">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base sm:text-lg">{t("profile.services_pricing")}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-3">
                      {provider.services && provider.services.length > 0 ? (
                        provider.services.map((service) => {
                          const isSelected = selectedService?.id === service.id;
                          return (
                            <button
                              key={service.id}
                              type="button"
                              disabled={!service.isActive}
                              className={cn(
                                "w-full text-start p-4 rounded-2xl border transition-all duration-150",
                                isSelected
                                  ? "border-primary ring-1 ring-primary/20 bg-primary/[0.04]"
                                  : "border-border/80 bg-card hover:border-primary/40 hover:shadow-sm",
                                !service.isActive && "opacity-50 grayscale pointer-events-none"
                              )}
                              onClick={() => {
                                if (!service.isActive) return;
                                setSelectedPackage(null);
                                setSelectedService((prev) => (prev?.id === service.id ? null : service));
                              }}
                              data-testid={`service-${service.id}`}
                            >
                              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-4">
                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2">
                                    <h4 className="font-semibold text-foreground">{localize(service.name)}</h4>
                                    {isSelected && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                                  </div>
                                  {service.description && (
                                    <p className="text-sm text-muted-foreground mt-1 sm:line-clamp-2">
                                      {localize(service.description)}
                                    </p>
                                  )}
                                  <div className="flex items-center gap-3 mt-2 text-xs text-muted-foreground tabular-nums">
                                    <span className="inline-flex items-center gap-1">
                                      <Clock className="h-3.5 w-3.5" />
                                      {t("profile.minutes", "{{count}} min", { count: service.duration })}
                                    </span>
                                    {service.adminPriceOverride && (
                                      <span className="font-semibold text-primary">
                                        · {t("profile.special_offer")}
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <div className="sm:text-end shrink-0 tabular-nums">
                                  <p className="text-lg font-bold text-foreground">
                                    {formatConverted(
                                      Number(service.adminPriceOverride ?? service.price),
                                      service.currency ?? providerNativeCur
                                    )}
                                  </p>
                                </div>
                              </div>
                            </button>
                          );
                        })
                      ) : (
                        <div className="text-center py-8 text-muted-foreground">
                          <p>{t("profile.no_services")}</p>
                          {(() => {
                            const fee = Number((provider as any).minServicePrice ?? 0);
                            if (!Number.isFinite(fee) || (provider as any).minServicePrice == null)
                              return (
                                <div className="mt-4 p-4 bg-muted/40 rounded-xl">
                                  <p className="font-medium text-foreground">
                                    {t("profile.contact_for_pricing", "Contact for pricing")}
                                  </p>
                                </div>
                              );
                            return (
                              <div className="mt-4 p-4 bg-muted/40 rounded-xl tabular-nums">
                                <p className="font-medium text-foreground">
                                  {t("profile.starting_price", "Starting price")}
                                </p>
                                <p className="text-2xl font-bold text-foreground mt-1">
                                  {fee <= 0
                                    ? t("profile.free", "Free")
                                    : formatConverted(fee, providerNativeCur)}
                                </p>
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>

                <TabsContent value="reviews" className="mt-6">
                  <Card className="rounded-2xl border-border/80">
                    <CardHeader className="pb-3">
                      <CardTitle className="text-base sm:text-lg">{t("profile.patient_reviews")}</CardTitle>
                    </CardHeader>
                    <CardContent className="space-y-5">
                      {reviews && reviews.length > 0 ? (
                        reviews.map((review) => (
                          <div key={review.id} className="pb-5 border-b border-border/60 last:border-0 last:pb-0">
                            <div className="flex items-start gap-3">
                              <AvatarSM
                                src={review.patient.avatarUrl}
                                name={`${review.patient.firstName ?? ""} ${review.patient.lastName ?? ""}`.trim()}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between gap-2">
                                  <p className="font-medium text-sm text-foreground">
                                    {review.patient.firstName} {review.patient.lastName}
                                  </p>
                                  <div className="flex gap-0.5 shrink-0">
                                    {Array.from({ length: 5 }).map((_, i) => (
                                      <Star
                                        key={i}
                                        className={cn(
                                          "h-3.5 w-3.5",
                                          i < review.rating
                                            ? "fill-amber-400 text-amber-400"
                                            : "fill-muted text-muted"
                                        )}
                                      />
                                    ))}
                                  </div>
                                </div>
                                <p className="text-sm text-muted-foreground mt-1 leading-relaxed">
                                  {review.comment}
                                </p>
                              </div>
                            </div>
                          </div>
                        ))
                      ) : (
                        <div className="text-center py-8 text-muted-foreground">
                          <Star className="h-10 w-10 mx-auto mb-3 text-muted" />
                          <p className="text-sm">{t("profile.no_reviews")}</p>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </TabsContent>
              </Tabs>
            </div>

            {/* ── Desktop Sticky Booking Card ────────────────────────────── */}
            <div className="lg:col-span-1">
              {canBook ? (
                <Card
                  className="sticky top-24 overflow-hidden rounded-2xl border border-border/80 shadow-sm"
                  data-testid="card-booking-widget"
                >
                  <div className="bg-gradient-to-b from-primary/[0.08] via-primary/[0.02] to-transparent px-5 py-5 border-b border-border/60">
                    <div className="flex items-center gap-2.5">
                      <div className="h-9 w-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                        <CalendarIcon className="h-4.5 w-4.5" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-foreground">{t("profile.book_appointment")}</h3>
                        <p className="text-xs text-muted-foreground">
                          {t("profile.book_appointment_subtitle", "Express 2-step booking")}
                        </p>
                      </div>
                    </div>
                  </div>

                  <CardContent className="space-y-5 pt-5">
                    <div className="rounded-xl border border-border/70 bg-muted/25 p-4 space-y-2">
                      {(selectedPackage || selectedService) && (
                        <div className="flex items-center justify-between gap-2 text-xs pb-2 border-b border-border/60">
                          <span className="font-medium text-foreground break-words sm:truncate">
                            {selectedPackage ? selectedPackage.name : localize(selectedService!.name)}
                          </span>
                          <span className="text-muted-foreground shrink-0 tabular-nums">
                            {t("profile.minutes", "{{count}} min", {
                              count: selectedPackage
                                ? getServicePackageDurationMinutes(selectedPackage as any)
                                : selectedService!.duration,
                            })}
                          </span>
                        </div>
                      )}
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-medium text-muted-foreground">
                          {selectedPackage
                            ? t("profile.selected_package_price", "Selected package")
                            : selectedService
                              ? t("profile.selected_service_price", "Selected service")
                              : t("profile.from_price", "Starting at")}
                        </span>
                        <span className="text-2xl font-bold text-foreground tabular-nums tracking-tight">
                          {widgetPriceLabel}
                        </span>
                      </div>
                    </div>

                    {(offersOnline || offersClinic || offersHome) && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                          {t("profile.available_visits", "Available visit types")}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-foreground/85">
                          {offersOnline && (
                            <span className="inline-flex items-center gap-1.5">
                              <Video className="h-3.5 w-3.5 text-primary" />
                              {t("profile.online_consultation")}
                            </span>
                          )}
                          {offersClinic && (
                            <span className="inline-flex items-center gap-1.5">
                              <Building2 className="h-3.5 w-3.5 text-primary" />
                              {t("profile.visit_clinic")}
                            </span>
                          )}
                          {offersHome && (
                            <span className="inline-flex items-center gap-1.5">
                              <Home className="h-3.5 w-3.5 text-primary" />
                              {t("profile.home_visit")}
                            </span>
                          )}
                        </div>
                      </div>
                    )}

                    <Button
                      className="w-full rounded-xl min-h-[46px] font-semibold whitespace-nowrap shrink-0"
                      size="lg"
                      onClick={handleBooking}
                      data-testid="button-book-appointment"
                    >
                      {t("profile.book_now")}
                      <ChevronRight className="h-4 w-4 ms-2 rtl:rotate-180" />
                    </Button>

                    <p className="text-center text-xs text-muted-foreground -mt-2">
                      {t("profile.next_step_hint", "Pick visit mode & instant slot next")}
                    </p>

                    <WaitlistJoinButton
                      providerId={provider.id}
                      providerName={displayName}
                      serviceId={selectedService?.id ?? (selectedPackage?.services?.[0] as any)?.id}
                      variant="ghost"
                      className="w-full text-xs"
                    />
                  </CardContent>
                </Card>
              ) : (
                <Card className="sticky top-24 rounded-2xl border-border/80" data-testid="card-booking-disabled">
                  <CardContent className="py-8 text-center text-muted-foreground space-y-2">
                    <CalendarIcon className="h-10 w-10 mx-auto text-muted" />
                    <p className="text-sm">{t("profile.booking_provider_only")}</p>
                  </CardContent>
                </Card>
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Mobile Sticky Booking Bar (compact <= 15% vh) */}
      {canBook && (
        <div
          className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-border/80 bg-background/95 backdrop-blur-sm px-4 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-lg"
          data-testid="mobile-booking-bar"
        >
          <div className="flex items-center justify-between gap-3 max-w-xl mx-auto">
            <div className="min-w-0">
              <p className="text-[11px] text-muted-foreground truncate">
                {selectedPackage
                  ? selectedPackage.name
                  : selectedService
                    ? localize(selectedService.name)
                    : t("profile.from_price", "Starting at")}
              </p>
              <p className="text-base font-bold text-foreground tabular-nums truncate">
                {widgetPriceLabel}
              </p>
            </div>
            <Button
              size="default"
              className="rounded-xl px-5 min-h-[44px] font-semibold whitespace-nowrap shrink-0"
              onClick={handleBooking}
              data-testid="button-book-appointment-mobile"
            >
              {t("profile.book_now")}
              <ChevronRight className="h-4 w-4 ms-1.5 rtl:rotate-180" />
            </Button>
          </div>
        </div>
      )}

      <div className={canBook ? "pb-20 lg:pb-0" : ""}>
        <Footer />
      </div>
    </div>
  );
}
