import { z } from "zod";
import type { Pool, PoolClient } from "pg";
import { SUPPORTED_CURRENCY_CODES, nativeCurrencyForCountry, normalizeCurrencyCode } from "@shared/currency";

export const BANK_PAYMENT_RAILS = ["ach", "sepa", "iban", "swift", "other"] as const;
export type BankPaymentRail = (typeof BANK_PAYMENT_RAILS)[number];

export const PROVIDER_BANK_FIELDS = [
  "bankName",
  "accountHolder",
  "paymentRail",
  "payoutCurrency",
  "routingNumber",
  "ibanNumber",
  "swiftCode",
  "accountNumber",
] as const;

export const bankAccountInputSchema = z.object({
  bankName: z.string().trim().min(2, "Bank name is required").max(160),
  accountHolder: z.string().trim().min(2, "Account holder name is required").max(160),
  paymentRail: z.enum(BANK_PAYMENT_RAILS).default("iban"),
  payoutCurrency: z.enum(SUPPORTED_CURRENCY_CODES).optional(),
  routingNumber: z.string().trim().max(40).optional().nullable(),
  ibanNumber: z.string().trim().max(40).optional().nullable(),
  swiftCode: z.string().trim().max(20).optional().nullable(),
  accountNumber: z.string().trim().min(4, "Account number is required").max(60),
}).superRefine((data, ctx) => {
  if (data.paymentRail === "sepa" || data.paymentRail === "iban") {
    const iban = (data.ibanNumber || "").replace(/\s+/g, "").toUpperCase();
    if (iban.length < 15 || iban.length > 34 || !/^[A-Z]{2}[0-9]{2}[A-Z0-9]+$/.test(iban)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["ibanNumber"],
        message: "A valid IBAN (15–34 characters) is required for SEPA / IBAN payouts.",
      });
    }
  } else if (data.paymentRail === "ach") {
    const r = (data.routingNumber || "").replace(/\s+/g, "");
    if (!/^\d{9}$/.test(r)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["routingNumber"],
        message: "US ACH routing number must be exactly 9 digits.",
      });
      return;
    }
    const d = r.split("").map(Number);
    const checksum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
    if (checksum % 10 !== 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["routingNumber"],
        message: "Routing number checksum is invalid.",
      });
    }
  } else if (data.paymentRail === "swift") {
    const s = (data.swiftCode || "").replace(/\s+/g, "").toUpperCase();
    if (!/^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(s)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["swiftCode"],
        message: "SWIFT / BIC must be 8 or 11 characters.",
      });
    }
  }
});

export type ValidatedBankAccountInput = {
  bankName: string;
  accountHolder: string;
  paymentRail: BankPaymentRail;
  payoutCurrency?: string;
  routingNumber: string | null;
  ibanNumber: string | null;
  swiftCode: string | null;
  accountNumber: string;
};

export function normalizeBankInput(parsed: z.infer<typeof bankAccountInputSchema>): ValidatedBankAccountInput {
  const cleanIban = parsed.ibanNumber ? parsed.ibanNumber.replace(/\s+/g, "").toUpperCase() : null;
  const cleanSwift = parsed.swiftCode ? parsed.swiftCode.replace(/\s+/g, "").toUpperCase() : null;
  const cleanRouting = parsed.routingNumber ? parsed.routingNumber.replace(/\s+/g, "") : null;
  return {
    bankName: parsed.bankName.trim(),
    accountHolder: parsed.accountHolder.trim(),
    paymentRail: parsed.paymentRail,
    payoutCurrency: parsed.payoutCurrency ? normalizeCurrencyCode(parsed.payoutCurrency) : undefined,
    routingNumber: cleanRouting || null,
    ibanNumber: cleanIban || null,
    swiftCode: cleanSwift || null,
    accountNumber: parsed.accountNumber.trim(),
  };
}

export function maskAccountValue(raw: string | null | undefined): string {
  const cleaned = String(raw || "").replace(/\s+/g, "");
  if (!cleaned) return "";
  if (cleaned.length <= 4) return `****${cleaned}`;
  return `****${cleaned.slice(-4)}`;
}

export interface ProviderBankAccountRow {
  id: string;
  provider_id: string;
  bank_name: string;
  account_holder: string;
  payment_rail: string;
  routing_number: string | null;
  iban_number: string | null;
  swift_code: string | null;
  account_number: string;
  status: string;
  is_verified: boolean;
  country_code: string;
  payout_currency?: string | null;
  submitted_by_user_id: string | null;
  submitted_at: string | Date | null;
  reviewed_by_user_id: string | null;
  reviewed_at: string | Date | null;
  review_note: string | null;
  created_at: string | Date | null;
  updated_at: string | Date | null;
}

