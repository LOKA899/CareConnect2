/**
 * HU/HUF and IR/IRR currency, FX, pricing, revenue, and settlement regression tests.
 *
 * Run with:
 *   npx tsx server/tests/hu-ir-currency-regression.test.ts
 */

import assert from "node:assert/strict";
import { nativeCurrencyForCountry } from "@shared/currency";
import { computeFinalPrice } from "../lib/pricing";
import { runRevenueEngineSync, type RevenueRuleSet } from "../lib/revenue-engine";
import { calculateProviderSettlement } from "../lib/provider-settlement";
import { fromUSDSync, toUSDSync, toStripeAmount } from "../services/currency";

const RATES = { USD: 1, HUF: 365, IRR: 42000, EUR: 0.92, GBP: 0.79, JPY: 150, KRW: 1350 };

const emptyRules: RevenueRuleSet = {
  platformFeeRules: [],
  commissionRules: [],
  paymentMethodRules: [],
  travelFeeRules: [],
  revenueShareRules: [],
};

// 1. nativeCurrencyForCountry mappings
assert.equal(nativeCurrencyForCountry("HU"), "HUF");
assert.equal(nativeCurrencyForCountry("hu"), "HUF");
assert.equal(nativeCurrencyForCountry("IR"), "IRR");
assert.equal(nativeCurrencyForCountry("GB"), "GBP");
assert.equal(nativeCurrencyForCountry("UK"), "GBP");
assert.equal(nativeCurrencyForCountry("DE"), "EUR");
assert.equal(nativeCurrencyForCountry("FR"), "EUR");
assert.equal(nativeCurrencyForCountry("ES"), "EUR");
assert.equal(nativeCurrencyForCountry("IT"), "EUR");
assert.equal(nativeCurrencyForCountry("NL"), "EUR");
assert.equal(nativeCurrencyForCountry("JP"), "JPY");
assert.equal(nativeCurrencyForCountry("KR"), "KRW");
assert.equal(nativeCurrencyForCountry("US"), "USD");
assert.equal(nativeCurrencyForCountry(null), "USD");

// 2. toStripeAmount: HUF uses ×100 (Stripe two-decimal), JPY/KRW ×1, IRR throws
assert.equal(toStripeAmount(12000, "HUF"), 1200000);
assert.equal(toStripeAmount(12.5, "USD"), 1250);
assert.equal(toStripeAmount(25.25, "EUR"), 2525);
assert.equal(toStripeAmount(1500, "JPY"), 1500);
assert.equal(toStripeAmount(25000, "KRW"), 25000);
assert.throws(() => toStripeAmount(1500000, "IRR"), /IRR|not supported|Stripe/i);

// 3. FX helpers throw when non-USD rate is missing (never silently fallback to 1)
assert.throws(() => toUSDSync(10000, "HUF", { USD: 1 }), /FX rate|missing/i);
assert.throws(() => fromUSDSync(10, "IRR", { USD: 1 }), /FX rate|missing/i);
assert.equal(toUSDSync(36500, "HUF", RATES), 100);
assert.equal(fromUSDSync(100, "IRR", RATES), 4200000);

