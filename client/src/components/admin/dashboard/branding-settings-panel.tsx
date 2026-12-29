import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ArrowDown,
  ArrowUp,
  Award,
  ExternalLink,
  FileText,
  Globe,
  HeartPulse,
  Image as ImageIcon,
  Loader2,
  LogIn,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Stethoscope,
  Trash2,
  Upload,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { BRANDING_QUERY_KEY, type FooterCertificateCountry } from "@/hooks/use-site-branding";

interface FooterCertificateItem {
  id: string;
  label: string;
  imageUrl: string;
  linkUrl: string;
  countryCode: FooterCertificateCountry;
  isActive: boolean;
  sortOrder: number;
}

interface AdminBrandingResponse {
  faviconUrl: string;
  logoUrl: string;
  authLogoUrl: string;
  useSiteLogoForAuth: boolean;
  effectiveAuthLogoUrl: string;
  invoiceLogoUrl: string;
  useSiteLogoForInvoices: boolean;
  effectiveInvoiceLogoUrl: string;
  footerCertificates?: FooterCertificateItem[];
  updatedAt: string;
}

interface BrandingFormState {
  faviconUrl: string;
  logoUrl: string;
  authLogoUrl: string;
  useSiteLogoForAuth: boolean;
  invoiceLogoUrl: string;
  useSiteLogoForInvoices: boolean;
  footerCertificates: FooterCertificateItem[];
}

const EMPTY_FORM: BrandingFormState = {
  faviconUrl: "",
  logoUrl: "",
  authLogoUrl: "",
  useSiteLogoForAuth: true,
  invoiceLogoUrl: "",
  useSiteLogoForInvoices: true,
  footerCertificates: [],
};

const MAX_FOOTER_CERTS = 20;

function normalizeCertList(raw: FooterCertificateItem[] | undefined): FooterCertificateItem[] {
  if (!Array.isArray(raw)) return [];
  return [...raw]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((item, idx) => ({
      id: item.id || `cert-${Date.now()}-${idx}`,
      label: item.label || "",
      imageUrl: item.imageUrl || "",
      linkUrl: item.linkUrl || "",
      countryCode: (item.countryCode === "HU" || item.countryCode === "IR" ? item.countryCode : "ALL") as FooterCertificateCountry,
      isActive: item.isActive !== false,
      sortOrder: idx,
    }));
}

function readImageAsDataUrl(
  file: File,
  maxBytes: number,
  allowedTypes: string[],
  label: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const type = file.type.toLowerCase();
    const isIco =
      allowedTypes.includes("image/x-icon") &&
      (file.name.toLowerCase().endsWith(".ico") || type === "image/vnd.microsoft.icon");
    if (!allowedTypes.includes(type) && !isIco) {
      reject(new Error(`Unsupported file type for ${label}.`));
      return;
    }
    if (file.size > maxBytes) {
      const limitLabel = maxBytes >= 1024 * 1024 ? "1 MB" : `${Math.round(maxBytes / 1024)} KB`;
      reject(new Error(`${label} must be ${limitLabel} or smaller.`));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const raw = String(reader.result || "");
      // Normalize browser-reported empty/vnd ICO mime to image/x-icon
      if (isIco && raw.startsWith("data:") && !raw.startsWith("data:image/x-icon")) {
        const comma = raw.indexOf(",");
        if (comma > -1) {
          resolve(`data:image/x-icon;base64,${raw.slice(comma + 1)}`);
          return;
        }
      }
      resolve(raw);
    };
    reader.onerror = () => reject(new Error(`Could not read ${label} file.`));
    reader.readAsDataURL(file);
  });
}

