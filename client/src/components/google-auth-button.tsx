import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/lib/auth";

export interface GoogleAuthConfig {
  configured: boolean;
  idTokenConfigured: boolean;
  clientId: string;
  callbackUrl: string;
}

export interface GoogleAuthButtonProps {
  mode: "login" | "register";
  role?: "patient" | "provider";
  countryCode?: "HU" | "IR";
  referralCode?: string;
  consentsAccepted?: boolean;
  redirectTo?: string;
  variant?: "dark" | "light";
  disabled?: boolean;
  onBeforeStart?: () => boolean;
  onMfaRequired?: (
    mfaToken: string,
    meta?: { mfaMethods?: Array<"totp" | "email">; mfaSetupRequired?: boolean },
  ) => void;
  onBlockedStatus?: (info: { code: string; reason?: string | null }) => void;
  onSuccess?: (info: { isNewUser?: boolean; redirectTo: string }) => void;
  onError?: (message: string) => void;
}

function GoogleLogoIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

const BLOCKED_STATUS_CODES = new Set([
  "ACCOUNT_SUSPENDED",
  "PROVIDER_PENDING_APPROVAL",
  "PROVIDER_SUSPENDED",
  "PROVIDER_REJECTED",
]);

export function GoogleAuthButton({
  mode,
  role = "patient",
  countryCode = "HU",
  referralCode,
  consentsAccepted = false,
  redirectTo = "/",
  variant = "light",
  disabled = false,
  onBeforeStart,
  onMfaRequired,
  onBlockedStatus,
  onSuccess,
  onError,
}: GoogleAuthButtonProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { refreshUser } = useAuth();
  const [config, setConfig] = useState<GoogleAuthConfig | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const messageHandlerRef = useRef<((event: MessageEvent) => void) | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/google/config", { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setConfig(data);
      })
      .catch(() => {
        /* ignore — handled cleanly on click */
      });
    return () => {
      active = false;
    };
  }, []);

  const cleanupPopupListeners = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (messageHandlerRef.current) {
      window.removeEventListener("message", messageHandlerRef.current);
      messageHandlerRef.current = null;
    }
    popupRef.current = null;
  };

  useEffect(() => {
    return () => {
      cleanupPopupListeners();
    };
  }, []);

  const handleGoogleAuth = async () => {
    if (disabled || isConnecting) return;

    if (onBeforeStart && !onBeforeStart()) {
      return;
    }

    if (config && !config.configured) {
      toast({
        title: t("auth.continue_with_google", "Continue with Google"),
        description: t(
          "auth.google_not_configured",
          "Google Sign-In is not configured yet. Add your Google OAuth credentials in Settings > Secrets.",
        ),
      });
      return;
    }

    cleanupPopupListeners();
    setIsConnecting(true);

    // Open popup synchronously on click to satisfy browser popup blockers.
    const width = 520;
    const height = 660;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
    const popup = window.open(
      "about:blank",
      "google_oauth_popup",
      `width=${width},height=${height},left=${left},top=${top},popup=yes,noopener=no`,
    );

    if (!popup) {
      setIsConnecting(false);
      toast({
        title: t("common.error", "Error"),
        description: t(
          "auth.google_popup_blocked",
          "Popup was blocked. Please allow popups for this site to continue with Google.",
        ),
        variant: "destructive",
      });
      return;
    }

    popupRef.current = popup;
    let handled = false;

    const finishWithSuccess = async (payload: {
      mfaRequired?: boolean;
      mfaToken?: string;
      mfaMethods?: Array<"totp" | "email">;
      mfaSetupRequired?: boolean;
      redirectTo?: string;
      isNewUser?: boolean;
    }) => {
      if (handled) return;
      handled = true;
      cleanupPopupListeners();
      setIsConnecting(false);

      if (payload.mfaRequired && payload.mfaToken) {
        onMfaRequired?.(payload.mfaToken, {
          mfaMethods: payload.mfaMethods,
          mfaSetupRequired: payload.mfaSetupRequired,
        });
        return;
      }

      await refreshUser();
      onSuccess?.({
        isNewUser: payload.isNewUser,
        redirectTo: payload.redirectTo || redirectTo,
      });
    };

    const finishWithError = (msg: string, code?: string, reason?: string | null) => {
      if (handled) return;
      handled = true;
      cleanupPopupListeners();
      setIsConnecting(false);

      if (code && BLOCKED_STATUS_CODES.has(code) && onBlockedStatus) {
        onBlockedStatus({ code, reason: reason ?? null });
        return;
      }

      if (onError) {
        onError(msg);
      } else {
        toast({
          title: t("auth.login_failed", "Login failed"),
          description: msg,
          variant: "destructive",
        });
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      const data = event.data;
      if (!data || typeof data !== "object") return;

      if (data.type === "OAUTH_AUTH_SUCCESS") {
        void finishWithSuccess({
          mfaRequired: Boolean(data.mfaRequired),
          mfaToken: typeof data.mfaToken === "string" ? data.mfaToken : undefined,
          mfaMethods: Array.isArray(data.mfaMethods) ? data.mfaMethods : undefined,
          mfaSetupRequired: Boolean(data.mfaSetupRequired),
          redirectTo: typeof data.redirectTo === "string" ? data.redirectTo : redirectTo,
          isNewUser: Boolean(data.isNewUser),
        });
      } else if (data.type === "OAUTH_AUTH_ERROR") {
        finishWithError(
          typeof data.error === "string" && data.error
            ? data.error
            : t("auth.login_failed", "Login failed"),
          typeof data.code === "string" ? data.code : undefined,
          typeof data.reason === "string" ? data.reason : null,
        );
      }
    };

    messageHandlerRef.current = onMessage;
    window.addEventListener("message", onMessage);

    pollTimerRef.current = window.setInterval(async () => {
      if (!popupRef.current || popupRef.current.closed) {
        if (handled) return;
        handled = true;
        cleanupPopupListeners();
        try {
          const meRes = await fetch("/api/auth/me", { credentials: "include" });
          const meData = meRes.ok ? await meRes.json() : null;
          if (meData?.user) {
            await refreshUser();
            setIsConnecting(false);
            onSuccess?.({ redirectTo });
            return;
          }
        } catch {
          /* ignore */
        }
        setIsConnecting(false);
      }
    }, 350);

    try {
      const params = new URLSearchParams({
        mode,
        role,
        countryCode,
        redirect: redirectTo,
        consentsAccepted: String(Boolean(consentsAccepted)),
      });
      if (referralCode) params.set("referralCode", referralCode);

      const res = await fetch(`/api/auth/google/url?${params.toString()}`, {
        credentials: "include",
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok || !data?.url) {
        try {
          popup.close();
        } catch {}
        if (data?.code === "GOOGLE_NOT_CONFIGURED") {
          setConfig((prev) => ({
            configured: false,
            idTokenConfigured: false,
            clientId: "",
            callbackUrl: prev?.callbackUrl || "",
          }));
          handled = true;
          cleanupPopupListeners();
          setIsConnecting(false);
          toast({
            title: t("auth.continue_with_google", "Continue with Google"),
            description: t(
              "auth.google_not_configured",
              "Google Sign-In is not configured yet. Add your Google OAuth credentials in Settings > Secrets.",
            ),
          });
          return;
        }
        finishWithError(data?.message || t("auth.login_failed", "Login failed"));
        return;
      }

      popup.location.href = data.url;
    } catch {
      try {
        popup.close();
      } catch {}
      finishWithError(t("admin.admin_login_network_error", "Network error. Please try again."));
    }
  };

  const buttonClasses =
    variant === "dark"
      ? "w-full h-10 bg-zinc-950/90 hover:bg-zinc-900 border-zinc-800 text-zinc-100 hover:text-white rounded-lg font-medium transition-all duration-200"
      : "w-full h-10 font-medium rounded-lg border-border hover:bg-muted/60 transition-all duration-200";

  return (
    <Button
      type="button"
      variant="outline"
      disabled={disabled || isConnecting}
      onClick={handleGoogleAuth}
      data-testid={`button-google-${mode}`}
      className={buttonClasses}
    >
      {isConnecting ? (
        <>
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          {t("auth.google_connecting", "Connecting to Google…")}
        </>
      ) : (
        <>
          <GoogleLogoIcon className="mr-2 h-4 w-4 shrink-0" />
          {t("auth.continue_with_google", "Continue with Google")}
        </>
      )}
    </Button>
  );
}
