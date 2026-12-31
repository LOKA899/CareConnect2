import { useState } from "react";
import { useQuery, useMutation } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient, invalidateProviderProfile } from "@/lib/queryClient";
import { formatDate } from "@/lib/datetime";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Building2, Loader2, Lock, Shield, ShieldCheck, AlertTriangle, Clock, XCircle, Plus,
} from "lucide-react";
import { SUPPORTED_CURRENCY_CODES, CURRENCY_CONFIGS, nativeCurrencyForCountry } from "@shared/currency";

function validateIBAN(raw: string, t: (key: string, fallback: string) => string): string | null {
  const iban = raw.replace(/\s+/g, "").toUpperCase();
  if (iban.length < 15 || iban.length > 34) {
    return t("provider_dashboard.payout_iban_length", "IBAN must be 15–34 characters.");
  }
  if (!/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(iban)) {
    return t("provider_dashboard.payout_iban_format", "IBAN must start with a 2-letter country code followed by 2 digits then alphanumeric.");
  }
  return null;
}

function validateRoutingNumber(raw: string, rail: string, t: (key: string, fallback: string) => string): string | null {
  const r = raw.replace(/\s+/g, "");
  if (rail === "ach") {
    if (!/^\d{9}$/.test(r)) {
      return t("provider_dashboard.payout_ach_length", "US ACH routing number must be exactly 9 digits.");
    }
    const d = r.split("").map(Number);
    const checksum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
    if (checksum % 10 !== 0) {
      return t("provider_dashboard.payout_routing_checksum", "Routing number checksum is invalid.");
    }
    return null;
  }
  if (rail === "swift") {
    if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(r.toUpperCase())) {
      return t("provider_dashboard.payout_swift_length", "SWIFT/BIC must be 8 or 11 characters.");
    }
    return null;
  }
  if (r.length < 4) {
    return t("provider_dashboard.payout_routing_invalid", "Please enter a valid routing/sort code.");
  }
  return null;
}

interface BankSummary {
  id: string;
  bankName: string;
  accountHolder: string;
  paymentRail: string;
  payoutCurrency?: string;
  accountNumberMasked: string;
  ibanMasked: string | null;
  routingNumber: string | null;
  swiftCode: string | null;
  status: string;
  isVerified: boolean;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

interface BankAccountsResponse {
  activeAccount: BankSummary | null;
  pendingAccount: BankSummary | null;
  latestRejected: BankSummary | null;
  history: BankSummary[];
  canWithdraw: boolean;
  verificationStatus: "verified" | "pending" | "rejected" | "inactive" | "missing";
}

type BankDraft = {
  bankName: string;
  accountHolder: string;
  paymentRail: string;
  payoutCurrency: string;
  routingNumber: string;
  ibanNumber: string;
  swiftCode: string;
  accountNumber: string;
};

const EMPTY_DRAFT: BankDraft = {
  bankName: "",
  accountHolder: "",
  paymentRail: "iban",
  payoutCurrency: "HUF",
  routingNumber: "",
  ibanNumber: "",
  swiftCode: "",
  accountNumber: "",
};

interface Props {
  providerData?: any;
  isUnderReview?: boolean;
}

export function PayoutSettings({ providerData, isUnderReview = false }: Props) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const defaultCurrency = nativeCurrencyForCountry(providerData?.countryCode);
  const [draft, setDraft] = useState<BankDraft>({ ...EMPTY_DRAFT, payoutCurrency: defaultCurrency });
  const [errors, setErrors] = useState<Partial<Record<keyof BankDraft, string>>>({});
  const [showChangeForm, setShowChangeForm] = useState(false);

  const { data: bankState, isLoading } = useQuery<BankAccountsResponse>({
    queryKey: ["/api/provider/bank-accounts"],
  });

  const activeAccount = bankState?.activeAccount ?? null;
  const pendingAccount = bankState?.pendingAccount ?? null;
  const latestRejected = bankState?.latestRejected ?? null;
  const verificationStatus = bankState?.verificationStatus ?? "missing";

  const set = (k: keyof BankDraft, v: string) => {
    setDraft((p) => ({ ...p, [k]: v }));
    setErrors((p) => ({ ...p, [k]: undefined }));
  };

