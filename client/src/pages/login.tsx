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
import { localizeErrorMessage } from "@shared/error-localization";
import { toAsciiDigits } from "@shared/phone";

export default function Login() {
  const { t, i18n } = useTranslation();
  const [, navigate] = useLocation();
  const searchParams = useSearch();
  const params = new URLSearchParams(searchParams);
  const redirectUrl = params.get("redirect") || "/";

  const { login, resendOtp, refreshUser } = useAuth();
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
      if (result?.mfaRequired) {
        openMfaFlow(result.mfaToken, {
          mfaMethods: result.mfaMethods,
          mfaSetupRequired: result.mfaSetupRequired,
        });
        return;
      }

      toast({ title: t("common.welcome_back"), description: t("auth.login_success") });
      navigate(redirectUrl);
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

      await refreshUser();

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
      navigate(redirectUrl);
    } catch {
      setMfaState((s) => ({ ...s, submitting: false, error: t("admin.admin_login_network_error") }));
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#09090b]">
      <Header />

      <main className="flex-1 flex items-center justify-center py-12 px-4 relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute top-0 right-0 w-[480px] h-[480px] bg-violet-900/10 rounded-full blur-3xl translate-x-1/3 -translate-y-1/3" />
          <div className="absolute bottom-0 left-0 w-[560px] h-[560px] bg-violet-900/8 rounded-full blur-3xl -translate-x-1/3 translate-y-1/3" />
          <div className="absolute top-1/2 left-1/2 w-[320px] h-[320px] bg-indigo-900/5 rounded-full blur-3xl -translate-x-1/2 -translate-y-1/2" />
        </div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45, ease: "easeOut" }}
          className="w-full max-w-md"
        >
          <AnimatePresence mode="wait">
            {mfaState.required ? (
              // ── MFA Challenge / Forced Setup Screen ─────────────────────────────
              <motion.div
                key="mfa"
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -20 }}
                transition={{ duration: 0.3 }}
              >
                <div className="bg-zinc-900/50 backdrop-blur-xl border border-zinc-800/80 rounded-2xl p-8 shadow-2xl">
                  <div className="flex flex-col items-center mb-6">
                    <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 shadow-lg shadow-violet-500/20">
                      <ShieldCheck className="h-7 w-7 text-white" />
                    </div>
                    <h1 className="text-2xl tracking-tight font-bold text-zinc-100 text-center">
                      {mfaState.recoveryCodes
                        ? t("admin_mfa.save_recovery_title", "Save your recovery codes")
                        : mfaState.setupRequired
                        ? t("admin_mfa.required_setup_title", "Set up Google Authenticator")
                        : t("admin.admin_login_two_factor")}
                    </h1>
                    <p className="mt-1.5 text-sm text-zinc-400 text-center">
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
                            className="rounded-md border border-zinc-700 bg-zinc-950 px-2 py-1.5 text-center text-xs font-mono text-amber-300"
                          >
                            {c}
                          </code>
                        ))}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        className="w-full border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                        onClick={async () => {
                          await navigator.clipboard.writeText(mfaState.recoveryCodes!.join("\n")).catch(() => null);
                          toast({ title: t("admin_mfa.codes_copied", "Recovery codes copied") });
                        }}
                      >
                        <Copy className="me-2 h-4 w-4" />
                        {t("admin_mfa.copy_codes", "Copy all codes")}
                      </Button>
                      <Button
                        type="button"
                        onClick={() => {
                          toast({ title: t("admin.admin_login_signed_in"), description: t("common.welcome_back") });
                          navigate(redirectUrl);
                        }}
                        className="w-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white border-0"
                        data-testid="button-mfa-continue"
                      >
                        {t("admin_mfa.saved_continue", "I saved my codes — Continue")}
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {mfaState.setupRequired && (
                        <div className="flex flex-col items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4">
                          {mfaState.enrollLoading ? (
                            <Loader2 className="h-6 w-6 animate-spin text-violet-400 my-10" />
                          ) : mfaState.enrollQr ? (
                            <>
                              <div className="rounded-lg bg-white p-2">
                                <img src={mfaState.enrollQr} alt="Google Authenticator QR code" className="h-40 w-40" />
                              </div>
                              {mfaState.enrollSecret && (
                                <div className="flex items-center gap-2 max-w-full">
                                  <code className="text-[11px] font-mono text-zinc-300 bg-zinc-900 border border-zinc-800 px-2 py-1 rounded break-all" dir="ltr">
                                    {mfaState.enrollSecret}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      await navigator.clipboard.writeText(mfaState.enrollSecret).catch(() => null);
                                      toast({ title: t("admin_mfa.setup_key_copied", "Setup key copied") });
                                    }}
                                    className="text-zinc-400 hover:text-zinc-200 p-1"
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
                        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-zinc-950/70 p-1 border border-zinc-800">
                          {mfaState.methods.includes("totp") && (
                            <button
                              type="button"
                              onClick={() => setMfaState((s) => ({ ...s, activeMethod: "totp", code: "", error: null }))}
                              className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                                mfaState.activeMethod === "totp"
                                  ? "bg-violet-600 text-white"
                                  : "text-zinc-400 hover:text-zinc-200"
                              }`}
                              data-testid="tab-mfa-totp"
                            >
                              <Smartphone className="h-3.5 w-3.5" />
                              {t("admin_mfa.tab_app", "Authenticator")}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setMfaState((s) => ({ ...s, activeMethod: "email", code: "", error: null }))}
                            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                              mfaState.activeMethod === "email"
                                ? "bg-violet-600 text-white"
                                : "text-zinc-400 hover:text-zinc-200"
                            }`}
                            data-testid="tab-mfa-email"
                          >
                            <Mail className="h-3.5 w-3.5" />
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
                          className="w-full border-zinc-700 text-zinc-200 hover:bg-zinc-800"
                          data-testid="button-send-mfa-email"
                        >
                          {mfaState.sendingEmail ? (
                            <Loader2 className="me-2 h-4 w-4 animate-spin" />
                          ) : (
                            <Mail className="me-2 h-4 w-4" />
                          )}
                          {mfaState.emailCooldown > 0
                            ? t("mobile_verify.resend_in", "Resend ({{sec}}s)", { sec: mfaState.emailCooldown })
                            : mfaState.emailSent
                            ? t("admin_mfa.resend_email_code", "Resend email code")
                            : t("admin_mfa.send_email_code", "Send 6-digit code to email")}
                        </Button>
                      )}

                      <div>
                        <label className="text-zinc-300 text-sm font-medium block mb-1.5">
                          {mfaState.activeMethod === "recovery"
                            ? t("admin.admin_login_recovery_code")
                            : mfaState.activeMethod === "email"
                            ? t("admin_mfa.email_code_label", "Email Verification Code")
                            : t("admin.admin_login_authentication_code")}
                        </label>
                        <Input
                          autoFocus
                          dir="ltr"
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
                          className="bg-zinc-950 border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-violet-500/40 focus-visible:border-violet-500 rounded-lg h-12 text-center text-lg tracking-widest font-mono transition-all duration-200"
                        />
                        {mfaState.error && (
                          <p className="mt-1.5 text-xs text-red-400">{mfaState.error}</p>
                        )}
                      </div>

                      <Button
                        data-testid="button-mfa-verify"
                        onClick={handleMfaSubmit}
                        disabled={mfaState.submitting || !mfaState.code.trim()}
                        className="w-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-medium rounded-lg shadow-lg h-10 transition-all duration-200 border-0"
                      >
                        {mfaState.submitting ? (
                          <><Loader2 className="me-2 h-4 w-4 animate-spin" /> {t("admin.admin_login_verifying")}</>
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
                          className="inline-flex items-center gap-1.5 text-sm text-zinc-500 hover:text-zinc-300 transition-colors"
                        >
                          <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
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
                            className="text-sm text-zinc-500 hover:text-zinc-300 transition-colors"
                          >
                            {mfaState.activeMethod === "recovery"
                              ? t("admin.admin_login_use_authenticator")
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
                initial={{ opacity: 0, x: -20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 20 }}
                transition={{ duration: 0.3 }}
              >
                <div className="bg-zinc-900/50 backdrop-blur-xl border border-zinc-800/80 rounded-2xl p-8 shadow-2xl transition-all duration-300">
                  <div className="flex flex-col items-center mb-8">
                    {branding?.authLogoUrl && !authLogoFailed ? (
                      <motion.img
                        src={branding.authLogoUrl}
                        alt="Golden Life"
                        onError={() => setAuthLogoFailed(true)}
                        className="mb-5 h-16 max-w-[200px] w-auto object-contain"
                        initial={{ scale: 0.9, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        transition={{ delay: 0.1, duration: 0.25 }}
                        data-testid="img-auth-logo"
                      />
                    ) : (
                      <motion.div
                        className="mb-5 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-indigo-600 shadow-lg shadow-violet-500/20"
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        transition={{ delay: 0.15, type: "spring", stiffness: 220 }}
                      >
                        <Stethoscope className="h-7 w-7 text-white" />
                      </motion.div>
                    )}
                    <h1 className="text-2xl tracking-tight font-bold text-zinc-100">
                      {t("common.welcome_back")}
                    </h1>
                    <p className="mt-1.5 text-sm text-zinc-400">
                      {t("auth.signin_description")}
                    </p>
                  </div>

                  <Form {...form}>
                    <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-5">
                      <FormField
                        control={form.control}
                        name="email"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-zinc-300 text-sm font-medium">
                              {t("common.email")}
                            </FormLabel>
                            <FormControl>
                              <Input
                                type="email"
                                placeholder="your@email.com"
                                autoComplete="email"
                                autoFocus
                                {...field}
                                data-testid="input-email"
                                className="bg-zinc-950 border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-violet-500/40 focus-visible:border-violet-500 rounded-lg h-10 transition-all duration-200"
                              />
                            </FormControl>
                            <FormMessage className="text-red-400 text-xs" />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="password"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel className="text-zinc-300 text-sm font-medium">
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
                                  className="bg-zinc-950 border-zinc-800 text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-violet-500/40 focus-visible:border-violet-500 rounded-lg h-10 pr-10 transition-all duration-200"
                                />
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  aria-label={showPassword ? t("admin.admin_login_hide_password", "Hide password") : t("admin.admin_login_show_password", "Show password")}
                                  className="absolute end-2 top-1/2 -translate-y-1/2 inline-flex items-center justify-center h-8 w-8 rounded-md text-zinc-500 hover:text-zinc-300 hover:bg-zinc-800/60 transition-colors"
                                  onClick={() => setShowPassword(!showPassword)}
                                  data-testid="button-toggle-password"
                                >
                                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                                </button>
                              </div>
                            </FormControl>
                            <FormMessage className="text-red-400 text-xs" />
                          </FormItem>
                        )}
                      />

                      <div className="flex justify-end">
                        <Link
                          href="/forgot-password"
                          title={t("common.forgot_password")}
                          className="text-sm text-zinc-400 hover:text-zinc-200 transition-colors duration-200"
                          data-testid="link-forgot-password"
                        >
                          {t("common.forgot_password")}
                        </Link>
                      </div>

                      <Button
                        type="submit"
                        disabled={isLoading}
                        data-testid="button-login-submit"
                        className="w-full bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white font-medium py-2.5 px-4 rounded-lg shadow-lg shadow-indigo-500/10 hover:shadow-indigo-500/20 active:scale-[0.98] transition-all duration-200 border-0 h-10"
                      >
                        {isLoading ? (
                          <><Loader2 className="mr-2 h-4 w-4 animate-spin" />{t("common.signing_in")}</>
                        ) : t("common.sign_in")}
                      </Button>
                    </form>
                  </Form>

                  <div className="relative my-5">
                    <div className="absolute inset-0 flex items-center">
                      <span className="w-full border-t border-zinc-800" />
                    </div>
                    <div className="relative flex justify-center text-xs uppercase">
                      <span className="bg-zinc-900/90 px-2.5 text-zinc-500">
                        {t("auth.or_continue_with", "or")}
                      </span>
                    </div>
                  </div>

                  <GoogleAuthButton
                    mode="login"
                    variant="dark"
                    redirectTo={redirectUrl}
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
                      navigate(redirectTo || redirectUrl);
                    }}
                    onError={(message) =>
                      showErrorModal({
                        title: t("auth.login_failed"),
                        description: message || t("auth.invalid_credentials"),
                        context: "login.googleAuth",
                      })
                    }
                  />

                  <p className="mt-6 text-center text-sm text-zinc-400">
                    {t("common.no_account")}{" "}
                    <Link
                      href="/register"
                      className="text-zinc-300 hover:text-zinc-100 font-medium underline underline-offset-2 decoration-zinc-600 hover:decoration-zinc-400 transition-colors duration-200"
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
        <DialogContent className="sm:max-w-md bg-zinc-900 border-zinc-800">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-zinc-100">
              <Mail className="h-5 w-5 text-amber-400" />
              {t("admin.admin_login_verify_email")}
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              {t("admin.admin_login_unverified_desc")}
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-3 mt-2">
            <Button
              variant="outline"
              onClick={() => setUnverifiedModal({ open: false, email: "" })}
              className="flex-1 border-zinc-700 text-zinc-300"
              data-testid="button-cancel-unverified"
            >
              {t("common.cancel")}
            </Button>
            <Button
              onClick={handleResendCode}
              disabled={resending}
              className="flex-1 bg-violet-600 hover:bg-violet-500"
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