function AssetUploadControls({
  idPrefix,
  value,
  accept,
  maxBytes,
  allowedTypes,
  label,
  helpText,
  urlPlaceholder,
  onChange,
  onError,
  disabled,
}: {
  idPrefix: string;
  value: string;
  accept: string;
  maxBytes: number;
  allowedTypes: string[];
  label: string;
  helpText: string;
  urlPlaceholder: string;
  onChange: (next: string) => void;
  onError: (message: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const handleFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await readImageAsDataUrl(file, maxBytes, allowedTypes, label);
      onChange(dataUrl);
    } catch (err: any) {
      onError(err?.message || t("admin.branding_invalid_file", { defaultValue: "Invalid image file." }));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground leading-relaxed">{helpText}</p>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        disabled={disabled || busy}
        data-testid={`input-${idPrefix}-file`}
        onChange={(e) => handleFile(e.target.files?.[0])}
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled || busy}
          onClick={() => inputRef.current?.click()}
          data-testid={`button-${idPrefix}-upload`}
        >
          {busy ? <Loader2 className="h-4 w-4 me-1.5 animate-spin" /> : <Upload className="h-4 w-4 me-1.5" />}
          {value ? t("admin.branding_replace_image", { defaultValue: "Replace image" }) : t("admin.branding_upload_image", { defaultValue: "Upload image" })}
        </Button>
        {value && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || busy}
            onClick={() => onChange("")}
            className="text-destructive hover:text-destructive"
            data-testid={`button-${idPrefix}-remove`}
          >
            <Trash2 className="h-4 w-4 me-1.5" />
            {t("common.remove", { defaultValue: "Remove" })}
          </Button>
        )}
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${idPrefix}-url`} className="text-xs text-muted-foreground">
          {t("admin.branding_or_url", { defaultValue: "Or paste a public https:// image URL" })}
        </Label>
        <Input
          id={`${idPrefix}-url`}
          type="url"
          disabled={disabled}
          value={value.startsWith("data:") ? "" : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={urlPlaceholder}
          className="h-8 text-xs"
          data-testid={`input-${idPrefix}-url`}
        />
      </div>
    </div>
  );
}

export function BrandingSettingsPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const { data, isLoading } = useQuery<AdminBrandingResponse>({
    queryKey: ["/api/admin/branding"],
  });

  const [form, setForm] = useState<BrandingFormState>(EMPTY_FORM);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [certPreviewCountry, setCertPreviewCountry] = useState<FooterCertificateCountry>("ALL");

  useEffect(() => {
    if (!data) return;
    const next: BrandingFormState = {
      faviconUrl: data.faviconUrl || "",
      logoUrl: data.logoUrl || "",
      authLogoUrl: data.authLogoUrl || "",
      useSiteLogoForAuth: data.useSiteLogoForAuth !== false,
      invoiceLogoUrl: data.invoiceLogoUrl || "",
      useSiteLogoForInvoices: Boolean(data.useSiteLogoForInvoices),
      footerCertificates: normalizeCertList(data.footerCertificates),
    };
    setForm(next);
    setSavedSnapshot(JSON.stringify(next));
  }, [data]);

  const isDirty = savedSnapshot !== "" && JSON.stringify(form) !== savedSnapshot;

  const saveMut = useMutation({
    mutationFn: async (payload: BrandingFormState) => {
      const normalizedPayload: BrandingFormState = {
        ...payload,
        footerCertificates: payload.footerCertificates.map((c, idx) => ({
          ...c,
          sortOrder: idx,
        })),
      };
      const res = await apiRequest("PUT", "/api/admin/branding", normalizedPayload);
      return res.json() as Promise<AdminBrandingResponse>;
    },
    onSuccess: (saved) => {
      const next: BrandingFormState = {
        faviconUrl: saved.faviconUrl || "",
        logoUrl: saved.logoUrl || "",
        authLogoUrl: saved.authLogoUrl || "",
        useSiteLogoForAuth: saved.useSiteLogoForAuth !== false,
        invoiceLogoUrl: saved.invoiceLogoUrl || "",
        useSiteLogoForInvoices: Boolean(saved.useSiteLogoForInvoices),
        footerCertificates: normalizeCertList(saved.footerCertificates),
      };
      setForm(next);
      setSavedSnapshot(JSON.stringify(next));
      queryClient.setQueryData(["/api/admin/branding"], saved);
      queryClient.invalidateQueries({ queryKey: BRANDING_QUERY_KEY });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/invoice-template"] });
      toast({
        title: t("admin.branding_saved", "Branding saved"),
        description: t(
          "admin.branding_saved_desc",
          "Favicon, site logo, login logo, invoice logo, and footer certificates have been updated across the site.",
        ),
      });
    },
    onError: (err: any) => {
      toast({
        title: t("admin.branding_save_failed", "Could not save branding"),
        description: err?.message || t("admin.branding_check_images", { defaultValue: "Please check your images and try again." }),
        variant: "destructive",
      });
    },
  });

  const handleUploadError = (message: string) => {
    toast({
      title: t("admin.invalid_image", "Invalid image"),
      description: message,
      variant: "destructive",
    });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const safePreviewUrl = (raw: string): string => {
    const v = raw.trim();
    if (!v) return "";
    if (/^data:image\/(png|jpeg|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(v)) return v;
    if (/^https:\/\//i.test(v)) return v;
    return "";
  };

  const effectiveAuthPreview = safePreviewUrl(
    form.useSiteLogoForAuth ? form.logoUrl : form.authLogoUrl,
  );
  const effectiveInvoicePreview = safePreviewUrl(
    form.useSiteLogoForInvoices ? form.logoUrl : form.invoiceLogoUrl,
  );
  const safeFaviconPreview = safePreviewUrl(form.faviconUrl);
  const safeLogoPreview = safePreviewUrl(form.logoUrl);

  const siteLogoIsWebp = form.logoUrl.startsWith("data:image/webp");

  const addCertificate = () => {
    if (form.footerCertificates.length >= MAX_FOOTER_CERTS) {
      toast({
        title: t("admin.branding_cert_limit", "Limit reached"),
        description: t("admin.branding_cert_limit_desc", {
          count: MAX_FOOTER_CERTS,
          defaultValue: "You can add up to {{count}} footer certificates.",
        }),
        variant: "destructive",
      });
      return;
    }
    const id = `cert-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    setForm((f) => ({
      ...f,
      footerCertificates: [
        ...f.footerCertificates,
        {
          id,
          label: "",
          imageUrl: "",
          linkUrl: "",
          countryCode: "ALL",
          isActive: true,
          sortOrder: f.footerCertificates.length,
        },
      ],
    }));
  };

  const updateCertificate = (id: string, patch: Partial<FooterCertificateItem>) => {
    setForm((f) => ({
      ...f,
      footerCertificates: f.footerCertificates.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    }));
  };

  const removeCertificate = (id: string) => {
    setForm((f) => ({
      ...f,
      footerCertificates: f.footerCertificates
        .filter((c) => c.id !== id)
        .map((c, idx) => ({ ...c, sortOrder: idx })),
    }));
  };

  const moveCertificate = (index: number, direction: -1 | 1) => {
    setForm((f) => {
      const target = index + direction;
      if (target < 0 || target >= f.footerCertificates.length) return f;
      const copy = [...f.footerCertificates];
      const [moved] = copy.splice(index, 1);
      copy.splice(target, 0, moved);
      return {
        ...f,
        footerCertificates: copy.map((c, idx) => ({ ...c, sortOrder: idx })),
      };
    });
  };

  const previewCertificates = form.footerCertificates.filter((c) => {
    if (!c.isActive || !safePreviewUrl(c.imageUrl)) return false;
    if (certPreviewCountry === "ALL") return true;
    return c.countryCode === "ALL" || c.countryCode === certPreviewCountry;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-primary/10 shrink-0">
            <Palette className="h-6 w-6 text-primary" />
          </div>
          <div>
            <h2 className="text-xl font-bold">
              {t("admin.site_branding", "Site Branding & Logos")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "admin.site_branding_desc",
                "Upload or replace your browser favicon, header/footer logo, login screen logo, and invoice PDF logo in one place.",
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={saveMut.isPending}
              onClick={() => {
                if (savedSnapshot) setForm(JSON.parse(savedSnapshot));
              }}
              data-testid="button-branding-reset"
            >
              <RotateCcw className="h-4 w-4 me-1.5" />
              {t("common.reset", "Reset")}
            </Button>
          )}
          <Button
            type="button"
            disabled={saveMut.isPending || !isDirty}
            onClick={() => saveMut.mutate(form)}
            data-testid="button-branding-save"
          >
            {saveMut.isPending ? (
              <Loader2 className="h-4 w-4 me-1.5 animate-spin" />
            ) : (
              <Save className="h-4 w-4 me-1.5" />
            )}
            {t("admin.save_branding", "Save branding")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* 1. Browser Favicon */}
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Globe className="h-4 w-4 text-primary" />
              {t("admin.favicon_title", "Browser Favicon & App Icon")}
            </CardTitle>
            <CardDescription>
              {t("admin.favicon_desc", "Shown in browser tabs, bookmarks, and installed desktop/mobile app icons.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-4">
            {/* Browser tab mockup preview */}
            <div className="rounded-lg border bg-muted/40 p-3 space-y-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">{t("admin.branding_live_tab_preview", { defaultValue: "Live tab preview" })}</div>
              <div className="inline-flex max-w-full items-center gap-2 rounded-t-md border border-b-0 bg-background px-3 py-1.5 shadow-sm">
                <img
                  src={safeFaviconPreview || "/api/branding/favicon"}
                  alt={t("admin.branding_favicon_preview_alt", { defaultValue: "Favicon preview" })}
                  className="h-4 w-4 rounded-sm object-contain shrink-0"
                  data-testid="preview-branding-favicon"
                />
                <span className="truncate text-xs font-medium">GoldenLife</span>
              </div>
              <div className="flex items-center gap-3 pt-1">
                <div className="h-12 w-12 rounded-md border border-dashed bg-background flex items-center justify-center overflow-hidden">
                  <img
                    src={safeFaviconPreview || "/api/branding/favicon"}
                    alt={t("admin.branding_favicon_enlarged_alt", { defaultValue: "Favicon enlarged" })}
                    className="h-8 w-8 object-contain"
                  />
                </div>
                <div className="text-xs text-muted-foreground">
                  {form.faviconUrl ? t("admin.branding_custom_favicon_active", { defaultValue: "Custom favicon active" }) : t("admin.branding_default_favicon", { defaultValue: "Using default GoldenLife icon" })}
                </div>
              </div>
            </div>

            <AssetUploadControls
              idPrefix="branding-favicon"
              value={form.faviconUrl}
              accept="image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon,.ico"
              maxBytes={512 * 1024}
              allowedTypes={["image/png", "image/jpeg", "image/webp", "image/x-icon", "image/vnd.microsoft.icon"]}
              label={t("admin.branding_favicon_label", { defaultValue: "Favicon & App Icon" })}
              helpText={t("admin.branding_favicon_help", { defaultValue: "Square PNG, ICO, JPEG, or WebP (512×512 recommended). Automatically resized to 48, 180, 192, and 512px for desktop and mobile apps. Max 512 KB." })}
              urlPlaceholder="https://example.com/favicon.png"
              onChange={(next) => setForm((f) => ({ ...f, faviconUrl: next }))}
              onError={handleUploadError}
            />
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {t(
                "admin.branding_app_icon_note",
                "Note: Devices cache installed app icons. After updating, remove and re-add the app shortcut on your phone or desktop to see the new icon.",
              )}
            </p>
          </CardContent>
        </Card>

        {/* 2. Site Logo (Header & Footer) */}
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ImageIcon className="h-4 w-4 text-primary" />
              {t("admin.site_logo_title", "Site Logo")}
            </CardTitle>
            <CardDescription>
              {t("admin.site_logo_desc", "Displayed in the top navigation bar and site footer.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-4">
            {/* Header preview */}
            <div className="rounded-lg border bg-muted/40 p-3 space-y-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">{t("admin.branding_header_preview", { defaultValue: "Header preview" })}</div>
              <div className="flex items-center gap-2.5 rounded-md border bg-background px-3 py-2.5">
                {safeLogoPreview ? (
                  <img
                    src={safeLogoPreview}
                    alt={t("admin.branding_site_logo_preview_alt", { defaultValue: "Site logo preview" })}
                    className="h-9 max-w-[140px] w-auto object-contain"
                    data-testid="preview-branding-logo"
                  />
                ) : (
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-blue-500 via-indigo-500 to-purple-600 shrink-0">
                    <HeartPulse className="h-5 w-5 text-white" strokeWidth={2.5} />
                  </span>
                )}
                <span className="text-base font-extrabold tracking-tight bg-gradient-to-r from-blue-600 via-indigo-600 to-purple-600 bg-clip-text text-transparent">
                  Golden Life
                </span>
              </div>
              <div className="flex items-center gap-2.5 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-white">
                {safeLogoPreview ? (
                  <img
                    src={safeLogoPreview}
                    alt={t("admin.branding_site_logo_dark_alt", { defaultValue: "Site logo dark preview" })}
                    className="h-7 max-w-[120px] w-auto object-contain"
                  />
                ) : (
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-gradient-to-br from-blue-500 via-indigo-500 to-purple-600 shrink-0">
                    <HeartPulse className="h-4 w-4 text-white" strokeWidth={2.5} />
                  </span>
                )}
                <span className="text-xs text-slate-300">{t("admin.branding_dark_surface_check", { defaultValue: "Dark surface check" })}</span>
              </div>
            </div>

            <AssetUploadControls
              idPrefix="branding-logo"
              value={form.logoUrl}
              accept="image/png,image/jpeg,image/webp"
              maxBytes={1024 * 1024}
              allowedTypes={["image/png", "image/jpeg", "image/webp"]}
              label={t("admin.branding_site_logo_label", { defaultValue: "Site logo" })}
              helpText={t("admin.branding_site_logo_help", { defaultValue: "Transparent PNG, JPEG, or WebP. Max 1 MB. Shown automatically in header and footer." })}
              urlPlaceholder="https://example.com/logo.png"
              onChange={(next) => setForm((f) => ({ ...f, logoUrl: next }))}
              onError={handleUploadError}
            />
          </CardContent>
        </Card>

        {/* 3. Login & Auth Logo */}
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <LogIn className="h-4 w-4 text-primary" />
              {t("admin.auth_logo_title", "Login & Auth Logo")}
            </CardTitle>
            <CardDescription>
              {t("admin.auth_logo_desc", "Shown on the Sign In, Sign Up, and Forgot Password cards.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-4">
            {/* Dark login card preview */}
            <div className="rounded-lg border bg-muted/40 p-3 space-y-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">
                {t("admin.branding_auth_preview", { defaultValue: "Login card preview" })}
              </div>
              <div className="rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-5 flex flex-col items-center text-center">
                {effectiveAuthPreview ? (
                  <img
                    src={effectiveAuthPreview}
                    alt={t("admin.branding_auth_logo_preview_alt", { defaultValue: "Login logo preview" })}
                    className="h-14 max-w-[160px] w-auto object-contain mb-3"
                    data-testid="preview-branding-auth-logo"
                  />
                ) : (
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600">
                    <Stethoscope className="h-6 w-6 text-white" />
                  </div>
                )}
                <div className="text-sm font-bold text-zinc-100">
                  {t("common.welcome_back", { defaultValue: "Welcome Back" })}
                </div>
                <div className="text-[11px] text-zinc-400 mt-0.5">
                  {t("auth.signin_description", { defaultValue: "Sign in to your Golden Life account" })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="use-site-logo-auth" className="text-sm font-medium cursor-pointer">
                  {t("admin.branding_use_site_logo_auth", { defaultValue: "Use same logo as Site Logo" })}
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {t("admin.branding_use_site_logo_auth_desc", { defaultValue: "Turn off to upload a separate logo just for Sign In, Sign Up, and password reset pages." })}
                </p>
              </div>
              <Switch
                id="use-site-logo-auth"
                checked={form.useSiteLogoForAuth}
                onCheckedChange={(checked) =>
                  setForm((f) => ({ ...f, useSiteLogoForAuth: checked }))
                }
                data-testid="switch-use-site-logo-auth"
              />
            </div>

            {!form.useSiteLogoForAuth && (
              <AssetUploadControls
                idPrefix="branding-auth-logo"
                value={form.authLogoUrl}
                accept="image/png,image/jpeg,image/webp"
                maxBytes={1024 * 1024}
                allowedTypes={["image/png", "image/jpeg", "image/webp"]}
                label={t("admin.branding_auth_logo_label", { defaultValue: "Login & auth logo" })}
                helpText={t("admin.branding_auth_logo_help", { defaultValue: "Transparent PNG, JPEG, or WebP. Max 1 MB. Replaces the stethoscope icon on Login, Sign Up, and Forgot Password." })}
                urlPlaceholder="https://example.com/login-logo.png"
                onChange={(next) => setForm((f) => ({ ...f, authLogoUrl: next }))}
                onError={handleUploadError}
              />
            )}
          </CardContent>
        </Card>

        {/* 4. Invoice Logo */}
        <Card className="flex flex-col">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <FileText className="h-4 w-4 text-primary" />
              {t("admin.invoice_logo_title", "Invoice Logo")}
            </CardTitle>
            <CardDescription>
              {t("admin.invoice_logo_desc", "Printed at the top of generated PDF invoices.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 flex flex-col gap-4">
            {/* Invoice header strip preview */}
            <div className="rounded-lg border bg-muted/40 p-3 space-y-2.5">
              <div className="text-[11px] font-medium text-muted-foreground">{t("admin.branding_invoice_preview", { defaultValue: "Invoice header preview" })}</div>
              <div className="rounded-md border bg-white text-slate-900 overflow-hidden shadow-sm">
                <div className="h-2 bg-amber-600" />
                <div className="h-0.5 bg-slate-800" />
                <div className="flex items-center justify-between gap-3 p-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {effectiveInvoicePreview ? (
                      <img
                        src={effectiveInvoicePreview}
                        alt={t("admin.branding_invoice_logo_preview_alt", { defaultValue: "Invoice logo preview" })}
                        className="h-10 w-10 rounded object-contain border border-slate-100 shrink-0"
                        data-testid="preview-branding-invoice-logo"
                      />
                    ) : (
                      <div className="h-10 w-10 rounded border border-dashed border-slate-300 flex items-center justify-center text-[9px] text-slate-400 shrink-0">
                        {t("admin.branding_no_logo", { defaultValue: "No logo" })}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="text-xs font-bold truncate">Golden Life</div>
                      <div className="text-[10px] text-slate-500 truncate">billing@goldenlife.health</div>
                    </div>
                  </div>
                  <div className="text-xs font-extrabold tracking-wide text-amber-600 shrink-0">
                    {t("admin.branding_invoice_badge", { defaultValue: "INVOICE" })}
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="use-site-logo-invoices" className="text-sm font-medium cursor-pointer">
                  {t("admin.branding_use_site_logo", { defaultValue: "Use same logo as Site Logo" })}
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {t("admin.branding_use_site_logo_desc", { defaultValue: "Turn off to upload a separate logo just for PDF invoices." })}
                </p>
              </div>
              <Switch
                id="use-site-logo-invoices"
                checked={form.useSiteLogoForInvoices}
                onCheckedChange={(checked) =>
                  setForm((f) => ({ ...f, useSiteLogoForInvoices: checked }))
                }
                data-testid="switch-use-site-logo-invoices"
              />
            </div>

            {form.useSiteLogoForInvoices && siteLogoIsWebp && (
              <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2">
                {t("admin.branding_webp_warning", { defaultValue: "PDF invoices require PNG or JPEG. Upload a PNG/JPEG site logo or turn off the toggle above to set a dedicated invoice logo." })}
              </p>
            )}

            {!form.useSiteLogoForInvoices && (
              <AssetUploadControls
                idPrefix="branding-invoice-logo"
                value={form.invoiceLogoUrl}
                accept="image/png,image/jpeg"
                maxBytes={1024 * 1024}
                allowedTypes={["image/png", "image/jpeg"]}
                label={t("admin.branding_invoice_logo_label", { defaultValue: "Invoice logo" })}
                helpText={t("admin.branding_invoice_logo_help", { defaultValue: "Square PNG or JPEG recommended for crisp PDF invoices. Max 1 MB." })}
                urlPlaceholder="https://example.com/invoice-logo.png"
                onChange={(next) => setForm((f) => ({ ...f, invoiceLogoUrl: next }))}
                onError={handleUploadError}
              />
            )}
          </CardContent>
        </Card>
      </div>

      {/* 5. Footer Certificates & Trust Logos */}
      <Card data-testid="card-branding-footer-certificates">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Award className="h-4 w-4 text-primary" />
                {t("admin.footer_certs_title", "Footer Certificates & Trust Logos")}
              </CardTitle>
              <CardDescription className="mt-1">
                {t(
                  "admin.footer_certs_desc",
                  "Upload official trust seals, accreditations, or partner logos shown in the site footer. Assign each logo to all countries or only Hungary (HU) / Iran (IR).",
                )}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={addCertificate}
              disabled={form.footerCertificates.length >= MAX_FOOTER_CERTS}
              data-testid="button-add-footer-cert"
            >
              <Plus className="h-4 w-4 me-1.5" />
              {t("admin.footer_certs_add", "Add certificate")}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Live Footer Preview */}
          <div className="rounded-lg border overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-muted/50 px-3 py-2 border-b">
              <span className="text-[11px] font-medium text-muted-foreground">
                {t("admin.footer_certs_preview", "Live footer preview")}
              </span>
              <div className="flex items-center gap-1">
                {(["ALL", "HU", "IR"] as FooterCertificateCountry[]).map((cc) => (
                  <Button
                    key={cc}
                    type="button"
                    size="sm"
                    variant={certPreviewCountry === cc ? "default" : "ghost"}
                    className="h-6 px-2 text-[11px]"
                    onClick={() => setCertPreviewCountry(cc)}
                    data-testid={`button-cert-preview-${cc.toLowerCase()}`}
                  >
                    {cc === "ALL"
                      ? t("admin.footer_certs_country_all_short", "All")
                      : cc === "HU"
                        ? t("admin.footer_certs_country_hu", "Hungary (HU)")
                        : t("admin.footer_certs_country_ir", "Iran (IR)")}
                  </Button>
                ))}
              </div>
            </div>
            <div className="bg-slate-900 dark:bg-slate-950 px-4 py-5 flex flex-wrap items-center justify-center gap-3 min-h-[96px]">
              {previewCertificates.length === 0 ? (
                <p className="text-xs text-slate-400">
                  {t(
                    "admin.footer_certs_preview_empty",
                    "No active certificates configured for this view.",
                  )}
                </p>
              ) : (
                previewCertificates.map((cert) => (
                  <div
                    key={cert.id}
                    className="h-16 min-w-[64px] max-w-[120px] rounded-xl bg-white p-2 shadow-sm flex items-center justify-center"
                    title={cert.label || undefined}
                  >
                    <img
                      src={safePreviewUrl(cert.imageUrl)}
                      alt={cert.label || t("admin.footer_cert_alt", "Certificate logo")}
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                ))
              )}
            </div>
          </div>

          {/* List of editable certificates */}
          {form.footerCertificates.length === 0 ? (
            <div className="rounded-lg border border-dashed p-6 text-center space-y-2">
              <Award className="h-7 w-7 mx-auto text-muted-foreground/60" />
              <p className="text-sm font-medium">
                {t("admin.footer_certs_empty", "No footer certificates yet")}
              </p>
              <p className="text-xs text-muted-foreground">
                {t(
                  "admin.footer_certs_empty_desc",
                  "Add trust seals like eNamad, Chamber logos, or ISO certifications to display them in the footer.",
                )}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {form.footerCertificates.map((cert, idx) => {
                const preview = safePreviewUrl(cert.imageUrl);
                return (
                  <div
                    key={cert.id}
                    className="rounded-lg border p-4 space-y-4 bg-card"
                    data-testid={`card-footer-cert-${idx}`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline" className="text-[11px]">
                          #{idx + 1}
                        </Badge>
                        <span className="text-sm font-medium">
                          {cert.label.trim() || t("admin.footer_certs_untitled", "Untitled certificate")}
                        </span>
                        <Badge variant="secondary" className="text-[10px]">
                          {cert.countryCode === "ALL"
                            ? t("admin.footer_certs_country_all", "All countries")
                            : cert.countryCode === "HU"
                              ? t("admin.footer_certs_country_hu", "Hungary (HU)")
                              : t("admin.footer_certs_country_ir", "Iran (IR)")}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <div className="flex items-center gap-2 me-2">
                          <Label htmlFor={`cert-active-${cert.id}`} className="text-xs text-muted-foreground cursor-pointer">
                            {cert.isActive ? t("common.active", "Active") : t("common.hidden", "Hidden")}
                          </Label>
                          <Switch
                            id={`cert-active-${cert.id}`}
                            checked={cert.isActive}
                            onCheckedChange={(checked) => updateCertificate(cert.id, { isActive: checked })}
                            data-testid={`switch-cert-active-${idx}`}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={idx === 0}
                          onClick={() => moveCertificate(idx, -1)}
                          aria-label={t("common.move_up", "Move up")}
                          data-testid={`button-cert-up-${idx}`}
                        >
                          <ArrowUp className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          disabled={idx === form.footerCertificates.length - 1}
                          onClick={() => moveCertificate(idx, 1)}
                          aria-label={t("common.move_down", "Move down")}
                          data-testid={`button-cert-down-${idx}`}
                        >
                          <ArrowDown className="h-4 w-4" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => removeCertificate(cert.id)}
                          aria-label={t("common.remove", "Remove")}
                          data-testid={`button-cert-delete-${idx}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-[120px_1fr] gap-4 items-start">
                      <div className="h-24 w-full lg:w-[120px] rounded-xl border border-dashed bg-white flex items-center justify-center p-2 overflow-hidden">
                        {preview ? (
                          <img
                            src={preview}
                            alt={cert.label || t("admin.footer_cert_alt", "Certificate logo")}
                            className="max-h-full max-w-full object-contain"
                          />
                        ) : (
                          <span className="text-[11px] text-slate-400 text-center px-1">
                            {t("admin.branding_no_logo", "No logo")}
                          </span>
                        )}
                      </div>

                      <div className="space-y-3">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                          <div className="space-y-1">
                            <Label htmlFor={`cert-label-${cert.id}`} className="text-xs">
                              {t("admin.footer_certs_label", "Label / alt text")}
                            </Label>
                            <Input
                              id={`cert-label-${cert.id}`}
                              value={cert.label}
                              onChange={(e) => updateCertificate(cert.id, { label: e.target.value })}
                              placeholder={t("admin.footer_certs_label_placeholder", "e.g. eNamad, ISO 27001")}
                              className="h-8 text-xs"
                              data-testid={`input-cert-label-${idx}`}
                            />
                          </div>

                          <div className="space-y-1">
                            <Label className="text-xs">
                              {t("admin.footer_certs_country", "Show in country")}
                            </Label>
                            <Select
                              value={cert.countryCode}
                              onValueChange={(v) =>
                                updateCertificate(cert.id, { countryCode: v as FooterCertificateCountry })
                              }
                            >
                              <SelectTrigger className="h-8 text-xs" data-testid={`select-cert-country-${idx}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="ALL">
                                  {t("admin.footer_certs_country_all_full", "All countries (HU & IR)")}
                                </SelectItem>
                                <SelectItem value="HU">
                                  {t("admin.footer_certs_country_hu", "Hungary (HU)")}
                                </SelectItem>
                                <SelectItem value="IR">
                                  {t("admin.footer_certs_country_ir", "Iran (IR)")}
                                </SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-1">
                            <Label htmlFor={`cert-link-${cert.id}`} className="text-xs flex items-center gap-1">
                              <ExternalLink className="h-3 w-3" />
                              {t("admin.footer_certs_link", "Verification link (optional)")}
                            </Label>
                            <Input
                              id={`cert-link-${cert.id}`}
                              type="url"
                              value={cert.linkUrl}
                              onChange={(e) => updateCertificate(cert.id, { linkUrl: e.target.value })}
                              placeholder="https://verify.example.com/..."
                              className="h-8 text-xs"
                              data-testid={`input-cert-link-${idx}`}
                            />
                          </div>
                        </div>

                        <AssetUploadControls
                          idPrefix={`footer-cert-${idx}`}
                          value={cert.imageUrl}
                          accept="image/png,image/jpeg,image/webp"
                          maxBytes={1024 * 1024}
                          allowedTypes={["image/png", "image/jpeg", "image/webp"]}
                          label={cert.label || `Certificate #${idx + 1}`}
                          helpText={t(
                            "admin.footer_certs_upload_help",
                            "PNG, JPEG, or WebP. Max 1 MB. Shown on a white badge card in the footer.",
                          )}
                          urlPlaceholder="https://example.com/certificate-badge.png"
                          onChange={(next) => updateCertificate(cert.id, { imageUrl: next })}
                          onError={handleUploadError}
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