  const validate = (): boolean => {
    const errs: Partial<Record<keyof BankDraft, string>> = {};
    if (!draft.bankName.trim()) errs.bankName = t("provider_dashboard.payout_bank_required", "Bank name is required.");
    if (!draft.accountHolder.trim()) errs.accountHolder = t("provider_dashboard.payout_holder_required", "Account holder name is required.");
    if (!draft.accountNumber.trim() || draft.accountNumber.trim().length < 4) {
      errs.accountNumber = t("provider_dashboard.payout_account_required", "Account number is required (min 4 characters).");
    }

    const useIBAN = ["sepa", "iban"].includes(draft.paymentRail);
    const useSwift = draft.paymentRail === "swift";
    const useAch = draft.paymentRail === "ach";

    if (useIBAN) {
      const ibanErr = validateIBAN(draft.ibanNumber, t);
      if (ibanErr) errs.ibanNumber = ibanErr;
    } else if (useSwift || useAch) {
      const routeField = useSwift ? draft.swiftCode : draft.routingNumber;
      const routeErr = validateRoutingNumber(routeField, useSwift ? "swift" : "ach", t);
      if (routeErr) {
        if (useSwift) errs.swiftCode = routeErr;
        else errs.routingNumber = routeErr;
      }
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const submitMut = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/provider/bank-accounts", {
        bankName: draft.bankName.trim(),
        accountHolder: draft.accountHolder.trim(),
        paymentRail: draft.paymentRail,
        payoutCurrency: draft.payoutCurrency || defaultCurrency,
        routingNumber: draft.routingNumber.trim() || undefined,
        ibanNumber: draft.ibanNumber.replace(/\s+/g, "").toUpperCase() || undefined,
        swiftCode: draft.swiftCode.trim().toUpperCase() || undefined,
        accountNumber: draft.accountNumber.trim(),
      });
      return res.json();
    },
    onSuccess: (res: any) => {
      queryClient.invalidateQueries({ queryKey: ["/api/provider/bank-accounts"] });
      queryClient.invalidateQueries({ queryKey: ["/api/provider/payout-summary"] });
      void invalidateProviderProfile();
      setDraft({ ...EMPTY_DRAFT, payoutCurrency: defaultCurrency });
      setShowChangeForm(false);
      toast({
        title: t("provider_dashboard.bank_submitted_title", "Submitted for admin approval"),
        description: res?.message || t("provider_dashboard.bank_submitted_desc", "An admin will verify your bank details before they become active."),
      });
    },
    onError: (e: any) => {
      toast({
        title: t("provider_dashboard.save_failed", "Submission failed"),
        description: e?.message || t("provider_dashboard.try_again", "Please try again."),
        variant: "destructive",
      });
    },
  });

  const handleSave = () => {
    if (!validate()) return;
    submitMut.mutate();
  };

  const useIBAN = ["sepa", "iban"].includes(draft.paymentRail);
  const useSwift = draft.paymentRail === "swift";
  const routingLabel = useSwift
    ? t("provider_dashboard.payout_swift_label", "SWIFT / BIC Code")
    : draft.paymentRail === "ach"
      ? t("provider_dashboard.payout_ach_label", "ACH Routing Number (9 digits)")
      : t("provider_dashboard.payout_sort_label", "Sort / Routing Code");
  const routingField: keyof BankDraft = useSwift ? "swiftCode" : "routingNumber";

  const hasActive = Boolean(activeAccount);
  const hasPending = Boolean(pendingAccount);
  const isFormVisible = !isUnderReview && !hasPending && (!hasActive || showChangeForm);

  return (
    <Card data-testid="card-payout-settings">
      <CardHeader>
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Building2 className="h-4 w-4" />
              {t("provider_dashboard.payout_title", "Banking & Settlement Account")}
            </CardTitle>
            <CardDescription className="mt-1">
              {t(
                "provider_dashboard.payout_approval_desc",
                "Bank details are locked once added and require admin verification before withdrawals are enabled. Any account change stays pending until approved.",
              )}
            </CardDescription>
          </div>
          {verificationStatus === "verified" ? (
            <Badge className="bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20 flex items-center gap-1 shrink-0">
              <ShieldCheck className="h-3 w-3" />
              {t("provider_dashboard.bank_verified_active", "Verified & Active")}
            </Badge>
          ) : verificationStatus === "pending" ? (
            <Badge className="bg-amber-500/10 text-amber-700 dark:text-amber-400 border-amber-500/20 flex items-center gap-1 shrink-0">
              <Clock className="h-3 w-3" />
              {t("provider_dashboard.bank_pending_approval", "Pending Approval")}
            </Badge>
          ) : verificationStatus === "inactive" ? (
            <Badge className="bg-slate-500/10 text-slate-700 dark:text-slate-300 border-slate-500/20 flex items-center gap-1 shrink-0">
              <Lock className="h-3 w-3" />
              {t("provider_dashboard.bank_inactive", "Inactive")}
            </Badge>
          ) : verificationStatus === "rejected" ? (
            <Badge className="bg-red-500/10 text-red-700 dark:text-red-400 border-red-500/20 flex items-center gap-1 shrink-0">
              <XCircle className="h-3 w-3" />
              {t("provider_dashboard.bank_rejected", "Rejected")}
            </Badge>
          ) : (
            <Badge variant="outline" className="shrink-0">
              {t("provider_dashboard.bank_not_added", "Not Verified")}
            </Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {isLoading && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-4">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t("common.loading", "Loading…")}
          </div>
        )}

        {isUnderReview && (
          <div className="flex items-start gap-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
            <span>{t("provider_dashboard.payout_locked_review", "Your profile is currently under compliance review. Banking details are locked until review is complete.")}</span>
          </div>
        )}

        {/* Active Verified Account (Read-only & locked) */}
        {activeAccount && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20 p-4 space-y-3" data-testid="card-active-bank-account">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <Lock className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200 break-words">
                    {activeAccount.bankName}
                  </p>
                  <Badge variant="outline" className="text-[10px] uppercase">
                    {activeAccount.paymentRail}
                  </Badge>
                  {activeAccount.payoutCurrency && (
                    <Badge variant="secondary" className="text-[10px] font-mono">
                      {activeAccount.payoutCurrency}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground break-words">
                  {activeAccount.accountHolder} · {activeAccount.accountNumberMasked}
                  {activeAccount.ibanMasked ? ` · IBAN ${activeAccount.ibanMasked}` : ""}
                  {activeAccount.swiftCode ? ` · SWIFT ${activeAccount.swiftCode}` : ""}
                  {activeAccount.routingNumber ? ` · Routing ${activeAccount.routingNumber}` : ""}
                </p>
                {activeAccount.reviewedAt && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                    {t("provider_dashboard.verified_on", "Verified on")} {formatDate(activeAccount.reviewedAt)}
                  </p>
                )}
              </div>
              {!isUnderReview && !hasPending && !showChangeForm && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-0 shrink-0"
                  onClick={() => setShowChangeForm(true)}
                  data-testid="button-request-bank-change"
                >
                  <Plus className="h-3.5 w-3.5 mr-1.5" />
                  {t("provider_dashboard.request_bank_change", "Request Account Change")}
                </Button>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {t(
                "provider_dashboard.bank_locked_note",
                "Verified bank details are locked for your security and cannot be edited directly. Submit a new account request to change them.",
              )}
            </p>
          </div>
        )}

        {/* Pending Approval Banner */}
        {pendingAccount && (
          <div className="rounded-lg border border-amber-200 bg-amber-50/70 dark:border-amber-900/50 dark:bg-amber-950/20 p-4 space-y-1.5" data-testid="card-pending-bank-account">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300 font-medium text-sm">
              <Clock className="h-4 w-4 shrink-0" />
              {activeAccount
                ? t("provider_dashboard.bank_change_pending", "Bank account change pending admin approval")
                : t("provider_dashboard.bank_initial_pending", "Bank account pending admin verification")}
            </div>
            <p className="text-xs text-muted-foreground">
              {pendingAccount.bankName} · {pendingAccount.accountHolder} · {pendingAccount.accountNumberMasked}
              {pendingAccount.ibanMasked ? ` · IBAN ${pendingAccount.ibanMasked}` : ""}
              {pendingAccount.submittedAt ? ` · ${t("provider_dashboard.submitted", "Submitted")} ${formatDate(pendingAccount.submittedAt)}` : ""}
            </p>
            <p className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
              {activeAccount
                ? t("provider_dashboard.bank_change_pending_note", "Your current verified account stays active until an admin approves this change.")
                : t("provider_dashboard.bank_initial_pending_note", "Withdrawals remain locked until an admin verifies and activates this account.")}
            </p>
          </div>
        )}

        {/* Rejected Notice */}
        {!pendingAccount && latestRejected && (
          <div className="rounded-lg border border-red-200 bg-red-50/70 dark:border-red-900/50 dark:bg-red-950/20 p-3 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
            <XCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <div>
              <p className="font-medium">
                {t("provider_dashboard.bank_last_rejected", "Previous bank account submission was rejected")} ({latestRejected.bankName} {latestRejected.accountNumberMasked})
              </p>
              {latestRejected.reviewNote && (
                <p className="mt-0.5">{t("provider_dashboard.reason", "Reason")}: {latestRejected.reviewNote}</p>
              )}
            </div>
          </div>
        )}

        {/* Submit / Change Request Form */}
        {!isLoading && isFormVisible && (
          <div className="space-y-4">
            {hasActive && showChangeForm && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {t("provider_dashboard.new_bank_account_request", "Submit a new bank account for admin approval")}
                </p>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-[36px] sm:min-h-0"
                  onClick={() => {
                    setShowChangeForm(false);
                    setDraft(EMPTY_DRAFT);
                    setErrors({});
                  }}
                >
                  {t("common.cancel", "Cancel")}
                </Button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("provider_dashboard.payout_rail", "Payment rail / region")}</Label>
                <Select value={draft.paymentRail} onValueChange={(v) => set("paymentRail", v)}>
                  <SelectTrigger className="h-10 sm:h-9" data-testid="select-payment-rail">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="sepa">{t("provider_dashboard.payout_rail_sepa", "SEPA / European (IBAN)")}</SelectItem>
                    <SelectItem value="iban">{t("provider_dashboard.payout_rail_iban", "International IBAN")}</SelectItem>
                    <SelectItem value="ach">{t("provider_dashboard.payout_rail_ach", "US ACH (Routing number)")}</SelectItem>
                    <SelectItem value="swift">{t("provider_dashboard.payout_rail_swift", "SWIFT / Wire Transfer")}</SelectItem>
                    <SelectItem value="other">{t("provider_dashboard.payout_rail_other", "Other / Manual")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("provider_dashboard.bank_payout_currency", "Account payout currency")}</Label>
                <Select value={draft.payoutCurrency} onValueChange={(v) => set("payoutCurrency", v)}>
                  <SelectTrigger className="h-10 sm:h-9" data-testid="select-payout-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SUPPORTED_CURRENCY_CODES.map((c) => (
                      <SelectItem key={c} value={c}>
                        {CURRENCY_CONFIGS[c].flag} {c} ({CURRENCY_CONFIGS[c].symbol}) — {CURRENCY_CONFIGS[c].name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("provider_dashboard.payout_bank_name", "Bank name")}</Label>
                <Input
                  className="h-10 sm:h-9"
                  value={draft.bankName}
                  onChange={(e) => set("bankName", e.target.value)}
                  placeholder={t("provider_dashboard.payout_bank_placeholder", "e.g. OTP Bank, Chase, HSBC")}
                  data-testid="input-bank-name"
                />
                {errors.bankName && <p className="text-xs text-destructive">{errors.bankName}</p>}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{t("provider_dashboard.payout_holder_name", "Account holder name")}</Label>
                <Input
                  className="h-10 sm:h-9"
                  value={draft.accountHolder}
                  onChange={(e) => set("accountHolder", e.target.value)}
                  placeholder={t("provider_dashboard.payout_holder_placeholder", "Full legal name on account")}
                  data-testid="input-account-holder"
                />
                {errors.accountHolder && <p className="text-xs text-destructive">{errors.accountHolder}</p>}
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs">{t("provider_dashboard.payout_account_number", "Account number")}</Label>
                <Input
                  className="h-10 sm:h-9"
                  value={draft.accountNumber}
                  onChange={(e) => set("accountNumber", e.target.value)}
                  placeholder={t("provider_dashboard.payout_account_placeholder", "Bank account number")}
                  autoComplete="off"
                  data-testid="input-account-number"
                />
                {errors.accountNumber && <p className="text-xs text-destructive">{errors.accountNumber}</p>}
              </div>

              {useIBAN ? (
                <div className="space-y-1.5">
                  <Label className="text-xs">{t("provider_sweep.iban", "IBAN")}</Label>
                  <Input
                    className="h-10 sm:h-9"
                    value={draft.ibanNumber}
                    onChange={(e) => set("ibanNumber", e.target.value)}
                    placeholder={t("provider_dashboard.payout_iban_placeholder", "e.g. HU42 1177 3016 1111 1018 0000 0000")}
                    autoComplete="off"
                    data-testid="input-iban"
                  />
                  {errors.ibanNumber && <p className="text-xs text-destructive">{errors.ibanNumber}</p>}
                </div>
              ) : draft.paymentRail !== "other" ? (
                <div className="space-y-1.5">
                  <Label className="text-xs">{routingLabel}</Label>
                  <Input
                    className="h-10 sm:h-9"
                    value={draft[routingField] as string}
                    onChange={(e) => set(routingField, e.target.value)}
                    placeholder={useSwift ? t("provider_dashboard.payout_swift_placeholder", "e.g. OTPVHUHB") : t("provider_dashboard.payout_routing_placeholder", "9-digit routing number")}
                    autoComplete="off"
                    data-testid={`input-routing-${draft.paymentRail}`}
                  />
                  {errors[routingField] && <p className="text-xs text-destructive">{errors[routingField]}</p>}
                </div>
              ) : null}
            </div>

            <Separator />

            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <Button
                className="w-full sm:w-auto min-h-[44px] sm:min-h-0"
                onClick={handleSave}
                disabled={submitMut.isPending}
                data-testid="button-save-banking"
              >
                {submitMut.isPending ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Shield className="h-4 w-4 mr-2" />}
                {hasActive
                  ? t("provider_dashboard.submit_bank_change", "Submit Change for Approval")
                  : t("provider_dashboard.submit_bank_verification", "Submit for Admin Verification")}
              </Button>
              <p className="text-xs text-muted-foreground">
                {t(
                  "provider_dashboard.payout_secure_approval_note",
                  "Admins review and verify every bank account before payouts are allowed.",
                )}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
