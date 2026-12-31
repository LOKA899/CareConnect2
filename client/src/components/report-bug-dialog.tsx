import { useState, useRef, useMemo, useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Bug, Upload, X } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Form, FormField, FormItem, FormLabel, FormControl, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import i18n from "@/lib/i18n";

type FormValues = {
  category: string;
  severity: string;
  title: string;
  description: string;
  stepsToReproduce?: string;
  includeDiagnostics: boolean;
};

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}

export function ReportBugDialog({ open, onOpenChange }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const schema = useMemo(
    () =>
      z.object({
        category: z.string().min(1),
        severity: z.string().min(1),
        title: z.string().min(5, t("bug_report_dialog.err_title_min")).max(200),
        description: z.string().min(10, t("bug_report_dialog.err_desc_min")).max(5000),
        stepsToReproduce: z.string().max(2000).optional(),
        includeDiagnostics: z.boolean().default(true),
      }),
    [t],
  );

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      category: "bug",
      severity: "medium",
      title: "",
      description: "",
      stepsToReproduce: "",
      includeDiagnostics: true,
    },
  });

  const resetDialogState = () => {
    form.reset();
    setScreenshot(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  useEffect(() => {
    if (!open) {
      resetDialogState();
    }
  }, [open]);

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      const fd = new FormData();
      fd.append("title", values.title.trim());
      fd.append("description", values.description.trim());
      fd.append("category", values.category);
      fd.append("severity", values.severity);
      if (values.stepsToReproduce?.trim()) {
        fd.append("stepsToReproduce", values.stepsToReproduce.trim());
      }
      fd.append("includeDiagnostics", String(values.includeDiagnostics));
      if (values.includeDiagnostics) {
        fd.append("pageUrl", window.location.href);
        fd.append("browserInfo", navigator.userAgent);
        fd.append("deviceInfo", `${window.screen.width}x${window.screen.height} ${navigator.platform}`);
      }
      if (screenshot) fd.append("screenshot", screenshot);

      const lang = String(
        i18n?.language ||
          (typeof localStorage !== "undefined" ? localStorage.getItem("i18nextLng") : "") ||
          "en",
      )
        .split("-")[0]
        .toLowerCase() || "en";

      const res = await fetch("/api/bug-reports", {
        method: "POST",
        credentials: "include",
        headers: {
          "X-App-Language": lang,
          "Accept-Language": lang,
        },
        body: fd,
      });
      if (!res.ok) {
        let message = t("bug_report_dialog.submit_failed_msg");
        try {
          const err = await res.json();
          if (err?.message) message = err.message;
        } catch {
          const text = await res.text().catch(() => "");
          if (text) message = text;
        }
        throw new Error(message);
      }
      return res.json();
    },
    onSuccess: (data) => {
      toast({
        title: t("bug_report_dialog.submitted_title"),
        description: t("bug_report_dialog.submitted_desc", {
          id: data.report?.id?.slice(0, 8).toUpperCase() || "",
        }),
      });
      queryClient.invalidateQueries({ queryKey: ["/api/bug-reports/my"] });
      queryClient.invalidateQueries({ queryKey: ["/api/admin/bug-reports"] });
      resetDialogState();
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast({
        variant: "destructive",
        title: t("bug_report_dialog.submit_failed_title"),
        description: err.message,
      });
    },
  });

  const onSubmit = (values: FormValues) => mutation.mutate(values);

  const removeScreenshot = () => {
    setScreenshot(null);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Bug className="h-5 w-5 text-orange-500" />
            {t("bug_report_dialog.title")}
          </DialogTitle>
          <DialogDescription>
            {t("bug_report_dialog.subtitle")}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <FormField control={form.control} name="category" render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("bug_report_dialog.category")}</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger data-testid="select-bug-category">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="bug">{t("bug_report_dialog.cat_bug")}</SelectItem>
                      <SelectItem value="ui_issue">{t("bug_report_dialog.cat_ui")}</SelectItem>
                      <SelectItem value="booking_issue">{t("bug_report_dialog.cat_booking")}</SelectItem>
                      <SelectItem value="payment_issue">{t("bug_report_dialog.cat_payment")}</SelectItem>
                      <SelectItem value="account_issue">{t("bug_report_dialog.cat_account")}</SelectItem>
                      <SelectItem value="service_issue">{t("bug_report_dialog.cat_service", "Service Issue")}</SelectItem>
                      <SelectItem value="performance_issue">{t("bug_report_dialog.cat_performance")}</SelectItem>
                      <SelectItem value="feature_request">{t("bug_report_dialog.cat_feature")}</SelectItem>
                      <SelectItem value="other">{t("bug_report_dialog.cat_other")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />

              <FormField control={form.control} name="severity" render={({ field }) => (
                <FormItem>
                  <FormLabel>{t("bug_report_dialog.severity")}</FormLabel>
                  <Select onValueChange={field.onChange} value={field.value}>
                    <FormControl>
                      <SelectTrigger data-testid="select-bug-severity">
                        <SelectValue />
                      </SelectTrigger>
                    </FormControl>
                    <SelectContent>
                      <SelectItem value="low">{t("bug_report_dialog.sev_low")}</SelectItem>
                      <SelectItem value="medium">{t("bug_report_dialog.sev_medium")}</SelectItem>
                      <SelectItem value="high">{t("bug_report_dialog.sev_high")}</SelectItem>
                      <SelectItem value="critical">{t("bug_report_dialog.sev_critical")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <FormMessage />
                </FormItem>
              )} />
            </div>

            <FormField control={form.control} name="title" render={({ field }) => (
              <FormItem>
                <FormLabel>{t("bug_report_dialog.field_title")} <span className="text-destructive">*</span></FormLabel>
                <FormControl>
                  <Input placeholder={t("bug_report_dialog.title_placeholder")} data-testid="input-bug-title" {...field} />
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="description" render={({ field }) => (
              <FormItem>
                <FormLabel>{t("bug_report_dialog.field_desc")} <span className="text-destructive">*</span></FormLabel>
                <FormControl>
                  <Textarea
                    placeholder={t("bug_report_dialog.desc_placeholder")}
                    className="min-h-[100px]"
                    data-testid="textarea-bug-description"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />

            <FormField control={form.control} name="stepsToReproduce" render={({ field }) => (
              <FormItem>
                <FormLabel>
                  {t("bug_report_dialog.field_steps")}{" "}
                  <span className="text-muted-foreground text-xs">({t("bug_report_dialog.optional")})</span>
                </FormLabel>
                <FormControl>
                  <Textarea
                    placeholder={t("bug_report_dialog.steps_placeholder")}
                    className="min-h-[80px]"
                    data-testid="textarea-bug-steps"
                    {...field}
                  />
                </FormControl>
                <FormMessage />
              </FormItem>
            )} />

            {/* Screenshot upload */}
            <div className="space-y-2">
              <label className="text-sm font-medium">
                {t("bug_report_dialog.screenshot")}{" "}
                <span className="text-muted-foreground text-xs">({t("bug_report_dialog.screenshot_hint")})</span>
              </label>
              {!screenshot ? (
                <div
                  className="border-2 border-dashed border-muted-foreground/25 rounded-lg p-4 text-center cursor-pointer hover:border-primary/40 transition-colors"
                  onClick={() => fileRef.current?.click()}
                  data-testid="upload-bug-screenshot"
                >
                  <Upload className="h-5 w-5 mx-auto mb-1 text-muted-foreground" />
                  <p className="text-xs text-muted-foreground">{t("bug_report_dialog.upload_hint")}</p>
                </div>
              ) : (
                <div className="flex items-center gap-2 p-2 bg-muted rounded-lg text-sm">
                  <span className="flex-1 truncate">{screenshot.name}</span>
                  <Button type="button" variant="ghost" size="icon" className="h-6 w-6" onClick={removeScreenshot}>
                    <X className="h-3 w-3" />
                  </Button>
                </div>
              )}
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/jpg,image/webp,application/pdf"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file && file.size <= 5 * 1024 * 1024) setScreenshot(file);
                  else if (file) toast({
                    variant: "destructive",
                    title: t("bug_report_dialog.file_too_large"),
                    description: t("bug_report_dialog.max_size"),
                  });
                }}
              />
            </div>

            <FormField control={form.control} name="includeDiagnostics" render={({ field }) => (
              <FormItem className="flex items-center justify-between p-3 bg-muted/50 rounded-lg gap-3">
                <div>
                  <FormLabel className="text-sm font-medium">{t("bug_report_dialog.include_diagnostics")}</FormLabel>
                  <p className="text-xs text-muted-foreground mt-0.5">{t("bug_report_dialog.diagnostics_hint")}</p>
                </div>
                <FormControl>
                  <Switch checked={field.value} onCheckedChange={field.onChange} data-testid="toggle-bug-diagnostics" />
                </FormControl>
              </FormItem>
            )} />

            <div className="flex gap-2 pt-2">
              <Button type="button" variant="outline" className="flex-1" onClick={() => onOpenChange(false)} data-testid="button-cancel-bug">
                {t("common.cancel", "Cancel")}
              </Button>
              <Button type="submit" className="flex-1" disabled={mutation.isPending} data-testid="button-submit-bug">
                {mutation.isPending ? t("bug_report_dialog.submitting") : t("bug_report_dialog.submit")}
              </Button>
            </div>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
