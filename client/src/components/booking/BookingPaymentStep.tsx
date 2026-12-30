import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Wallet,
  CreditCard,
  Banknote,
  Building2,
  Tag,
  Gift,
  PlusCircle,
  Loader2,
  CheckCircle2,
  AlertCircle,
  X,
  Lock,
  Timer,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useCurrency, formatInCurrency } from "@/lib/currency";
import { useToast } from "@/hooks/use-toast";
import { QK } from "@/lib/query-keys";
import { WalletTopUpModal } from "@/components/patient/WalletTopUpModal";

export type PaymentMethodKey = "card" | "wallet" | "cash" | "bank_transfer";

interface BookingPaymentStepProps {
  providerId: string;
  visitType: "clinic" | "home" | "online";
  currency: string;
  totalDue: number;
  taxableSubtotal?: number;
  finalTotalUsd?: number;
  walletBalanceUsd: number;
  walletIsFrozen?: boolean;
  payMethod: PaymentMethodKey;
  onPayMethodChange: (method: PaymentMethodKey) => void;
  useWalletCredit: boolean;
  onUseWalletCreditChange: (enabled: boolean) => void;
  walletCreditLocal: number;
  onWalletCreditLocalChange: (amountLocal: number) => void;
  promoCode: string | null;
  promoDiscount: number;
  onPromoCodeChange: (code: string | null) => void;
  consentTerms: boolean;
  consentData: boolean;
  onConsentTermsChange: (checked: boolean) => void;
  onConsentDataChange: (checked: boolean) => void;
  submitAttempted: boolean;
  holdExpiresAt: Date | null;
  secsLeft: number;
  holdExpired: boolean;
  onPickNewSlot: () => void;
}

