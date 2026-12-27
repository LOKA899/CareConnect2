import { useState, useEffect, useMemo } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  FileText,
  Settings,
  Plus,
  Save,
  Loader2,
  Search,
  Download,
  AlertCircle,
  CheckCircle2,
  Ban,
  Mail,
  Upload,
  X,
} from "lucide-react";
import { formatDate } from "@/lib/datetime";
import { formatInCurrency } from "@/lib/currency";
import { useAuth } from "@/lib/auth";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type InvoiceRecord = {
  id: string;
  invoiceNumber: string;
  invoiceType?: string;
  issuerType?: string;
  sellerName?: string;
  issueDate?: string;
  dueDate?: string;
  serviceDate?: string;
  totalAmount?: string | number;
  currency?: string;
  countryCode?: string;
  status?: string;
  voidReason?: string;
};

type OverdueInvoiceRow = {
  id: string;
  invoice_number: string;
  invoice_type?: string;
  due_date: string;
  amount: string | number;
  currency?: string;
  status: string;
  country_code?: string;
  reminder_count?: number;
  last_reminder_at?: string | null;
  first_name?: string;
  last_name?: string;
  email?: string;
};

function resolveCurrency(inv: { currency?: string; countryCode?: string; country_code?: string }) {
  if (inv.currency && inv.currency.trim()) return inv.currency.trim().toUpperCase();
  const cc = (inv.countryCode || inv.country_code || "").toUpperCase();
  if (cc === "IR") return "IRR";
  if (cc === "HU") return "HUF";
  return "USD";
}

function statusDotClass(status?: string): string {
  switch ((status || "").toLowerCase()) {
    case "paid":
      return "bg-emerald-600 dark:bg-emerald-400";
    case "overdue":
      return "bg-red-600 dark:bg-red-400";
    case "due":
    case "pending":
      return "bg-amber-500 dark:bg-amber-400";
    case "refunded":
      return "bg-sky-600 dark:bg-sky-400";
    case "void":
    case "cancelled":
    case "canceled":
      return "bg-slate-400 dark:bg-slate-500";
    default:
      return "bg-slate-400 dark:bg-slate-500";
  }
}

function statusTextClass(status?: string): string {
  switch ((status || "").toLowerCase()) {
    case "paid":
      return "text-emerald-700 dark:text-emerald-400";
    case "overdue":
      return "text-red-700 dark:text-red-400";
    case "due":
    case "pending":
      return "text-amber-700 dark:text-amber-400";
    case "refunded":
      return "text-sky-700 dark:text-sky-400";
    case "void":
    case "cancelled":
    case "canceled":
      return "text-slate-600 dark:text-slate-400";
    default:
      return "text-slate-600 dark:text-slate-400";
  }
}

