import { formatDate } from "@/lib/datetime";
import { useState, useEffect, useMemo, useRef } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { reportStatusLabel } from "@/lib/report-localization";
import { localizeMedicalTerm } from "@/lib/medical-localization";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, invalidateProviderProfile } from "@/lib/queryClient";
import { QK } from "@/lib/query-keys";
import { useCurrency, getCurrencySymbol, convertBetweenCurrencies, formatInCurrency, type SupportedCurrency } from "@/lib/currency";
import { roundCurrencyAmount } from "@shared/currency";
import { ServiceFormDialog } from "@/components/service-form-dialog";
import { AddServiceCatalogueDialog } from "@/components/add-service-catalogue-dialog";
import { PractitionerManagementCard } from "@/components/practitioner-management";
import { ServiceThumbnail } from "@/components/ui/provider-image";
import type { ServicePackageWithServices } from "@shared/schema";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from "@/components/ui/sheet";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Tag, Plus, Trash2, RotateCcw, Edit, Pencil, Clock, Users, Home, Building2,
  Video, DollarSign, CheckCircle, FileText, Loader2, AlertTriangle, Check,
} from "lucide-react";

interface ProviderServicesTabProps {
  providerData: any;
  providerWithServices: any;
  setActiveTab: (tab: string) => void;
}

const EDIT_LOCATION_MODE_LABELS: Record<string, string> = {
  both: "Clinic & Home Visit",
  clinic_only: "Clinic Visit Only",
  home_only: "Home Visit Only",
  online_only: "Online Consultation Only",
  clinic_online: "Clinic & Online",
  home_online: "Home & Online",
  all: "All modes (Clinic, Home & Online)",
};

type EditGuardrailResult = "ok" | "below_suggested" | "above_suggested" | "below_min" | "above_max";

function checkEditGuardrail(priceUSD: number, s: any): EditGuardrailResult {
  if (!s || !priceUSD || priceUSD <= 0) return "ok";
  const min = s.minPrice != null && s.minPrice !== "" ? Number(s.minPrice) : null;
  const max = s.maxPrice != null && s.maxPrice !== "" ? Number(s.maxPrice) : null;
  const sMin = s.suggestedMinPrice != null && s.suggestedMinPrice !== "" ? Number(s.suggestedMinPrice) : null;
  const sMax = s.suggestedMaxPrice != null && s.suggestedMaxPrice !== "" ? Number(s.suggestedMaxPrice) : null;
  if (min !== null && priceUSD < min) return "below_min";
  if (max !== null && priceUSD > max) return "above_max";
  if (sMin !== null && priceUSD < sMin) return "below_suggested";
  if (sMax !== null && priceUSD > sMax) return "above_suggested";
  return "ok";
}

