import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { insertSupportTicketSchema } from "@shared/schema";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { showErrorModal } from "@/components/error-modal";
import { Mail, Phone, MapPin, CheckCircle2, Loader2, Send } from "lucide-react";
import { useTranslation } from "react-i18next";

export function ContactForm() {
  const { t } = useTranslation();
  const [submitted, setSubmitted] = useState(false);

  const form = useForm({
    resolver: zodResolver(insertSupportTicketSchema),
    defaultValues: {
      name: "",
      mobileNumber: "",
      location: "",
      subject: "",
      description: "",
      priority: "medium",
    },
  });

  const mutation = useMutation({
    mutationFn: async (values: any) => {
      const res = await apiRequest("POST", "/api/support/tickets", values);
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({ message: t("contact.unknown_error") }));
        throw new Error(errorData.message || t("contact.send_failed"));
      }
      return res.json();
    },
    onSuccess: () => {
      setSubmitted(true);
      form.reset();
    },
    onError: (error: Error) => {
      showErrorModal({
        title: t("contact.error"),
        description: error.message,
        context: "contact-form.submit",
      });
    },
  });

  return (
    <section className="py-14 sm:py-16 border-t bg-background" id="contact">
      <div className="container mx-auto px-4">
        <div className="max-w-5xl mx-auto">
          <div className="max-w-2xl mb-10">
            <p className="text-xs font-semibold tracking-wide text-primary uppercase mb-2">
              {t("contact.eyebrow", "Care Coordination")}
            </p>
            <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-foreground text-balance">
              {t("contact.title")}
            </h2>
            <p className="text-muted-foreground mt-2 text-base">{t("contact.subtitle")}</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
            <div className="md:col-span-5 space-y-4">
              {[
                {
                  icon: Mail,
                  title: t("contact.email_us"),
                  lines: ["Info@GoldenLife.Health", "Admin@GoldenLife.Health"],
                },
                {
                  icon: Phone,
                  title: t("contact.call_us"),
                  lines: ["+36702370103"],
                },
                {
                  icon: MapPin,
                  title: t("contact.visit_us"),
                  lines: ["Hungary, 3060 Pásztó, Semmelweis utca 10"],
                },
              ].map(({ icon: Icon, title, lines }) => (
                <div
                  key={title}
                  className="flex items-start gap-3.5 rounded-2xl border border-border/80 bg-card p-4"
                >
                  <div className="h-10 w-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="font-semibold text-sm text-foreground mb-0.5">{title}</h4>
                    {lines.map((line) => (
                      <p key={line} className="text-muted-foreground text-sm break-words">{line}</p>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="md:col-span-7">
              {submitted ? (
                <div className="rounded-2xl border border-border/80 bg-card p-8 flex flex-col items-center justify-center text-center gap-4 min-h-[320px]">
                  <div className="rounded-xl bg-emerald-100 dark:bg-emerald-950/60 p-3.5">
                    <CheckCircle2 className="h-8 w-8 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-foreground mb-1.5">{t("contact.message_sent")}</h3>
                    <p className="text-muted-foreground text-sm max-w-xs mx-auto">
                      {t("contact.message_sent_desc")}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setSubmitted(false)}
                    className="rounded-xl mt-1"
                    data-testid="button-contact-send-another"
                  >
                    {t("contact.send_another", "Send another message")}
                  </Button>
                </div>
              ) : (
                <div className="rounded-2xl border border-border/80 bg-card p-6">
                  <Form {...form}>
                    <form onSubmit={form.handleSubmit((data) => mutation.mutate(data))} className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <FormField
                          control={form.control}
                          name="name"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t("contact.full_name")}</FormLabel>
                              <FormControl>
                                <Input placeholder={t("contact.full_name_placeholder")} {...field} data-testid="input-contact-name" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="mobileNumber"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>{t("contact.mobile_number")}</FormLabel>
                              <FormControl>
                                <Input placeholder={t("contact.mobile_placeholder")} {...field} data-testid="input-contact-mobile" />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                      <FormField
                        control={form.control}
                        name="location"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t("contact.location")}</FormLabel>
                            <FormControl>
                              <Input placeholder={t("contact.location_placeholder")} {...field} data-testid="input-contact-location" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="subject"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t("contact.subject")}</FormLabel>
                            <FormControl>
                              <Input placeholder={t("contact.subject_placeholder")} {...field} data-testid="input-contact-subject" />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <FormField
                        control={form.control}
                        name="description"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{t("contact.message")}</FormLabel>
                            <FormControl>
                              <Textarea
                                placeholder={t("contact.message_placeholder")}
                                className="min-h-[110px] resize-none"
                                {...field}
                                data-testid="input-contact-description"
                              />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <Button
                        type="submit"
                        className="w-full rounded-xl gap-2 min-h-[44px]"
                        disabled={mutation.isPending}
                        data-testid="button-contact-submit"
                      >
                        {mutation.isPending ? (
                          <>
                            <Loader2 className="h-4 w-4 animate-spin" />
                            {t("contact.sending")}
                          </>
                        ) : (
                          <>
                            <Send className="h-4 w-4" />
                            {t("contact.send_message")}
                          </>
                        )}
                      </Button>
                    </form>
                  </Form>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
