/**
 * Pure settlement regression tests.
 *
 * Run with:
 *   npx tsx server/tests/provider-settlement-unit.test.ts
 */

import assert from "node:assert/strict";
import {
  calculateProviderSettlement,
  OFFLINE_PAYMENT_METHODS,
} from "../lib/provider-settlement";

const rates = { HUF: 10, IRR: 500_000, USD: 1 };

function settlement(paymentMethod: string) {
  return calculateProviderSettlement({
    providerNetEarningsLocal: 100,
    serviceTaxLocal: 20,
    platformFeeLocal: 15,
    paymentMethod,
    bookingCurrency: "USD",
    rates,
  });
}

const card = settlement("card");
assert.equal(card.grossProviderPayoutUsd, 100, "card gross includes tax");
assert.equal(card.providerPayoutUsd, 100, "card payout does not deduct platform fee");
assert.equal(card.cashPlatformFeeDeductionUsd, 0, "card has no deferred cash fee");
assert.equal(card.serviceTaxPassThroughUsd, 20, "service tax is passed through to provider");

const cash = settlement("cash");
assert.equal(cash.grossProviderPayoutUsd, 100, "cash gross includes tax");
assert.equal(cash.providerPayoutUsd, 0, "cash has no withdrawable payout");
assert.equal(cash.cashPlatformFeeDeductionUsd, 15, "cash fee is tracked separately");

const platformTaxOnly = calculateProviderSettlement({
  providerNetEarningsLocal: 100,
  serviceTaxLocal: 0,
  platformFeeLocal: 15,
  paymentMethod: "card",
  bookingCurrency: "USD",
  rates,
});
assert.equal(platformTaxOnly.providerNetEarningsUsd, 100, "platform tax does not reduce provider net");
assert.equal(platformTaxOnly.serviceTaxPassThroughUsd, 0, "no service tax remains zero");

const bankTransfer = settlement("bank_transfer");
assert.equal(bankTransfer.providerPayoutUsd, 100, "net banking (bank_transfer) credits full provider payout");
assert.equal(bankTransfer.cashPlatformFeeDeductionUsd, 0, "net banking has no deferred cash fee");
assert.ok(OFFLINE_PAYMENT_METHODS.has("cash"), "cash is an offline method");
assert.ok(!OFFLINE_PAYMENT_METHODS.has("bank_transfer"), "net banking (bank_transfer) is an online method");

const unknown = settlement("unknown");
assert.equal(unknown.providerPayoutUsd, 100, "unknown methods default to card behavior");

const local = calculateProviderSettlement({
  providerNetEarningsLocal: 100,
  serviceTaxLocal: 20,
  platformFeeLocal: 15,
  platformTaxLocal: 5,
  commissionLocal: 3,
  paymentMethod: "cash",
  bookingCurrency: "HUF",
  rates: { HUF: 365, USD: 1 },
});
assert.equal(
  local.providerNetEarningsUsd +
    local.serviceTaxPassThroughUsd +
    local.cashPlatformFeeDeductionUsd +
    local.cashPlatformTaxDeductionUsd +
    local.cashCommissionDeductionUsd,
  0.39,
  "USD settlement components use the aggregate conversion boundary",
);

console.log("Provider settlement unit tests passed");