// 4. HU/HUF full booking with membership platformFeeDiscount preserved under platform fee rule
const huMembership = runRevenueEngineSync({
  service: { price: "20000", duration: 60 } as any,
  subService: { basePrice: "20000", platformFee: "0", pricingType: "fixed", durationMinutes: 60, currency: "HUF" } as any,
  visitType: "clinic",
  countryCode: "HU",
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: RATES,
  paymentMethod: "card",
  membershipDiscount: {
    serviceDiscountPercent: 10,
    platformFeeDiscount: 50,
    label: "HU Gold",
    userPackageId: "pkg-hu",
  },
  membershipReducedCommissionPercent: 5,
  _taxRules: {
    serviceRule: { id: "svc-hu", subServiceId: "sub-hu", countryCode: "HU", taxRate: 27, isActive: true },
    platformRule: { id: "pf-hu", countryCode: "HU", taxRate: 27, isActive: true },
  } as any,
  _preloaded: {
    ...emptyRules,
    platformFeeRules: [{
      id: "pf-hu",
      name: "HU Platform 10%",
      enabled: true,
      priority: 1,
      targetScope: "country",
      countryCode: "HU",
      currency: "HUF",
      feeType: "percent",
      percentValue: "10",
      fixedAmount: "0",
    }] as any,
    commissionRules: [{
      id: "comm-hu",
      name: "HU Physician Comm",
      enabled: true,
      priority: 1,
      commissionType: "country",
      countryCode: "HU",
      currency: "HUF",
      commissionPercent: "15",
      fixedAmount: "0",
    }] as any,
    revenueShareRules: [{
      id: "rs-hu-doc",
      name: "HU Doctor Partner",
      enabled: true,
      priority: 1,
      countryCode: "HU",
      providerType: "physician",
      serviceCategory: "physician",
      participantType: "partner",
      sharePercent: "10",
      fixedAmount: "0",
      currency: "HUF",
    }, {
      id: "rs-hu-nurse",
      name: "HU Nurse Partner",
      enabled: true,
      priority: 1,
      countryCode: "HU",
      providerType: "nurse",
      serviceCategory: "nurse",
      participantType: "partner",
      sharePercent: "50",
      fixedAmount: "0",
      currency: "HUF",
    }] as any,
  },
  providerType: "physician",
  serviceCategory: "physician",
});
assert.equal(huMembership.bookingCurrency, "HUF");
assert.equal(huMembership.membershipDiscount, 2000);
assert.equal(huMembership.platformFee, 1000, "membership 50% platform fee discount must apply to pfRule");
assert.equal(huMembership.commissionRate, 10, "sync engine must apply membershipReducedCommissionPercent");
assert.equal(huMembership.commissionAmount, 2000);
assert.equal(huMembership.revenueShares.length, 1, "sync engine must filter revenue shares by providerType/serviceCategory");
assert.equal(huMembership.revenueShares[0].label, "HU Doctor Partner");
assert.ok(Math.abs(huMembership.finalTotalUsd - huMembership.patientPayable / 365) < 0.02);

// 5. IR/IRR high-value (>= 150,000,000 IRR) pricing, rounding, and no overflow
const irHighValue = runRevenueEngineSync({
  service: { price: "150000000", duration: 60 } as any,
  visitType: "home",
  travelDistanceKm: 10,
  countryCode: "IR",
  bookingCurrency: "IRR",
  providerCurrency: "IRR",
  rates: RATES,
  paymentMethod: "cash",
  _taxRules: {
    serviceRule: { id: "svc-ir", subServiceId: "sub-ir", countryCode: "IR", taxRate: 9, isActive: true },
    platformRule: { id: "pf-ir", countryCode: "IR", taxRate: 9, isActive: true },
  } as any,
  _preloaded: {
    ...emptyRules,
    platformFeeRules: [{
      id: "pf-ir",
      name: "IR Platform Fixed",
      enabled: true,
      priority: 1,
      targetScope: "country",
      countryCode: "IR",
      currency: "IRR",
      feeType: "fixed",
      fixedAmount: "5000000",
    }] as any,
    travelFeeRules: [{
      id: "tf-ir",
      name: "IR Travel Flat",
      enabled: true,
      priority: 1,
      countryCode: "IR",
      currency: "IRR",
      feeType: "flat",
      flatAmount: "10000000",
    }] as any,
  },
});
assert.equal(irHighValue.bookingCurrency, "IRR");
assert.equal(irHighValue.platformFee, 5000000);
assert.equal(irHighValue.engineTravelFee, 10000000);
assert.equal(irHighValue.taxableSubtotal, 165000000);
assert.equal(Number.isInteger(irHighValue.patientPayable), true, "IRR totals must be integer zero-decimal amounts");
assert.equal(irHighValue.patientPayable, 165000000 + Math.round(160000000 * 0.09) + Math.round(5000000 * 0.09));

