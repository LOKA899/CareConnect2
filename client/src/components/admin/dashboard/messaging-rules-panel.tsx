import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  MessageCircle,
  MessageSquare,
  RotateCcw,
  Save,
  Search,
  Sparkles,
} from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import {
  type EventMessagingRule,
  type MessagingCategory,
  type MessagingEventCatalogItem,
  type MessagingEventKey,
  type MessagingLang,
  type MessagingRulesConfig,
  renderMessagingTemplate,
} from "@shared/messaging-rules";

interface MessagingRulesResponse {
  rules: MessagingRulesConfig;
  catalog: MessagingEventCatalogItem[];
  capabilities: {
    sms: boolean;
    whatsapp: boolean;
  };
}

const CATEGORIES: Array<"ALL" | MessagingCategory> = [
  "ALL",
  "Appointments",
  "Telehealth",
  "Waitlist",
  "Payments & Billing",
  "Reviews & Support",
];

const LANGS: Array<{ code: MessagingLang; label: string }> = [
  { code: "en", label: "English (EN)" },
  { code: "hu", label: "Hungarian (HU)" },
  { code: "fa", label: "Persian (FA)" },
];

function hasCustomTemplate(rule?: EventMessagingRule): boolean {
  if (!rule) return false;
  const smsHas = Object.values(rule.smsTemplates || {}).some((v) => Boolean(v && v.trim()));
  const waHas = Object.values(rule.whatsappTemplates || {}).some((v) => Boolean(v && v.trim()));
  return smsHas || waHas;
}

function estimateSmsSegments(text: string): number {
  if (!text.length) return 0;
  const hasUnicode = /[^\x00-\x7F]/.test(text);
  const single = hasUnicode ? 70 : 160;
  const multi = hasUnicode ? 67 : 153;
  if (text.length <= single) return 1;
  return Math.ceil(text.length / multi);
}