function formatCountdown(secs: number): string {
  const m = Math.floor(Math.max(0, secs) / 60);
  const s = Math.max(0, secs) % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function BookingPaymentStep({
  providerId,
  visitType,
  currency,
  totalDue,
  taxableSubtotal,
  finalTotalUsd,
  walletBalanceUsd,
  walletIsFrozen = false,
  payMethod,
  onPayMethodChange,
  useWalletCredit,
  onUseWalletCreditChange,
  walletCreditLocal,
  onWalletCreditLocalChange,
  promoCode,
  promoDiscount,
  onPromoCodeChange,
  consentTerms,
  consentData,
  onConsentTermsChange,
  onConsentDataChange,
  submitAttempted,
  holdExpiresAt,
  secsLeft,
  holdExpired,
  onPickNewSlot,
}: BookingPaymentStepProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const { formatConverted, format: formatPrice, convert: convertToLocal } = useCurrency();

  const fmt = (n: number) => formatConverted(n, currency || "USD");

  const { data: registryProviders = [] } = useQuery<
    Array<{
      key: string;
      label: string;
      description: string;
      maintenanceMode: boolean;
    }>
  >({
    queryKey: ["/api/payment-providers/available"],
    staleTime: 60_000,
  });

  // Convert USD wallet balance into booking currency using the exact locked quote ratio when available
  const localPerUsd =
    currency === "USD"
      ? 1
      : finalTotalUsd && finalTotalUsd > 0 && totalDue > 0
        ? totalDue / finalTotalUsd
        : convertToLocal(1);
  const walletAvailableLocal = Math.max(0, walletBalanceUsd * (localPerUsd > 0 ? localPerUsd : 1));
  const maxApplicableLocal = Math.min(walletAvailableLocal, Math.max(0, totalDue));
  const effectiveWalletLocal =
    !walletIsFrozen && useWalletCredit && walletBalanceUsd > 0
      ? Math.min(Math.max(0, walletCreditLocal), maxApplicableLocal)
      : 0;
  const remainderLocal = Math.max(0, totalDue - effectiveWalletLocal);

  // Promo code state
  const [promoEntry, setPromoEntry] = useState(promoCode ?? "");
  const [promoError, setPromoError] = useState("");
  const validatePromoMut = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/promo-codes/validate", {
        code,
        amount: Number(taxableSubtotal ?? totalDue),
        currency: currency || "USD",
        providerId,
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).message || t("patient_sweep.booking_invalid_promo", "Invalid promo code"));
      }
      return res.json();
    },
    onSuccess: (data: any) => {
      setPromoError("");
      onPromoCodeChange(data.code);
      toast({
        title: t("booking.wizard.promo_applied_title", "Promo code applied"),
        description: data.code,
      });
    },
    onError: (e: any) => {
      setPromoError(e?.message || t("patient_sweep.booking_invalid_promo", "Invalid promo code"));
      onPromoCodeChange(null);
    },
  });

  // Gift card state — redeem directly via canonical /api/gift-cards/redeem so currency converts cleanly into USD wallet
  const [giftEntry, setGiftEntry] = useState("");
  const [giftError, setGiftError] = useState("");
  const [giftSuccessMsg, setGiftSuccessMsg] = useState("");
  const redeemGiftMut = useMutation({
    mutationFn: async (code: string) => {
      const res = await apiRequest("POST", "/api/gift-cards/redeem", { code: code.trim().toUpperCase() });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).message || t("booking.wizard.gift_card_invalid", "Invalid gift card code"));
      }
      return res.json() as Promise<{ ok: boolean; amount: number; newWalletBalance: number }>;
    },
    onSuccess: (data) => {
      setGiftError("");
      setGiftEntry("");
      const creditedStr = formatInCurrency(Number(data.amount ?? 0), "USD");
      setGiftSuccessMsg(
        t("booking.wizard.gift_card_applied_amount", "Gift card applied — {{amount}} USD added to your wallet.", {
          amount: creditedStr,
        }),
      );
      queryClient.invalidateQueries({ queryKey: QK.wallet() });
      queryClient.invalidateQueries({ queryKey: QK.walletTransactions() });
      toast({
        title: t("booking.wizard.gift_card_applied", "Gift card applied — credit added to your wallet."),
        description: `${creditedStr} USD`,
      });
    },
    onError: (e: any) => {
      setGiftSuccessMsg("");
      setGiftError(e?.message || t("booking.wizard.gift_card_invalid", "Could not redeem gift card"));
    },
  });

  // Wallet top-up modal
  const [topUpOpen, setTopUpOpen] = useState(false);
  const topUpMut = useMutation({
    mutationFn: async (amountUSD: number) => {
      const returnPath = window.location.pathname + window.location.search;
      const res = await apiRequest("POST", "/api/wallet/topup", { amount: amountUSD, returnPath });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error((body as any).message || t("patient_sweep.booking_topup_failed", "Failed to start top-up"));
      }
      return res.json() as Promise<{ url: string }>;
    },
    onSuccess: (data) => {
      if (data.url) window.location.href = data.url;
    },
    onError: (e: any) => {
      toast({
        title: t("patient_sweep.booking_topup_unavailable", "Top-up unavailable"),
        description: e?.message || t("patient_sweep.booking_try_again_later", "Please try again later."),
        variant: "destructive",
      });
    },
  });

  // Payment methods excluding wallet (wallet has its own dedicated credit control above!)
  const nonWalletMethods = registryProviders.filter((r) => r.key !== "wallet");
  const fallbackMethods: Array<{ key: PaymentMethodKey; label: string; desc: string; disabled: boolean }> = [
    {
      key: "card",
      label: t("patient_sweep.booking_pay_card", "Pay by Card"),
      desc: t("patient_sweep.booking_secure_checkout", "Secure card checkout"),
      disabled: false,
    },
  ];
  const paymentOptions =
    nonWalletMethods.length > 0
      ? nonWalletMethods.map((reg) => {
          const payKey: PaymentMethodKey =
            reg.key === "cash" ? "cash" : reg.key === "bank_transfer" ? "bank_transfer" : "card";
          const isCashDisabled = payKey === "cash" && visitType === "online";
          const label =
            payKey === "cash"
              ? t("booking.wizard.pay_cash", "Cash")
              : payKey === "bank_transfer"
                ? t("booking.wizard.pay_bank_transfer", "Bank Transfer")
                : t("booking.wizard.pay_card", "Card");
          return {
            key: payKey,
            label,
            desc: isCashDisabled
              ? t("patient_sweep.booking_cash_online_disabled", "Not available for online visits")
              : reg.description,
            disabled: isCashDisabled,
          };
        })
      : fallbackMethods;

  const isFullyCoveredByWallet = useWalletCredit && !walletIsFrozen && effectiveWalletLocal >= totalDue && totalDue > 0;
  const holdCritical = secsLeft > 0 && secsLeft < 60;
  const fracStep = ["HUF", "IRR", "JPY", "KRW"].includes(currency) ? 1 : 0.01;

  return (
    <div className="space-y-8">
      {/* Hold reservation status bar */}
      {holdExpiresAt && (
        <div
          className={cn(
            "flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm",
            holdExpired
              ? "border-destructive/40 bg-destructive/5 text-destructive"
              : holdCritical
                ? "border-amber-300 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300"
                : "border-emerald-300/70 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/25 text-emerald-800 dark:text-emerald-300",
          )}
          data-testid="booking-hold-status"
        >
          <div className="flex items-center gap-2">
            {holdExpired ? <AlertCircle className="h-4 w-4 shrink-0" /> : <Timer className="h-4 w-4 shrink-0" />}
            <span className="font-medium">
              {holdExpired
                ? t("patient_sweep.booking_reservation_expired", "Your slot hold expired. Pick a fresh time slot to continue.")
                : t("booking.wizard.slot_held_for", "Your selected time slot is reserved for {{time}}.", {
                    time: formatCountdown(secsLeft),
                  })}
            </span>
          </div>
          {holdExpired && (
            <Button type="button" variant="outline" size="sm" onClick={onPickNewSlot}>
              {t("patient_sweep.booking_pick_new_slot", "Pick a new slot")}
            </Button>
          )}
        </div>
      )}

      {/* Promo Code & Gift Card */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <Label htmlFor="wizard-promo-input" className="text-sm font-medium flex items-center gap-1.5">
            <Tag className="h-4 w-4 text-muted-foreground" />
            {t("booking.wizard.promo_label", "Promo code (optional)")}
          </Label>
          {promoCode ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 px-3.5 py-2.5 text-sm">
              <span className="flex items-center gap-2 text-emerald-800 dark:text-emerald-300 font-medium tabular-nums truncate">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {promoCode}
                {promoDiscount > 0 ? ` (−${fmt(promoDiscount)})` : ""}
              </span>
              <button
                type="button"
                onClick={() => {
                  onPromoCodeChange(null);
                  setPromoEntry("");
                  setPromoError("");
                }}
                className="text-emerald-700 dark:text-emerald-400 hover:opacity-80 shrink-0"
                aria-label={t("patient_sweep.booking_remove_promo", "Remove promo code")}
                data-testid="button-remove-promo"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <Input
                id="wizard-promo-input"
                placeholder={t("patient_sweep.booking_enter_promo", "Enter promo code")}
                value={promoEntry}
                onChange={(e) => {
                  setPromoEntry(e.target.value.toUpperCase());
                  setPromoError("");
                }}
                className="font-mono uppercase tracking-wider min-h-[42px]"
                data-testid="input-promo-code"
              />
              <Button
                type="button"
                variant="outline"
                disabled={promoEntry.trim().length < 2 || validatePromoMut.isPending}
                onClick={() => validatePromoMut.mutate(promoEntry.trim())}
                className="shrink-0 min-h-[42px] px-4"
                data-testid="button-apply-promo"
              >
                {validatePromoMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("booking.wizard.apply", "Apply")}
              </Button>
            </div>
          )}
          {promoError && (
            <p className="text-xs text-destructive flex items-center gap-1" data-testid="text-promo-error">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {promoError}
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="wizard-gift-input" className="text-sm font-medium flex items-center gap-1.5">
            <Gift className="h-4 w-4 text-muted-foreground" />
            {t("booking.wizard.gift_card_label", "Gift card (optional)")}
          </Label>
          <div className="flex gap-2">
            <Input
              id="wizard-gift-input"
              placeholder="GL-XXXX-XXXX"
              value={giftEntry}
              onChange={(e) => {
                setGiftEntry(e.target.value.toUpperCase());
                setGiftError("");
              }}
              className="font-mono uppercase tracking-wider min-h-[42px]"
              data-testid="input-gift-card"
            />
            <Button
              type="button"
              variant="outline"
              disabled={giftEntry.trim().length < 3 || redeemGiftMut.isPending}
              onClick={() => redeemGiftMut.mutate(giftEntry.trim())}
              className="shrink-0 min-h-[42px] px-4"
              data-testid="button-apply-gift-card"
            >
              {redeemGiftMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : t("booking.wizard.apply", "Apply")}
            </Button>
          </div>
          {giftSuccessMsg && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 flex items-center gap-1" data-testid="text-gift-success">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
              {giftSuccessMsg}
            </p>
          )}
          {giftError && (
            <p className="text-xs text-destructive flex items-center gap-1" data-testid="text-gift-error">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {giftError}
            </p>
          )}
        </div>
      </div>

      {/* Wallet Credit Control (with frozen guard + custom partial amount) */}
      <div className="border-t border-border/70 pt-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-primary" />
              <span className="text-sm font-semibold text-foreground">
                {t("booking.wizard.wallet_apply", "Apply wallet credit")}
              </span>
              {walletIsFrozen && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-destructive">
                  <Lock className="h-3 w-3" />
                  {t("booking.wizard.wallet_frozen", "(frozen)")}
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {t("booking.wizard.wallet_balance", "Balance")}:{" "}
              <span className="font-medium text-foreground">
                {formatPrice ? formatPrice(walletBalanceUsd) : formatInCurrency(walletBalanceUsd, "USD")}
              </span>
              {currency !== "USD" && walletBalanceUsd > 0 && (
                <span> (≈ {fmt(walletAvailableLocal)})</span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setTopUpOpen(true)}
              className="text-xs text-primary hover:text-primary"
              data-testid="button-topup-wallet"
            >
              <PlusCircle className="h-3.5 w-3.5 me-1" />
              {walletBalanceUsd > 0
                ? t("booking.wizard.wallet_top_up", "Top up")
                : t("booking.wizard.wallet_add_credit", "Add credit")}
            </Button>
            <Switch
              checked={!walletIsFrozen && useWalletCredit && walletBalanceUsd > 0}
              disabled={walletIsFrozen || walletBalanceUsd <= 0 || totalDue <= 0}
              onCheckedChange={(checked) => {
                onUseWalletCreditChange(checked);
                if (checked) {
                  onWalletCreditLocalChange(maxApplicableLocal);
                  if (maxApplicableLocal >= totalDue) {
                    onPayMethodChange("wallet");
                  }
                } else {
                  onWalletCreditLocalChange(0);
                  if (payMethod === "wallet") {
                    onPayMethodChange("card");
                  }
                }
              }}
              aria-label={t("booking.wizard.wallet_apply", "Apply wallet credit")}
              data-testid="switch-use-wallet"
            />
          </div>
        </div>

        {!walletIsFrozen && useWalletCredit && walletBalanceUsd > 0 && totalDue > 0 && (
          <div className="rounded-xl border border-border/70 bg-muted/20 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Label htmlFor="wallet-amount-input" className="text-xs font-medium text-foreground">
                {t("booking.wizard.wallet_amount_to_apply", "Amount to apply ({{currency}})", { currency })}
              </Label>
              <div className="flex items-center gap-2">
                <Input
                  id="wallet-amount-input"
                  type="number"
                  min={0}
                  max={maxApplicableLocal}
                  step={fracStep}
                  value={Number(effectiveWalletLocal.toFixed(fracStep === 1 ? 0 : 2))}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    const clamped = Number.isFinite(parsed)
                      ? Math.max(0, Math.min(maxApplicableLocal, parsed))
                      : 0;
                    onWalletCreditLocalChange(clamped);
                  }}
                  className="w-36 text-end tabular-nums h-9"
                  data-testid="input-wallet-amount"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => onWalletCreditLocalChange(maxApplicableLocal)}
                  className="h-9 text-xs whitespace-nowrap"
                >
                  {t("common.max", "Max")}
                </Button>
              </div>
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {isFullyCoveredByWallet
                ? t("booking.wizard.wallet_full_cover", "Wallet covers the full amount — no card needed.")
                : t(
                    "booking.wizard.wallet_remaining",
                    "Remaining {{amount}} will be charged via your selected payment method.",
                    { amount: fmt(remainderLocal) },
                  )}
            </p>
          </div>
        )}
      </div>

      {/* Payment Method (when remainder > 0 or wallet not covering full total) */}
      {!isFullyCoveredByWallet && (
        <div className="border-t border-border/70 pt-6 space-y-3">
          <h3 className="text-sm font-semibold text-foreground">
            {effectiveWalletLocal > 0
              ? t("booking.wizard.pay_remainder_with", "Pay remaining {{amount}} with", { amount: fmt(remainderLocal) })
              : t("booking.wizard.pay_method", "Payment method")}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {paymentOptions.map((opt) => {
              const Icon =
                opt.key === "cash" ? Banknote : opt.key === "bank_transfer" ? Building2 : CreditCard;
              const active = payMethod === opt.key && !opt.disabled;
              return (
                <button
                  key={opt.key}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => !opt.disabled && onPayMethodChange(opt.key)}
                  data-testid={`btn-pay-${opt.key}`}
                  className={cn(
                    "rounded-xl border p-4 text-start transition-colors flex flex-col gap-2 min-h-[84px]",
                    opt.disabled
                      ? "border-border/60 bg-muted/30 text-muted-foreground opacity-60 cursor-not-allowed"
                      : active
                        ? "border-primary bg-primary/[0.04]"
                        : "border-border bg-card hover:border-primary/40",
                  )}
                >
                  <div className="flex items-center justify-between w-full">
                    <Icon className={cn("h-4 w-4", active ? "text-primary" : "text-muted-foreground")} />
                    {active && <CheckCircle2 className="h-4 w-4 text-primary shrink-0" />}
                  </div>
                  <div>
                    <p className="text-sm font-semibold text-foreground">{opt.label}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {payMethod === "cash" && (
            <div className="rounded-xl border border-amber-300/60 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 p-3.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                {t(
                  "patient_sweep.booking_cash_pending",
                  "Your booking will be pending until the provider confirms receipt of payment at the appointment.",
                )}
              </span>
            </div>
          )}

          {payMethod === "bank_transfer" && (
            <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30 p-3.5 text-xs text-blue-800 dark:text-blue-300 space-y-1">
              <p className="font-semibold">
                {t("patient_sweep.booking_bank_instructions", "Bank Transfer Instructions")}
              </p>
              <p>
                {t(
                  "patient_sweep.booking_bank_details",
                  "Transfer {{amount}} to the bank account details provided in your confirmation.",
                  { amount: fmt(remainderLocal) },
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Consents */}
      <div className="border-t border-border/70 pt-6 space-y-3">
        <label className="flex items-start gap-3 cursor-pointer" data-testid="check-consent-terms">
          <Checkbox
            checked={consentTerms}
            onCheckedChange={(v) => onConsentTermsChange(!!v)}
            className="mt-0.5 shrink-0"
          />
          <span className="text-sm text-muted-foreground leading-relaxed">
            {t("patient_sweep.booking_agree_to", "I agree to the")}{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
              {t("patient_sweep.booking_terms", "Terms of Service")}
            </a>{" "}
            {t("patient_sweep.booking_cancellation_policy", "and cancellation policy.")}
          </span>
        </label>

        <label className="flex items-start gap-3 cursor-pointer" data-testid="check-consent-data">
          <Checkbox
            checked={consentData}
            onCheckedChange={(v) => onConsentDataChange(!!v)}
            className="mt-0.5 shrink-0"
          />
          <span className="text-sm text-muted-foreground leading-relaxed">
            {t(
              "patient_sweep.booking_health_consent",
              "I consent to my health information being shared with this provider under our",
            )}{" "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">
              {t("patient_sweep.booking_privacy", "Privacy Policy")}
            </a>
            .
          </span>
        </label>

        {submitAttempted && (!consentTerms || !consentData) && (
          <p className="text-xs text-destructive font-medium flex items-center gap-1.5">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {t("patient_sweep.consent_required", "Please accept both required consent agreements to confirm.")}
          </p>
        )}
      </div>

      <WalletTopUpModal
        open={topUpOpen}
        onOpenChange={setTopUpOpen}
        onTopUp={(amountUSD) => topUpMut.mutate(amountUSD)}
        isPending={topUpMut.isPending}
      />
    </div>
  );
}