// 6. Percent promo includes rule-overridden platform fee and travel fee
const promoWithFees = runRevenueEngineSync({
  service: { price: "10000", duration: 60 } as any,
  visitType: "home",
  countryCode: "HU",
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: RATES,
  paymentMethod: "card",
  discount: { type: "percent", value: 10, code: "SAVE10" },
  _taxRules: {
    serviceRule: { id: "svc-zero", subServiceId: "sub-zero", countryCode: "HU", taxRate: 0, isActive: true },
    platformRule: { id: "pf-zero", countryCode: "HU", taxRate: 0, isActive: true },
  } as any,
  _preloaded: {
    ...emptyRules,
    platformFeeRules: [{
      id: "pf-hu-10",
      name: "HU PF 2000",
      enabled: true,
      priority: 1,
      targetScope: "country",
      countryCode: "HU",
      currency: "HUF",
      feeType: "fixed",
      fixedAmount: "2000",
    }] as any,
    travelFeeRules: [{
      id: "tf-hu-3000",
      name: "HU Travel 3000",
      enabled: true,
      priority: 1,
      countryCode: "HU",
      currency: "HUF",
      feeType: "flat",
      flatAmount: "3000",
    }] as any,
  },
});
// Effective pre-discount = 10000 + 2000 + 3000 = 15000; 10% = 1500
assert.equal(promoWithFees.discount, 1500);
assert.equal(promoWithFees.taxableSubtotal, 13500);
assert.equal(promoWithFees.patientPayable, 13500);

// 7. Missing FX rate throws in revenue engine (both cross-currency rule and finalTotalUsd)
assert.throws(
  () => runRevenueEngineSync({
    service: { price: "10000", duration: 60 } as any,
    visitType: "clinic",
    countryCode: "HU",
    bookingCurrency: "HUF",
    providerCurrency: "HUF",
    rates: { USD: 1 }, // missing HUF
    _preloaded: emptyRules,
  }),
  /Missing FX rate/i,
);
assert.throws(
  () => runRevenueEngineSync({
    service: { price: "10000", duration: 60 } as any,
    subService: { basePrice: "100", platformFee: "10", pricingType: "fixed", durationMinutes: 60, currency: "USD" } as any,
    visitType: "clinic",
    countryCode: "IR",
    bookingCurrency: "IRR",
    providerCurrency: "IRR",
    rates: { USD: 1 }, // missing IRR
    _preloaded: emptyRules,
  }),
  /Missing FX rate/i,
);

// 8. matchesScope enforces ALL non-null fields (e.g. country rule restricted to physician must not match nurse)
const nurseScopeCheck = runRevenueEngineSync({
  service: { price: "10000", duration: 60 } as any,
  visitType: "clinic",
  countryCode: "HU",
  providerType: "nurse",
  bookingCurrency: "HUF",
  rates: RATES,
  _preloaded: {
    ...emptyRules,
    platformFeeRules: [{
      id: "pf-scoped",
      name: "HU Physician Only",
      enabled: true,
      priority: 1,
      targetScope: "country",
      countryCode: "HU",
      providerType: "physician",
      currency: "HUF",
      feeType: "fixed",
      fixedAmount: "5000",
    }] as any,
  },
});
assert.equal(nurseScopeCheck.platformFee, 0, "country-scoped rule with providerType=physician must not match nurse");

// 9. commission_rules aliases (provider / category / provider_type / country) + promotional filter enforcement
const commAliasResult = runRevenueEngineSync({
  service: { price: "10000", duration: 60 } as any,
  visitType: "clinic",
  countryCode: "HU",
  providerId: "prov-1",
  providerType: "physician",
  serviceCategory: "cardiology",
  bookingCurrency: "HUF",
  rates: RATES,
  _preloaded: {
    ...emptyRules,
    commissionRules: [
      { id: "c-promo-other", name: "Promo Other Provider", enabled: true, priority: 1, commissionType: "promotional", providerId: "prov-other", countryCode: "HU", commissionPercent: "1" },
      { id: "c-cat", name: "Category Alias", enabled: true, priority: 5, commissionType: "category", serviceCategory: "cardiology", countryCode: "HU", commissionPercent: "12" },
      { id: "c-prov", name: "Provider Alias", enabled: true, priority: 10, commissionType: "provider", providerId: "prov-1", countryCode: "HU", commissionPercent: "8" },
    ] as any,
  },
});
assert.equal(commAliasResult.commissionRate, 8, "provider alias must beat category alias and ignore promotional rule for other provider");