export function MessagingRulesPanel() {
  const { t } = useTranslation();
  const { toast } = useToast();

  const { data, isLoading } = useQuery<MessagingRulesResponse>({
    queryKey: ["/api/admin/messaging-rules"],
  });

  const [draft, setDraft] = useState<MessagingRulesConfig | null>(null);
  const [savedSnapshot, setSavedSnapshot] = useState<string>("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<"ALL" | MessagingCategory>("ALL");
  const [statusFilter, setStatusFilter] = useState<"all" | "enabled" | "custom">("all");
  const [expandedKey, setExpandedKey] = useState<MessagingEventKey | null>(null);
  const [editorChannel, setEditorChannel] = useState<"sms" | "whatsapp">("sms");
  const [editorLang, setEditorLang] = useState<MessagingLang>("en");

  useEffect(() => {
    if (!data?.rules) return;
    setDraft(data.rules);
    setSavedSnapshot(JSON.stringify(data.rules));
  }, [data]);

  const isDirty = useMemo(
    () => Boolean(draft && savedSnapshot && JSON.stringify(draft) !== savedSnapshot),
    [draft, savedSnapshot],
  );

  const saveMut = useMutation({
    mutationFn: async (payload: MessagingRulesConfig) => {
      const res = await apiRequest("PUT", "/api/admin/messaging-rules", payload);
      return res.json() as Promise<MessagingRulesResponse>;
    },
    onSuccess: (saved) => {
      setDraft(saved.rules);
      setSavedSnapshot(JSON.stringify(saved.rules));
      queryClient.setQueryData(["/api/admin/messaging-rules"], saved);
      toast({
        title: t("admin.messaging_rules_saved", "Messaging settings saved"),
        description: t(
          "admin.messaging_rules_saved_desc",
          "SMS and WhatsApp rules and message formats are now active.",
        ),
      });
    },
    onError: (err: any) => {
      toast({
        title: t("admin.messaging_rules_save_failed", "Failed to save messaging settings"),
        description: err?.message || t("common.try_again", "Please try again."),
        variant: "destructive",
      });
    },
  });

  const catalog = data?.catalog ?? [];
  const capabilities = data?.capabilities ?? { sms: false, whatsapp: false };

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    return catalog.filter((item) => {
      if (categoryFilter !== "ALL" && item.category !== categoryFilter) return false;
      const rule = draft?.events?.[item.key];
      if (statusFilter === "enabled" && !rule?.smsEnabled && !rule?.whatsappEnabled) return false;
      if (statusFilter === "custom" && !hasCustomTemplate(rule)) return false;
      if (q) {
        const hay = `${item.label} ${item.key} ${item.description} ${item.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog, search, categoryFilter, statusFilter, draft]);

  const updateEventRule = (
    key: MessagingEventKey,
    updater: (current: EventMessagingRule) => EventMessagingRule,
  ) => {
    setDraft((prev) => {
      if (!prev) return prev;
      const current = prev.events[key];
      if (!current) return prev;
      return {
        ...prev,
        events: {
          ...prev.events,
          [key]: updater(current),
        },
      };
    });
  };

  const setTemplateText = (
    key: MessagingEventKey,
    channel: "sms" | "whatsapp",
    lang: MessagingLang,
    value: string,
  ) => {
    updateEventRule(key, (curr) => {
      const field = channel === "whatsapp" ? "whatsappTemplates" : "smsTemplates";
      const nextMap = { ...curr[field] };
      if (value) nextMap[lang] = value;
      else delete nextMap[lang];
      return { ...curr, [field]: nextMap };
    });
  };

  if (isLoading || !draft) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="h-7 w-7 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-6" data-testid="panel-messaging-rules">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="p-2 rounded-lg bg-primary/10 shrink-0">
            <MessageSquare className="h-6 w-6 text-primary" />
          </div>
          <div>
            <h2 className="text-xl font-bold">
              {t("admin.messaging_rules_title", "SMS & WhatsApp Notifications")}
            </h2>
            <p className="text-sm text-muted-foreground">
              {t(
                "admin.messaging_rules_desc",
                "Choose which notifications are sent via SMS or WhatsApp, disable any notification type, and customize message formats per language.",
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
                if (savedSnapshot) setDraft(JSON.parse(savedSnapshot));
              }}
              data-testid="button-messaging-reset"
            >
              <RotateCcw className="h-4 w-4 me-1.5" />
              {t("common.reset", "Reset")}
            </Button>
          )}
          <Button
            type="button"
            disabled={saveMut.isPending || !isDirty}
            onClick={() => saveMut.mutate(draft)}
            data-testid="button-messaging-save"
          >
            {saveMut.isPending ? (
              <Loader2 className="h-4 w-4 me-1.5 animate-spin" />
            ) : (
              <Save className="h-4 w-4 me-1.5" />
            )}
            {t("common.save_changes", "Save changes")}
          </Button>
        </div>
      </div>

      {/* Master channel switches */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="p-4 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <MessageSquare className="h-4 w-4 text-primary" />
                <span className="font-semibold text-sm">
                  {t("admin.messaging_master_sms", "SMS Notifications")}
                </span>
                <Badge variant={capabilities.sms ? "default" : "secondary"} className="text-[10px]">
                  {capabilities.sms
                    ? t("admin.messaging_provider_ready", "Twilio ready")
                    : t("admin.messaging_provider_missing", "Twilio not configured")}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "admin.messaging_master_sms_desc",
                  "Master switch for all outbound SMS notifications. Turn off to stop every SMS message.",
                )}
              </p>
            </div>
            <Switch
              checked={draft.smsEnabled}
              onCheckedChange={(checked) => setDraft((prev) => (prev ? { ...prev, smsEnabled: checked } : prev))}
              data-testid="switch-master-sms"
            />
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-4 flex items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <MessageCircle className="h-4 w-4 text-emerald-600" />
                <span className="font-semibold text-sm">
                  {t("admin.messaging_master_whatsapp", "WhatsApp Notifications")}
                </span>
                <Badge variant={capabilities.whatsapp ? "default" : "secondary"} className="text-[10px]">
                  {capabilities.whatsapp
                    ? t("admin.messaging_provider_ready", "Twilio ready")
                    : t("admin.messaging_provider_missing", "Twilio not configured")}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "admin.messaging_master_whatsapp_desc",
                  "Master switch for all outbound WhatsApp messages via Twilio WhatsApp Business.",
                )}
              </p>
            </div>
            <Switch
              checked={draft.whatsappEnabled}
              onCheckedChange={(checked) =>
                setDraft((prev) => (prev ? { ...prev, whatsappEnabled: checked } : prev))
              }
              data-testid="switch-master-whatsapp"
            />
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {t("admin.messaging_event_rules", "Notification rules & message formats")}
          </CardTitle>
          <CardDescription>
            {t(
              "admin.messaging_event_rules_desc",
              "Toggle SMS and WhatsApp per notification. Leave a custom format blank to use the default localized message.",
            )}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-[1fr_200px_180px] gap-3">
            <div className="relative">
              <Search className="h-4 w-4 text-muted-foreground absolute start-3 top-1/2 -translate-y-1/2" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("admin.messaging_search_placeholder", "Search notifications…")}
                className="ps-9 h-9 text-sm"
                data-testid="input-messaging-search"
              />
            </div>
            <Select
              value={categoryFilter}
              onValueChange={(v) => setCategoryFilter(v as "ALL" | MessagingCategory)}
            >
              <SelectTrigger className="h-9 text-sm" data-testid="select-messaging-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CATEGORIES.map((cat) => (
                  <SelectItem key={cat} value={cat}>
                    {cat === "ALL" ? t("common.all_categories", "All categories") : cat}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as "all" | "enabled" | "custom")}
            >
              <SelectTrigger className="h-9 text-sm" data-testid="select-messaging-status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t("admin.messaging_filter_all", "All events")}</SelectItem>
                <SelectItem value="enabled">{t("admin.messaging_filter_enabled", "SMS / WA enabled")}</SelectItem>
                <SelectItem value="custom">{t("admin.messaging_filter_custom", "Custom format set")}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2.5">
            {filteredCatalog.length === 0 ? (
              <div className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
                {t("admin.messaging_no_matches", "No notifications match your filters.")}
              </div>
            ) : (
              filteredCatalog.map((item) => {
                const rule = draft.events[item.key];
                const isExpanded = expandedKey === item.key;
                const customSet = hasCustomTemplate(rule);
                const templateField = editorChannel === "whatsapp" ? "whatsappTemplates" : "smsTemplates";
                const currentText = rule?.[templateField]?.[editorLang] ?? "";
                const previewText = currentText
                  ? renderMessagingTemplate(currentText, item.sampleVars)
                  : "";
                const smsSegments = editorChannel === "sms" ? estimateSmsSegments(previewText) : 0;

                return (
                  <div
                    key={item.key}
                    className="rounded-lg border bg-card overflow-hidden"
                    data-testid={`row-messaging-event-${item.key}`}
                  >
                    <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold">{item.label}</span>
                          <Badge variant="outline" className="text-[10px]">
                            {item.category}
                          </Badge>
                          {customSet && (
                            <Badge variant="secondary" className="text-[10px] gap-1">
                              <Sparkles className="h-2.5 w-2.5" />
                              {t("admin.messaging_custom_format", "Custom format")}
                            </Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">{item.description}</p>
                        <p className="text-[10px] font-mono text-muted-foreground/80">{item.key}</p>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="flex items-center gap-2">
                          <Label
                            htmlFor={`sms-${item.key}`}
                            className={`text-xs cursor-pointer ${!draft.smsEnabled ? "text-muted-foreground" : ""}`}
                          >
                            SMS
                          </Label>
                          <Switch
                            id={`sms-${item.key}`}
                            checked={Boolean(rule?.smsEnabled)}
                            onCheckedChange={(checked) =>
                              updateEventRule(item.key, (c) => ({ ...c, smsEnabled: checked }))
                            }
                            data-testid={`switch-sms-${item.key}`}
                          />
                        </div>

                        <div className="flex items-center gap-2">
                          <Label
                            htmlFor={`wa-${item.key}`}
                            className={`text-xs cursor-pointer ${!draft.whatsappEnabled ? "text-muted-foreground" : ""}`}
                          >
                            WhatsApp
                          </Label>
                          <Switch
                            id={`wa-${item.key}`}
                            checked={Boolean(rule?.whatsappEnabled)}
                            onCheckedChange={(checked) =>
                              updateEventRule(item.key, (c) => ({ ...c, whatsappEnabled: checked }))
                            }
                            data-testid={`switch-wa-${item.key}`}
                          />
                        </div>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs"
                          onClick={() => setExpandedKey(isExpanded ? null : item.key)}
                          data-testid={`button-edit-format-${item.key}`}
                        >
                          {t("admin.messaging_format", "Format")}
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5 ms-1" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5 ms-1" />
                          )}
                        </Button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="border-t bg-muted/30 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant={editorChannel === "sms" ? "default" : "outline"}
                              className="h-7 text-xs"
                              onClick={() => setEditorChannel("sms")}
                              data-testid={`tab-editor-sms-${item.key}`}
                            >
                              <MessageSquare className="h-3.5 w-3.5 me-1" />
                              SMS
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant={editorChannel === "whatsapp" ? "default" : "outline"}
                              className="h-7 text-xs"
                              onClick={() => setEditorChannel("whatsapp")}
                              data-testid={`tab-editor-wa-${item.key}`}
                            >
                              <MessageCircle className="h-3.5 w-3.5 me-1" />
                              WhatsApp
                            </Button>
                          </div>

                          <div className="flex items-center gap-2">
                            <Select value={editorLang} onValueChange={(v) => setEditorLang(v as MessagingLang)}>
                              <SelectTrigger className="h-7 w-[150px] text-xs" data-testid={`select-editor-lang-${item.key}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {LANGS.map((l) => (
                                  <SelectItem key={l.code} value={l.code}>
                                    {l.label}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            {currentText && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="h-7 text-xs"
                                onClick={() => setTemplateText(item.key, editorChannel, editorLang, "")}
                                data-testid={`button-reset-template-${item.key}`}
                              >
                                {t("admin.messaging_use_default", "Use default")}
                              </Button>
                            )}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[11px] text-muted-foreground me-1">
                              {t("admin.messaging_insert_var", "Insert variable:")}
                            </span>
                            {item.variables.map((v) => (
                              <Button
                                key={v}
                                type="button"
                                variant="secondary"
                                size="sm"
                                className="h-6 px-2 text-[11px] font-mono"
                                onClick={() =>
                                  setTemplateText(
                                    item.key,
                                    editorChannel,
                                    editorLang,
                                    `${currentText}${currentText && !currentText.endsWith(" ") ? " " : ""}{{${v}}}`,
                                  )
                                }
                              >
                                {`{{${v}}}`}
                              </Button>
                            ))}
                          </div>

                          <Textarea
                            value={currentText}
                            onChange={(e) => setTemplateText(item.key, editorChannel, editorLang, e.target.value)}
                            rows={3}
                            maxLength={1000}
                            dir={editorLang === "fa" ? "rtl" : "ltr"}
                            placeholder={
                              editorChannel === "whatsapp"
                                ? t(
                                    "admin.messaging_wa_placeholder",
                                    "Leave blank to reuse the SMS format or built-in localized message…",
                                  )
                                : t(
                                    "admin.messaging_sms_placeholder",
                                    "Leave blank to use the built-in localized message…",
                                  )
                            }
                            className="text-xs bg-background"
                            data-testid={`textarea-template-${item.key}`}
                          />

                          <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                            <span>{currentText.length} / 1000</span>
                            {editorChannel === "sms" && currentText && (
                              <span>
                                {t("admin.messaging_sms_segments", {
                                  count: smsSegments,
                                  defaultValue: "~{{count}} SMS segment(s) with sample data",
                                })}
                              </span>
                            )}
                          </div>
                        </div>

                        {previewText && (
                          <div className="rounded-md border bg-background p-2.5 space-y-1">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                              {t("admin.messaging_preview", "Sample preview")}
                            </p>
                            <p
                              className="text-xs whitespace-pre-wrap"
                              dir={editorLang === "fa" ? "rtl" : "ltr"}
                            >
                              {previewText}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
