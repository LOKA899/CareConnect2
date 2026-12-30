import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CreditCard, Loader2, Shield, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { useCurrency, formatInCurrency, getDynamicMarketDefaults } from "@/lib/currency";
import { currencyFractionDigits } from "@shared/currency";
import { useTranslation } from "react-i18next";

interface WalletTopUpModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onTopUp: (amountUSD: number) => void;
  isPending: boolean;
  initialLocalAmount?: number | null;
}

export function WalletTopUpModal({
  open,
  onOpenChange,
  onTopUp,
  isPending,
  initialLocalAmount,
}: WalletTopUpModalProps) {
  const { t } = useTranslation();
  const { code, symbol, convert } = useCurrency();

  const presets = getDynamicMarketDefaults(code).walletPresets;
  const fractionDigits = currencyFractionDigits(code);
  const rateFromUSD = convert(1);

  const [selectedLocal, setSelectedLocal] = useState<number | null>(initialLocalAmount ?? presets[1]);
  const [customLocal, setCustomLocal] = useState("");

  useEffect(() => {
    if (!open) return;
    if (initialLocalAmount != null && presets.includes(initialLocalAmount)) {
      setSelectedLocal(initialLocalAmount);
      setCustomLocal("");
    } else if (initialLocalAmount != null && initialLocalAmount > 0) {
      setSelectedLocal(null);
      setCustomLocal(String(initialLocalAmount));
    } else {
      setSelectedLocal(presets[1]);
      setCustomLocal("");
    }
  }, [open, code, initialLocalAmount]);

  const effectiveLocal = customLocal
    ? parseFloat(customLocal) || 0
    : selectedLocal ?? 0;

  const effectiveUSD = rateFromUSD > 0 ? effectiveLocal / rateFromUSD : effectiveLocal;
  const valid = effectiveLocal > 0 && Number.isFinite(effectiveUSD) && effectiveUSD > 0;

  const handleConfirm = () => {
    if (!valid) return;
    onTopUp(Math.round(effectiveUSD * 100) / 100);
  };

  const fmtLocal = (amount: number) => formatInCurrency(amount, code);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm" data-testid="dialog-wallet-topup">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            {t("patient_ui.wallet_top_up.title", "Add credit to wallet")}
          </DialogTitle>
          <DialogDescription>
            {t("patient_ui.wallet_top_up.description", "Select an amount — you'll be redirected to a secure Stripe checkout page.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div>
            <Label className="text-xs text-muted-foreground mb-2 block">{t("patient_ui.wallet_top_up.quick_amounts", "Quick amounts")}</Label>
            <div className="grid grid-cols-4 gap-2">
              {presets.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => { setSelectedLocal(amount); setCustomLocal(""); }}
                  data-testid={`button-preset-${amount}`}
                  className={cn(
                    "rounded-xl border py-2.5 text-sm font-semibold transition-all focus-visible:ring-2 focus-visible:ring-primary",
                    selectedLocal === amount && !customLocal
                      ? "border-primary bg-primary/10 text-primary"
                      : "border-border hover:border-primary/40 bg-card text-foreground"
                  )}
                >
                  {fmtLocal(amount)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground mb-1 block" htmlFor="topup-custom">
              {t("patient_ui.wallet_top_up.custom_amount", "Or enter custom amount ({{currency}})", { currency: code })}
            </Label>
            <div className="relative">
              <span className="absolute start-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none select-none">
                {symbol}
              </span>
              <Input
                id="topup-custom"
                type="number"
                min={fractionDigits > 0 ? "0.50" : "1"}
                step={fractionDigits > 0 ? "0.01" : "1"}
                placeholder="0"
                className="ps-7"
                value={customLocal}
                onChange={(e) => { setCustomLocal(e.target.value); setSelectedLocal(null); }}
                data-testid="input-topup-custom"
              />
            </div>
          </div>

          {valid && (
            <div
              className="rounded-xl bg-muted/40 border px-4 py-3 space-y-1 text-sm"
              data-testid="topup-summary"
            >
              <div className="flex items-center justify-between">
                <span className="text-muted-foreground">{t("patient_ui.wallet_top_up.youll_add", "You'll add")}</span>
                <span className="font-bold text-primary text-base">{fmtLocal(effectiveLocal)}</span>
              </div>
              {code !== "USD" && (
                <p className="text-[11px] text-muted-foreground text-end tabular-nums">
                  {t("patient_ui.wallet_top_up.settled_in_usd", "Credited as {{usd}} in your USD wallet", {
                    usd: formatInCurrency(Math.round(effectiveUSD * 100) / 100, "USD"),
                  })}
                </p>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <Shield className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
            {t("patient_ui.wallet_top_up.secured_by_stripe", "Secured by Stripe — card details are never stored on our servers.")}
          </div>
        </div>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={isPending}
            data-testid="button-topup-cancel"
          >
            {t("patient_ui.wallet_top_up.cancel", "Cancel")}
          </Button>
          <Button
            onClick={handleConfirm}
            disabled={!valid || isPending}
            className="gap-2"
            data-testid="button-proceed-checkout"
          >
            {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
            {isPending
              ? t("patient_ui.wallet_top_up.redirecting", "Redirecting…")
              : t("patient_ui.wallet_top_up.checkout", "Proceed to checkout")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
