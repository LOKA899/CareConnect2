/**
 * Canonical provider-ledger movement semantics.
 *
 * `provider_ledger.amount` is already signed:
 *   positive = credit to the provider wallet
 *   negative = debit from the provider wallet
 *
 * Platform-fee and tax rows are audit metadata for the booking settlement.
 * They must not be summed a second time because booking_income already
 * contains the provider's gross payout, including patient-paid tax.
 */

export const PROVIDER_LEDGER_BALANCE_AFFECTING_TYPES = [
  "booking_income",
  "provider_wallet_topup",
  "refund_deduction",
  "payout_held",
  "payout_deduction",
  "payout_returned",
  "manual_correction",
  "wallet_adjustment",
  "commission_deduction",
  "cash_platform_fee_deduction",
  "commission_reversal",
  "cash_platform_fee_reversal",
  "membership_charge",
  "package_charge",
] as const;

export const PROVIDER_LEDGER_INFORMATIONAL_TYPES = [
  "platform_fee_deduction",
  "tax_deduction",
] as const;

export function providerLedgerNetAmount(entryType: string, amount: number): number {
  return (PROVIDER_LEDGER_BALANCE_AFFECTING_TYPES as readonly string[]).includes(entryType)
    ? amount
    : 0;
}

export function providerLedgerTypePlaceholders(startIndex = 1): string {
  return PROVIDER_LEDGER_BALANCE_AFFECTING_TYPES
    .map((_, index) => `$${startIndex + index}`)
    .join(", ");
}

/**
 * SQL CASE expression that computes a ledger row's net effect on
 * `provider_wallets.available_balance`.
 *
 * A `payout_deduction` written by `transitionProviderPayout(..., "paid")`
 * finalizes funds that were ALREADY subtracted from `available_balance` by
 * `payout_held` (same provider_id + reference_id), so counting both would
 * double-deduct every paid payout request. Standalone `payout_deduction` rows
 * (e.g. `markEarningPaid` with no `payout_held`) still count normally.
 */
export function providerLedgerNetSql(alias = "pl", startIndex = 1): string {
  const placeholders = providerLedgerTypePlaceholders(startIndex);
  return `CASE
    WHEN ${alias}.entry_type IN (${placeholders})
     AND NOT (
       ${alias}.entry_type = 'payout_deduction'
       AND ${alias}.reference_id IS NOT NULL
       AND EXISTS (
         SELECT 1 FROM provider_ledger pl_held
         WHERE pl_held.provider_id = ${alias}.provider_id
           AND pl_held.reference_id = ${alias}.reference_id
           AND pl_held.entry_type = 'payout_held'
       )
     )
    THEN ${alias}.amount
    ELSE 0
  END`;
}