function escapeCsvCell(value: unknown): string {
  const s = String(value ?? "");
  const escaped = s.replace(/"/g, '""');
  return /[",\n\r]/.test(escaped) ? `"${escaped}"` : escaped;
}

function InvoiceTemplateEditor() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { toast } = useToast();
  const lng = (i18n.language || "en").split("-")[0];
  const tr = (key: string, fallback: string) =>
    String(t(`admin_extra.invoice.${key}`, { defaultValue: fallback }));

  const isGlobalAdmin =
    !user?.countryCode ||
    user?.role === "super_admin" ||
    user?.role === "global_admin" ||
    user?.role === "admin";

  const [selectedCountry, setSelectedCountry] = useState<string>(
    (user?.countryCode || "HU").toUpperCase(),
  );
  const [form, setForm] = useState<Record<string, string>>({});
  const [isPreviewing, setIsPreviewing] = useState(false);

  const { data: template, isLoading } = useQuery<Record<string, string>>({
    queryKey: ["/api/admin/invoice-template", selectedCountry],
    queryFn: async () => {
      const res = await fetch(
        `/api/admin/invoice-template?countryCode=${encodeURIComponent(selectedCountry)}`,
        { credentials: "include" },
      );
      if (!res.ok) {
        const msg = await res.text().catch(() => "Failed to load template");
        throw new Error(msg);
      }
      return res.json();
    },
  });

  useEffect(() => {
    if (template) {
      setForm({ ...template });
    }
  }, [template]);

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const saveMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/admin/invoice-template", {
        ...form,
        countryCode: selectedCountry,
      });
      return res.json();
    },
    onSuccess: (data) => {
      toast({ title: tr("saved", "Invoice template saved") });
      setForm({ ...data });
      queryClient.setQueryData(
        ["/api/admin/invoice-template", selectedCountry],
        data,
      );
    },
    onError: (e: any) =>
      toast({
        title: tr("save_failed", "Save failed"),
        description: e?.message,
        variant: "destructive",
      }),
  });

  const handlePreviewPdf = async () => {
    setIsPreviewing(true);
    try {
      const res = await apiRequest(
        "POST",
        `/api/admin/invoice-template/preview?lang=${encodeURIComponent(lng)}`,
        { ...form, lang: lng, countryCode: selectedCountry },
      );
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e: any) {
      toast({
        title: tr("preview_failed", "Preview failed"),
        description: e?.message,
        variant: "destructive",
      });
    } finally {
      setIsPreviewing(false);
    }
  };

  const handleLogoFileChange = (file?: File) => {
    if (!file) return;
    if (file.size > 1024 * 1024) {
      toast({
        title: tr("logo_too_large", "Logo too large"),
        description: tr("logo_too_large_desc", "Please choose an image under 1 MB."),
        variant: "destructive",
      });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => set("logoUrl", String(reader.result || ""));
    reader.onerror = () =>
      toast({
        title: tr("read_failed", "Could not read file"),
        variant: "destructive",
      });
    reader.readAsDataURL(file);
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div className="space-y-1">
          <h3 className="text-lg font-semibold tracking-tight text-foreground">
            {tr("title", "Invoice template")}
          </h3>
          <p className="text-sm text-muted-foreground">
            {tr(
              "description",
              "Configure brand identity, contact details, payment notes, and legal terms rendered into every generated PDF.",
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {isGlobalAdmin && (
            <Select value={selectedCountry} onValueChange={setSelectedCountry}>
              <SelectTrigger
                className="w-[140px]"
                data-testid="select-invoice-template-country"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="HU">Hungary (HU)</SelectItem>
                <SelectItem value="IR">Iran (IR)</SelectItem>
              </SelectContent>
            </Select>
          )}
          <Button
            variant="outline"
            onClick={handlePreviewPdf}
            disabled={isPreviewing}
            data-testid="button-invoice-template-preview"
          >
            {isPreviewing ? (
              <Loader2 className="h-4 w-4 animate-spin me-1.5" />
            ) : (
              <FileText className="h-4 w-4 me-1.5" />
            )}
            {tr("preview_pdf", "Preview PDF")}
          </Button>
          <Button
            onClick={() => saveMut.mutate()}
            disabled={saveMut.isPending}
            data-testid="button-invoice-template-save"
          >
            {saveMut.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin me-1.5" />
            ) : (
              <Save className="h-4 w-4 me-1.5" />
            )}
            {tr("save_changes", "Save changes")}
          </Button>
        </div>
      </div>

      <Card className="border-border shadow-none">
        <CardHeader className="pb-4">
          <CardTitle className="text-sm font-semibold text-foreground">
            {tr("section_brand", "Brand & Logo")}
          </CardTitle>
          <CardDescription className="text-xs">
            {tr("section_brand_desc", "Displayed in the top header and accent bar of every invoice.")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <div
              className="h-24 w-24 shrink-0 rounded-md border border-dashed border-border flex items-center justify-center bg-muted/40 overflow-hidden"
              data-testid="preview-tpl-logo"
            >
              {form.logoUrl ? (
                <img
                  src={form.logoUrl}
                  alt={tr("logo", "Logo")}
                  className="max-h-full max-w-full object-contain p-1.5"
                />
              ) : (
                <span className="text-[11px] text-muted-foreground text-center px-2">
                  {tr("no_logo", "No logo")}
                </span>
              )}
            </div>
            <div className="flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <Label
                  htmlFor="tpl-logo-file-input"
                  className="inline-flex h-9 cursor-pointer items-center rounded-md border border-input bg-background px-3 text-xs font-medium hover:bg-muted transition-colors"
                >
                  <Upload className="h-3.5 w-3.5 me-1.5" />
                  {tr("upload_logo", "Upload PNG / JPEG")}
                </Label>
                <input
                  id="tpl-logo-file-input"
                  type="file"
                  accept="image/png,image/jpeg"
                  className="sr-only"
                  data-testid="input-tpl-logo-file"
                  onChange={(e) => {
                    handleLogoFileChange(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                {form.logoUrl && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => set("logoUrl", "")}
                    data-testid="button-tpl-logo-remove"
                  >
                    <X className="h-3.5 w-3.5 me-1" />
                    {tr("remove", "Remove")}
                  </Button>
                )}
              </div>
              <div className="max-w-md space-y-1">
                <Label htmlFor="tpl-logoUrl" className="text-xs text-muted-foreground">
                  {tr("paste_url", "Or paste an HTTPS image URL")}
                </Label>
                <Input
                  id="tpl-logoUrl"
                  type="url"
                  value={form.logoUrl?.startsWith("data:") ? "" : (form.logoUrl ?? "")}
                  onChange={(e) => set("logoUrl", e.target.value)}
                  placeholder="https://example.com/logo.png"
                  data-testid="input-tpl-logo-url"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-border">
            <div className="space-y-1.5">
              <Label htmlFor="tpl-brandColorHex">{tr("brand_color", "Primary brand color")}</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  id="tpl-brandColorHex"
                  value={/^#[0-9a-fA-F]{6}$/.test(form.brandColorHex || "") ? form.brandColorHex : "#0F766E"}
                  onChange={(e) => set("brandColorHex", e.target.value)}
                  className="h-9 w-11 shrink-0 rounded border border-input bg-transparent cursor-pointer p-0.5"
                  data-testid="color-tpl-brandColorHex"
                />
                <Input
                  value={form.brandColorHex ?? ""}
                  onChange={(e) => set("brandColorHex", e.target.value)}
                  placeholder="#0F766E"
                  className="font-mono text-sm"
                  data-testid="input-tpl-brandColorHex"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-accentColorHex">{tr("accent_color", "Secondary accent color")}</Label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  id="tpl-accentColorHex"
                  value={/^#[0-9a-fA-F]{6}$/.test(form.accentColorHex || "") ? form.accentColorHex : "#1E293B"}
                  onChange={(e) => set("accentColorHex", e.target.value)}
                  className="h-9 w-11 shrink-0 rounded border border-input bg-transparent cursor-pointer p-0.5"
                  data-testid="color-tpl-accentColorHex"
                />
                <Input
                  value={form.accentColorHex ?? ""}
                  onChange={(e) => set("accentColorHex", e.target.value)}
                  placeholder="#1E293B"
                  className="font-mono text-sm"
                  data-testid="input-tpl-accentColorHex"
                />
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="border-border shadow-none">
          <CardHeader className="pb-4">
            <CardTitle className="text-sm font-semibold text-foreground">
              {tr("section_identity", "Business Identity")}
            </CardTitle>
            <CardDescription className="text-xs">
              {tr("section_identity_desc", "Legal issuer name and tax registration shown on platform invoices.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="tpl-companyName">{tr("company_name", "Company name")}</Label>
              <Input
                id="tpl-companyName"
                value={form.companyName ?? ""}
                onChange={(e) => set("companyName", e.target.value)}
                placeholder="Golden Life Health"
                data-testid="input-tpl-companyName"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-tagline">{tr("tagline", "Tagline / subtitle")}</Label>
              <Input
                id="tpl-tagline"
                value={form.tagline ?? ""}
                onChange={(e) => set("tagline", e.target.value)}
                placeholder="Quality healthcare delivered."
                data-testid="input-tpl-tagline"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-taxId">{tr("tax_id", "Tax ID / VAT number")}</Label>
              <Input
                id="tpl-taxId"
                value={form.taxId ?? ""}
                onChange={(e) => set("taxId", e.target.value)}
                placeholder={selectedCountry === "IR" ? "IR-1234567890" : "HU12345678"}
                className="font-mono text-sm"
                data-testid="input-tpl-taxId"
              />
            </div>
          </CardContent>
        </Card>

        <Card className="border-border shadow-none">
          <CardHeader className="pb-4">
            <CardTitle className="text-sm font-semibold text-foreground">
              {tr("section_contact", "Address & Contact")}
            </CardTitle>
            <CardDescription className="text-xs">
              {tr("section_contact_desc", "Billing address and support details printed in the header and footer.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="tpl-addressLine1">{tr("address_line_1", "Address line 1")}</Label>
              <Input
                id="tpl-addressLine1"
                value={form.addressLine1 ?? ""}
                onChange={(e) => set("addressLine1", e.target.value)}
                placeholder="123 Main St"
                data-testid="input-tpl-addressLine1"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="tpl-addressLine2">{tr("address_line_2", "Address line 2")}</Label>
              <Input
                id="tpl-addressLine2"
                value={form.addressLine2 ?? ""}
                onChange={(e) => set("addressLine2", e.target.value)}
                placeholder="Suite 200"
                data-testid="input-tpl-addressLine2"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-city">{tr("city", "City")}</Label>
              <Input
                id="tpl-city"
                value={form.city ?? ""}
                onChange={(e) => set("city", e.target.value)}
                placeholder={selectedCountry === "IR" ? "Tehran" : "Budapest"}
                data-testid="input-tpl-city"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-country">{tr("country", "Country")}</Label>
              <Input
                id="tpl-country"
                value={form.country ?? ""}
                onChange={(e) => set("country", e.target.value)}
                placeholder={selectedCountry === "IR" ? "Iran" : "Hungary"}
                data-testid="input-tpl-country"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-email">{tr("billing_email", "Billing email")}</Label>
              <Input
                id="tpl-email"
                value={form.email ?? ""}
                onChange={(e) => set("email", e.target.value)}
                placeholder="billing@goldenlife.health"
                data-testid="input-tpl-email"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tpl-phone">{tr("phone", "Phone")}</Label>
              <Input
                id="tpl-phone"
                value={form.phone ?? ""}
                onChange={(e) => set("phone", e.target.value)}
                placeholder="+36 1 234 5678"
                data-testid="input-tpl-phone"
              />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="tpl-website">{tr("website", "Website")}</Label>
              <Input
                id="tpl-website"
                value={form.website ?? ""}
                onChange={(e) => set("website", e.target.value)}
                placeholder="goldenlife.health"
                data-testid="input-tpl-website"
              />
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="border-border shadow-none">
        <CardHeader className="pb-4">
          <CardTitle className="text-sm font-semibold text-foreground">
            {tr("section_legal", "Payment Notes & Legal Copy")}
          </CardTitle>
          <CardDescription className="text-xs">
            {tr("section_legal_desc", "Displayed in the bottom summary section and page footer of the invoice PDF.")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="tpl-paymentInstructions">
              {tr("payment_instructions", "Payment instructions")}
            </Label>
            <Textarea
              id="tpl-paymentInstructions"
              value={form.paymentInstructions ?? ""}
              onChange={(e) => set("paymentInstructions", e.target.value)}
              rows={2}
              placeholder="Pay securely via the My Invoices section in your account."
              data-testid="input-tpl-paymentInstructions"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-termsText">{tr("terms_text", "Terms & conditions")}</Label>
            <Textarea
              id="tpl-termsText"
              value={form.termsText ?? ""}
              onChange={(e) => set("termsText", e.target.value)}
              rows={2}
              placeholder="Payment is due within 7 days of invoice issue date."
              data-testid="input-tpl-termsText"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tpl-footerText">{tr("footer_text", "Footer text")}</Label>
            <Textarea
              id="tpl-footerText"
              value={form.footerText ?? ""}
              onChange={(e) => set("footerText", e.target.value)}
              rows={2}
              placeholder="Thank you for choosing Golden Life Health."
              data-testid="input-tpl-footerText"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function OverdueInvoicesTab() {
  const { t, i18n } = useTranslation();
  const { toast } = useToast();
  const lng = (i18n.language || "en").split("-")[0];
  const [remindingId, setRemindingId] = useState<string | null>(null);

  const {
    data: overdueRows = [],
    isLoading,
    refetch,
  } = useQuery<OverdueInvoiceRow[]>({
    queryKey: ["/api/admin/overdue-invoices"],
  });

  const sendReminderMut = useMutation({
    mutationFn: async (invoiceId: string) => {
      setRemindingId(invoiceId);
      const res = await apiRequest("POST", `/api/admin/invoices/${invoiceId}/send-reminder`, {});
      return res.json();
    },
    onSuccess: () => {
      toast({ title: t("admin_extra.invoice.reminder_sent", { defaultValue: "Reminder sent" }) });
      refetch();
    },
    onError: (e: any) =>
      toast({
        title: t("admin_extra.invoice.reminder_failed", { defaultValue: "Could not send reminder" }),
        description: e?.message,
        variant: "destructive",
      }),
    onSettled: () => setRemindingId(null),
  });

  const daysPastDue = (dueDate?: string) => {
    if (!dueDate) return 0;
    const ms = Date.now() - new Date(dueDate).getTime();
    return Math.max(0, Math.floor(ms / 86_400_000));
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold tracking-tight text-foreground">
            {t("admin_extra.invoice.overdue_title", { defaultValue: "Overdue Invoices" })}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t("admin_extra.invoice.overdue_desc", {
              defaultValue: "Unpaid patient and platform-fee invoices past their due date.",
            })}
          </p>
        </div>
        <div className="text-sm text-muted-foreground tabular-nums">
          {overdueRows.length} {t("admin_extra.invoice.overdue_count", { defaultValue: "overdue" })}
        </div>
      </div>

      <Card className="border-border shadow-none overflow-hidden">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[740px]">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <th className="h-10 px-4 text-start font-medium">
                    {t("admin_dashboard.invoice_number")}
                  </th>
                  <th className="h-10 px-4 text-start font-medium">
                    {t("admin_extra.invoice.col_patient", { defaultValue: "Patient" })}
                  </th>
                  <th className="h-10 px-4 text-start font-medium">
                    {t("admin_extra.invoice.col_due_date", { defaultValue: "Due Date" })}
                  </th>
                  <th className="h-10 px-4 text-end font-medium">
                    {t("admin_extra.invoice.col_days_overdue", { defaultValue: "Days Late" })}
                  </th>
                  <th className="h-10 px-4 text-end font-medium">
                    {t("admin_dashboard.amount")}
                  </th>
                  <th className="h-10 px-4 text-end font-medium">
                    {t("admin_extra.invoice.col_reminders", { defaultValue: "Reminders" })}
                  </th>
                  <th className="h-10 px-4 text-end font-medium">
                    {t("admin_dashboard.actions")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {overdueRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 text-center text-muted-foreground">
                      {t("admin_extra.invoice.no_overdue", {
                        defaultValue: "No overdue invoices right now.",
                      })}
                    </td>
                  </tr>
                ) : (
                  overdueRows.map((row) => {
                    const patientName = [row.first_name, row.last_name]
                      .filter(Boolean)
                      .join(" ")
                      .trim();
                    const days = daysPastDue(row.due_date);
                    return (
                      <tr
                        key={row.id}
                        className="hover:bg-muted/20 transition-colors"
                        data-testid={`row-overdue-invoice-${row.id}`}
                      >
                        <td className="px-4 py-3 font-medium font-mono text-xs tabular-nums text-foreground">
                          {row.invoice_number}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-foreground">
                            {patientName || "—"}
                          </div>
                          {row.email && (
                            <div className="text-xs text-muted-foreground">{row.email}</div>
                          )}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                          {row.due_date ? formatDate(row.due_date) : "—"}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap font-medium text-red-700 dark:text-red-400 tabular-nums">
                          {days}d
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap font-medium text-foreground tabular-nums">
                          {formatInCurrency(Number(row.amount || 0), resolveCurrency(row))}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap text-muted-foreground tabular-nums">
                          {Number(row.reminder_count || 0)}
                        </td>
                        <td className="px-4 py-3 text-end whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={remindingId === row.id}
                              onClick={() => sendReminderMut.mutate(row.id)}
                              data-testid={`button-send-reminder-${row.id}`}
                            >
                              {remindingId === row.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin me-1.5" />
                              ) : (
                                <Mail className="h-3.5 w-3.5 me-1.5" />
                              )}
                              {t("admin_extra.invoice.send_reminder", {
                                defaultValue: "Remind",
                              })}
                            </Button>
                            <Button variant="ghost" size="sm" asChild>
                              <a
                                href={`/api/invoices/${row.id}/download?lang=${encodeURIComponent(lng)}`}
                                target="_blank"
                                rel="noreferrer"
                              >
                                <FileText className="h-3.5 w-3.5 me-1" />
                                {t("admin_extra.invoice.pdf", { defaultValue: "PDF" })}
                              </a>
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function InvoiceManagement() {
  const { t, i18n } = useTranslation();
  const lng = (i18n.language || "en").split("-")[0];
  const { toast } = useToast();

  const {
    data: invoices = [],
    isLoading,
    refetch,
  } = useQuery<InvoiceRecord[]>({
    queryKey: ["/api/admin/invoices"],
  });

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [voidTarget, setVoidTarget] = useState<InvoiceRecord | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  const generatePendingMutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest(
        "POST",
        "/api/admin/invoices/generate-pending",
        {},
      );
      return response.json() as Promise<{
        ok: boolean;
        total: number;
        generated: number;
        skipped: number;
        failed: number;
      }>;
    },
    onSuccess: (res) => {
      toast({
        title: t("admin_dashboard.pending_invoices_generated"),
        description: `Generated: ${res.generated} · Skipped: ${res.skipped} · Failed: ${res.failed}`,
      });
      refetch();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/overdue-invoices"] });
    },
    onError: (e: any) =>
      toast({
        title: t("admin_extra.invoice.generate_failed", {
          defaultValue: "Failed to generate pending invoices",
        }),
        description: e?.message,
        variant: "destructive",
      }),
  });

  const updateStatusMutation = useMutation({
    mutationFn: async (vars: { id: string; status: string; reason?: string }) => {
      setUpdatingId(vars.id);
      const res = await apiRequest(
        "PATCH",
        `/api/admin/invoices/${vars.id}/status`,
        { status: vars.status, reason: vars.reason },
      );
      return res.json();
    },
    onSuccess: (_data, vars) => {
      toast({
        title: t("admin_extra.invoice.status_updated", {
          defaultValue: `Invoice marked as ${vars.status}`,
        }),
      });
      setVoidTarget(null);
      setVoidReason("");
      refetch();
      queryClient.invalidateQueries({ queryKey: ["/api/admin/overdue-invoices"] });
    },
    onError: (e: any) =>
      toast({
        title: t("admin_extra.invoice.status_update_failed", {
          defaultValue: "Status update failed",
        }),
        description: e?.message,
        variant: "destructive",
      }),
    onSettled: () => setUpdatingId(null),
  });

  const typeLabel = (kind?: string) => {
    const k = kind || "service_invoice";
    if (k === "platform_fee_invoice") {
      return t("split_invoice.type_platform_fee", "Platform Fee");
    }
    if (k === "commission_invoice") {
      return t("split_invoice.type_commission", "Commission");
    }
    return t("split_invoice.type_service", "Service");
  };

  const kpis = useMemo(() => {
    let paid = 0;
    let dueOrOverdue = 0;
    let voidOrRefunded = 0;
    for (const inv of invoices) {
      const s = (inv.status || "").toLowerCase();
      if (s === "paid") paid++;
      else if (s === "due" || s === "overdue" || s === "pending") dueOrOverdue++;
      else if (s === "void" || s === "cancelled" || s === "canceled" || s === "refunded") {
        voidOrRefunded++;
      }
    }
    return { total: invoices.length, paid, dueOrOverdue, voidOrRefunded };
  }, [invoices]);

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (typeFilter !== "all" && (inv.invoiceType || "service_invoice") !== typeFilter) {
        return false;
      }
      if (statusFilter !== "all" && (inv.status || "").toLowerCase() !== statusFilter) {
        return false;
      }
      if (q) {
        const hay = `${inv.invoiceNumber || ""} ${inv.sellerName || ""} ${inv.status || ""} ${inv.invoiceType || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [invoices, typeFilter, statusFilter, search]);

  const handleExportCsv = () => {
    const headers = [
      "Invoice Number",
      "Type",
      "Issuer",
      "Issue Date",
      "Due Date",
      "Service Date",
      "Amount",
      "Currency",
      "Country",
      "Status",
    ];
    const rows = filteredInvoices.map((inv) => [
      inv.invoiceNumber,
      inv.invoiceType || "service_invoice",
      inv.sellerName || (inv.issuerType === "platform" ? "GoldenLife" : "Provider"),
      inv.issueDate ? formatDate(inv.issueDate) : "",
      inv.dueDate ? formatDate(inv.dueDate) : "",
      inv.serviceDate || "",
      inv.totalAmount ?? 0,
      resolveCurrency(inv),
      inv.countryCode || "",
      inv.status || "",
    ]);
    const csv = [headers, ...rows].map((r) => r.map(escapeCsvCell).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `invoices-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <div className="flex justify-center py-16">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <Tabs defaultValue="list" className="space-y-6">
      <TabsList className="tabs-colorful">
        <TabsTrigger value="list" data-testid="tab-invoice-list">
          <FileText className="h-4 w-4 me-1.5" />
          {t("admin_extra.invoice.invoices", "Invoices")}
        </TabsTrigger>
        <TabsTrigger value="overdue" data-testid="tab-invoice-overdue">
          <AlertCircle className="h-4 w-4 me-1.5" />
          {t("admin_extra.invoice.overdue", "Overdue")}
        </TabsTrigger>
        <TabsTrigger value="template" data-testid="tab-invoice-template">
          <Settings className="h-4 w-4 me-1.5" />
          {t("admin_extra.invoice.template", "Template")}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="overdue">
        <OverdueInvoicesTab />
      </TabsContent>

      <TabsContent value="template">
        <InvoiceTemplateEditor />
      </TabsContent>

      <TabsContent value="list" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-lg font-semibold tracking-tight text-foreground">
              {t("admin_dashboard.invoice_management")}
            </h3>
            <p className="text-sm text-muted-foreground">
              {t("admin_dashboard.invoice_management_desc")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={handleExportCsv}
              disabled={filteredInvoices.length === 0}
              data-testid="button-export-invoices-csv"
            >
              <Download className="h-4 w-4 me-1.5" />
              {t("admin_extra.invoice.export_csv", { defaultValue: "Export CSV" })}
            </Button>
            <Button
              onClick={() => generatePendingMutation.mutate()}
              disabled={generatePendingMutation.isPending}
              data-testid="button-generate-pending-invoices"
            >
              {generatePendingMutation.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin me-1.5" />
              ) : (
                <Plus className="h-4 w-4 me-1.5" />
              )}
              {t("admin_dashboard.generate_pending")}
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: t("admin_extra.invoice.kpi_total", { defaultValue: "Total Invoices" }), value: kpis.total, tone: "text-foreground" },
            { label: t("admin_extra.invoice.kpi_paid", { defaultValue: "Paid" }), value: kpis.paid, tone: "text-emerald-700 dark:text-emerald-400" },
            { label: t("admin_extra.invoice.kpi_due", { defaultValue: "Due / Overdue" }), value: kpis.dueOrOverdue, tone: "text-amber-700 dark:text-amber-400" },
            { label: t("admin_extra.invoice.kpi_void", { defaultValue: "Void / Refunded" }), value: kpis.voidOrRefunded, tone: "text-slate-600 dark:text-slate-400" },
          ].map((stat) => (
            <div
              key={stat.label}
              className="rounded-md border border-border bg-card px-4 py-3"
            >
              <div className="text-xs text-muted-foreground">{stat.label}</div>
              <div className={`mt-1 text-2xl font-semibold tabular-nums ${stat.tone}`}>
                {stat.value}
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="h-4 w-4 absolute start-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("admin_extra.invoice.search_ph", {
                defaultValue: "Search invoice #, issuer, or status…",
              })}
              className="ps-9"
              data-testid="input-search-invoices"
            />
          </div>
          <Select value={typeFilter} onValueChange={setTypeFilter}>
            <SelectTrigger className="w-[165px]" data-testid="select-filter-invoice-type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("split_invoice.filter_all", "All types")}</SelectItem>
              <SelectItem value="service_invoice">{t("split_invoice.type_service", "Service")}</SelectItem>
              <SelectItem value="platform_fee_invoice">{t("split_invoice.type_platform_fee", "Platform Fee")}</SelectItem>
              <SelectItem value="commission_invoice">{t("split_invoice.type_commission", "Commission")}</SelectItem>
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="w-[150px]" data-testid="select-filter-invoice-status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("admin_extra.invoice.all_statuses", { defaultValue: "All statuses" })}</SelectItem>
              <SelectItem value="paid">{String(t("admin_extra.invoice.status_paid", { defaultValue: "Paid" }))}</SelectItem>
              <SelectItem value="due">{String(t("admin_extra.invoice.status_due", { defaultValue: "Due" }))}</SelectItem>
              <SelectItem value="overdue">{String(t("admin_extra.invoice.status_overdue", { defaultValue: "Overdue" }))}</SelectItem>
              <SelectItem value="refunded">{String(t("admin_extra.invoice.status_refunded", { defaultValue: "Refunded" }))}</SelectItem>
              <SelectItem value="cancelled">{String(t("admin_extra.invoice.status_cancelled", { defaultValue: "Cancelled" }))}</SelectItem>
              <SelectItem value="void">{String(t("admin_extra.invoice.status_void", { defaultValue: "Void" }))}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <Card className="border-border shadow-none overflow-hidden">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-sm min-w-[780px]">
                <thead>
                  <tr className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="h-10 px-4 text-start font-medium">
                      {t("admin_dashboard.invoice_number")}
                    </th>
                    <th className="h-10 px-4 text-start font-medium">
                      {t("split_invoice.col_type", "Type")}
                    </th>
                    <th className="h-10 px-4 text-start font-medium">
                      {t("split_invoice.col_issuer", "Issuer")}
                    </th>
                    <th className="h-10 px-4 text-start font-medium">
                      {t("admin_dashboard.date")}
                    </th>
                    <th className="h-10 px-4 text-end font-medium">
                      {t("admin_dashboard.amount")}
                    </th>
                    <th className="h-10 px-4 text-start font-medium">
                      {t("admin_dashboard.status")}
                    </th>
                    <th className="h-10 px-4 text-end font-medium">
                      {t("admin_dashboard.actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredInvoices.length === 0 ? (
                    <tr>
                      <td
                        colSpan={7}
                        className="py-12 text-center text-muted-foreground"
                      >
                        {t("admin_dashboard.no_invoices")}
                      </td>
                    </tr>
                  ) : (
                    filteredInvoices.map((invoice) => {
                      const s = (invoice.status || "").toLowerCase();
                      const canMarkPaid = s !== "paid" && s !== "void" && s !== "refunded";
                      const canVoid = s !== "void" && s !== "cancelled" && s !== "canceled";
                      const busy = updatingId === invoice.id;
                      return (
                        <tr
                          key={invoice.id}
                          className="hover:bg-muted/20 transition-colors"
                          data-testid={`row-invoice-${invoice.id}`}
                        >
                          <td className="px-4 py-3 font-medium font-mono text-xs tabular-nums text-foreground">
                            {invoice.invoiceNumber}
                          </td>
                          <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                            {typeLabel(invoice.invoiceType)}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground max-w-[200px] truncate">
                            {invoice.sellerName ||
                              (invoice.issuerType === "platform"
                                ? "GoldenLife"
                                : t("split_invoice.provider", "Provider"))}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
                            {invoice.issueDate ? formatDate(invoice.issueDate) : "—"}
                          </td>
                          <td className="px-4 py-3 text-end whitespace-nowrap font-medium text-foreground tabular-nums">
                            {formatInCurrency(
                              Number(invoice.totalAmount || 0),
                              resolveCurrency(invoice),
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium capitalize ${statusTextClass(invoice.status)}`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${statusDotClass(invoice.status)}`}
                              />
                              {String(
                                t(`admin_extra.invoice.status_${invoice.status}`, {
                                  defaultValue: invoice.status || "—",
                                }),
                              )}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-end whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canMarkPaid && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() =>
                                    updateStatusMutation.mutate({
                                      id: invoice.id,
                                      status: "paid",
                                    })
                                  }
                                  title={t("admin_extra.invoice.mark_paid", {
                                    defaultValue: "Mark paid",
                                  })}
                                  data-testid={`button-mark-paid-${invoice.id}`}
                                >
                                  {busy ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                                  )}
                                </Button>
                              )}
                              {canVoid && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  disabled={busy}
                                  onClick={() => {
                                    setVoidTarget(invoice);
                                    setVoidReason("");
                                  }}
                                  title={t("admin_extra.invoice.void", {
                                    defaultValue: "Void invoice",
                                  })}
                                  data-testid={`button-void-invoice-${invoice.id}`}
                                >
                                  <Ban className="h-3.5 w-3.5 text-muted-foreground hover:text-destructive" />
                                </Button>
                              )}
                              <Button variant="ghost" size="sm" asChild>
                                <a
                                  href={`/api/invoices/${invoice.id}/download?lang=${encodeURIComponent(lng)}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  data-testid={`link-pdf-invoice-${invoice.id}`}
                                >
                                  <FileText className="h-3.5 w-3.5 me-1" />
                                  {t("admin_extra.invoice.pdf", "PDF")}
                                </a>
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </TabsContent>

      <Dialog open={Boolean(voidTarget)} onOpenChange={(open) => !open && setVoidTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("admin_extra.invoice.void_title", { defaultValue: "Void invoice" })}
            </DialogTitle>
            <DialogDescription>
              {voidTarget
                ? `Mark ${voidTarget.invoiceNumber} as void. This action is recorded in the audit log.`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5 py-2">
            <Label htmlFor="void-reason-input">
              {t("admin_extra.invoice.void_reason", { defaultValue: "Reason (optional)" })}
            </Label>
            <Textarea
              id="void-reason-input"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="e.g., Duplicate invoice or booking cancelled"
              rows={2}
              data-testid="input-void-reason"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setVoidTarget(null)}>
              {t("common.cancel", { defaultValue: "Cancel" })}
            </Button>
            <Button
              variant="destructive"
              disabled={!voidTarget || updateStatusMutation.isPending}
              onClick={() => {
                if (!voidTarget) return;
                updateStatusMutation.mutate({
                  id: voidTarget.id,
                  status: "void",
                  reason: voidReason.trim() || undefined,
                });
              }}
              data-testid="button-confirm-void-invoice"
            >
              {updateStatusMutation.isPending && (
                <Loader2 className="h-4 w-4 animate-spin me-1.5" />
              )}
              {t("admin_extra.invoice.confirm_void", { defaultValue: "Confirm void" })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Tabs>
  );
}
