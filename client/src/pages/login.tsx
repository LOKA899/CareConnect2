import { useEffect, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { motion, AnimatePresence } from "framer-motion";
import { Header } from "@/components/header";
import { Footer } from "@/components/footer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { useToast } from "@/hooks/use-toast";
import { showErrorModal } from "@/components/error-modal";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { useAuth } from "@/lib/auth";
import { useSiteBranding } from "@/hooks/use-site-branding";
import { Loader2, Stethoscope, Eye, EyeOff, ShieldCheck, ArrowLeft, Mail, Smartphone, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { AccountStatusModal, type AccountStatusKind } from "@/components/account-status-modal";
import { GoogleAuthButton } from "@/components/google-auth-button";
import { getSafeRedirectTarget } from "@/lib/navigation";
import { localizeErrorMessage } from "@shared/error-localization";
import { toAsciiDigits } from "@shared/phone";

export default function Login() {
  const { t, i18n } = useTranslation();
  const [, navigate] = useLocation();
  const searchParams = useSearch();
  const params = new URLSearchParams(searchParams);
  const rawRedirect = params.get("redirect");

  const { user, isAuthenticated, isLoading: authLoading, login, resendOtp, refreshUser } = useAuth();
  const { data: branding } = useSiteBranding();
  const [authLogoFailed, setAuthLogoFailed] = useState(false);
  const { toast } = useToast();
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    setAuthLogoFailed(false);
  }, [branding?.authLogoUrl]);
  const [unverifiedModal, setUnverifiedModal] = useState<{
    open: boolean;
    email: string;
    userId?: string;
  }>({ open: false, email: "" });
  const [resending, setResending] = useState(false);
  const [statusModal, setStatusModal] = useState<{
    open: boolean;
    kind: AccountStatusKind;
    reason?: string | null;
    email?: string;
  }>({ open: false, kind: "ACCOUNT_SUSPENDED" });

  // ── MFA challenge & forced enrollment state ───────────────────────────────
  const [mfaState, setMfaState] = useState<{
    required: boolean;
    setupRequired: boolean;
    mfaToken: string;
    methods: Array<"totp" | "email">;
    activeMethod: "totp" | "email" | "recovery";
    code: string;
    submitting: boolean;
    sendingEmail: boolean;
    emailSent: boolean;
    emailCooldown: number;
    error: string | null;
    enrollSecret: string;
    enrollQr: string;
    enrollLoading: boolean;
    recoveryCodes: string[] | null;
  }>({
    required: false,
    setupRequired: false,
    mfaToken: "",
    methods: ["totp"],
    activeMethod: "totp",
    code: "",
    submitting: false,
    sendingEmail: false,
    emailSent: false,
    emailCooldown: 0,
    error: null,
    enrollSecret: "",
    enrollQr: "",
    enrollLoading: false,
    recoveryCodes: null,
  });

  const openMfaFlow = (
    mfaToken: string,
    meta?: { mfaMethods?: Array<"totp" | "email">; mfaSetupRequired?: boolean },
  ) => {
    const methods: Array<"totp" | "email"> =
      meta?.mfaMethods && meta.mfaMethods.length > 0 ? meta.mfaMethods : ["totp"];
    setMfaState({
      required: true,
      setupRequired: Boolean(meta?.mfaSetupRequired),
      mfaToken,
      methods,
      activeMethod: methods[0] || "totp",
      code: "",
      submitting: false,
      sendingEmail: false,
      emailSent: false,
      emailCooldown: 0,
      error: null,
      enrollSecret: "",
      enrollQr: "",
      enrollLoading: false,
      recoveryCodes: null,
    });
  };

  useEffect(() => {
    if (mfaState.emailCooldown <= 0) return;
    const tId = window.setInterval(() => {
      setMfaState((s) => ({ ...s, emailCooldown: s.emailCooldown > 1 ? s.emailCooldown - 1 : 0 }));
    }, 1000);
    return () => window.clearInterval(tId);
  }, [mfaState.emailCooldown]);

  useEffect(() => {
    if (!mfaState.required || !mfaState.setupRequired || !mfaState.mfaToken || mfaState.enrollQr || mfaState.recoveryCodes) {
      return;
    }
    let cancelled = false;
    setMfaState((s) => ({ ...s, enrollLoading: true, error: null }));
    fetch("/api/auth/mfa/enroll/setup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mfa_token: mfaState.mfaToken }),
      credentials: "include",
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) {
          setMfaState((s) => ({
            ...s,
            enrollLoading: false,
            error: data?.error || data?.message || "Failed to initialize Google Authenticator setup.",
          }));
          return;
        }
        setMfaState((s) => ({
          ...s,
          enrollLoading: false,
          enrollSecret: data.secret || "",
          enrollQr: data.qrCodeDataUrl || "",
        }));
      })
      .catch(() => {
        if (!cancelled) {
          setMfaState((s) => ({ ...s, enrollLoading: false, error: t("admin.admin_login_network_error") }));
        }
      });
    return () => { cancelled = true; };
  }, [mfaState.required, mfaState.setupRequired, mfaState.mfaToken, mfaState.enrollQr, mfaState.recoveryCodes, t]);

  const loginSchema = z.object({
    email: z.string().email(t("validation.invalid_email")),
    password: z.string().min(6, t("validation.password_min")),
  });

  type LoginFormData = z.infer<typeof loginSchema>;

  const form = useForm<LoginFormData>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  const handleResendCode = async () => {
    if (!unverifiedModal.userId) return;
    setResending(true);
    try {
      await resendOtp(unverifiedModal.userId);
      toast({
        title: t("auth.code_sent", "Verification code sent"),
        description: t("auth.check_email", "Check your inbox for the 6-digit code."),
      });
      navigate(`/verify-email?userId=${unverifiedModal.userId}`);
      setUnverifiedModal({ open: false, email: "" });
    } catch (e: any) {
      toast({ title: t("common.error", "Error"), description: e.message, variant: "destructive" });
    } finally {
      setResending(false);
    }
  };

  const onSubmit = async (data: LoginFormData) => {
    setIsLoading(true);
    try {
      const result = await login(data.email, data.password);

      // MFA required — show challenge or forced enrollment screen
      if (result && "mfaRequired" in result && result.mfaRequired) {
        openMfaFlow(result.mfaToken, {
          mfaMethods: result.mfaMethods,
          mfaSetupRequired: result.mfaSetupRequired,
        });
        return;
      }

      const signedInRole = result && "user" in result ? result.user?.role : user?.role;
      toast({ title: t("common.welcome_back"), description: t("auth.login_success") });
      navigate(getSafeRedirectTarget(rawRedirect, signedInRole), { replace: true });
    } catch (error: any) {
      const code: string | undefined = error?.code;
      const blockedCodes = new Set([
        "ACCOUNT_SUSPENDED", "PROVIDER_PENDING_APPROVAL",
        "PROVIDER_SUSPENDED", "PROVIDER_REJECTED",
      ]);
      if (code && blockedCodes.has(code)) {
        setStatusModal({ open: true, kind: code as AccountStatusKind, reason: error?.reason ?? null, email: data.email });
      } else if (error.message?.includes("verify your email") || error.details?.isEmailVerified === false) {
        setUnverifiedModal({ open: true, email: data.email, userId: error.details?.userId });
      } else {
        const activeLang = (i18n.language || "en").split("-")[0];
        showErrorModal({
          title: t("auth.login_failed"),
          description: error.message
            ? localizeErrorMessage(error.message, activeLang)
            : t("auth.invalid_credentials"),
          context: "login.invalidCredentials",
        });
      }
    } finally {
      setIsLoading(false);
    }
  };

  // ── Send Email OTP backup code ────────────────────────────────────────────
  const handleSendMfaEmailCode = async () => {
    setMfaState((s) => ({ ...s, sendingEmail: true, error: null }));
    try {
      const activeLang = (i18n.language || "en").split("-")[0];
      const res = await fetch("/api/auth/mfa/email/send", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-App-Language": activeLang,
          "Accept-Language": activeLang,
        },
        body: JSON.stringify({ mfa_token: mfaState.mfaToken }),
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setMfaState((s) => ({
          ...s,
          sendingEmail: false,
          error: data?.error || data?.message || "Failed to send email code.",
        }));
        return;
      }
      setMfaState((s) => ({
        ...s,
        sendingEmail: false,
        emailSent: true,
        emailCooldown: 60,
        error: null,
      }));
      toast({ title: t("auth.code_sent", "Verification code sent"), description: t("auth.check_email", "Check your inbox for the 6-digit code.") });
    } catch {
      setMfaState((s) => ({ ...s, sendingEmail: false, error: t("admin.admin_login_network_error") }));
    }
  };

  // ── MFA challenge / forced enrollment submit ──────────────────────────────
  const handleMfaSubmit = async () => {
    const raw = mfaState.code.trim();
    if (!raw) return;
    setMfaState((s) => ({ ...s, submitting: true, error: null }));
    try {
      let endpoint = "/api/auth/mfa/challenge";
      let body: Record<string, string> = { mfa_token: mfaState.mfaToken, code: toAsciiDigits(raw) };

      if (mfaState.setupRequired) {
        endpoint = "/api/auth/mfa/enroll/verify";
      } else if (mfaState.activeMethod === "recovery") {
        endpoint = "/api/auth/mfa/recovery";
        body = { mfa_token: mfaState.mfaToken, recovery_code: toAsciiDigits(raw).toUpperCase() };
      } else if (mfaState.activeMethod === "email") {
        endpoint = "/api/auth/mfa/email/verify";
      }

      const activeLang = (i18n.language || "en").split("-")[0];
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-App-Language": activeLang,
          "Accept-Language": activeLang,
        },
        body: JSON.stringify(body),
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        const rawErr = data?.error || data?.message;
        setMfaState((s) => ({
          ...s,
          submitting: false,
          error: rawErr ? localizeErrorMessage(rawErr, activeLang) : t("admin.admin_login_invalid_code"),
        }));
        return;
      }

      const refreshedUser = await refreshUser();

      // If this was forced enrollment, show one-time recovery codes before navigating
      if (mfaState.setupRequired && Array.isArray(data?.recoveryCodes) && data.recoveryCodes.length > 0) {
        setMfaState((s) => ({
          ...s,
          submitting: false,
          recoveryCodes: data.recoveryCodes,
          error: null,
        }));
        return;
      }

      toast({ title: t("admin.admin_login_signed_in"), description: t("common.welcome_back") });
      navigate(getSafeRedirectTarget(rawRedirect, refreshedUser?.role ?? user?.role), { replace: true });
    } catch {
      setMfaState((s) => ({ ...s, submitting: false, error: t("admin.admin_login_network_error") }));
    }
  };

  useEffect(() => {
    if (!authLoading && isAuthenticated && user && !mfaState.required) {
      navigate(getSafeRedirectTarget(rawRedirect, user.role), { replace: true });
    }
  }, [authLoading, isAuthenticated, user, mfaState.required, rawRedirect, navigate]);

  if (!authLoading && isAuthenticated && user && !mfaState.required) {
    return null;
  }

  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <Header />

      <main className="flex-1 flex items-center justify-center py-8 sm:py-12 px-4 relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-primary/[0.06] via-background to-background" />

        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="w-full max-w-md"
        >
          <AnimatePresence mode="wait">
            {mfaState.required ? (
              // ── MFA Challenge / Forced Setup Screen ─────────────────────────────
              <motion.div
                key="mfa"
                initial={{ opacity: 0, x: 16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -16 }}
                transition={{ duration: 0.25 }}
              >
                <div className="rounded-2xl border border-border/80 bg-card p-6 sm:p-8 shadow-sm">
                  <div className="flex flex-col items-center mb-6">
                    <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                      <ShieldCheck className="h-6 w-6" />
                    </div>
                    <h1 className="text-2xl tracking-tight font-bold text-foreground text-center">
                      {mfaState.recoveryCodes
                        ? t("admin_mfa.save_recovery_title", "Save your recovery codes")
                        : mfaState.setupRequired
                        ? t("admin_mfa.required_setup_title", "Set up Google Authenticator")
                        : t("admin.admin_login_two_factor")}
                    </h1>
                    <p className="mt-1.5 text-sm text-muted-foreground text-center">
                      {mfaState.recoveryCodes
                        ? t("admin_mfa.save_recovery_desc", "Each code works once if you lose your phone. Save them before continuing.")
                        : mfaState.setupRequired
                        ? t("admin_mfa.required_setup_desc", "Admin policy requires MFA. Scan this QR code with Google Authenticator to continue.")
                        : mfaState.activeMethod === "recovery"
                        ? t("admin.admin_login_recovery_prompt")
                        : mfaState.activeMethod === "email"
                        ? t("admin_mfa.email_prompt", "Enter the 6-digit code sent to your email address.")
                        : t("admin.admin_login_authenticator_prompt")}
                    </p>
                  </div>

                  {mfaState.recoveryCodes ? (
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-2" dir="ltr">
                        {mfaState.recoveryCodes.map((c) => (
                          <code
                            key={c}
                            className="rounded-lg border border-border bg-muted/50 px-2 py-2 text-center text-xs font-mono text-foreground tabular-nums"
                          >
                            {c}
                          </code>
                        ))}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full min-h-[44px] whitespace-nowrap"
                        onClick={async () => {
                          await navigator.clipboard.writeText(mfaState.recoveryCodes!.join("\n")).catch(() => null);
                          toast({ title: t("admin_mfa.codes_copied", "Recovery codes copied") });
                        }}
                      >
                        <Copy className="me-2 h-4 w-4 shrink-0" />
                        {t("admin_mfa.copy_codes", "Copy all codes")}
                      </Button>
                      <Button
                        type="button"
                        onClick={() => {
                          toast({ title: t("admin.admin_login_signed_in"), description: t("common.welcome_back") });
                          navigate(getSafeRedirectTarget(rawRedirect, user?.role), { replace: true });
                        }}
                        className="w-full min-h-[44px] whitespace-nowrap"
                        data-testid="button-mfa-continue"
                      >
                        {t("admin_mfa.saved_continue", "I saved my codes — Continue")}
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {mfaState.setupRequired && (
                        <div className="flex flex-col items-center gap-3 rounded-xl border border-border/80 bg-muted/40 p-4">
                          {mfaState.enrollLoading ? (
                            <Loader2 className="h-6 w-6 animate-spin text-primary my-10" />
                          ) : mfaState.enrollQr ? (
                            <>
                              <div className="rounded-lg bg-white p-2 border border-border/60">
                                <img src={mfaState.enrollQr} alt="Google Authenticator QR code" className="h-40 w-40" />
                              </div>
                              {mfaState.enrollSecret && (
                                <div className="flex items-center gap-2 max-w-full">
                                  <code className="text-[11px] font-mono text-foreground bg-background border border-border px-2 py-1 rounded break-all" dir="ltr">
                                    {mfaState.enrollSecret}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await navigator.clipboard.writeText(mfaState.enrollSecret).catch(() => null);
                                      toast({ title: t("admin_mfa.setup_key_copied", "Setup key copied") });
                                    }}
                                    className="text-muted-foreground hover:text-foreground p-1.5 min-h-[36px] min-w-[36px] inline-flex items-center justify-center"
                                    title={t("common.copy", "Copy")}
                                  >
                                    <Copy className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              )}
                            </>
                          ) : null}
                        </div>
                      )}

                      {!mfaState.setupRequired && mfaState.methods.includes("email") && (
                        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted/50 p-1 border border-border/80">
                          {mfaState.methods.includes("totp") && (
                            <button
                              type="button"
                              onClick={() => setMfaState((s) => ({ ...s, activeMethod: "totp", code: "", error: null }))}
                              className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                                mfaState.activeMethod === "totp"
                                  ? "bg-primary text-primary-foreground shadow-sm"
                                  : "text-muted-foreground hover:text-foreground"
                              }`}
                              data-testid="tab-mfa-totp"
                            >
                              <Smartphone className="h-3.5 w-3.5 shrink-0" />
                              {t("admin_mfa.tab_app", "Authenticator")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setMfaState((s) => ({ ...s, activeMethod: "email", code: "", error: null }))}
                            className={`flex items-center justify-center gap-1.5 rounded-md py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                              mfaState.activeMethod === "email"
                                ? "bg-primary text-primary-foreground shadow-sm"
                                : "text-muted-foreground hover:text-foreground"
                            }`}
                            data-testid="tab-mfa-email"
                          >
                            <Mail className="h-3.5 w-3.5 shrink-0" />
                            {t("admin_mfa.tab_email", "Email code")}
                          </button>
                        </div>
                      )}

                      {!mfaState.setupRequired && mfaState.activeMethod === "email" && (
                        <Button
                          type="button"
                          variant="outline"
                          onClick={handleSendMfaEmailCode}
                          disabled={mfaState.sendingEmail || mfaState.emailCooldown > 0}
                          className="w-full min-h-[44px] whitespace-nowrap"
                          data-testid="button-send-mfa-email"
                        >
                          {mfaState.sendingEmail ? (
                            <Loader2 className="me-2 h-4 w-4 animate-spin shrink-0" />
                          ) : (
                            <Mail className="me-2 h-4 w-4 shrink-0" />
                          )}
                          {mfaState.emailCooldown > 0
                            ? t("mobile_verify.resend_in", "Resend ({{sec}}s)", { sec: mfaState.emailCooldown })
                            : mfaState.emailSent
                            ? t("admin_mfa.resend_email_code", "Resend email code")
                            : t("admin_mfa.send_email_code", "Send 6-digit code to email")}
                        </Button>
                      )}

                      <div>
                        <label className="text-foreground text-sm font-medium block mb-1.5">
                          {mfaState.activeMethod === "recovery"
                            ? t("admin.admin_login_recovery_code")
                            : mfaState.activeMethod === "email"
                            ? t("admin_mfa.email_code_label", "Email Verification Code")
                            : t("admin.admin_login_authentication_code")}
                        </label>
                        <Input
                          dir="ltr"
                          inputMode={mfaState.activeMethod === "recovery" ? "text" : "numeric"}
                          autoComplete="one-time-code"
                          data-testid="input-mfa-code"
                          value={mfaState.code}
                          onChange={(e) => {
                            const val =
                              mfaState.activeMethod === "recovery"
                                ? e.target.value
                                : toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 6);
                            setMfaState((s) => ({ ...s, code: val, error: null }));
                          }}
                          onKeyDown={(e) => e.key === "Enter" && handleMfaSubmit()}
                          placeholder={mfaState.activeMethod === "recovery" ? "XXXXX-XXXXX" : "000000"}
                          maxLength={mfaState.activeMethod === "recovery" ? 11 : 6}
                          className="h-12 text-center text-lg tracking-widest font-mono tabular-nums"
                        />
                        {mfaState.error && (
                          <p className="mt-1.5 text-xs text-destructive">{mfaState.error}</p>
                        )}
                      </div>

                      <Button
                        data-testid="button-mfa-verify"
                        onClick={handleMfaSubmit}
                        disabled={mfaState.submitting || !mfaState.code.trim()}
                        className="w-full min-h-[44px] font-semibold whitespace-nowrap"
                      >
                        {mfaState.submitting ? (
                          <><Loader2 className="me-2 h-4 w-4 animate-spin shrink-0" /> {t("admin.admin_login_verifying")}</>
                        ) : mfaState.setupRequired ? (
                          t("admin_mfa.verify_enable", "Verify & Enable")
                        ) : (
                          t("admin.admin_login_verify")
                        )}
                      </Button>

                      <div className="flex items-center justify-between pt-1">
                        <button
                          type="button"
                          data-testid="button-mfa-back"
                          onClick={() => setMfaState((s) => ({ ...s, required: false, setupRequired: false, code: "", error: null }))}
                          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors min-h-[36px]"
                        >
                          <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180 shrink-0" />
                          {t("admin.admin_login_back")}
                        </button>
                        {!mfaState.setupRequired && (
                          <button
                            type="button"
                            data-testid="button-mfa-use-recovery"
                            onClick={() =>
                              setMfaState((s) => ({
                                ...s,
                                activeMethod: s.activeMethod === "recovery" ? (s.methods[0] || "totp") : "recovery",
                                code: "",
                                error: null,
                              }))
                            }
                            className="text-sm text-muted-foreground hover:text-foreground transition-colors min-h-[36px]"
                          >
                            {mfaState.activeMethod === "recovery"
                              ? !mfaState.methods.includes("totp") && mfaState.methods.includes("email")
                                ? t("admin_mfa.use_email_code", "Use email verification code")
                                : t("admin.admin_login_use_authenticator")
                              : t("admin.admin_login_use_recovery")}
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </motion.div>
            ) : (
              // ── Standard Login Form ─────────────────────────────────────────────
              <motion.div
                key="login"
                initial={{ opacity: 0, x: -16 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 16 }}
                transition={{ duration: 0.25 }}
              >
                <div className="rounded-2xl border border-border/80 bg-card p-6 sm:p-8 shadow-sm transition-colors">
                  <div className="flex flex-col items-center mb-6 sm:mb-7">
                    {branding?.authLogoUrl && !authLogoFailed ? (
                      <img
                        src={branding.authLogoUrl}
                        alt="Golden Life"
                        onError={() => setAuthLogoFailed(true)}
                        className="mb-4 h-14 max-w-[180px] w-auto object-contain"
                        data-testid="img-auth-logo"
                      />
                    ) : (
                      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                        <Stethoscope className="h-6 w-6" />
                      </div>
                    )}
                    <h1 className="text-2xl tracking-tight font-bold text-foreground text-center">
                      {t("common.welcome_back")}
                    </h1>
                    <p className="mt-1.5 text-sm text-muted-foreground text-center">
                      {t("auth.signin_description")}
                    </p>
                  </div>

                  <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
                      <FormField
                        control={form.control}
                        name="email"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-sm font-medium">
                              {t("common.email")}
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="email"
                                placeholder="your@email.com"
                                autoComplete="email"
                                {...field}
                                data-testid="input-email"
                                className="h-11 sm:h-10"
                              />
                            </FormControl>
                            <FormMessage className="text-xs" />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="password"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-sm font-medium">
                              {t("common.password")}
                            </FormLabel>
                            <FormControl>
                              <div className="relative">
                                <Input
                                  type={showPassword ? "text" : "password"}
                                  placeholder={t("auth.enter_password")}
                                  autoComplete="current-password"
                                  {...field}
                                  data-testid="input-password"
                                  className="h-11 sm:h-10 pe-10"
                                />
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  aria-label={showPassword ? t("admin.admin_login_hide_password", "Hide password") : t("admin.admin_login_show_password", "Show password")}
                                  className="absolute end-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center h-8 w-8 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
                                  onClick={() => setShowPassword(!showPassword)}
                                  data-testid="button-toggle-password"
                                >
                                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                              </div>
                            </FormControl>
                            <FormMessage className="text-xs" />
                          </FormItem>
                        )}
                      />

                      <div className="flex justify-end">
                        <Link
                          href="/forgot-password"
                          title={t("common.forgot_password")}
                          className="text-sm text-primary hover:text-primary/80 hover:underline underline-offset-2 transition-colors"
                          data-testid="link-forgot-password"
                        >
                          {t("common.forgot_password")}
                        </Link>
                      </div>

                      <Button
                        type="submit"
                        disabled={isLoading}
                        data-testid="button-login-submit"
                        className="w-full min-h-[44px] font-semibold whitespace-nowrap"
                      >
                        {isLoading ? (
                          <><Loader2 className="me-2 h-4 w-4 animate-spin shrink-0" />{t("common.signing_in")}</>
                        ) : t("common.sign_in")}
                      </Button>
                    </form>
                  </Form>

                  <div className="relative my-5">
                    <div className="absolute inset-0 flex items-center">
                      <span className="w-full border-t border-border" />
                    </div>
                    <div className="relative flex justify-center text-xs uppercase">
                      <span className="bg-card px-2.5 text-muted-foreground">
                        {t("auth.or_continue_with", "or")}
                      </span>
                    </div>
                  </div>

                  <GoogleAuthButton
                    mode="login"
                    variant="light"
                    redirectTo={rawRedirect || "/"}
                    disabled={isLoading}
                    onMfaRequired={(mfaToken, meta) => openMfaFlow(mfaToken, meta)}
                    onBlockedStatus={({ code, reason }) =>
                      setStatusModal({
                        open: true,
                        kind: code as AccountStatusKind,
                        reason: reason ?? null,
                      })
                    }
                    onSuccess={({ redirectTo }) => {
                      toast({ title: t("common.welcome_back"), description: t("auth.login_success") });
                      navigate(getSafeRedirectTarget(redirectTo || rawRedirect, user?.role), { replace: true });
                    }}
                    onError={(message) =>
                      showErrorModal({
                        title: t("auth.login_failed"),
                        description: message || t("auth.invalid_credentials"),
                        context: "login.googleAuth",
                      })
                    }
                  />

                  <p className="mt-6 text-center text-sm text-muted-foreground">
                    {t("common.no_account")}{" "}
                    <Link
                      href="/register"
                      className="text-primary hover:text-primary/80 font-medium hover:underline underline-offset-2 transition-colors"
                      data-testid="link-register"
                    >
                      {t("common.sign_up")}
                    </Link>
                  </p>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </motion.div>
      </main>

      <Footer />

      {/* Unverified email modal */}
      <Dialog open={unverifiedModal.open} onOpenChange={(open) => setUnverifiedModal((s) => ({ ...s, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5 text-amber-500 shrink-0" />
              {t("admin.admin_login_verify_email")}
            </DialogTitle>
            <DialogDescription>
              {t("admin.admin_login_unverified_desc")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-3 mt-2">
            <Button
              variant="outline"
              onClick={() => setUnverifiedModal({ open: false, email: "" })}
              className="flex-1 min-h-[44px] whitespace-nowrap"
              data-testid="button-cancel-unverified"
            >
              {t("common.cancel")}
            </Button>
            <Button
              onClick={handleResendCode}
              disabled={resending}
              className="flex-1 min-h-[44px] whitespace-nowrap"
              data-testid="button-resend-verification"
            >
              {resending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("admin.admin_login_resend")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <AccountStatusModal
        open={statusModal.open}
        kind={statusModal.kind}
        reason={statusModal.reason}
        email={statusModal.email}
        onClose={() => setStatusModal((s) => ({ ...s, open: false }))}
      />
    </div>
  );
}
