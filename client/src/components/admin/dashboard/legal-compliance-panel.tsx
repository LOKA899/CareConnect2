import { formatDate, formatDateTime } from "@/lib/datetime";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { apiRequest } from "@/lib/queryClient";
import {
  Card, CardContent,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import {
  FileText, Plus, Eye, Edit, Archive, CheckCircle, Clock,
  Users, Search, RefreshCw, BookOpen, History, AlertTriangle,
  Copy, ExternalLink, Globe, RotateCcw, ShieldCheck, Link2,
} from "lucide-react";
import {
  localizeLegalDocTitle,
  PUBLIC_ROUTE_PRESETS,
  resolveDefaultPublicRoute,
  resolveDocumentPublicPath,
  type ComplianceCountryCode,
} from "@shared/legal-compliance";
import { ComplianceCountrySettingsPanel } from "./compliance-country-settings-panel";

// ── Types ──────────────────────────────────────────────────────────────────────
interface LegalDoc {
  id: string;
  slug: string;
  title: string;
  description?: string | null;
  doc_type: string;
  target_roles: string[];
  country_code?: string | null;
  public_route?: string | null;
  resolved_public_path?: string | null;
  is_required: boolean;
  requires_reacceptance: boolean;
  status: string;
  current_version_id?: string | null;
  current_version?: string | null;
  version_status?: string | null;
  effective_date?: string | null;
  published_at?: string | null;
  created_by_name?: string | null;
  acceptance_count?: number;
  version_count?: number;
  created_at: string;
  translated_langs?: string[];
}

interface LegalVersion {
  id: string;
  document_id: string;
  version: string;
  content: string;
  changelog?: string | null;
  status: string;
  effective_date?: string | null;
  expires_at?: string | null;
  published_at?: string | null;
  published_by_name?: string | null;
  acceptance_count?: number;
  created_at: string;
}

interface LegalAcceptance {
  id: string;
  user_id: string;
  document_id: string;
  version_id: string;
  role_snapshot: string;
  ip_address?: string | null;
  source: string;
  email: string;
  first_name: string;
  last_name: string;
  user_country_code?: string | null;
  document_title?: string;
  document_slug?: string;
  document_country_code?: string | null;
  version_number: string;
  accepted_at: string;
}

type CountryFilter = "all" | "global" | "HU" | "IR";

// ── Constants ──────────────────────────────────────────────────────────────────
const DOC_TYPES = [
  { value: "platform_terms",          label: "Platform Terms" },
  { value: "privacy_policy",          label: "Privacy Policy" },
  { value: "patient_agreement",       label: "Member Agreement" },
  { value: "provider_agreement",      label: "Provider Agreement" },
  { value: "medical_disclaimer",      label: "Medical Disclaimer" },
  { value: "payment_authorization",   label: "Payment Authorization" },
  { value: "refund_policy",           label: "Refund Policy" },
  { value: "cancellation_policy",     label: "Cancellation Policy" },
  { value: "telehealth_consent",      label: "Telehealth Consent" },
  { value: "home_visit_consent",      label: "Home Visit Consent" },
  { value: "caregiver_consent",       label: "Caregiver Consent" },
  { value: "prescription_consent",    label: "Prescription Consent" },
  { value: "minor_consent",           label: "Minor Consent" },
  { value: "guardian_consent",        label: "Guardian Consent" },
  { value: "communication_consent",   label: "Communication Consent" },
  { value: "cookie_consent",          label: "Cookie Consent" },
  { value: "data_processing_consent", label: "Data Processing Consent" },
  { value: "clinical_data_consent",   label: "Clinical Data Consent" },
  { value: "membership_terms",        label: "Membership Terms" },
  { value: "package_terms",           label: "Package Terms" },
  { value: "gift_card_terms",         label: "Gift Card Terms" },
  { value: "provider_code_of_conduct",label: "Provider Code of Conduct" },
  { value: "patient_code_of_conduct", label: "Member Code of Conduct" },
];

const TARGET_ROLES = ["patient", "provider", "admin"];

const STATUS_COLORS: Record<string, string> = {
  draft: "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300",
  published: "bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300",
  archived: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400",
};

// ── Schemas ────────────────────────────────────────────────────────────────────
const newDocSchema = z.object({
  slug: z.string().min(2).regex(/^[a-z0-9_]+$/, "Lowercase letters, digits, underscores only"),
  title: z.string().min(1, "Title required"),
  description: z.string().optional(),
  docType: z.string().min(1, "Document type required"),
  targetRoles: z.array(z.string()).default([]),
  countryScope: z.enum(["global", "HU", "IR"]).default("global"),
  publicRoute: z.string().optional(),
  isRequired: z.boolean().default(true),
  requiresReacceptance: z.boolean().default(false),
});

const newVersionSchema = z.object({
  version: z.string().min(1, "Version required (e.g. 1.0.0)"),
  content: z.string().default(""),
  changelog: z.string().optional(),
  effectiveDate: z.string().optional(),
});

type NewDocForm = z.infer<typeof newDocSchema>;
type NewVersionForm = z.infer<typeof newVersionSchema>;

function configText(t: any, key: string, fallback: string, options?: Record<string, unknown>) {
  return String(t(`admin.config.${key}`, { defaultValue: fallback, ...options }));
}

// ── Helpers ────────────────────────────────────────────────────────────────────
function documentLabel(
  t: any,
  value: { docType?: string | null; slug?: string | null; title?: string | null },
): string {
  const activeLang = (t?.i18n?.language || "en") as string;
  const localized = localizeLegalDocTitle(value, activeLang);
  if (localized && localized !== value.slug) return localized;

  const type = value.docType ?? value.slug ?? "";
  const knownType = DOC_TYPES.find((item) => item.value === type);
  if (knownType) {
    return configText(t, `doc_type_${knownType.value}`, knownType.label);
  }

  const slug = value.slug?.trim();
  if (!slug) return "—";
  return slug
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function fmt(dt?: string | null) {
  if (!dt) return "—";
  return formatDate(dt, { day: "2-digit", month: "short", year: "numeric" });
}

function toDateInputValue(dt?: string | null): string {
  if (!dt) return "";
  const d = new Date(dt);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

function StatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[status] ?? STATUS_COLORS.draft}`}>
      {configText(t, status, status)}
    </span>
  );
}

function CountryBadge({ code }: { code?: string | null }) {
  const upper = (code || "").trim().toUpperCase();
  if (upper === "HU") {
    return (
      <Badge variant="outline" className="text-[11px] border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
        HU · Hungary
      </Badge>
    );
  }
  if (upper === "IR") {
    return (
      <Badge variant="outline" className="text-[11px] border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300">
        IR · Iran
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="text-[11px]">
      Global
    </Badge>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TAB 1 — Document Registry
// ─────────────────────────────────────────────────────────────────────────────
function DocumentRegistry({
  countryFilter,
  onCountryFilterChange,
  onOpenComplianceCountry,
}: {
  countryFilter: CountryFilter;
  onCountryFilterChange: (c: CountryFilter) => void;
  onOpenComplianceCountry: (cc: ComplianceCountryCode) => void;
}) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [showCreate, setShowCreate] = useState(false);
  const [editingDoc, setEditingDoc] = useState<LegalDoc | null>(null);
  const [selectedDoc, setSelectedDoc] = useState<LegalDoc | null>(null);
  const [cloningDoc, setCloningDoc] = useState<LegalDoc | null>(null);

  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (statusFilter !== "all") params.set("status", statusFilter);
  if (countryFilter !== "all") params.set("countryCode", countryFilter);

  const { data: docs = [], isLoading } = useQuery<LegalDoc[]>({
    queryKey: ["/api/admin/legal/documents", statusFilter, search, countryFilter],
    queryFn: () => apiRequest("GET", `/api/admin/legal/documents?${params}`).then((r) => r.json()),
  });

  const form = useForm<NewDocForm>({
    resolver: zodResolver(newDocSchema),
    defaultValues: {
      slug: "",
      title: "",
      description: "",
      docType: "platform_terms",
      targetRoles: [],
      countryScope: countryFilter === "HU" || countryFilter === "IR" ? countryFilter : "global",
      publicRoute: "/terms",
      isRequired: true,
      requiresReacceptance: false,
    },
  });

  const createMut = useMutation({
    mutationFn: (data: NewDocForm) =>
      apiRequest("POST", "/api/admin/legal/documents", {
        slug: data.slug,
        title: data.title,
        description: data.description,
        docType: data.docType,
        targetRoles: data.targetRoles,
        countryCode: data.countryScope === "global" ? null : data.countryScope,
        publicRoute: data.publicRoute?.trim() || resolveDefaultPublicRoute(data.docType, data.slug),
        isRequired: data.isRequired,
        requiresReacceptance: data.requiresReacceptance,
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: configText(t, "document_created", "Document created") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
      setShowCreate(false);
      form.reset({
        slug: "",
        title: "",
        description: "",
        docType: "platform_terms",
        targetRoles: [],
        countryScope: countryFilter === "HU" || countryFilter === "IR" ? countryFilter : "global",
        publicRoute: "/terms",
        isRequired: true,
        requiresReacceptance: false,
      });
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const archiveMut = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/admin/legal/documents/${id}`).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: configText(t, "document_archived", "Document archived") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const restoreMut = useMutation({
    mutationFn: (doc: LegalDoc) =>
      apiRequest("PATCH", `/api/admin/legal/documents/${doc.id}`, {
        status: doc.current_version_id ? "published" : "draft",
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: t("legal_admin.doc_restored", "Document restored") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const watchedRoles = form.watch("targetRoles");
  const watchedDocType = form.watch("docType");
  const watchedSlug = form.watch("slug");

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={configText(t, "search", "Search title, slug, or page path…")}
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="input-doc-search"
          />
        </div>
        <Select value={countryFilter} onValueChange={(v) => onCountryFilterChange(v as CountryFilter)}>
          <SelectTrigger className="w-40" data-testid="select-country-filter">
            <Globe className="h-3.5 w-3.5 mr-1.5 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("legal_admin.all_countries", "All countries")}</SelectItem>
            <SelectItem value="global">{t("legal_admin.global_all", "Global (All)")}</SelectItem>
            <SelectItem value="HU">{t("legal_admin.country_hu", "Hungary (HU)")}</SelectItem>
            <SelectItem value="IR">{t("legal_admin.country_ir", "Iran (IR)")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-36" data-testid="select-status-filter">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{configText(t, "all_statuses", "All statuses")}</SelectItem>
            <SelectItem value="draft">{configText(t, "draft", "Draft")}</SelectItem>
            <SelectItem value="published">{configText(t, "published", "Published")}</SelectItem>
            <SelectItem value="archived">{configText(t, "archived", "Archived")}</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={() => setShowCreate(true)} data-testid="button-create-doc">
          <Plus className="h-4 w-4 mr-2" /> {configText(t, "new_document", "New document")}
        </Button>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin mr-2" /> {configText(t, "loading", "Loading…")}
        </div>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{configText(t, "title", "Document")}</TableHead>
                <TableHead>{t("legal_admin.col_country", "Country")}</TableHead>
                <TableHead>{t("legal_admin.col_mapped_page", "Mapped Live Page")}</TableHead>
                <TableHead>{configText(t, "roles", "Roles")}</TableHead>
                <TableHead>{configText(t, "version", "Version")}</TableHead>
                <TableHead>{configText(t, "status", "Status & Langs")}</TableHead>
                <TableHead>{configText(t, "acceptances", "Accepted")}</TableHead>
                <TableHead className="w-40">{configText(t, "actions", "Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {docs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    {configText(t, "no_documents", "No documents found")}
                  </TableCell>
                </TableRow>
              )}
              {docs.map((doc) => {
                const livePath = doc.resolved_public_path || resolveDocumentPublicPath(doc);
                return (
                  <TableRow key={doc.id} data-testid={`row-doc-${doc.id}`}>
                    <TableCell>
                      <div className="font-medium text-sm">
                        {documentLabel(t, { docType: doc.doc_type, slug: doc.slug, title: doc.title })}
                      </div>
                      <div className="text-[11px] text-muted-foreground font-mono">{doc.slug}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1 items-start">
                        <CountryBadge code={doc.country_code} />
                        {(doc.country_code === "HU" || doc.country_code === "IR") && (
                          <button
                            type="button"
                            onClick={() => onOpenComplianceCountry(doc.country_code as ComplianceCountryCode)}
                            className="text-[10px] text-primary hover:underline"
                          >
                            Edit {doc.country_code} rules
                          </button>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <a
                        href={livePath}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-mono text-primary hover:underline"
                        title="Open mapped live page"
                        data-testid={`link-live-doc-${doc.id}`}
                      >
                        <Link2 className="h-3 w-3 shrink-0" />
                        <span>{livePath}</span>
                        <ExternalLink className="h-3 w-3 shrink-0 opacity-70" />
                      </a>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {(doc.target_roles ?? []).map((r) => (
                          <Badge key={r} variant="outline" className="text-[10px]">{r}</Badge>
                        ))}
                        {(!doc.target_roles || doc.target_roles.length === 0) && (
                          <span className="text-xs text-muted-foreground">{configText(t, "all", "All")}</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm font-mono">
                      {doc.current_version ? `v${doc.current_version}` : "—"}
                      {doc.published_at && (
                        <div className="text-[10px] text-muted-foreground font-sans">{fmt(doc.published_at)}</div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col gap-1 items-start">
                        <StatusBadge status={doc.status} />
                        <div className="flex gap-1">
                          {(["en", "hu", "fa"] as const).map((l) => {
                            const has = (doc.translated_langs ?? []).includes(l);
                            return (
                              <span
                                key={l}
                                className={`text-[10px] font-mono px-1 rounded border ${
                                  has
                                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                    : "border-border text-muted-foreground/60"
                                }`}
                              >
                                {l.toUpperCase()}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">{doc.acceptance_count ?? 0}</TableCell>
                    <TableCell>
                      <div className="flex gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setSelectedDoc(doc)}
                          title="Versions, content & translations"
                          data-testid={`button-view-doc-${doc.id}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setEditingDoc(doc)}
                          title="Edit metadata, country, page link & status"
                          data-testid={`button-edit-doc-${doc.id}`}
                        >
                          <Edit className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setCloningDoc(doc)}
                          title="Clone to Hungary / Iran / Global"
                          data-testid={`button-clone-doc-${doc.id}`}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        {doc.status !== "archived" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => archiveMut.mutate(doc.id)}
                            title={configText(t, "archive", "Archive")}
                            data-testid={`button-archive-doc-${doc.id}`}
                          >
                            <Archive className="h-3.5 w-3.5 text-muted-foreground" />
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => restoreMut.mutate(doc)}
                            title="Restore document"
                            data-testid={`button-restore-doc-${doc.id}`}
                          >
                            <RotateCcw className="h-3.5 w-3.5 text-emerald-600" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* Create Document Dialog */}
      <Dialog open={showCreate} onOpenChange={setShowCreate}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{configText(t, "create_document", "Create Legal Document")}</DialogTitle>
            <DialogDescription>
              Create a Global document or a country-specific version for Hungary (HU) or Iran (IR), and map it to its live page URL.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit((d) => createMut.mutate(d))} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>Country Scope</Label>
                <Select
                  value={form.watch("countryScope")}
                  onValueChange={(v) => form.setValue("countryScope", v as "global" | "HU" | "IR")}
                >
                  <SelectTrigger data-testid="select-create-doc-country"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="global">{t("legal_admin.global_all", "Global (All countries)")}</SelectItem>
                    <SelectItem value="HU">{t("legal_admin.country_hu", "Hungary (HU)")}</SelectItem>
                    <SelectItem value="IR">{t("legal_admin.country_ir", "Iran (IR)")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>{configText(t, "document_type", "Document Type")} <span className="text-destructive">*</span></Label>
                <Select
                  value={watchedDocType}
                  onValueChange={(v) => {
                    form.setValue("docType", v);
                    if (!form.getValues("slug")) form.setValue("slug", v);
                    form.setValue("publicRoute", resolveDefaultPublicRoute(v, form.getValues("slug") || v));
                  }}
                >
                  <SelectTrigger data-testid="select-doc-type"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {DOC_TYPES.map((docType) => (
                      <SelectItem key={docType.value} value={docType.value}>
                        {configText(t, `doc_type_${docType.value}`, docType.label)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1">
                <Label>{configText(t, "slug", "Slug")} <span className="text-destructive">*</span></Label>
                <Input {...form.register("slug")} placeholder="platform_terms" data-testid="input-doc-slug" />
                {form.formState.errors.slug && (
                  <p className="text-xs text-destructive">{form.formState.errors.slug.message}</p>
                )}
              </div>
              <div className="space-y-1">
                <Label>Mapped Public Page Path</Label>
                <Input
                  {...form.register("publicRoute")}
                  placeholder={resolveDefaultPublicRoute(watchedDocType, watchedSlug)}
                  data-testid="input-doc-route"
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {PUBLIC_ROUTE_PRESETS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => form.setValue("publicRoute", opt.value)}
                      className="text-[10px] px-1.5 py-0.5 rounded border hover:bg-muted text-muted-foreground"
                    >
                      {opt.value}
                    </button>
                  ))}
                  {watchedSlug && (
                    <button
                      type="button"
                      onClick={() => form.setValue("publicRoute", `/legal/${watchedSlug}`)}
                      className="text-[10px] px-1.5 py-0.5 rounded border hover:bg-muted text-muted-foreground"
                    >
                      /legal/{watchedSlug}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="space-y-1">
              <Label>{configText(t, "title", "Title")} <span className="text-destructive">*</span></Label>
              <Input {...form.register("title")} placeholder={t("legal_admin.ph_doc_title", "Platform Terms of Service")} data-testid="input-doc-title" />
              {form.formState.errors.title && (
                <p className="text-xs text-destructive">{form.formState.errors.title.message}</p>
              )}
            </div>
            <div className="space-y-1">
              <Label>{configText(t, "description", "Description")}</Label>
              <Textarea {...form.register("description")} rows={2} placeholder={t("legal_admin.ph_doc_desc", "Brief summary of this document's purpose")} data-testid="textarea-doc-description" />
            </div>
            <div className="space-y-1">
              <Label>
                {configText(t, "target_roles", "Target Roles")}{" "}
                <span className="text-xs text-muted-foreground">(leave empty = all roles)</span>
              </Label>
              <div className="flex gap-4">
                {TARGET_ROLES.map((role) => (
                  <label key={role} className="flex items-center gap-2 text-sm cursor-pointer">
                    <input
                      type="checkbox"
                      checked={watchedRoles.includes(role)}
                      onChange={(e) => {
                        const current = form.getValues("targetRoles");
                        form.setValue(
                          "targetRoles",
                          e.target.checked ? [...current, role] : current.filter((r) => r !== role),
                        );
                      }}
                      data-testid={`checkbox-role-${role}`}
                    />
                    {role}
                  </label>
                ))}
              </div>
            </div>
            <div className="flex flex-wrap gap-6">
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <Switch checked={form.watch("isRequired")} onCheckedChange={(v) => form.setValue("isRequired", v)} data-testid="switch-is-required" />
                {configText(t, "required_acceptance", "Required acceptance")}
              </label>
              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <Switch checked={form.watch("requiresReacceptance")} onCheckedChange={(v) => form.setValue("requiresReacceptance", v)} data-testid="switch-requires-reacceptance" />
                {configText(t, "reacceptance_update", "Requires re-acceptance on update")}
              </label>
            </div>
            <div className="flex justify-end gap-3 pt-2">
              <Button type="button" variant="outline" onClick={() => setShowCreate(false)}>
                {configText(t, "cancel", "Cancel")}
              </Button>
              <Button type="submit" disabled={createMut.isPending} data-testid="button-submit-create-doc">
                {createMut.isPending ? "Creating…" : "Create Document"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {editingDoc && (
        <EditDocumentDialog doc={editingDoc} onClose={() => setEditingDoc(null)} />
      )}

      {cloningDoc && (
        <CloneDocumentDialog doc={cloningDoc} onClose={() => setCloningDoc(null)} />
      )}

      {selectedDoc && (
        <VersionManagementDialog doc={selectedDoc} onClose={() => setSelectedDoc(null)} />
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Edit Document Dialog (ALL metadata fields editable, including country, route, slug, status)
// ─────────────────────────────────────────────────────────────────────────────
function EditDocumentDialog({ doc, onClose }: { doc: LegalDoc; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation();

  const initialScope: "global" | "HU" | "IR" =
    doc.country_code?.toUpperCase() === "HU"
      ? "HU"
      : doc.country_code?.toUpperCase() === "IR"
        ? "IR"
        : "global";

  const [slug, setSlug] = useState(doc.slug);
  const [title, setTitle] = useState(doc.title);
  const [description, setDescription] = useState(doc.description ?? "");
  const [docType, setDocType] = useState(doc.doc_type);
  const [countryScope, setCountryScope] = useState<"global" | "HU" | "IR">(initialScope);
  const [publicRoute, setPublicRoute] = useState(
    doc.public_route || resolveDefaultPublicRoute(doc.doc_type, doc.slug),
  );
  const [status, setStatus] = useState<"draft" | "published" | "archived">(
    (doc.status === "published" || doc.status === "archived" ? doc.status : "draft"),
  );
  const [targetRoles, setTargetRoles] = useState<string[]>(doc.target_roles ?? []);
  const [isRequired, setIsRequired] = useState(doc.is_required);
  const [requiresReacceptance, setRequiresReacceptance] = useState(doc.requires_reacceptance);

  const updateMut = useMutation({
    mutationFn: () =>
      apiRequest("PATCH", `/api/admin/legal/documents/${doc.id}`, {
        slug: slug.trim(),
        title: title.trim(),
        description,
        docType,
        countryCode: countryScope === "global" ? null : countryScope,
        publicRoute: publicRoute.trim() || resolveDefaultPublicRoute(docType, slug.trim()),
        status,
        targetRoles,
        isRequired,
        requiresReacceptance,
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: configText(t, "document_updated", "Document updated") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
      onClose();
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const previewUrl = resolveDocumentPublicPath({
    public_route: publicRoute,
    doc_type: docType,
    slug,
    country_code: countryScope === "global" ? null : countryScope,
  });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit Document — {doc.slug}</DialogTitle>
          <DialogDescription>
            Update metadata, country scope (Global / Hungary / Iran), mapped public hyperlink, and publishing status.
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            updateMut.mutate();
          }}
          className="space-y-4"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>Country Scope</Label>
              <Select value={countryScope} onValueChange={(v) => setCountryScope(v as "global" | "HU" | "IR")}>
                <SelectTrigger data-testid="select-edit-country"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="global">{t("legal_admin.global_all", "Global (All countries)")}</SelectItem>
                  <SelectItem value="HU">{t("legal_admin.country_hu", "Hungary (HU)")}</SelectItem>
                  <SelectItem value="IR">{t("legal_admin.country_ir", "Iran (IR)")}</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Status</Label>
              <Select value={status} onValueChange={(v) => setStatus(v as "draft" | "published" | "archived")}>
                <SelectTrigger data-testid="select-edit-status"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="draft">Draft</SelectItem>
                  <SelectItem value="published">Published</SelectItem>
                  <SelectItem value="archived">Archived</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <Label>Slug</Label>
              <Input value={slug} onChange={(e) => setSlug(e.target.value)} data-testid="input-edit-slug" />
            </div>
            <div className="space-y-1">
              <Label>{configText(t, "document_type", "Document type")}</Label>
              <Select value={docType} onValueChange={setDocType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {DOC_TYPES.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {configText(t, `doc_type_${item.value}`, item.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label>Mapped Public Page Path</Label>
              <a
                href={previewUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[11px] text-primary hover:underline inline-flex items-center gap-1"
              >
                Open {previewUrl} <ExternalLink className="h-3 w-3" />
              </a>
            </div>
            <Input
              value={publicRoute}
              onChange={(e) => setPublicRoute(e.target.value)}
              placeholder="/terms, /privacy, /cookies, /consent, or /legal/..."
              data-testid="input-edit-route"
            />
            <div className="flex flex-wrap gap-1 pt-0.5">
              {PUBLIC_ROUTE_PRESETS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPublicRoute(opt.value)}
                  className="text-[10px] px-1.5 py-0.5 rounded border hover:bg-muted text-muted-foreground"
                >
                  {opt.value}
                </button>
              ))}
              {slug && (
                <button
                  type="button"
                  onClick={() => setPublicRoute(`/legal/${slug}`)}
                  className="text-[10px] px-1.5 py-0.5 rounded border hover:bg-muted text-muted-foreground"
                >
                  /legal/{slug}
                </button>
              )}
            </div>
          </div>

          <div className="space-y-1">
            <Label>{configText(t, "title", "Title")}</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} data-testid="input-edit-title" />
          </div>
          <div className="space-y-1">
            <Label>{configText(t, "description", "Description")}</Label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} data-testid="textarea-edit-description" />
          </div>
          <div className="space-y-1">
            <Label>{configText(t, "target_roles", "Target roles")}</Label>
            <div className="flex gap-4">
              {TARGET_ROLES.map((role) => (
                <label key={role} className="flex items-center gap-2 text-sm cursor-pointer">
                  <input
                    type="checkbox"
                    checked={targetRoles.includes(role)}
                    onChange={(e) =>
                      setTargetRoles((prev) =>
                        e.target.checked ? [...prev, role] : prev.filter((r) => r !== role),
                      )
                    }
                  />
                  {role}
                </label>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap gap-6">
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={isRequired} onCheckedChange={setIsRequired} />
              {configText(t, "required_acceptance", "Required acceptance")}
            </label>
            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Switch checked={requiresReacceptance} onCheckedChange={setRequiresReacceptance} />
              {configText(t, "reacceptance", "Re-acceptance on update")}
            </label>
          </div>
          <div className="flex justify-end gap-3 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {configText(t, "cancel", "Cancel")}
            </Button>
            <Button type="submit" disabled={updateMut.isPending} data-testid="button-save-edit-doc">
              {updateMut.isPending ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Clone Document Dialog (Create HU / IR / Global copy in 1 click)
// ─────────────────────────────────────────────────────────────────────────────
function CloneDocumentDialog({ doc, onClose }: { doc: LegalDoc; onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const defaultTarget: "HU" | "IR" | "global" =
    doc.country_code?.toUpperCase() === "HU" ? "IR" : "HU";

  const [targetCountry, setTargetCountry] = useState<"HU" | "IR" | "global">(defaultTarget);
  const [title, setTitle] = useState(
    `${doc.title.replace(/\s+\((HU|IR)\)$/i, "")} (${defaultTarget})`,
  );

  const cloneMut = useMutation({
    mutationFn: () =>
      apiRequest("POST", `/api/admin/legal/documents/${doc.id}/clone`, {
        targetCountryCode: targetCountry === "global" ? null : targetCountry,
        slug: doc.slug,
        title: title.trim() || undefined,
        publicRoute: doc.public_route || resolveDefaultPublicRoute(doc.doc_type, doc.slug),
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({
        title: t("legal_admin.doc_cloned_title", "Document cloned as draft"),
        description: t("legal_admin.doc_cloned_desc", {
          country: targetCountry === "global" ? t("legal_admin.global_all", "Global") : targetCountry,
          slug: doc.slug,
          defaultValue: "Created {{country}} copy of {{slug}}. Review & publish when ready.",
        }),
      });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
      onClose();
    },
    onError: (e: any) => toast({ title: t("legal_admin.clone_failed", "Clone failed"), description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Clone Document for Country</DialogTitle>
          <DialogDescription>
            Duplicate <strong>{doc.slug}</strong> (content & translations) as an editable draft for another country.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1">
            <Label>Target Country</Label>
            <Select
              value={targetCountry}
              onValueChange={(v) => {
                const next = v as "HU" | "IR" | "global";
                setTargetCountry(next);
                setTitle(doc.title.replace(/\s+\((HU|IR)\)$/i, "") + (next === "global" ? "" : ` (${next})`));
              }}
            >
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="HU">{t("legal_admin.country_hu", "Hungary (HU)")}</SelectItem>
                <SelectItem value="IR">{t("legal_admin.country_ir", "Iran (IR)")}</SelectItem>
                <SelectItem value="global">{t("legal_admin.global_all", "Global (All countries)")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>New Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button disabled={cloneMut.isPending} onClick={() => cloneMut.mutate()} data-testid="button-confirm-clone-doc">
              {cloneMut.isPending ? "Cloning…" : "Clone as Draft"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Version Management Dialog (with working Edit Draft + New Draft from Published!)
// ─────────────────────────────────────────────────────────────────────────────
function VersionManagementDialog({ doc, onClose }: { doc: LegalDoc; onClose: () => void }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const { t } = useTranslation();
  const [showNewVersion, setShowNewVersion] = useState(false);
  const [editingVersion, setEditingVersion] = useState<LegalVersion | null>(null);
  const [editContent, setEditContent] = useState("");
  const [editChangelog, setEditChangelog] = useState("");
  const [editEffectiveDate, setEditEffectiveDate] = useState("");

  const { data: versions = [], isLoading } = useQuery<LegalVersion[]>({
    queryKey: ["/api/admin/legal/documents", doc.id, "versions"],
    queryFn: () => apiRequest("GET", `/api/admin/legal/documents/${doc.id}/versions`).then((r) => r.json()),
  });

  const vForm = useForm<NewVersionForm>({
    resolver: zodResolver(newVersionSchema),
    defaultValues: { version: "", content: "", changelog: "" },
  });

  const createVersionMut = useMutation({
    mutationFn: (data: NewVersionForm) =>
      apiRequest("POST", `/api/admin/legal/documents/${doc.id}/versions`, {
        ...data,
        changelog: data.changelog?.trim() || undefined,
        effectiveDate: data.effectiveDate?.trim() || null,
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: configText(t, "version_created", "Version created") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "versions"] });
      setShowNewVersion(false);
      vForm.reset();
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const updateVersionMut = useMutation({
    mutationFn: () => {
      if (!editingVersion) throw new Error("No version selected");
      return apiRequest("PATCH", `/api/admin/legal/documents/${doc.id}/versions/${editingVersion.id}`, {
        content: editContent,
        changelog: editChangelog.trim() || null,
        effectiveDate: editEffectiveDate.trim() || null,
      }).then((r) => r.json());
    },
    onSuccess: () => {
      toast({ title: t("legal_admin.draft_updated", "Draft version updated") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "versions"] });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "translations"] });
      setEditingVersion(null);
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const duplicateVersionMut = useMutation({
    mutationFn: (versionId: string) =>
      apiRequest("POST", `/api/admin/legal/documents/${doc.id}/versions/${versionId}/duplicate`, {}).then((r) =>
        r.json(),
      ),
    onSuccess: (created: LegalVersion) => {
      toast({ title: t("legal_admin.draft_created_version", { version: created.version, defaultValue: "Created editable draft v{{version}}" }) });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "versions"] });
      setEditingVersion(created);
      setEditContent(created.content ?? "");
      setEditChangelog(created.changelog ?? "");
      setEditEffectiveDate(toDateInputValue(created.effective_date));
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const publishMut = useMutation({
    mutationFn: ({ versionId, requiresReacceptance }: { versionId: string; requiresReacceptance: boolean }) =>
      apiRequest("POST", `/api/admin/legal/documents/${doc.id}/versions/${versionId}/publish`, {
        requiresReacceptance,
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: configText(t, "version_published", "Version published") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "versions"] });
    },
    onError: (e: any) =>
      toast({ title: configText(t, "error", "Error"), description: e.message, variant: "destructive" }),
  });

  const archiveVersionMut = useMutation({
    mutationFn: (versionId: string) =>
      apiRequest("POST", `/api/admin/legal/documents/${doc.id}/versions/${versionId}/archive`).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: configText(t, "version_archived", "Version archived") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "versions"] });
    },
  });

  const openEditDraft = (ver: LegalVersion) => {
    setEditingVersion(ver);
    setEditContent(ver.content ?? "");
    setEditChangelog(ver.changelog ?? "");
    setEditEffectiveDate(toDateInputValue(ver.effective_date));
  };

  const livePath = doc.resolved_public_path || resolveDocumentPublicPath(doc);

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pe-6">
            <DialogTitle className="flex items-center gap-2">
              <BookOpen className="h-5 w-5" />
              {doc.title}
            </DialogTitle>
            <a
              href={livePath}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-mono text-primary hover:underline"
            >
              {livePath} <ExternalLink className="h-3 w-3" />
            </a>
          </div>
          <DialogDescription className="flex flex-wrap items-center gap-2 pt-1">
            <span className="font-mono text-xs">{doc.slug}</span>
            <CountryBadge code={doc.country_code} />
            <StatusBadge status={doc.status} />
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h4 className="text-sm font-semibold">{configText(t, "version_history", "Version history")}</h4>
            {doc.status !== "archived" && (
              <Button size="sm" onClick={() => setShowNewVersion(true)} data-testid="button-new-version">
                <Plus className="h-3.5 w-3.5 mr-1" /> {configText(t, "new_version", "New version")}
              </Button>
            )}
          </div>

          {/* Working Draft Version Editor */}
          {editingVersion && (
            <div className="border-2 border-primary/40 rounded-lg p-4 bg-primary/5 space-y-3" data-testid="panel-edit-version">
              <div className="flex items-center justify-between">
                <h5 className="text-sm font-semibold">Editing draft v{editingVersion.version}</h5>
                <Button size="sm" variant="ghost" onClick={() => setEditingVersion(null)}>Close</Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Changelog</Label>
                  <Input
                    value={editChangelog}
                    onChange={(e) => setEditChangelog(e.target.value)}
                    placeholder={t("legal_admin.ph_changelog", "What changed in this version?")}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Effective Date</Label>
                  <Input
                    type="date"
                    value={editEffectiveDate}
                    onChange={(e) => setEditEffectiveDate(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Content (Markdown)</Label>
                <Textarea
                  value={editContent}
                  onChange={(e) => setEditContent(e.target.value)}
                  rows={10}
                  className="font-mono text-xs"
                  data-testid="textarea-edit-version-content"
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setEditingVersion(null)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={updateVersionMut.isPending}
                  onClick={() => updateVersionMut.mutate()}
                  data-testid="button-save-version-edits"
                >
                  {updateVersionMut.isPending ? "Saving…" : "Save Draft Changes"}
                </Button>
              </div>
            </div>
          )}

          {isLoading ? (
            <div className="flex items-center gap-2 text-muted-foreground py-6">
              <RefreshCw className="h-4 w-4 animate-spin" /> {configText(t, "loading", "Loading…")}
            </div>
          ) : versions.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <History className="h-8 w-8 mx-auto mb-2 opacity-40" />
              <p className="text-sm">No versions yet. Create the first version to add content.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {versions.map((ver) => (
                <div key={ver.id} className="border rounded-lg p-4 space-y-2" data-testid={`version-card-${ver.id}`}>
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono font-bold text-sm">v{ver.version}</span>
                      <StatusBadge status={ver.status} />
                      {ver.status === "published" && (
                        <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 text-xs">
                          Current
                        </Badge>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {ver.status === "draft" ? (
                        <>
                          <Button size="sm" variant="outline" onClick={() => openEditDraft(ver)} data-testid={`button-edit-version-${ver.id}`}>
                            <Edit className="h-3.5 w-3.5 mr-1" /> Edit
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => publishMut.mutate({ versionId: ver.id, requiresReacceptance: doc.requires_reacceptance })}
                            disabled={publishMut.isPending}
                            data-testid={`button-publish-version-${ver.id}`}
                          >
                            <CheckCircle className="h-3.5 w-3.5 mr-1" /> Publish
                          </Button>
                          <Button size="sm" variant="ghost" onClick={() => archiveVersionMut.mutate(ver.id)} data-testid={`button-archive-version-${ver.id}`}>
                            <Archive className="h-3.5 w-3.5" />
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={duplicateVersionMut.isPending}
                          onClick={() => duplicateVersionMut.mutate(ver.id)}
                          data-testid={`button-duplicate-version-${ver.id}`}
                        >
                          <Copy className="h-3.5 w-3.5 mr-1" /> New draft from v{ver.version}
                        </Button>
                      )}
                    </div>
                  </div>
                  {ver.changelog && <p className="text-xs text-muted-foreground">{ver.changelog}</p>}
                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    {ver.effective_date && (
                      <span><Clock className="h-3 w-3 inline mr-1" />Effective: {fmt(ver.effective_date)}</span>
                    )}
                    {ver.published_at && (
                      <span>
                        <CheckCircle className="h-3 w-3 inline mr-1" />
                        Published: {fmt(ver.published_at)}
                        {ver.published_by_name && ` by ${ver.published_by_name}`}
                      </span>
                    )}
                    <span><Users className="h-3 w-3 inline mr-1" />{ver.acceptance_count ?? 0} acceptances</span>
                  </div>
                  {ver.content && (
                    <div className="mt-2 text-xs bg-muted/40 rounded p-3 max-h-40 overflow-y-auto whitespace-pre-wrap font-mono">
                      {ver.content.length > 600 ? ver.content.slice(0, 600) + "\n…(truncated)" : ver.content}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* New Version Form */}
          {showNewVersion && (
            <div className="border rounded-lg p-4 bg-muted/20 space-y-3">
              <h5 className="text-sm font-semibold">{configText(t, "new_version", "New version")}</h5>
              <form onSubmit={vForm.handleSubmit((d) => createVersionMut.mutate(d))} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>{configText(t, "version_number", "Version number")} <span className="text-destructive">*</span></Label>
                    <Input {...vForm.register("version")} placeholder="1.0.0" data-testid="input-version-number" />
                    {vForm.formState.errors.version && (
                      <p className="text-xs text-destructive">{vForm.formState.errors.version.message}</p>
                    )}
                  </div>
                  <div className="space-y-1">
                    <Label>{configText(t, "effective_date", "Effective date")}</Label>
                    <Input type="date" {...vForm.register("effectiveDate")} data-testid="input-version-effective-date" />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label>Changelog (what changed in this version)</Label>
                  <Input {...vForm.register("changelog")} placeholder={t("legal_admin.ph_initial_version", "Initial version")} data-testid="input-version-changelog" />
                </div>
                <div className="space-y-1">
                  <Label>Content (Markdown)</Label>
                  <Textarea
                    {...vForm.register("content")}
                    rows={8}
                    placeholder="# Title&#10;&#10;Add legal content here."
                    className="font-mono text-xs"
                    data-testid="textarea-version-content"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setShowNewVersion(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={createVersionMut.isPending} data-testid="button-submit-version">
                    {createVersionMut.isPending ? "Saving…" : "Save draft"}
                  </Button>
                </div>
              </form>
            </div>
          )}

          {/* Translations Management (EN / HU / FA) */}
          <DocumentTranslationsSection doc={doc} versions={versions} />
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface DocTranslationEntry {
  lang: "en" | "hu" | "fa";
  title: string | null;
  description: string | null;
  content: string | null;
  changelog: string | null;
  isAuto: boolean;
  provider: string | null;
  updatedAt: string | null;
}

const LANG_META: Record<"en" | "hu" | "fa", { label: string; dir: "ltr" | "rtl" }> = {
  en: { label: "English (EN)", dir: "ltr" },
  hu: { label: "Magyar (HU)", dir: "ltr" },
  fa: { label: "فارسی (FA)", dir: "rtl" },
};

function DocumentTranslationsSection({ doc, versions }: { doc: LegalDoc; versions: LegalVersion[] }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { toast } = useToast();
  const defaultLang: "en" | "hu" | "fa" =
    doc.country_code?.toUpperCase() === "IR" ? "fa" : "hu";
  const [activeLang, setActiveLang] = useState<"en" | "hu" | "fa">(defaultLang);
  const [selectedVersionId, setSelectedVersionId] = useState<string>("");
  const targetVersionId = selectedVersionId || doc.current_version_id || versions[0]?.id || null;

  const { data, isLoading } = useQuery<{ documentId: string; versionId: string | null; translations: DocTranslationEntry[] }>({
    queryKey: ["/api/admin/legal/documents", doc.id, "translations", targetVersionId],
    queryFn: () =>
      apiRequest(
        "GET",
        `/api/admin/legal/documents/${doc.id}/translations${targetVersionId ? `?versionId=${encodeURIComponent(targetVersionId)}` : ""}`,
      ).then((r) => r.json()),
  });

  const [drafts, setDrafts] = useState<Record<string, { title: string; description: string; content: string }>>({});
  const entry = data?.translations?.find((x) => x.lang === activeLang);
  const draftKey = `${targetVersionId ?? "none"}:${activeLang}`;
  const currentDraft = drafts[draftKey] ?? {
    title: entry?.title ?? "",
    description: entry?.description ?? "",
    content: entry?.content ?? "",
  };

  const retranslateMut = useMutation({
    mutationFn: (overwriteManual: boolean) =>
      apiRequest("POST", `/api/admin/legal/documents/${doc.id}/translations/retranslate`, {
        versionId: targetVersionId,
        overwriteManual,
      }).then((r) => r.json()),
    onSuccess: () => {
      setDrafts({});
      toast({
        title: t("legal_admin.translations_updated", "Translations updated"),
        description: t("legal_admin.translations_updated_desc", "Auto-translation finished for EN, HU, and FA."),
      });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "translations"] });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  const saveManualMut = useMutation({
    mutationFn: () =>
      apiRequest("PUT", `/api/admin/legal/documents/${doc.id}/translations/${activeLang}`, {
        versionId: targetVersionId,
        title: currentDraft.title.trim() || doc.title,
        description: currentDraft.description.trim() || null,
        content: currentDraft.content,
      }).then((r) => r.json()),
    onSuccess: () => {
      toast({ title: t("legal_admin.translation_saved", "Translation saved") });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents", doc.id, "translations"] });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  return (
    <div className="border-t pt-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="text-sm font-semibold">Translations (EN / HU / FA)</h4>
          <p className="text-xs text-muted-foreground">
            Manual edits are preserved during auto-translation. Select a version below to translate or edit.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {versions.length > 0 && (
            <Select
              value={targetVersionId ?? ""}
              onValueChange={(v) => setSelectedVersionId(v)}
            >
              <SelectTrigger className="w-40 h-8 text-xs">
                <SelectValue placeholder={t("legal_admin.ph_version", "Version")} />
              </SelectTrigger>
              <SelectContent>
                {versions.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    v{v.version} ({v.status})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={retranslateMut.isPending}
            onClick={() => retranslateMut.mutate(false)}
            data-testid="button-auto-translate-legal"
          >
            <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${retranslateMut.isPending ? "animate-spin" : ""}`} />
            {retranslateMut.isPending ? "Translating…" : "Auto-translate all"}
          </Button>
        </div>
      </div>

      <div className="flex gap-1.5 flex-wrap">
        {(["en", "hu", "fa"] as const).map((l) => {
          const item = data?.translations?.find((x) => x.lang === l);
          const ready = Boolean(item?.title);
          return (
            <Button
              key={l}
              type="button"
              size="sm"
              variant={activeLang === l ? "default" : "outline"}
              onClick={() => setActiveLang(l)}
              className="text-xs h-8"
              data-testid={`tab-legal-lang-${l}`}
            >
              {LANG_META[l].label}
              {ready && <CheckCircle className="h-3 w-3 ms-1.5 opacity-80" />}
            </Button>
          );
        })}
      </div>

      {isLoading ? (
        <div className="flex items-center gap-2 text-xs text-muted-foreground py-4">
          <RefreshCw className="h-3.5 w-3.5 animate-spin" /> Loading…
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border bg-muted/20 p-3.5" dir={LANG_META[activeLang].dir}>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground" dir="ltr">
            {entry?.provider ? (
              <Badge variant="secondary" className="text-[10px]">
                {entry.provider === "manual"
                  ? "Manual"
                  : entry.provider === "source"
                    ? "Source"
                    : `Auto (${entry.provider})`}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-[10px]">Not generated yet</Badge>
            )}
            {entry?.updatedAt && <span>Updated {fmt(entry.updatedAt)}</span>}
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Title</Label>
            <Input
              value={currentDraft.title}
              onChange={(e) =>
                setDrafts((prev) => ({
                  ...prev,
                  [draftKey]: { ...currentDraft, title: e.target.value },
                }))
              }
              className="text-sm"
              placeholder={doc.title}
              data-testid={`input-legal-trans-title-${activeLang}`}
            />
          </div>

          <div className="space-y-1">
            <Label className="text-xs">Content (Markdown)</Label>
            <Textarea
              value={currentDraft.content}
              onChange={(e) =>
                setDrafts((prev) => ({
                  ...prev,
                  [draftKey]: { ...currentDraft, content: e.target.value },
                }))
              }
              rows={6}
              className="text-xs font-mono"
              placeholder={t("legal_admin.ph_translation", "Click Auto-translate all or enter text manually.")}
              data-testid={`textarea-legal-trans-content-${activeLang}`}
            />
          </div>

          <div className="flex justify-end" dir="ltr">
            <Button
              type="button"
              size="sm"
              disabled={saveManualMut.isPending}
              onClick={() => saveManualMut.mutate()}
              data-testid={`button-save-legal-trans-${activeLang}`}
            >
              {saveManualMut.isPending ? "Saving…" : "Save translation"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TAB 2 — Acceptance Audit
// ─────────────────────────────────────────────────────────────────────────────
function AcceptanceAudit({
  countryFilter,
  onCountryFilterChange,
}: {
  countryFilter: CountryFilter;
  onCountryFilterChange: (c: CountryFilter) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("all");
  const [docId, setDocId] = useState("all");

  const params = new URLSearchParams();
  if (search) params.set("search", search);
  if (source !== "all") params.set("source", source);
  if (docId !== "all") params.set("documentId", docId);
  if (countryFilter !== "all") params.set("countryCode", countryFilter);

  const { data: result, isLoading } = useQuery<{ acceptances: LegalAcceptance[]; total: number }>({
    queryKey: ["/api/admin/legal/acceptances", search, source, docId, countryFilter],
    queryFn: () => apiRequest("GET", `/api/admin/legal/acceptances?${params}&limit=100`).then((r) => r.json()),
  });

  const { data: docs = [] } = useQuery<LegalDoc[]>({
    queryKey: ["/api/admin/legal/documents", "all", "", countryFilter],
    queryFn: () =>
      apiRequest(
        "GET",
        `/api/admin/legal/documents${countryFilter !== "all" ? `?countryCode=${countryFilter}` : ""}`,
      ).then((r) => r.json()),
  });

  const acceptances = result?.acceptances ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={configText(t, "search_by_name_email", "Search by name or email…")}
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-testid="input-acceptance-search"
          />
        </div>
        <Select value={countryFilter} onValueChange={(v) => onCountryFilterChange(v as CountryFilter)}>
          <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("legal_admin.all_countries", "All countries")}</SelectItem>
            <SelectItem value="global">{t("legal_admin.global_all", "Global")}</SelectItem>
            <SelectItem value="HU">{t("legal_admin.country_hu", "Hungary (HU)")}</SelectItem>
            <SelectItem value="IR">{t("legal_admin.country_ir", "Iran (IR)")}</SelectItem>
          </SelectContent>
        </Select>
        <Select value={docId} onValueChange={setDocId}>
          <SelectTrigger className="w-56" data-testid="select-acceptance-doc">
            <SelectValue placeholder={t("legal_admin.ph_all_documents", "All documents")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("legal_admin.ph_all_documents", "All documents")}</SelectItem>
            {docs.map((d) => (
              <SelectItem key={d.id} value={d.id}>
                {documentLabel(t, { docType: d.doc_type, slug: d.slug, title: d.title })}
                {d.country_code ? ` (${d.country_code})` : ` (${t("legal_admin.global_all", "Global")})`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={source} onValueChange={setSource}>
          <SelectTrigger className="w-40" data-testid="select-acceptance-source">
            <SelectValue placeholder={t("legal_admin.ph_all_sources", "All sources")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("legal_admin.ph_all_sources", "All sources")}</SelectItem>
            <SelectItem value="registration">Registration</SelectItem>
            <SelectItem value="booking">Booking</SelectItem>
            <SelectItem value="onboarding">Onboarding</SelectItem>
            <SelectItem value="consent_settings">Consent Center</SelectItem>
            <SelectItem value="admin_prompted">Admin prompted</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div className="text-xs text-muted-foreground">{result?.total ?? 0} total acceptance records</div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin mr-2" /> Loading…
        </div>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>User</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Country</TableHead>
                <TableHead>Version</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Source</TableHead>
                <TableHead>IP address</TableHead>
                <TableHead>Accepted at</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {acceptances.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="text-center py-8 text-muted-foreground">
                    No acceptance records found
                  </TableCell>
                </TableRow>
              )}
              {acceptances.map((a) => (
                <TableRow key={a.id} data-testid={`row-acceptance-${a.id}`}>
                  <TableCell>
                    <div className="text-sm font-medium">{a.first_name} {a.last_name}</div>
                    <div className="text-xs text-muted-foreground">{a.email}</div>
                  </TableCell>
                  <TableCell className="text-sm">
                    {documentLabel(t, { slug: a.document_slug, title: a.document_title })}
                  </TableCell>
                  <TableCell>
                    <CountryBadge code={a.document_country_code || a.user_country_code} />
                  </TableCell>
                  <TableCell className="text-sm font-mono">v{a.version_number}</TableCell>
                  <TableCell><Badge variant="outline" className="text-xs">{a.role_snapshot}</Badge></TableCell>
                  <TableCell className="text-xs">{a.source}</TableCell>
                  <TableCell className="text-xs font-mono">{a.ip_address ?? "—"}</TableCell>
                  <TableCell className="text-xs">{formatDateTime(a.accepted_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TAB 3 — Pending Re-Acceptances (properly scoped per country & target role)
// ─────────────────────────────────────────────────────────────────────────────
function PendingReacceptances({ countryFilter }: { countryFilter: CountryFilter }) {
  const { t } = useTranslation();
  const qs = countryFilter !== "all" ? `?countryCode=${countryFilter}` : "";
  const { data: pending = [], isLoading } = useQuery<any[]>({
    queryKey: ["/api/admin/legal/pending-reacceptances", countryFilter],
    queryFn: () => apiRequest("GET", `/api/admin/legal/pending-reacceptances${qs}`).then((r) => r.json()),
  });

  return (
    <div className="space-y-4">
      <div className="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-800 dark:bg-amber-950/30 p-4 text-sm text-amber-800 dark:text-amber-300">
        <div className="flex items-center gap-2 mb-1">
          <AlertTriangle className="h-4 w-4" />
          <span className="font-semibold">About re-acceptance</span>
        </div>
        Counts now accurately match each document&apos;s target roles and country scope (so Hungary-only documents never count Iran users and vice versa).
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <RefreshCw className="h-5 w-5 animate-spin mr-2" /> Loading…
        </div>
      ) : pending.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <CheckCircle className="h-10 w-10 mx-auto mb-2 text-green-500 opacity-70" />
          <p className="text-sm font-medium">All users are up to date</p>
          <p className="text-xs mt-1">No pending re-acceptances required for this filter.</p>
        </div>
      ) : (
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document</TableHead>
                <TableHead>Country</TableHead>
                <TableHead>Live Page</TableHead>
                <TableHead>Current version</TableHead>
                <TableHead>Users pending</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pending.map((item: any) => (
                <TableRow key={item.document_id} data-testid={`row-pending-${item.document_id}`}>
                  <TableCell>
                    <div className="font-medium text-sm">
                      {documentLabel(t, { slug: item.slug, title: item.title })}
                    </div>
                  </TableCell>
                  <TableCell><CountryBadge code={item.country_code} /></TableCell>
                  <TableCell>
                    <a
                      href={item.resolved_public_path || resolveDocumentPublicPath(item)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-mono text-primary hover:underline inline-flex items-center gap-1"
                    >
                      {item.resolved_public_path || resolveDocumentPublicPath(item)}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </TableCell>
                  <TableCell className="font-mono text-sm">v{item.current_version}</TableCell>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-amber-500" />
                      <span className="font-semibold text-amber-600 dark:text-amber-400">{item.users_pending}</span>
                    </div>
                  </TableCell>
                  <TableCell>
                    <span className="text-xs bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 px-2 py-0.5 rounded">
                      Re-acceptance required
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// TAB 4 — Country Coverage Matrix (Global / HU / IR)
// ─────────────────────────────────────────────────────────────────────────────
function DocumentInventory() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const { toast } = useToast();

  const { data: docs = [] } = useQuery<LegalDoc[]>({
    queryKey: ["/api/admin/legal/documents", "matrix"],
    queryFn: () => apiRequest("GET", "/api/admin/legal/documents").then((r) => r.json()),
  });

  const quickCloneMut = useMutation({
    mutationFn: ({ sourceDoc, target }: { sourceDoc: LegalDoc; target: "HU" | "IR" }) =>
      apiRequest("POST", `/api/admin/legal/documents/${sourceDoc.id}/clone`, {
        targetCountryCode: target,
        slug: sourceDoc.slug,
        publicRoute: sourceDoc.public_route || resolveDefaultPublicRoute(sourceDoc.doc_type, sourceDoc.slug),
      }).then((r) => r.json()),
    onSuccess: (_data, vars) => {
      toast({ title: t("legal_admin.target_draft_created", { target: vars.target, slug: vars.sourceDoc.slug, defaultValue: "Created {{target}} draft for {{slug}}" }) });
      qc.invalidateQueries({ queryKey: ["/api/admin/legal/documents"] });
    },
    onError: (e: any) => toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" }),
  });

  const published = docs.filter((d) => d.status === "published").length;
  const huOverrides = docs.filter((d) => d.country_code?.toUpperCase() === "HU").length;
  const irOverrides = docs.filter((d) => d.country_code?.toUpperCase() === "IR").length;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-green-600">{published}</div>
            <div className="text-xs text-muted-foreground">Total published documents</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-emerald-600">{huOverrides}</div>
            <div className="text-xs text-muted-foreground">Hungary (HU) specific documents</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-sky-600">{irOverrides}</div>
            <div className="text-xs text-muted-foreground">Iran (IR) specific documents</div>
          </CardContent>
        </Card>
      </div>

      <div className="rounded-md border overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Document type</TableHead>
              <TableHead>Default Live Page</TableHead>
              <TableHead>Global</TableHead>
              <TableHead>Hungary (HU)</TableHead>
              <TableHead>Iran (IR)</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {DOC_TYPES.map(({ value, label }) => {
              const globalDoc = docs.find((d) => d.doc_type === value && !d.country_code);
              const huDoc = docs.find((d) => d.doc_type === value && d.country_code?.toUpperCase() === "HU");
              const irDoc = docs.find((d) => d.doc_type === value && d.country_code?.toUpperCase() === "IR");
              const route = resolveDefaultPublicRoute(value, value);

              return (
                <TableRow key={value} data-testid={`row-inventory-${value}`}>
                  <TableCell className="text-sm font-medium">
                    {configText(t, `doc_type_${value}`, label)}
                  </TableCell>
                  <TableCell>
                    <a
                      href={route}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-xs font-mono text-primary hover:underline inline-flex items-center gap-1"
                    >
                      {route} <ExternalLink className="h-3 w-3" />
                    </a>
                  </TableCell>
                  <TableCell>
                    {globalDoc ? <StatusBadge status={globalDoc.status} /> : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell>
                    {huDoc ? (
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={huDoc.status} />
                        <a
                          href={resolveDocumentPublicPath(huDoc, "HU")}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary hover:underline"
                          title="Open HU page"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    ) : globalDoc ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-[11px] px-2"
                        disabled={quickCloneMut.isPending}
                        onClick={() => quickCloneMut.mutate({ sourceDoc: globalDoc, target: "HU" })}
                      >
                        + Create HU copy
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Uses fallback</span>
                    )}
                  </TableCell>
                  <TableCell>
                    {irDoc ? (
                      <div className="flex items-center gap-1.5">
                        <StatusBadge status={irDoc.status} />
                        <a
                          href={resolveDocumentPublicPath(irDoc, "IR")}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-primary hover:underline"
                          title="Open IR page"
                        >
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    ) : globalDoc ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 text-[11px] px-2"
                        disabled={quickCloneMut.isPending}
                        onClick={() => quickCloneMut.mutate({ sourceDoc: globalDoc, target: "IR" })}
                      >
                        + Create IR copy
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Uses fallback</span>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main Panel
// ─────────────────────────────────────────────────────────────────────────────
export function LegalCompliancePanel() {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState("registry");
  const [countryFilter, setCountryFilter] = useState<CountryFilter>("all");
  const [complianceCountry, setComplianceCountry] = useState<ComplianceCountryCode>("HU");

  const handleOpenComplianceCountry = (cc: ComplianceCountryCode) => {
    setComplianceCountry(cc);
    setActiveTab("country-settings");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <FileText className="h-6 w-6 text-primary" />
          <div>
            <h2 className="text-xl font-semibold">
              {configText(t, "legal_compliance", "Legal, Compliance & Data Management")}
            </h2>
            <p className="text-sm text-muted-foreground">
              Manage Global, Hungary (HU), and Iran (IR) legal documents, live page links, retention rules, and privacy requests.
            </p>
          </div>
        </div>
      </div>

      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList className="tabs-colorful tabs-warm flex flex-wrap h-auto w-full justify-start gap-1">
          <TabsTrigger value="registry" data-testid="tab-registry">
            <FileText className="h-4 w-4 mr-2" /> Document registry
          </TabsTrigger>
          <TabsTrigger value="country-settings" data-testid="tab-country-settings">
            <ShieldCheck className="h-4 w-4 mr-2" /> Country compliance & data (HU / IR)
          </TabsTrigger>
          <TabsTrigger value="acceptances" data-testid="tab-acceptances">
            <CheckCircle className="h-4 w-4 mr-2" /> Acceptance audit
          </TabsTrigger>
          <TabsTrigger value="pending" data-testid="tab-pending">
            <AlertTriangle className="h-4 w-4 mr-2" /> Re-acceptances
          </TabsTrigger>
          <TabsTrigger value="inventory" data-testid="tab-inventory">
            <BookOpen className="h-4 w-4 mr-2" /> Coverage matrix
          </TabsTrigger>
        </TabsList>

        <TabsContent value="registry" className="mt-6">
          <DocumentRegistry
            countryFilter={countryFilter}
            onCountryFilterChange={setCountryFilter}
            onOpenComplianceCountry={handleOpenComplianceCountry}
          />
        </TabsContent>
        <TabsContent value="country-settings" className="mt-6">
          <ComplianceCountrySettingsPanel
            selectedCountry={complianceCountry}
            onSelectCountry={setComplianceCountry}
          />
        </TabsContent>
        <TabsContent value="acceptances" className="mt-6">
          <AcceptanceAudit
            countryFilter={countryFilter}
            onCountryFilterChange={setCountryFilter}
          />
        </TabsContent>
        <TabsContent value="pending" className="mt-6">
          <PendingReacceptances countryFilter={countryFilter} />
        </TabsContent>
        <TabsContent value="inventory" className="mt-6">
          <DocumentInventory />
        </TabsContent>
      </Tabs>
    </div>
  );
}