// 10. payment_method_rules prefers exact country match over global rule
const pmPriority = runRevenueEngineSync({
  service: { price: "10000", duration: 60 } as any,
  visitType: "clinic",
  countryCode: "IR",
  bookingCurrency: "IRR",
  paymentMethod: "cash",
  rates: RATES,
  _taxRules: {
    serviceRule: { id: "svc-zero", subServiceId: "sub-zero", countryCode: "HU", taxRate: 0, isActive: true },
    platformRule: { id: "pf-zero", countryCode: "HU", taxRate: 0, isActive: true },
  } as any,
  _preloaded: {
    ...emptyRules,
    paymentMethodRules: [
      { id: "pm-global", paymentMethod: "cash", label: "Global Cash", enabled: true, maintenanceMode: false, priority: 1, surchargeType: "fixed", surchargeValue: "50000", discountType: "none", discountValue: "0", currency: "IRR" },
      { id: "pm-ir", paymentMethod: "cash", label: "IR Cash Discount", enabled: true, maintenanceMode: false, priority: 10, allowedCountries: ["IR"], surchargeType: "none", surchargeValue: "0", discountType: "percent", discountValue: "5", currency: "IRR" },
    ] as any,
  },
});
assert.equal(pmPriority.paymentSurcharge, -500, "IR-specific payment method rule must take precedence over global rule");

// 11. taxableSubtotal clamps to >= 0 even if fixed payment discount exceeds subtotal
const clampedDiscount = runRevenueEngineSync({
  service: { price: "1000", duration: 60 } as any,
  visitType: "clinic",
  countryCode: "HU",
  bookingCurrency: "HUF",
  paymentMethod: "wallet",
  rates: RATES,
  _taxRules: {
    serviceRule: { id: "svc-zero", subServiceId: "sub-zero", countryCode: "HU", taxRate: 0, isActive: true },
    platformRule: { id: "pf-zero", countryCode: "HU", taxRate: 0, isActive: true },
  } as any,
  _preloaded: {
    ...emptyRules,
    paymentMethodRules: [{
      id: "pm-huge-disc",
      paymentMethod: "wallet",
      label: "Huge Fixed Discount",
      enabled: true,
      maintenanceMode: false,
      priority: 1,
      surchargeType: "none",
      surchargeValue: "0",
      discountType: "fixed",
      discountValue: "5000",
      currency: "HUF",
    }] as any,
  },
});
assert.equal(clampedDiscount.taxableSubtotal, 0);
assert.equal(clampedDiscount.patientPayable, 0);

// 12. Hourly pricing scales subService.basePrice by durationMinutes / 60
const hourlySub = computeFinalPrice({
  subService: { basePrice: "12000", platformFee: "0", pricingType: "hourly", durationMinutes: 90 },
  service: null,
  visitType: "online",
  currency: "HUF",
});
assert.equal(hourlySub.base, 18000, "90 min of 12000 HUF/hr sub-service must equal 18000 HUF");

// 13. Provider settlement fails explicitly when non-USD FX rate is missing
assert.throws(
  () => calculateProviderSettlement({
    providerNetEarningsLocal: 50000,
    serviceTaxLocal: 0,
    platformFeeLocal: 5000,
    paymentMethod: "card",
    bookingCurrency: "HUF",
    rates: { USD: 1 },
  }),
  /Missing FX rate/i,
);
const irSettlement = calculateProviderSettlement({
  providerNetEarningsLocal: 42000000,
  serviceTaxLocal: 3780000,
  platformFeeLocal: 4200000,
  paymentMethod: "card",
  bookingCurrency: "IRR",
  rates: RATES,
});
assert.equal(irSettlement.providerPayoutUsd, 1000);
assert.equal(irSettlement.exchangeRateUsed, 42000);

console.log("hu-ir-currency-regression.test.ts PASSED (13 assertions groups)");
