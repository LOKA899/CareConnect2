import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckCircle, Info, Loader2, MessageSquare, ShieldAlert, Smartphone } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { toAsciiDigits } from "@shared/phone";
import { QK } from "@/lib/query-keys";
import { useToast } from "@/hooks/use-toast";

type MobileChannel = "sms" | "whatsapp";

interface MobileVerifyStatusResponse {
  mobileNumber: string | null;
  mobileVerified: boolean;
  mobileVerifiedAt: string | null;
  channels: { sms: boolean; whatsapp: boolean };
}

interface MobileOtpVerifyProps {
  /** Normalized or saved mobile number currently on the user record. */
  savedMobileNumber?: string | null;
  /** Whether the user record currently has mobileVerified = true. */
  isVerified?: boolean;
  /** True when the input field has unsaved edits compared to the saved record. */
  hasUnsavedChanges?: boolean;
  /** Called after a successful OTP verification to refresh user context. */
  onVerified?: () => Promise<void> | void;
  /** Optional compact layout for inline placement inside a form card. */
  compact?: boolean;
}

export function MobileOtpVerify({
  savedMobileNumber,
  isVerified,
  hasUnsavedChanges = false,
  onVerified,
  compact = false,
}: MobileOtpVerifyProps) {
  const { t } = useTranslation();
  const { toast } = useToast();

  const [channel, setChannel] = useState<MobileChannel>("sms");
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [sentChannel, setSentChannel] = useState<MobileChannel | null>(null);
  const [unavailableMsg, setUnavailableMsg] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [inlineError, setInlineError] = useState<string | null>(null);

  const { data: statusData, refetch: refetchStatus } = useQuery<MobileVerifyStatusResponse>({
    queryKey: ["/api/auth/verify-mobile/status"],
    queryFn: async () => {
      const res = await apiRequest("GET", "/api/auth/verify-mobile/status");
      return res.json();
    },
    staleTime: 30_000,
  });

  const smsReady = statusData?.channels?.sms ?? false;
  const whatsappReady = statusData?.channels?.whatsapp ?? false;
  const verified = Boolean(isVerified ?? statusData?.mobileVerified);

  // Auto-select whichever channel is configured when status loads
  useEffect(() => {
    if (!statusData) return;
    if (!statusData.channels.sms && statusData.channels.whatsapp) {
      setChannel("whatsapp");
    }
  }, [statusData]);

  // Reset OTP flow when saved number changes or user starts editing
  useEffect(() => {
    setOtpSent(false);
    setOtpCode("");
    setSentChannel(null);
    setUnavailableMsg(null);
    setInlineError(null);
  }, [savedMobileNumber, hasUnsavedChanges]);

  // Resend cooldown countdown
  useEffect(() => {
    if (cooldownSec <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownSec((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSec]);

  const sendOtpMutation = useMutation({
    mutationFn: async (selectedChannel: MobileChannel) => {
      const res = await apiRequest("POST", "/api/auth/verify-mobile/send", {
        mobileNumber: savedMobileNumber,
        channel: selectedChannel,
      });
      return res.json();
    },
    onSuccess: (data) => {
      setUnavailableMsg(null);
      setInlineError(null);
      setOtpSent(true);
      setSentChannel((data?.channel as MobileChannel) || channel);
      setCooldownSec(60);
      toast({
        title: t("mobile_verify.code_sent_title", "Verification code sent"),
        description:
          data?.channel === "whatsapp"
            ? t("mobile_verify.code_sent_whatsapp", "Check your WhatsApp messages for the 6-digit code.")
            : t("mobile_verify.code_sent_sms", "Check your SMS messages for the 6-digit code."),
      });
    },
    onError: (err: any) => {
      if (err?.status === 503) {
        setOtpSent(false);
        setInlineError(null);
        setUnavailableMsg(
          err?.message ||
            t(
              "mobile_verify.unavailable",
              "SMS / WhatsApp verification is not configured on this server yet. Your number is saved and ready to verify once credentials are added.",
            ),
        );
        return;
      }
      setInlineError(err?.message || t("mobile_verify.send_failed", "Could not send verification code."));
    },
  });

  const confirmOtpMutation = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/auth/verify-mobile/confirm", { code });
      return res.json();
    },
    onSuccess: async () => {
      setOtpSent(false);
      setOtpCode("");
      setInlineError(null);
      setUnavailableMsg(null);
      await refetchStatus();
      queryClient.invalidateQueries({ queryKey: QK.authMe() });
      queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
      if (onVerified) await onVerified();
      toast({
        title: t("mobile_verify.verified_title", "Mobile number verified"),
        description: t("mobile_verify.verified_desc", "Your mobile number is now verified."),
      });
    },
    onError: (err: any) => {
      setInlineError(err?.message || t("mobile_verify.confirm_failed", "Invalid or expired verification code."));
    },
  });

  const handleConfirm = () => {
    const clean = toAsciiDigits(otpCode).trim();
    if (!/^\d{6}$/.test(clean)) {
      setInlineError(t("mobile_verify.code_invalid", "Enter the 6-digit verification code."));
      return;
    }
    setInlineError(null);
    confirmOtpMutation.mutate(clean);
  };

  if (!savedMobileNumber) return null;

  return (
    <div className={compact ? "space-y-2.5 pt-2" : "space-y-3 pt-1"} data-testid="mobile-otp-verify">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {verified && !hasUnsavedChanges ? (
            <Badge
              className="bg-emerald-100 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 gap-1 text-xs"
              data-testid="badge-mobile-verified"
            >
              <CheckCircle className="h-3 w-3" />
              {t("mobile_verify.verified", "Verified")}
            </Badge>
          ) : (
            <Badge
              variant="outline"
              className="bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/30 dark:text-amber-300 dark:border-amber-800 gap-1 text-xs"
              data-testid="badge-mobile-unverified"
            >
              <ShieldAlert className="h-3 w-3" />
              {hasUnsavedChanges
                ? t("mobile_verify.save_first", "Save changes to verify")
                : t("mobile_verify.unverified", "Not verified")}
            </Badge>
          )}
        </div>

        {!verified && !hasUnsavedChanges && (
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-md border bg-muted/40 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => { setChannel("sms"); setUnavailableMsg(null); setInlineError(null); }}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition-colors ${
                  channel === "sms"
                    ? "bg-background text-foreground shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid="button-channel-sms"
              >
                <Smartphone className="h-3 w-3" />
                {t("mobile_verify.channel_sms", "SMS")}
              </button>
              <button
                type="button"
                onClick={() => { setChannel("whatsapp"); setUnavailableMsg(null); setInlineError(null); }}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 transition-colors ${
                  channel === "whatsapp"
                    ? "bg-background text-foreground shadow-sm font-medium"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                data-testid="button-channel-whatsapp"
              >
                <MessageSquare className="h-3 w-3" />
                {t("mobile_verify.channel_whatsapp", "WhatsApp")}
              </button>
            </div>

            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => sendOtpMutation.mutate(channel)}
              disabled={sendOtpMutation.isPending || cooldownSec > 0}
              data-testid="button-send-mobile-otp"
            >
              {sendOtpMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : cooldownSec > 0 ? (
                t("mobile_verify.resend_in", "Resend ({{sec}}s)", { sec: cooldownSec })
              ) : otpSent ? (
                t("mobile_verify.resend_code", "Resend code")
              ) : (
                t("mobile_verify.send_code", "Send code")
              )}
            </Button>
          </div>
        )}
      </div>

      {!verified && !hasUnsavedChanges && statusData && !smsReady && !whatsappReady && !unavailableMsg && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>
            {t(
              "mobile_verify.gateway_pending",
              "SMS and WhatsApp verification will activate automatically once Twilio credentials are added to the server. Your number is saved.",
            )}
          </span>
        </div>
      )}

      {unavailableMsg && (
        <div
          className="flex items-start gap-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2 text-xs text-amber-700 dark:text-amber-400"
          data-testid="alert-mobile-unavailable"
        >
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{unavailableMsg}</span>
        </div>
      )}

      {otpSent && !verified && !hasUnsavedChanges && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/20 p-2.5">
          <Input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={otpCode}
            onChange={(e) => {
              const cleaned = toAsciiDigits(e.target.value).replace(/\D/g, "").slice(0, 6);
              setOtpCode(cleaned);
              setInlineError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                handleConfirm();
              }
            }}
            placeholder={t("mobile_verify.code_placeholder", "6-digit code")}
            className="w-36 tracking-widest text-center font-mono"
            dir="ltr"
            data-testid="input-mobile-otp"
          />
          <Button
            type="button"
            size="sm"
            onClick={handleConfirm}
            disabled={confirmOtpMutation.isPending || otpCode.length !== 6}
            data-testid="button-confirm-mobile-otp"
          >
            {confirmOtpMutation.isPending ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              t("mobile_verify.verify", "Verify")
            )}
          </Button>
          <span className="text-xs text-muted-foreground">
            {sentChannel === "whatsapp"
              ? t("mobile_verify.sent_via_whatsapp", "Sent via WhatsApp · expires in 5 min")
              : t("mobile_verify.sent_via_sms", "Sent via SMS · expires in 5 min")}
          </span>
        </div>
      )}

      {inlineError && (
        <p className="text-xs text-destructive" data-testid="error-mobile-otp">
          {inlineError}
        </p>
      )}
    </div>
  );
}