function RequestServiceEditDialog({
  service,
  subServices,
  onClose,
}: {
  service: any | null;
  subServices: any[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { code, format: fmtPlatformPrice } = useCurrency();

  const nativeCurrency: SupportedCurrency = ((service?.currency || code || "USD") as SupportedCurrency);
  const [priceCurrency, setPriceCurrency] = useState<SupportedCurrency>(nativeCurrency);
  const [subServiceId, setSubServiceId] = useState("");
  const [duration, setDuration] = useState("30");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState("");
  const [locationMode, setLocationMode] = useState("both");
  const [homeVisitFee, setHomeVisitFee] = useState("");
  const [clinicFee, setClinicFee] = useState("");
  const [telemedicineFee, setTelemedicineFee] = useState("");
  const [bufferBefore, setBufferBefore] = useState("0");
  const [bufferAfter, setBufferAfter] = useState("0");
  const [reason, setReason] = useState("");

  const prevCurrencyRef = useRef<SupportedCurrency>(nativeCurrency);

  // Sync form state whenever a different service is opened for editing.
  useEffect(() => {
    if (!service) return;
    const initCurrency = ((service.currency || code || "USD") as SupportedCurrency);
    const fmtInit = (v: string | number | null | undefined, blankIfZero = false): string => {
      const n = Number(v ?? 0);
      if (blankIfZero && (!Number.isFinite(n) || n <= 0)) return "";
      if (!Number.isFinite(n)) return "";
      return String(roundCurrencyAmount(n, initCurrency));
    };
    setPriceCurrency(initCurrency);
    prevCurrencyRef.current = initCurrency;
    setSubServiceId(service.subServiceId ?? "");
    setDuration(String(service.duration ?? 30));
    setDescription(service.description ?? "");
    setPrice(fmtInit(service.price ?? 0, false));
    setLocationMode(service.locationMode ?? "both");
    setHomeVisitFee(fmtInit(service.homeVisitFee, true));
    setClinicFee(fmtInit(service.clinicFee, true));
    setTelemedicineFee(fmtInit(service.telemedicineFee, true));
    setBufferBefore(String(service.bufferBefore ?? 0));
    setBufferAfter(String(service.bufferAfter ?? 0));
    setReason("");
  }, [service?.id, code]);

  // Reconvert displayed values when provider switches the input currency selector.
  useEffect(() => {
    const prev = prevCurrencyRef.current;
    if (prev === priceCurrency) return;
    const reconv = (val: string) => {
      const n = Number(val);
      if (!val || !Number.isFinite(n) || n === 0) return val;
      const c = convertBetweenCurrencies(n, prev, priceCurrency);
      return String(roundCurrencyAmount(c, priceCurrency));
    };
    setPrice(v => (v ? reconv(v) : v));
    setHomeVisitFee(v => (v ? reconv(v) : v));
    setClinicFee(v => (v ? reconv(v) : v));
    setTelemedicineFee(v => (v ? reconv(v) : v));
    prevCurrencyRef.current = priceCurrency;
  }, [priceCurrency]);

  const isWholeNumber = ["HUF", "IRR", "JPY", "KRW"].includes(priceCurrency);
  const inputStep = isWholeNumber ? "1" : "0.01";
  const inputPlaceholder = isWholeNumber ? "0" : "0.00";
  const inputSymbol = getCurrencySymbol(priceCurrency);

  const fmtInput = (val: string | number) => formatInCurrency(Number(val) || 0, priceCurrency);
  const fmtUsdInNative = (usdVal: number) => {
    if (!Number.isFinite(usdVal) || usdVal === 0) return formatInCurrency(0, priceCurrency);
    if (priceCurrency === "USD") return formatInCurrency(usdVal, "USD");
    return formatInCurrency(convertBetweenCurrencies(usdVal, "USD", priceCurrency), priceCurrency);
  };
  const toUSDForGuardrail = (val: string) => {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return n;
    if (priceCurrency === "USD") return n;
    return convertBetweenCurrencies(n, priceCurrency, "USD");
  };
  const toServiceCurrency = (val: string): string => {
    const n = Number(val);
    if (!val || !Number.isFinite(n)) return "0";
    if (priceCurrency === nativeCurrency) return String(roundCurrencyAmount(n, nativeCurrency));
    return String(roundCurrencyAmount(convertBetweenCurrencies(n, priceCurrency, nativeCurrency), nativeCurrency));
  };

  const selectedSubService = useMemo(
    () => (subServices || []).find((s: any) => s.id === (subServiceId || service?.subServiceId)) ?? service?.subService ?? null,
    [subServices, subServiceId, service],
  );

  const priceUSD = useMemo(() => {
    if (!price || !Number(price)) return 0;
    return toUSDForGuardrail(price);
  }, [price, priceCurrency]);

  const guardrailStatus: EditGuardrailResult = useMemo(() => {
    if (!selectedSubService || !priceUSD) return "ok";
    return checkEditGuardrail(priceUSD, selectedSubService);
  }, [selectedSubService, priceUSD]);

  const isHardBlocked = guardrailStatus === "below_min" || guardrailStatus === "above_max";

  const durationPresets = useMemo(() => {
    const base = [15, 20, 30, 45, 60, 75, 90, 120];
    const current = Number(duration);
    if (Number.isFinite(current) && current > 0 && !base.includes(current)) {
      return [...base, current].sort((a, b) => a - b);
    }
    return base;
  }, [duration]);

  const bufferOptions = (val: string) => {
    const base = [0, 5, 10, 15, 20, 30, 45, 60];
    const current = Number(val);
    if (Number.isFinite(current) && current >= 0 && !base.includes(current)) {
      return [...base, current].sort((a, b) => a - b);
    }
    return base;
  };

  const submit = useMutation({
    mutationFn: async () => {
      const payload: Record<string, any> = {
        subServiceId: subServiceId || null,
        name: service.name,
        description: description.trim() || null,
        duration: Number(duration) || 30,
        price: toServiceCurrency(price),
        locationMode,
        homeVisitFee: homeVisitFee && Number(homeVisitFee) > 0 ? toServiceCurrency(homeVisitFee) : "0",
        clinicFee: clinicFee && Number(clinicFee) > 0 ? toServiceCurrency(clinicFee) : "0",
        telemedicineFee: telemedicineFee && Number(telemedicineFee) > 0 ? toServiceCurrency(telemedicineFee) : "0",
        bufferBefore: Math.min(240, Math.max(0, Number(bufferBefore) || 0)),
        bufferAfter: Math.min(240, Math.max(0, Number(bufferAfter) || 0)),
        reason: reason.trim() || null,
      };
      const res = await apiRequest("POST", `/api/provider/services/${service.id}/submit-changes`, payload);
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("provider_dashboard.changes_submitted", "Changes submitted"), description: t("provider_dashboard.changes_pending_approval", "Your edits are pending admin approval.") });
      void invalidateProviderProfile();
      queryClient.invalidateQueries({ queryKey: ["/api/provider/services"] });
      onClose();
    },
    onError: (err: any) => {
      toast({ title: t("provider_dashboard.submission_failed", "Submission failed"), description: err?.message || t("provider_dashboard.try_again", "Try again."), variant: "destructive" });
    },
  });

  if (!service) return null;

  const formatDurationLabel = (mins: number) => {
    if (mins === 60) return t("provider_forms.dur_1h", { defaultValue: "1 hour" });
    if (mins === 75) return t("provider_forms.dur_1h_15", { defaultValue: "1 hour 15 min" });
    if (mins === 90) return t("provider_forms.dur_1h_30", { defaultValue: "1 hour 30 min" });
    if (mins === 120) return t("provider_forms.dur_2h", { defaultValue: "2 hours" });
    return t("common.minutes_short", { count: mins, defaultValue: "{{count}} min" });
  };

  return (
    <Dialog open={!!service} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="w-[calc(100%-2rem)] sm:max-w-xl max-h-[90dvh] flex flex-col p-0 gap-0 overflow-hidden" data-testid="dialog-request-service-edit">
        <DialogHeader className="px-4 sm:px-6 py-4 border-b shrink-0">
          <DialogTitle>{t("provider_dashboard.request_edit", "Request edit")} · {service.name}</DialogTitle>
          <DialogDescription>
            {t("provider_dashboard.request_edit_desc", "Edits to admin-managed services need approval. The service will be unavailable for booking until approved.")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
          {/* Service summary & guardrails */}
          <div className="rounded-xl border bg-muted/30 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                <Tag className="h-4 w-4 text-primary" />
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-sm">{service.name}</p>
                {(selectedSubService?.description || service.description) && (
                  <p className="text-xs text-muted-foreground mt-0.5">{selectedSubService?.description || service.description}</p>
                )}
                {selectedSubService?.category && (
                  <Badge variant="secondary" className="text-[10px] px-1.5 h-4 mt-1.5">
                    {t(`categories.${selectedSubService.category}`, { defaultValue: String(selectedSubService.category).replace(/_/g, " ") })}
                  </Badge>
                )}
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-border/50">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{t("provider_forms.duration", "Duration")}</p>
                <p className="text-sm font-semibold">{t("common.minutes_short", { count: selectedSubService?.durationMinutes || service.duration || 30, defaultValue: "{{count}} min" })}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{t("provider_forms.catalogue_price", "Catalogue Price")}</p>
                <p className="text-sm font-semibold">
                  {Number(selectedSubService?.basePrice || 0) > 0 ? fmtPlatformPrice(Number(selectedSubService.basePrice)) : "—"}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground">{t("provider_forms.tax_rules", "Tax rules")}</p>
                <p className="text-sm font-semibold">
                  {t("provider_forms.configured_in_billing", { defaultValue: "Configured in Revenue & Billing" })}
                </p>
              </div>
            </div>
            {(selectedSubService?.minPrice || selectedSubService?.maxPrice || selectedSubService?.suggestedMinPrice || selectedSubService?.suggestedMaxPrice) && (
              <div className="pt-2 border-t border-border/50">
                <p className="text-[10px] uppercase tracking-wide text-muted-foreground mb-1.5">{t("provider_forms.price_guardrails", "Price Guardrails")}</p>
                <div className="flex flex-wrap gap-3 text-xs">
                  {selectedSubService?.minPrice && (
                    <span className="text-muted-foreground">{t("provider_forms.hard_min", "Hard min:")} <strong className="text-foreground">{fmtUsdInNative(Number(selectedSubService.minPrice))}</strong></span>
                  )}
                  {selectedSubService?.maxPrice && (
                    <span className="text-muted-foreground">{t("provider_forms.hard_max", "Hard max:")} <strong className="text-foreground">{fmtUsdInNative(Number(selectedSubService.maxPrice))}</strong></span>
                  )}
                  {selectedSubService?.suggestedMinPrice && (
                    <span className="text-muted-foreground">{t("provider_forms.suggested_min", "Suggested min:")} <strong className="text-foreground">{fmtUsdInNative(Number(selectedSubService.suggestedMinPrice))}</strong></span>
                  )}
                  {selectedSubService?.suggestedMaxPrice && (
                    <span className="text-muted-foreground">{t("provider_forms.suggested_max", "Suggested max:")} <strong className="text-foreground">{fmtUsdInNative(Number(selectedSubService.suggestedMaxPrice))}</strong></span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Category (Sub-Service) */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">{t("provider_dashboard.category", "Category")}</Label>
            <Select
              value={subServiceId || ""}
              onValueChange={(v) => setSubServiceId(v)}
            >
              <SelectTrigger className="rounded-xl" data-testid="select-edit-sub-service">
                <SelectValue placeholder={t("provider_dashboard.select_category", "Select category")} />
              </SelectTrigger>
              <SelectContent>
                {(subServices || []).map((s: any) => (
                  <SelectItem key={s.id} value={s.id}>{localizeMedicalTerm(s.name, t)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Locked service name */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">{t("provider_dashboard.service_name", "Service name")}</Label>
            <Input
              value={service.name || ""}
              disabled
              className="rounded-xl bg-muted text-muted-foreground cursor-not-allowed"
              data-testid="input-edit-name"
            />
            <p className="text-xs text-muted-foreground">{t("provider_dashboard.service_name_locked", "Service name cannot be changed via edit request.")}</p>
          </div>

          {/* Currency selector */}
          <div className="rounded-xl border bg-muted/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium">{t("provider_forms.price_currency", "Price Currency")}</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                {t("provider_forms.price_currency_desc", { defaultValue: "Switch currency to preview or enter prices — saved in your service currency." })}
              </p>
            </div>
            <Select value={priceCurrency} onValueChange={v => setPriceCurrency(v as SupportedCurrency)}>
              <SelectTrigger className="w-full sm:w-28 h-10 sm:h-8 text-xs rounded-lg shrink-0" data-testid="select-edit-price-currency">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="USD">$ USD</SelectItem>
                <SelectItem value="HUF">Ft HUF</SelectItem>
                <SelectItem value="IRR">﷼ IRR</SelectItem>
                <SelectItem value="GBP">£ GBP</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Duration */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">
              {t("provider_forms.appointment_duration", { defaultValue: "Appointment Duration" })} <span className="text-destructive">*</span>
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("provider_forms.appointment_duration_desc", { defaultValue: "How long each session lasts." })}
            </p>
            <Select value={duration} onValueChange={setDuration}>
              <SelectTrigger className="rounded-xl" data-testid="input-edit-duration">
                <SelectValue placeholder={t("provider_forms.select_duration", { defaultValue: "Select duration" })} />
              </SelectTrigger>
              <SelectContent>
                {durationPresets.map((mins) => (
                  <SelectItem key={mins} value={String(mins)}>{formatDurationLabel(mins)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Base price */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">
              {t("provider_forms.your_base_price", { defaultValue: "Your Base Price" })} <span className="text-destructive">*</span>
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("provider_forms.your_base_price_desc", { defaultValue: "The base fee you charge for this service (before visit-type fees)." })}
            </p>
            <div className="relative">
              <span className="absolute start-3 top-1/2 -translate-y-1/2 text-sm font-medium text-muted-foreground leading-none select-none">{inputSymbol}</span>
              <Input
                type="number"
                step={inputStep}
                min="0"
                placeholder={inputPlaceholder}
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="pl-9 rounded-xl"
                data-testid="input-edit-price"
              />
            </div>
          </div>

          {/* Price guardrail warning/error banner */}
          {price && Number(price) > 0 && guardrailStatus !== "ok" && (
            guardrailStatus === "below_min" ? (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-destructive">{t("provider_forms.price_below_min", "Price below minimum")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("provider_forms.price_below_min_desc", { min: fmtUsdInNative(Number(selectedSubService?.minPrice)), defaultValue: "The minimum allowed price for this service is {{min}} (platform minimum). Please increase your price." })}
                  </p>
                </div>
              </div>
            ) : guardrailStatus === "above_max" ? (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold text-destructive">{t("provider_forms.price_above_max", "Price above maximum")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("provider_forms.price_above_max_desc", { max: fmtUsdInNative(Number(selectedSubService?.maxPrice)), defaultValue: "The maximum allowed price for this service is {{max}} (platform maximum). Please reduce your price." })}
                  </p>
                </div>
              </div>
            ) : guardrailStatus === "below_suggested" ? (
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-amber-800 dark:text-amber-300">{t("provider_forms.below_suggested", "Below suggested range")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("provider_forms.below_suggested_desc", { min: fmtUsdInNative(Number(selectedSubService?.suggestedMinPrice)), defaultValue: "Suggested minimum is {{min}}. You can proceed, but this may require admin review." })}
                  </p>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium text-amber-800 dark:text-amber-300">{t("provider_forms.above_suggested", "Above suggested range")}</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("provider_forms.above_suggested_desc", { max: fmtUsdInNative(Number(selectedSubService?.suggestedMaxPrice)), defaultValue: "Suggested maximum is {{max}}. You can proceed, but this may require admin review." })}
                  </p>
                </div>
              </div>
            )
          )}

          {/* Service delivery mode */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">
              {t("provider_forms.delivery_mode", "Service Delivery Mode")} <span className="text-destructive">*</span>
            </Label>
            <p className="text-xs text-muted-foreground">
              {t("provider_forms.delivery_mode_booking_desc", "How members can book this service.")}
            </p>
            <Select value={locationMode} onValueChange={setLocationMode}>
              <SelectTrigger className="rounded-xl" data-testid="select-edit-location-mode">
                <SelectValue placeholder={t("provider_forms.select_mode", "Select mode")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="both">
                  <div className="flex items-center gap-2"><Building2 className="h-4 w-4" />{t("provider_forms.clinic_home_visit", "Clinic & Home Visit")} ({t("provider_forms.both", "both")})</div>
                </SelectItem>
                <SelectItem value="clinic_only">
                  <div className="flex items-center gap-2"><Building2 className="h-4 w-4" />{t("provider_forms.clinic_visit_only", "Clinic Visit Only")}</div>
                </SelectItem>
                <SelectItem value="home_only">
                  <div className="flex items-center gap-2"><Home className="h-4 w-4" />{t("provider_forms.home_visit_only", "Home Visit Only")}</div>
                </SelectItem>
                <SelectItem value="online_only">
                  <div className="flex items-center gap-2"><Video className="h-4 w-4" />{t("provider_forms.online_consultation_only", "Online Consultation Only")}</div>
                </SelectItem>
                <SelectItem value="clinic_online">
                  <div className="flex items-center gap-2"><Building2 className="h-4 w-4" />{t("provider_forms.clinic_online", "Clinic & Online")}</div>
                </SelectItem>
                <SelectItem value="home_online">
                  <div className="flex items-center gap-2"><Home className="h-4 w-4" />{t("provider_forms.home_online", "Home & Online")}</div>
                </SelectItem>
                <SelectItem value="all">
                  <div className="flex items-center gap-2"><Check className="h-4 w-4" />{t("provider_forms.all_modes_long", "All modes (Clinic, Home & Online)")}</div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          {/* Visit-type fees */}
          <div className="space-y-3">
            <div>
              <Label className="text-sm font-medium">{t("provider_forms.visit_type_fees_optional", "Visit Type Fees (Optional)")}</Label>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t("provider_forms.visit_fees_extra_desc", { defaultValue: "Set additional fees per visit mode. Leave blank if you don't charge extra. Online/telemedicine will only be available if you set a telemedicine fee." })}
              </p>
            </div>
            <div className="grid grid-cols-1 gap-3">
              {["home_only", "home_online", "both", "all"].includes(locationMode) && (
                <div className="space-y-1">
                  <Label className="text-xs flex items-center gap-1.5 text-muted-foreground">
                    <Home className="h-3.5 w-3.5" /> {t("provider_forms.home_fee", { defaultValue: "Home Visit Fee" })}
                  </Label>
                  <div className="relative">
                    <span className="absolute start-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground leading-none select-none">{inputSymbol}</span>
                    <Input
                      type="number"
                      step={inputStep}
                      min="0"
                      placeholder={inputPlaceholder}
                      value={homeVisitFee}
                      onChange={(e) => setHomeVisitFee(e.target.value)}
                      className="ps-8 rounded-xl text-sm h-9"
                      data-testid="input-edit-home-fee"
                    />
                  </div>
                </div>
              )}

              {["clinic_only", "clinic_online", "both", "all"].includes(locationMode) && (
                <div className="space-y-1">
                  <Label className="text-xs flex items-center gap-1.5 text-muted-foreground">
                    <Building2 className="h-3.5 w-3.5" /> {t("provider_forms.clinic_fee", { defaultValue: "Clinic Fee" })}
                  </Label>
                  <div className="relative">
                    <span className="absolute start-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground leading-none select-none">{inputSymbol}</span>
                    <Input
                      type="number"
                      step={inputStep}
                      min="0"
                      placeholder={inputPlaceholder}
                      value={clinicFee}
                      onChange={(e) => setClinicFee(e.target.value)}
                      className="ps-8 rounded-xl text-sm h-9"
                      data-testid="input-edit-clinic-fee"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <Label className="text-xs flex items-center gap-1.5 text-muted-foreground">
                  <Video className="h-3.5 w-3.5" /> {t("provider_forms.online_telemedicine_fee", { defaultValue: "Online / Telemedicine Fee" })}
                  <span className="text-[10px] text-primary">{t("provider_forms.set_to_enable_online", { defaultValue: "(set to enable online booking)" })}</span>
                </Label>
                <div className="relative">
                  <span className="absolute start-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground leading-none select-none">{inputSymbol}</span>
                  <Input
                    type="number"
                    step={inputStep}
                    min="0"
                    placeholder={inputPlaceholder}
                    value={telemedicineFee}
                    onChange={(e) => setTelemedicineFee(e.target.value)}
                    className="ps-8 rounded-xl text-sm h-9"
                    data-testid="input-edit-telemedicine-fee"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Buffer time */}
          <div className="space-y-3 rounded-xl border bg-muted/30 p-3">
            <div>
              <p className="text-sm font-medium flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-muted-foreground" /> {t("provider_forms.buffer_time", { defaultValue: "Buffer Time" })}
                <span className="text-xs font-normal text-muted-foreground ms-1">({t("common.optional", { defaultValue: "optional" })})</span>
              </p>
              <p className="text-xs text-muted-foreground mt-0.5">
                {t("provider_forms.buffer_time_desc", { defaultValue: "Extra time blocked before/after the appointment — not billed to the patient." })}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs font-medium">{t("provider_forms.before_min", "Before (min)")}</Label>
                <p className="text-[11px] text-muted-foreground">{t("provider_forms.before_desc", "e.g. travel time, setup")}</p>
                <Select value={bufferBefore} onValueChange={setBufferBefore}>
                  <SelectTrigger className="rounded-lg h-9 text-sm" data-testid="select-edit-buffer-before">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {bufferOptions(bufferBefore).map(n => (
                      <SelectItem key={n} value={String(n)}>{n === 0 ? "None" : `${n} min`}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs font-medium">{t("provider_forms.after_min", "After (min)")}</Label>
                <p className="text-[11px] text-muted-foreground">{t("provider_forms.after_desc", "e.g. notes, travel")}</p>
                <Select value={bufferAfter} onValueChange={setBufferAfter}>
                  <SelectTrigger className="rounded-lg h-9 text-sm" data-testid="select-edit-buffer-after">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {bufferOptions(bufferAfter).map(n => (
                      <SelectItem key={n} value={String(n)}>{n === 0 ? "None" : `${n} min`}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {(Number(bufferBefore) > 0 || Number(bufferAfter) > 0) && (
              <div className="flex items-center gap-1.5 flex-wrap text-xs bg-background rounded-md border px-3 py-2">
                {Number(bufferBefore) > 0 && (
                  <span className="rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 px-1.5 py-0.5 font-medium">
                    {t("provider_forms.buffer_min", { count: Number(bufferBefore), defaultValue: "Buffer {{count}} min" })}
                  </span>
                )}
                {Number(bufferBefore) > 0 && <span className="text-muted-foreground">+</span>}
                <span className="rounded bg-primary/10 text-primary px-1.5 py-0.5 font-medium">
                  {t("provider_forms.duration_min", { count: Number(duration), defaultValue: "Duration {{count}} min" })}
                </span>
                {Number(bufferAfter) > 0 && <span className="text-muted-foreground">+</span>}
                {Number(bufferAfter) > 0 && (
                  <span className="rounded bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 px-1.5 py-0.5 font-medium">
                    {t("provider_forms.buffer_min", { count: Number(bufferAfter), defaultValue: "Buffer {{count}} min" })}
                  </span>
                )}
                <span className="text-muted-foreground">=</span>
                <span className="font-semibold">{t("provider_forms.total_slot_min", { count: Number(bufferBefore) + Number(duration) + Number(bufferAfter), defaultValue: "{{count}} min slot" })}</span>
              </div>
            )}
          </div>

          {/* Description */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">{t("provider_forms.description_optional", "Description (optional)")}</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("provider_forms.description_placeholder", "Brief description of the service…")}
              rows={2}
              className="rounded-xl text-sm resize-none"
              data-testid="textarea-edit-description"
            />
          </div>

          {/* Price summary */}
          {price && Number(price) > 0 && (
            <div className="rounded-xl border bg-primary/5 p-3 space-y-1.5">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">{t("provider_forms.price_summary", "Price summary")}</p>
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">{t("provider_forms.base_price", "Base price")}</span>
                <span className="font-medium">{fmtInput(price)}</span>
              </div>
              {["home_only", "home_online", "both", "all"].includes(locationMode) && homeVisitFee && Number(homeVisitFee) > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground flex items-center gap-1"><Home className="h-3 w-3" />{t("provider_forms.home_fee", "Home visit fee")}</span>
                  <span className="font-medium">+{fmtInput(homeVisitFee)}</span>
                </div>
              )}
              {["clinic_only", "clinic_online", "both", "all"].includes(locationMode) && clinicFee && Number(clinicFee) > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground flex items-center gap-1"><Building2 className="h-3 w-3" />{t("provider_forms.clinic_fee", "Clinic fee")}</span>
                  <span className="font-medium">+{fmtInput(clinicFee)}</span>
                </div>
              )}
              {telemedicineFee && Number(telemedicineFee) > 0 && (
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground flex items-center gap-1"><Video className="h-3 w-3" />{t("provider_forms.online_fee", "Online fee")}</span>
                  <span className="font-medium">+{fmtInput(telemedicineFee)}</span>
                </div>
              )}
              <p className="text-[10px] text-muted-foreground pt-1 border-t border-border/40">
                {t("provider_forms.delivery_mode_summary", { defaultValue: "Delivery mode:" })} <strong>{t(`provider_forms.loc_${locationMode}`, { defaultValue: EDIT_LOCATION_MODE_LABELS[locationMode] || locationMode })}</strong>
                {locationMode !== "online_only" && telemedicineFee && Number(telemedicineFee) > 0 ? ` + ${t("provider_forms.online_available", { defaultValue: "Online available" })}` : ""}
              </p>
            </div>
          )}

          {/* Reason for change */}
          <div className="space-y-1.5">
            <Label className="text-sm font-medium">{t("provider_dashboard.reason_change", "Reason for change (optional)")}</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("provider_dashboard.reason_change_placeholder", "Why are you requesting this change?")}
              rows={2}
              className="rounded-xl text-sm resize-none"
              data-testid="textarea-edit-reason"
            />
          </div>
        </div>

        <DialogFooter className="px-4 sm:px-6 py-4 border-t shrink-0 flex flex-col-reverse sm:flex-row gap-2">
          <Button variant="outline" className="w-full sm:w-auto min-h-[44px] sm:min-h-0" onClick={onClose} disabled={submit.isPending}>{t("provider_dashboard.cancel", "Cancel")}</Button>
          <Button
            className="w-full sm:w-auto sm:flex-1 min-h-[44px] sm:min-h-0"
            disabled={!price || submit.isPending || isHardBlocked}
            onClick={() => submit.mutate()}
            data-testid="button-submit-edit-request"
          >
            {submit.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {isHardBlocked
              ? t("provider_forms.fix_price_continue", { defaultValue: "Fix price to continue" })
              : t("provider_dashboard.submit_request", "Submit request")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProviderServicesTab({ providerData, providerWithServices, setActiveTab }: ProviderServicesTabProps) {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const { format: fmtMoney, code } = useCurrency();
  const pkgPriceCurrency: SupportedCurrency = (code as SupportedCurrency) || "USD";
  const pkgIsWholeNumber = ["HUF", "IRR", "JPY", "KRW"].includes(pkgPriceCurrency);
  const pkgInputStep = pkgIsWholeNumber ? "1" : "0.01";
  const pkgInputSymbol = getCurrencySymbol(pkgPriceCurrency);
  const pkgToUSD = (v: string): string => {
    if (pkgPriceCurrency === "USD") return v;
    const n = Number(v);
    if (!Number.isFinite(n) || n === 0) return v;
    return String(Number(convertBetweenCurrencies(n, pkgPriceCurrency, "USD").toFixed(6)));
  };
  const pkgFromUSD = (v: string | number): string => {
    if (pkgPriceCurrency === "USD") return String(Number(v) || 0);
    const n = Number(v) || 0;
    const c = convertBetweenCurrencies(n, "USD", pkgPriceCurrency);
    return String(roundCurrencyAmount(c, pkgPriceCurrency));
  };
  const pkgUsdHint = (v: string): string | null => {
    if (pkgPriceCurrency === "USD" || !v || Number(v) === 0) return null;
    return `≈ ${formatInCurrency(convertBetweenCurrencies(Number(v), pkgPriceCurrency, "USD"), "USD")}`;
  };

  // Use providerType (canonical enum) as the single source of truth for filtering sub-services.
  // ?category= maps to sub_services.category (enum column) — never use providerCategory (display name).
  const subServicesUrl = providerData?.providerType
    ? `/api/sub-services?category=${encodeURIComponent(providerData.providerType)}`
    : "/api/sub-services";
  const { data: subServices } = useQuery<any[]>({
    queryKey: ["/api/sub-services", providerData?.providerType],
    queryFn: () => fetch(subServicesUrl, { credentials: "include" }).then(r => r.json()),
    staleTime: 30_000,
  });

  const { data: packages } = useQuery<ServicePackageWithServices[]>({
    queryKey: ["/api/provider/packages"],
  });

  const { data: serviceProposals, isLoading: proposalsLoading } = useQuery<any[]>({
    queryKey: ["/api/service-requests"],
  });

  const [catalogueOpen, setCatalogueOpen] = useState(false);
  const [serviceFormOpen, setServiceFormOpen] = useState(false);
  const [editingService, setEditingService] = useState<any>(null);
  const [editRequestService, setEditRequestService] = useState<any | null>(null);
  const [pricingService, setPricingService] = useState<any | null>(null);
  const [pricingDraft, setPricingDraft] = useState<any>({});

  const [packageDialogOpen, setPackageDialogOpen] = useState(false);
  const [editingPackage, setEditingPackage] = useState<ServicePackageWithServices | null>(null);
  const [pkgName, setPkgName] = useState("");
  const [pkgDescription, setPkgDescription] = useState("");
  const [pkgPrice, setPkgPrice] = useState("");
  const [pkgDuration, setPkgDuration] = useState("");
  const [pkgServiceIds, setPkgServiceIds] = useState<string[]>([]);

  const openCreatePackage = () => {
    setEditingPackage(null); setPkgName(""); setPkgDescription("");
    setPkgPrice(""); setPkgDuration(""); setPkgServiceIds([]);
    setPackageDialogOpen(true);
  };
  const openEditPackage = (pkg: ServicePackageWithServices) => {
    setEditingPackage(pkg); setPkgName(pkg.name); setPkgDescription(pkg.description || "");
    setPkgPrice(pkgFromUSD(pkg.price)); setPkgDuration(pkg.duration ? String(pkg.duration) : "");
    setPkgServiceIds((pkg.services ?? []).map(s => s.id));
    setPackageDialogOpen(true);
  };

  // pkgServicesTotal must be in USD (same unit as pkg.price which is stored in USD).
  // Service prices are stored in native currency (HUF/IRR/USD), so convert each to USD first.
  const pkgServicesTotal = pkgServiceIds.reduce((sum, id) => {
    const s = providerWithServices?.services?.find((x: any) => x.id === id);
    if (!s) return sum;
    const n = Number(s.price ?? 0);
    const sc = (s as any).currency ?? pkgPriceCurrency;
    return sum + (sc === "USD" ? n : convertBetweenCurrencies(n, sc, "USD"));
  }, 0);
  const pkgSavings = pkgPrice ? Math.max(0, pkgServicesTotal - Number(pkgToUSD(pkgPrice))) : 0;

  const toggleServiceMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) => {
      await apiRequest("PATCH", `/api/services/${id}`, { isActive });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/providers", providerData?.id] });
    },
  });

  const deleteServiceMutation = useMutation({
    mutationFn: async (id: string) => {
      const r = await apiRequest("DELETE", `/api/services/${id}`);
      try { return await r.json(); } catch { return { ok: true, archived: false }; }
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/providers", providerData?.id] });
      void invalidateProviderProfile();
      if (data?.archived) {
        toast({ title: t("provider_dashboard.toast_service_archived", "Service archived"), description: data.message });
      } else {
        toast({ title: t("provider_dashboard.toast_service_deleted", "Service deleted") });
      }
    },
    onError: (e: any) => {
      toast({ title: t("provider_dashboard.toast_failed_delete", "Failed to delete service"), description: e?.message, variant: "destructive" });
    },
  });

  const restoreServiceMutation = useMutation({
    mutationFn: async (id: string) => { await apiRequest("POST", `/api/services/${id}/restore`); },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/providers", providerData?.id] });
      void invalidateProviderProfile();
      toast({ title: t("provider_dashboard.toast_service_restored", "Service restored") });
    },
  });

  const savePackageMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: pkgName.trim(),
        description: pkgDescription.trim() || null,
        price: pkgToUSD(pkgPrice),
        duration: pkgDuration ? Number(pkgDuration) : null,
        serviceIds: pkgServiceIds,
      };
      if (editingPackage) {
        return await apiRequest("PATCH", `/api/provider/packages/${editingPackage.id}`, payload);
      }
      return await apiRequest("POST", "/api/provider/packages", payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK.providerPackages() });
      if (providerData?.id) {
        queryClient.invalidateQueries({ queryKey: QK.providerPackagesById(providerData.id) });
      }
      setPackageDialogOpen(false);
      toast({ title: editingPackage ? t("provider_dashboard.package_updated", "Package updated") : t("provider_dashboard.package_created", "Package created") });
    },
    onError: (err: any) => {
      toast({ title: t("common.error", "Error"), description: err?.message || "Failed to save package", variant: "destructive" });
    },
  });

  const togglePackageMutation = useMutation({
    mutationFn: async ({ id, isActive }: { id: string; isActive: boolean }) =>
      await apiRequest("PATCH", `/api/provider/packages/${id}`, { isActive }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK.providerPackages() });
      if (providerData?.id) {
        queryClient.invalidateQueries({ queryKey: QK.providerPackagesById(providerData.id) });
      }
    },
  });

  const deletePackageMutation = useMutation({
    mutationFn: async (id: string) => await apiRequest("DELETE", `/api/provider/packages/${id}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: QK.providerPackages() });
      if (providerData?.id) {
        queryClient.invalidateQueries({ queryKey: QK.providerPackagesById(providerData.id) });
      }
      toast({ title: t("provider_dashboard.package_deleted", "Package deleted") });
    },
  });

  const activeServices = providerWithServices?.services?.filter((s: any) => s.isActive) ?? [];

  return (
    <div className="space-y-6">
      {/* Clinic address warning */}
      {(() => {
        const hasClinicAddress = !!providerData?.primaryServiceLocation?.trim?.();
        const hasClinicService = !!(providerWithServices?.services ?? []).some(
          (s: any) => s.isActive && (s.locationMode ?? "both") !== "home_only"
        );
        if (hasClinicAddress || !hasClinicService) return null;
        return (
          <div className="rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-700/50 p-4 flex items-start gap-3" data-testid="banner-no-clinic-address">
            <Building2 className="h-5 w-5 text-amber-700 dark:text-amber-300 mt-0.5 shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-medium text-amber-900 dark:text-amber-100">{t("provider_dashboard.add_clinic_address", "Add your clinic address")}</div>
              <p className="text-sm text-amber-800 dark:text-amber-200 mt-1">
                {t("provider_dashboard.add_clinic_address_desc", "Members can't book in-clinic visits until you set your clinic location. Open the Profile tab and fill in \"Primary location\".")}
              </p>
              <Button size="sm" variant="outline" className="mt-2 w-full sm:w-auto min-h-[40px] sm:min-h-0 border-amber-300 dark:border-amber-700"
                onClick={() => setActiveTab("profile")} data-testid="button-set-clinic-address">
                {t("provider_dashboard.go_to_profile", "Go to Profile")}
              </Button>
            </div>
          </div>
        );
      })()}

      {/* Services list */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>{t("provider_dashboard.services", "Services")}</CardTitle>
              <CardDescription className="mt-1">
                {t("provider_dashboard.services_desc", "Add your own services or manage ones assigned by an admin.")}
              </CardDescription>
            </div>
            <Button size="sm" className="w-full sm:w-auto min-h-[40px] sm:min-h-0 shrink-0 self-start sm:self-auto" onClick={() => setCatalogueOpen(true)} data-testid="button-add-service">
              <Plus className="h-4 w-4 me-1" />
              {t("provider_dashboard.add_service", "Add service")}
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {!providerWithServices?.services?.filter((s: any) => s.pendingChangeStatus !== "rejected").length && (
              <div className="text-center py-10 text-sm text-muted-foreground border-2 border-dashed rounded-lg" data-testid="empty-services">
                <Tag className="h-10 w-10 mx-auto mb-2 text-muted-foreground/50" />
                {t("provider_dashboard.empty_services_title", "No services yet.")}
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {providerWithServices?.services?.filter((s: any) => s.pendingChangeStatus !== "rejected").map((s: any) => {
                const sa: any = s;
                const visitFees = [
                  { icon: Home, label: t("provider_dashboard.fee_home", "Home"), val: Number(sa.homeVisitFee || 0) },
                  { icon: Building2, label: t("provider_dashboard.fee_clinic", "Clinic"), val: Number(sa.clinicFee || 0) },
                  { icon: Video, label: t("provider_dashboard.fee_online", "Online"), val: Number(sa.telemedicineFee || 0) },
                ].filter(v => v.val > 0);
                const isArchived = !!sa.deletedAt;
                return (
                  <div
                    key={s.id}
                    className={`group relative border rounded-xl bg-card p-4 transition-all hover-elevate ${!s.isActive ? "opacity-60" : ""} ${isArchived ? "border-dashed border-amber-500/40 bg-amber-50/30 dark:bg-amber-950/10" : ""}`}
                    data-testid={`row-service-${s.id}`}
                  >
                    <div className="absolute left-0 top-3 bottom-3 w-1 rounded-r" style={{ backgroundColor: sa.calendarColor || "#10b981" }} aria-hidden />
                    <div className="pl-2">
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0 flex-1">
                          {sa.imageUrl !== undefined ? (
                            <ServiceThumbnail src={sa.imageUrl} name={sa.name} />
                          ) : (
                            <div className="h-9 w-9 rounded-lg bg-primary/10 flex items-center justify-center shrink-0">
                              <Tag className="h-4 w-4 text-primary" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="font-semibold break-words sm:truncate" data-testid={`text-service-name-${s.id}`}>{s.name}</p>
                            <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                              <Clock className="h-3 w-3" /> {s.duration}{t("provider_dashboard.min_short", "m")}
                              {sa.maxPatientsPerDay ? <> · <Users className="h-3 w-3" /> {sa.maxPatientsPerDay}/{t("provider_dashboard.day_short", "d")}</> : null}
                            </p>
                          </div>
                        </div>
                        {!isArchived && sa.pendingChangeStatus !== "pending" && (
                          <Switch
                            checked={!!s.isActive}
                            onCheckedChange={(v) => toggleServiceMutation.mutate({ id: s.id, isActive: v })}
                            data-testid={`switch-service-active-${s.id}`}
                          />
                        )}
                      </div>
                      <div className="flex items-baseline justify-between mt-1">
                        <span className="text-lg font-bold text-primary" data-testid={`text-service-price-${s.id}`}>
                          {formatInCurrency(Number(s.price), (sa as any).currency ?? code)}
                        </span>
                        <Badge
                          variant={isArchived ? "outline" : sa.pendingChangeStatus === "pending" ? "outline" : sa.pendingChangeStatus === "rejected" ? "outline" : s.isActive ? "default" : "secondary"}
                          className={`text-[10px] ${isArchived ? "border-amber-500/60 text-amber-700 dark:text-amber-400" : sa.pendingChangeStatus === "pending" ? "border-amber-500/60 text-amber-700 dark:text-amber-400" : sa.pendingChangeStatus === "rejected" ? "border-destructive/60 text-destructive" : ""}`}
                          data-testid={`badge-service-status-${s.id}`}
                        >
                           {isArchived ? t("provider_dashboard.archived", "Archived") : sa.pendingChangeStatus === "pending" ? t("provider_dashboard.pending_approval", "Pending Approval") : sa.pendingChangeStatus === "rejected" ? t("provider_dashboard.rejected", "Rejected") : s.isActive ? t("provider_dashboard.active", "Active") : t("provider_dashboard.paused", "Paused")}
                        </Badge>
                      </div>
                      {visitFees.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {visitFees.map((vf, i) => {
                            const Ic = vf.icon;
                            return (
                              <span key={i} className="inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md bg-muted text-foreground/80" data-testid={`chip-fee-${vf.label.toLowerCase()}-${s.id}`}>
                                <Ic className="h-3 w-3" /> {vf.label}: +{formatInCurrency(vf.val, (sa as any).currency ?? code)}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      <div className="flex flex-wrap justify-end gap-1.5 mt-3 pt-2 border-t border-dashed">
                        {isArchived ? (
                          <Button size="sm" variant="outline" className="min-h-[38px] sm:h-8"
                            onClick={() => restoreServiceMutation.mutate(s.id)}
                            data-testid={`button-restore-service-${s.id}`}>
                            <RotateCcw className="h-3.5 w-3.5 mr-1" /> {t("provider_dashboard.restore", "Restore")}
                          </Button>
                        ) : (s as any).subServiceId ? (
                          <div className="flex items-center justify-between w-full gap-2 flex-wrap">
                            <span className="text-[11px] text-muted-foreground italic" data-testid={`text-assigned-service-${s.id}`}>{t("provider_dashboard.managed_by_admin", "Managed by Admin")}</span>
                            <div className="flex items-center gap-2">
                              {sa.pendingChangeStatus === "pending" ? (
                                <Badge variant="outline" className="text-[10px] border-amber-500/60 text-amber-700 dark:text-amber-400">{t("provider_dashboard.pending_approval", "Pending approval")}</Badge>
                              ) : null}
                              <Button size="sm" variant="ghost" className="min-h-[38px] sm:h-8"
                                disabled={sa.pendingChangeStatus === "pending"}
                                onClick={() => setEditRequestService(s)}
                                data-testid={`button-request-edit-service-${s.id}`}>
                                <Pencil className="h-3.5 w-3.5 mr-1" /> {t("provider_dashboard.request_edit", "Request edit")}
                              </Button>
                            </div>
                          </div>
                        ) : sa.pendingChangeStatus === "pending" ? (
                          <div className="flex items-center justify-between w-full">
                            <span className="text-[11px] text-amber-600 dark:text-amber-400 italic">{t("provider_dashboard.awaiting_admin_approval", "Awaiting admin approval")}</span>
                          </div>
                        ) : (
                          <>
                            <Button size="sm" variant="ghost" className="min-h-[38px] sm:h-8"
                              onClick={() => { setEditingService(s); setServiceFormOpen(true); }}
                              data-testid={`button-edit-service-${s.id}`}>
                              <Edit className="h-3.5 w-3.5 mr-1" /> {t("provider_dashboard.edit", "Edit")}
                            </Button>
                            <Button size="sm" variant="ghost" className="min-h-[38px] sm:h-8"
                              onClick={() => { setPricingService(s); setPricingDraft({ price: s.price, homeVisitFee: s.homeVisitFee, clinicFee: s.clinicFee, telemedicineFee: s.telemedicineFee, duration: s.duration, maxPatientsPerDay: s.maxPatientsPerDay }); }}
                              data-testid={`button-pricing-service-${s.id}`}>
                              <DollarSign className="h-3.5 w-3.5 mr-1" /> {t("provider_dashboard.pricing", "Pricing")}
                            </Button>
                            <Button size="icon" variant="ghost" className="h-9 w-9 sm:h-8 sm:w-8 text-destructive"
                              onClick={() => {
                                const msg = t("provider_dashboard.confirm_delete_service_warning", "Delete this service?\n\nIf it has been used in past bookings, it will be archived instead of deleted.");
                                if (confirm(msg)) deleteServiceMutation.mutate(s.id);
                              }}
                              data-testid={`button-delete-service-${s.id}`}>
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {providerData?.id && (
        <PractitionerManagementCard
          providerId={providerData.id}
          services={activeServices as any}
        />
      )}

      {/* Service Packages */}
      <Card data-testid="card-service-packages">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex items-center gap-2">
              <Tag className="h-5 w-5 text-primary" />
              {t("provider_dashboard.service_packages", "Service packages")}
            </CardTitle>
            <CardDescription>
              {t("provider_dashboard.service_packages_desc", "Bundle multiple services together at a special package price.")}
            </CardDescription>
          </div>
          <Button size="sm" className="w-full sm:w-auto min-h-[40px] sm:min-h-0 shrink-0 self-start sm:self-auto" onClick={openCreatePackage}
            disabled={activeServices.length < 2}
            data-testid="button-add-package">
            <Plus className="h-4 w-4 me-1" />
            {t("provider_dashboard.new_package", "New package")}
          </Button>
        </CardHeader>
        <CardContent>
          {activeServices.length < 2 && (
            <div className="text-center py-8 text-sm text-muted-foreground" data-testid="empty-packages-need-services">
              {t("provider_dashboard.packages_need_services", "Add at least 2 active services before you can create a package.")}
            </div>
          )}
          {activeServices.length >= 2 && !packages?.length && (
            <div className="text-center py-8 text-sm text-muted-foreground" data-testid="empty-packages">
              {t("provider_dashboard.no_packages", "No packages yet.")}
            </div>
          )}
          {packages && packages.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {packages.map(pkg => {
                const pkgServices = pkg.services ?? [];
                // Both pkg.price (USD stored) and fullPrice must be in USD for comparison.
                const fullPrice = pkgServices.reduce((sum: number, s: any) => {
                  const n = Number(s.price ?? 0);
                  const sc = (s as any).currency ?? code;
                  return sum + (sc === "USD" ? n : convertBetweenCurrencies(n, sc, "USD"));
                }, 0);
                const savings = Math.max(0, fullPrice - Number(pkg.price));
                return (
                  <div key={pkg.id} className="border rounded-lg p-4 bg-card hover-elevate" data-testid={`row-package-${pkg.id}`}>
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 mb-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-semibold break-words sm:truncate" data-testid={`text-package-name-${pkg.id}`}>{pkg.name}</p>
                          {!pkg.isActive && <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">{t("provider_dashboard.paused", "Paused")}</span>}
                        </div>
                        {pkg.description && <p className="text-xs text-muted-foreground mt-1 sm:line-clamp-2">{pkg.description}</p>}
                      </div>
                      <div className="flex flex-row sm:flex-col items-baseline sm:items-end gap-2 sm:gap-0 shrink-0">
                        <p className="font-bold text-primary text-lg" data-testid={`text-package-price-${pkg.id}`}>{fmtMoney(Number(pkg.price))}</p>
                        {savings > 0 && <p className="text-[11px] text-green-600 dark:text-green-400 line-through opacity-80">{fmtMoney(fullPrice)}</p>}
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 my-3">
                      {(pkg.services ?? []).map(s => (
                        <span key={s.id} className="text-[11px] px-2 py-1 rounded-md bg-muted text-foreground" data-testid={`chip-package-service-${pkg.id}-${s.id}`}>{s.name}</span>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="outline" className="flex-1 min-h-[40px] sm:min-h-0" onClick={() => openEditPackage(pkg)} data-testid={`button-edit-package-${pkg.id}`}>
                        <Edit className="h-3.5 w-3.5 mr-1" /> {t("provider_dashboard.edit", "Edit")}
                      </Button>
                      <Button size="sm" className="min-h-[40px] sm:min-h-0" variant={pkg.isActive ? "default" : "outline"}
                        onClick={() => togglePackageMutation.mutate({ id: pkg.id, isActive: !pkg.isActive })}
                        data-testid={`button-toggle-package-${pkg.id}`}>
                        {pkg.isActive ? t("provider_dashboard.active", "Active") : t("provider_dashboard.paused", "Paused")}
                      </Button>
                      <Button size="icon" variant="ghost" className="h-10 w-10 sm:h-9 sm:w-9 text-destructive"
                        onClick={() => { if (confirm(t("provider_dashboard.confirm_delete_package", "Delete this package?"))) deletePackageMutation.mutate(pkg.id); }}
                        data-testid={`button-delete-package-${pkg.id}`}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Service Proposals */}
      <Card data-testid="card-service-proposals">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <FileText className="h-4 w-4 text-primary" />
                {t("provider_dashboard.my_proposals", "My Service Proposals")}
              </CardTitle>
              <CardDescription className="text-xs mt-0.5">
                {t("provider_dashboard.my_proposals_desc", "Services you've proposed for inclusion in the platform catalogue")}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {proposalsLoading ? (
            <div className="space-y-2">
              {[0, 1, 2].map(i => <Skeleton key={i} className="h-12 rounded-lg" />)}
            </div>
          ) : !serviceProposals || serviceProposals.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <FileText className="h-8 w-8 mx-auto mb-2 opacity-30" />
              <p className="text-sm">{t("provider_dashboard.no_proposals", "No proposals yet.")}</p>
            </div>
          ) : (
            (() => {
              const activeProposals = serviceProposals.filter((p: any) => p.status !== "rejected");
              if (activeProposals.length === 0) {
                return (
                  <div className="text-center py-8 text-muted-foreground">
                    <FileText className="h-8 w-8 mx-auto mb-2 opacity-30" />
                    <p className="text-sm">{t("provider_dashboard.no_proposals", "No proposals yet.")}</p>
                  </div>
                );
              }
              return (
                <div className="space-y-2">
                  {activeProposals.map((proposal: any) => {
                    const statusColors: Record<string, string> = {
                      pending: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
                      pending_review: "bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300",
                      approved: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
                      under_review: "bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300",
                    };
                    const colorClass = statusColors[proposal.status] ?? "bg-muted text-muted-foreground";
                    const dateStr = proposal.createdAt ? formatDate(proposal.createdAt, { day: "numeric", month: "short", year: "numeric" }) : "";
                    return (
                      <div key={proposal.id} className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg border bg-muted/30 gap-2 sm:gap-3" data-testid={`row-proposal-${proposal.id}`}>
                        <div className="flex-1 min-w-0">
                          <p className="font-medium text-sm break-words sm:truncate">
                            {(proposal.serviceName || proposal.title)
                              ? localizeMedicalTerm(proposal.serviceName || proposal.title, t, i18n.language)
                              : t("provider_dashboard.untitled_proposal", "Untitled proposal")}
                          </p>
                          {proposal.category && <p className="text-xs text-muted-foreground">{localizeMedicalTerm(proposal.category, t, i18n.language)}</p>}
                          {proposal.adminNotes && <p className="text-xs text-muted-foreground mt-1 italic">{t("provider_dashboard.admin_note_prefix", "Admin")}: {proposal.adminNotes}</p>}
                        </div>
                        <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 flex-wrap">
                          {dateStr && <span className="text-xs text-muted-foreground">{dateStr}</span>}
                          <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ${colorClass}`}>
                            {reportStatusLabel(t, proposal.status ?? "pending", String(t(`provider_dashboard.proposal_status_${proposal.status ?? "pending"}`, { defaultValue: "" }) || ""))}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              );
            })()
          )}
        </CardContent>
      </Card>

      {/* Package Create/Edit Dialog */}
      <Dialog open={packageDialogOpen} onOpenChange={setPackageDialogOpen}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-2xl max-h-[90dvh] overflow-y-auto p-4 sm:p-6" data-testid="dialog-package-form">
          <DialogHeader>
            <DialogTitle>
              {editingPackage ? t("provider_dashboard.edit_package", "Edit package") : t("provider_dashboard.create_package", "Create package")}
            </DialogTitle>
            <DialogDescription>
              {t("provider_dashboard.package_form_desc", "Bundle multiple services into a single offer at a special price.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="pkg-name">{t("provider_dashboard.package_name", "Package name")}</Label>
              <Input id="pkg-name" value={pkgName} onChange={e => setPkgName(e.target.value)} data-testid="input-package-name" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pkg-desc">{t("provider_dashboard.package_description", "Description")} <span className="text-muted-foreground">({t("provider_dashboard.optional", "optional")})</span></Label>
              <Textarea id="pkg-desc" value={pkgDescription} onChange={e => setPkgDescription(e.target.value)} rows={2} data-testid="input-package-description" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pkg-price">{t("provider_dashboard.package_price", "Price")} ({pkgInputSymbol})</Label>
                <Input id="pkg-price" type="number" step={pkgInputStep} value={pkgPrice} onChange={e => setPkgPrice(e.target.value)} data-testid="input-package-price" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pkg-dur">{t("provider_dashboard.package_duration", "Duration (min)")} <span className="text-muted-foreground">({t("provider_dashboard.optional", "optional")})</span></Label>
                <Input id="pkg-dur" type="number" min={1} value={pkgDuration} onChange={e => setPkgDuration(e.target.value)} data-testid="input-package-duration" />
              </div>
            </div>
            <div className="space-y-2">
              <Label>{t("provider_dashboard.package_services", "Select services to include")}</Label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto border rounded-lg p-3">
                {activeServices.map((s: any) => {
                  const checked = pkgServiceIds.includes(s.id);
                  return (
                    <div key={s.id} className="flex items-center gap-2" data-testid={`checkbox-pkg-service-${s.id}`}>
                      <Checkbox id={`pkg-s-${s.id}`} checked={checked}
                        onCheckedChange={(v) => setPkgServiceIds(ids => v ? [...ids, s.id] : ids.filter(x => x !== s.id))} />
                      <label htmlFor={`pkg-s-${s.id}`} className="text-sm cursor-pointer">
                        {s.name} <span className="text-muted-foreground">{formatInCurrency(Number(s.price), (s as any).currency ?? code)}</span>
                      </label>
                    </div>
                  );
                })}
              </div>
              {pkgServiceIds.length >= 2 && pkgSavings > 0 && (
               <p className="text-xs text-green-600 dark:text-green-400">{t("provider_dashboard.package_savings", "Saves {{amount}} vs buying separately", { amount: fmtMoney(pkgSavings) })}</p>
              )}
            </div>
          </div>
          <DialogFooter className="flex-col-reverse sm:flex-row gap-2">
            <Button variant="outline" className="w-full sm:w-auto min-h-[44px] sm:min-h-0" onClick={() => setPackageDialogOpen(false)}>{t("provider_dashboard.cancel", "Cancel")}</Button>
            <Button
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
              disabled={!pkgName.trim() || pkgServiceIds.length < 2 || !pkgPrice || savePackageMutation.isPending}
              onClick={() => savePackageMutation.mutate()}
              data-testid="button-save-package"
            >
              {savePackageMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              {editingPackage ? t("provider_dashboard.save", "Save") : t("provider_dashboard.create_package", "Create package")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Pricing sheet */}
      <Sheet open={!!pricingService} onOpenChange={(o) => { if (!o) setPricingService(null); }}>
        <SheetContent className="w-full sm:max-w-md overflow-y-auto p-4 sm:p-6" data-testid="sheet-pricing">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2">
              <DollarSign className="h-5 w-5 text-primary" />
              {t("provider_dashboard.edit_pricing", "Edit pricing")}
            </SheetTitle>
            <SheetDescription>{pricingService?.name}</SheetDescription>
          </SheetHeader>
          {(() => {
            const psCcy = String(pricingService?.currency || code || "USD").toUpperCase() as SupportedCurrency;
            const psSym = getCurrencySymbol(psCcy);
            const psStep = ["HUF", "IRR", "JPY", "KRW"].includes(psCcy) ? "1" : "0.01";
            return (
          <div className="space-y-4 py-6">
            <div className="space-y-1.5">
              <Label htmlFor="ps-price">
                {t("provider_dashboard.base_price", "Base price")} ({psSym} {psCcy})
              </Label>
              <Input id="ps-price" type="number" step={psStep} min="0"
                value={pricingDraft.price ?? ""}
                onChange={(e) => setPricingDraft({ ...pricingDraft, price: e.target.value })}
                data-testid="input-pricing-base" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ps-home" className="flex items-center gap-1 text-xs"><Home className="h-3 w-3" /> {t("provider_dashboard.fee_home", "Home")} ({psSym})</Label>
                <Input id="ps-home" type="number" step={psStep} min="0" value={pricingDraft.homeVisitFee ?? ""}
                  onChange={(e) => setPricingDraft({ ...pricingDraft, homeVisitFee: e.target.value })}
                  data-testid="input-pricing-home" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ps-clinic" className="flex items-center gap-1 text-xs"><Building2 className="h-3 w-3" /> {t("provider_dashboard.fee_clinic", "Clinic")} ({psSym})</Label>
                <Input id="ps-clinic" type="number" step={psStep} min="0" value={pricingDraft.clinicFee ?? ""}
                  onChange={(e) => setPricingDraft({ ...pricingDraft, clinicFee: e.target.value })}
                  data-testid="input-pricing-clinic" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ps-online" className="flex items-center gap-1 text-xs"><Video className="h-3 w-3" /> {t("provider_dashboard.fee_online", "Online")} ({psSym})</Label>
                <Input id="ps-online" type="number" step={psStep} min="0" value={pricingDraft.telemedicineFee ?? ""}
                  onChange={(e) => setPricingDraft({ ...pricingDraft, telemedicineFee: e.target.value })}
                  data-testid="input-pricing-online" />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t("provider_dashboard.home_fee_precedence_note", "All fees are in {{currency}}. Setting a Home fee above 0 uses your fee instead of platform travel fee rules.", { currency: psCcy })}
            </p>
            
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ps-dur" className="flex items-center gap-1 text-xs"><Clock className="h-3 w-3" /> {t("provider_dashboard.duration", "Duration (min)")}</Label>
                <Input id="ps-dur" type="number" value={pricingDraft.duration ?? ""}
                  onChange={(e) => setPricingDraft({ ...pricingDraft, duration: parseInt(e.target.value) || 0 })}
                  data-testid="input-pricing-duration" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ps-cap" className="flex items-center gap-1 text-xs"><Users className="h-3 w-3" /> {t("provider_dashboard.max_per_day", "Max per day")}</Label>
                <Input id="ps-cap" type="number" value={pricingDraft.maxPatientsPerDay ?? ""}
                  onChange={(e) => setPricingDraft({ ...pricingDraft, maxPatientsPerDay: e.target.value ? parseInt(e.target.value) : null })}
                  data-testid="input-pricing-cap" />
              </div>
            </div>
          </div>
            );
          })()}
          <SheetFooter className="flex-col-reverse sm:flex-row justify-end gap-2 sm:space-x-0">
            <Button variant="outline" className="w-full sm:w-auto min-h-[44px] sm:min-h-0" onClick={() => setPricingService(null)} data-testid="button-pricing-cancel">
              {t("provider_dashboard.cancel", "Cancel")}
            </Button>
            <Button
              className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
              onClick={async () => {
                if (!pricingService) return;
                try {
                  await apiRequest("PATCH", `/api/services/${pricingService.id}`, {
                    price: pricingDraft.price,
                    homeVisitFee: pricingDraft.homeVisitFee,
                    clinicFee: pricingDraft.clinicFee,
                    telemedicineFee: pricingDraft.telemedicineFee,
                    duration: pricingDraft.duration,
                    maxPatientsPerDay: pricingDraft.maxPatientsPerDay,
                  });
                  toast({ title: t("provider_dashboard.pricing_saved", "Pricing saved") });
                  queryClient.invalidateQueries({ queryKey: ["/api/providers", providerData?.id] });
                  void invalidateProviderProfile();
                  setPricingService(null);
                } catch (e: any) {
                  toast({ title: t("provider_dashboard.pricing_error", "Failed to save pricing"), description: e.message, variant: "destructive" });
                }
              }}
              data-testid="button-pricing-save"
            >
              <CheckCircle className="h-4 w-4 mr-1" />
              {t("provider_dashboard.save", "Save")}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AddServiceCatalogueDialog
        open={catalogueOpen}
        onOpenChange={setCatalogueOpen}
        providerId={providerData?.id}
      />

      <ServiceFormDialog
        open={serviceFormOpen}
        onOpenChange={(o) => { setServiceFormOpen(o); if (!o) setEditingService(null); }}
        service={editingService}
        providerId={providerData?.id}
        providerType={providerData?.providerType}
        lockCategory
      />

      <RequestServiceEditDialog
        service={editRequestService}
        subServices={subServices ?? []}
        onClose={() => setEditRequestService(null)}
      />
    </div>
  );
}