export interface BankAccountSummary {
  id: string;
  bankName: string;
  accountHolder: string;
  paymentRail: string;
  payoutCurrency: string;
  accountNumberMasked: string;
  ibanMasked: string | null;
  routingNumber: string | null;
  swiftCode: string | null;
  status: string;
  isVerified: boolean;
  submittedAt: string | Date | null;
  reviewedAt: string | Date | null;
  reviewNote: string | null;
}

export function toBankSummary(row: ProviderBankAccountRow | null | undefined): BankAccountSummary | null {
  if (!row) return null;
  return {
    id: row.id,
    bankName: row.bank_name,
    accountHolder: row.account_holder,
    paymentRail: row.payment_rail,
    payoutCurrency: row.payout_currency || nativeCurrencyForCountry(row.country_code),
    accountNumberMasked: maskAccountValue(row.account_number),
    ibanMasked: row.iban_number ? maskAccountValue(row.iban_number) : null,
    routingNumber: row.routing_number || null,
    swiftCode: row.swift_code || null,
    status: row.status,
    isVerified: row.is_verified === true,
    submittedAt: row.submitted_at,
    reviewedAt: row.reviewed_at,
    reviewNote: row.review_note,
  };
}

export async function getActiveVerifiedBankAccount(
  db: Pool | PoolClient,
  providerId: string,
): Promise<ProviderBankAccountRow | null> {
  const { rows } = await db.query<ProviderBankAccountRow>(
    `SELECT *
     FROM provider_bank_accounts
     WHERE provider_id = $1
       AND status = 'active'
       AND is_verified = TRUE
     LIMIT 1`,
    [providerId],
  );
  return rows[0] ?? null;
}

export async function getProviderBankAccountState(db: Pool | PoolClient, providerId: string) {
  const { rows } = await db.query<ProviderBankAccountRow>(
    `SELECT *
     FROM provider_bank_accounts
     WHERE provider_id = $1
     ORDER BY
       CASE status
         WHEN 'pending' THEN 0
         WHEN 'active' THEN 1
         WHEN 'inactive' THEN 2
         ELSE 3
       END,
       updated_at DESC NULLS LAST,
       created_at DESC NULLS LAST`,
    [providerId],
  );

  const activeAccount = rows.find((r) => r.status === "active" && r.is_verified === true) ?? null;
  const pendingAccount = rows.find((r) => r.status === "pending") ?? null;
  const latestRejected = rows.find((r) => r.status === "rejected") ?? null;
  const hasInactive = rows.some((r) => r.status === "inactive");

  let verificationStatus: "verified" | "pending" | "rejected" | "inactive" | "missing";
  if (activeAccount) {
    verificationStatus = "verified";
  } else if (pendingAccount) {
    verificationStatus = "pending";
  } else if (hasInactive) {
    verificationStatus = "inactive";
  } else if (latestRejected) {
    verificationStatus = "rejected";
  } else {
    verificationStatus = "missing";
  }

  return {
    activeAccount: toBankSummary(activeAccount),
    pendingAccount: toBankSummary(pendingAccount),
    latestRejected: toBankSummary(latestRejected),
    history: rows.map((r) => toBankSummary(r)!),
    canWithdraw: Boolean(activeAccount),
    verificationStatus,
  };
}

export async function syncProviderBankSnapshot(
  client: PoolClient,
  providerId: string,
  account: ProviderBankAccountRow | null,
): Promise<void> {
  if (!account) {
    await client.query(
      `UPDATE providers
       SET bank_name = NULL,
           account_holder = NULL,
           payment_rail = NULL,
           routing_number = NULL,
           iban_number = NULL,
           swift_code = NULL,
           account_number = NULL
       WHERE id = $1`,
      [providerId],
    );
    return;
  }

  await client.query(
    `UPDATE providers
     SET bank_name = $2,
         account_holder = $3,
         payment_rail = $4,
         routing_number = $5,
         iban_number = $6,
         swift_code = $7,
         account_number = $8
     WHERE id = $1`,
    [
      providerId,
      account.bank_name,
      account.account_holder,
      account.payment_rail,
      account.routing_number,
      account.iban_number,
      account.swift_code,
      account.account_number,
    ],
  );
}
