/**
 * Phase 3 canonical pricing regression tests.
 *
 * Run with:
 *   npx tsx server/tests/phase3-pricing-engine.test.ts
 */

import assert from "node:assert/strict";
import { runRevenueEngineSync, type RevenueRuleSet } from "../lib/revenue-engine";

const rules: RevenueRuleSet = {
  platformFeeRules: [{
    id: "pf",
    name: "Platform percentage",
    enabled: true,
    priority: 1,
    feeType: "percent",
    percentValue: "10",
    fixedAmount: "0",
    countryCode: null,
    providerType: null,
    serviceCategory: null,
    targetScope: "global",
  }] as any,
  commissionRules: [{
    id: "commission",
    name: "Provider commission",
    enabled: true,
    priority: 1,
    commissionPercent: "20",
    countryCode: null,
    providerType: null,
    serviceCategory: null,
  }] as any,
  paymentMethodRules: [{
    id: "card",
    paymentMethod: "card",
    enabled: true,
    maintenanceMode: false,
    surchargeType: "none",
    surchargeValue: "0",
    discountType: "none",
    discountValue: "0",
    priority: 1,
  }] as any,
  travelFeeRules: [{
    id: "travel",
    name: "Home travel",
    enabled: true,
    priority: 1,
    feeType: "distance",
    perKmRate: "2",
    flatAmount: "0",
    countryCode: null,
    providerType: null,
  }] as any,
  revenueShareRules: [],
};

const baseInput = {
  service: {
    price: 100,
    duration: 60,
    platformFeeOverride: null,
    homeVisitFee: 0,
    clinicFee: 0,
    telemedicineFee: 0,
    emergencyFee: 15,
  },
  visitType: "home" as const,
  travelDistanceKm: 5,
  paymentMethod: "card",
  bookingCurrency: "USD",
  providerCurrency: "USD",
  rates: { USD: 1 },
  countryCode: "HU",
  providerType: "physician",
  serviceCategory: "physician",
  _preloaded: rules,
};

const standard = runRevenueEngineSync(baseInput);
assert.equal(standard.base, 100, "base service price is canonical");
assert.equal(standard.tax, 0, "no tax is applied without a tax rate");
assert.equal(standard.engineTravelFee, 10, "distance travel fee is included once");
assert.equal(standard.commissionAmount, 20, "commission is calculated from the base");
assert.equal(standard.providerEarnings, 90, "provider earnings include service-related travel before commission");
assert.equal(standard.patientPayable, 120, "patient payable includes platform fee and travel");
assert.equal(standard.finalTotalUsd, 120, "USD reporting equals payable in USD");
assert.equal(standard.pricingEngineVersion, "pricing-v3");
assert.equal(standard.taxEngineVersion, "tax-v2");
assert.ok(standard.pricingCalculatedAt, "calculation timestamp is present");

const membership = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  membershipDiscount: {
    serviceDiscountPercent: 10,
    platformFeeDiscount: 50,
    label: "Member",
    userPackageId: "pkg-1",
  },
});
assert.equal(membership.membershipDiscount, 10, "membership discount is applied once");
assert.equal(membership.base, 100, "snapshot retains the undiscounted base");

const coupon = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  discount: { type: "percent", value: 10, code: "SAVE10" },
});
assert.equal(coupon.discount, 11, "percent coupon applies to effective pre-discount subtotal including rule platform fee");
assert.equal(coupon.patientPayable, 99, "10% off 110 (100 base + 10 platform fee) equals 99");

const taxed = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  _taxRules: {
    platformRule: {
      id: "platform-hu",
      countryCode: "HU",
      taxRate: 15,
      isActive: true,
    },
  },
});
assert.equal(taxed.tax, 1.5, "global tax applies only to the platform charge");
assert.equal(taxed.patientPayable, 111.5, "platform tax is included in the final payable");

const huf = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: { ...baseInput.service, price: 36500 },
});
assert.equal(huf.bookingCurrency, "HUF");
assert.equal(huf.finalTotalUsd, 110, "local booking amount converts once for USD reporting");

// Provider-set homeVisitFee must skip admin travel fee rules completely.
const providerFeeWins = runRevenueEngineSync({
  ...baseInput,
  visitType: "home",
  travelDistanceKm: 10,
  service: { ...baseInput.service, homeVisitFee: 25 },
});
assert.equal(providerFeeWins.visitTypeFee, 25, "provider homeVisitFee is applied");
assert.equal(providerFeeWins.engineTravelFee, 0, "admin travel fee rule is skipped when provider sets homeVisitFee");
assert.ok(
  !providerFeeWins.appliedRules.some(r => r.ruleType === "travel_fee"),
  "admin travel fee rule is not recorded as applied when overridden by provider fee",
);

// Cross-currency rule conversion: rules explicitly marked USD convert to bookingCurrency (HUF).
const usdRules: RevenueRuleSet = {
  ...rules,
  platformFeeRules: rules.platformFeeRules.map(r => ({ ...r, currency: "USD" })) as any,
  commissionRules: rules.commissionRules.map(r => ({ ...r, currency: "USD" })) as any,
  paymentMethodRules: rules.paymentMethodRules.map(r => ({ ...r, currency: "USD" })) as any,
  travelFeeRules: rules.travelFeeRules.map(r => ({ ...r, currency: "USD" })) as any,
};
const hufAdminTravel = runRevenueEngineSync({
  ...baseInput,
  visitType: "home",
  travelDistanceKm: 5,
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: { ...baseInput.service, price: 36500, homeVisitFee: 0 },
  _preloaded: usdRules,
});
assert.equal(
  hufAdminTravel.engineTravelFee,
  3650,
  "admin $2/km × 5km travel rule explicitly set in USD converts to 3650 HUF",
);

// Local-currency-first: travel rule explicitly in HUF applies directly with zero FX conversion.
const hufLocalTravel = runRevenueEngineSync({
  ...baseInput,
  visitType: "home",
  travelDistanceKm: 5,
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: { ...baseInput.service, price: 36500, homeVisitFee: 0 },
  _preloaded: {
    ...rules,
    travelFeeRules: [{
      id: "tf-hu-local",
      name: "HU Local Travel",
      enabled: true,
      priority: 1,
      feeType: "distance",
      perKmRate: "500",
      flatAmount: "0",
      countryCode: "HU",
      currency: "HUF",
      providerType: null,
    }] as any,
  },
});
assert.equal(
  hufLocalTravel.engineTravelFee,
  2500,
  "HU travel rule in HUF (500 Ft/km × 5km) applies directly as 2500 HUF without FX conversion",
);

// Unified feeType aliases: per_km, radius, provider_defined.
const perKmAlias = runRevenueEngineSync({
  ...baseInput,
  visitType: "home",
  travelDistanceKm: 4,
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: { ...baseInput.service, price: 36500, homeVisitFee: 0 },
  _preloaded: {
    ...rules,
    travelFeeRules: [{
      id: "tf-per-km",
      name: "Per KM Alias",
      enabled: true,
      priority: 1,
      feeType: "per_km",
      perKmRate: "1",
      flatAmount: "0",
      countryCode: null,
      currency: "USD",
      providerType: null,
    }] as any,
  },
});
assert.equal(perKmAlias.engineTravelFee, 1460, "per_km travel rule in USD converts USD → HUF");

const radiusRule = runRevenueEngineSync({
  ...baseInput,
  visitType: "home",
  travelDistanceKm: 8,
  _preloaded: {
    ...rules,
    travelFeeRules: [{
      id: "tf-radius",
      name: "Radius Rule",
      enabled: true,
      priority: 1,
      feeType: "radius",
      radiusKm: "5",
      perKmRate: "3",
      flatAmount: "0",
      countryCode: null,
      currency: "USD",
      providerType: null,
    }] as any,
  },
});
assert.equal(radiusRule.engineTravelFee, 9, "radius rule charges only distance beyond free radius (3km × $3)");

const providerDefinedRule = runRevenueEngineSync({
  ...baseInput,
  visitType: "home",
  travelDistanceKm: 10,
  _preloaded: {
    ...rules,
    travelFeeRules: [{
      id: "tf-prov-def",
      name: "Provider Defined",
      enabled: true,
      priority: 1,
      feeType: "provider_defined",
      flatAmount: "50",
      perKmRate: "10",
      countryCode: null,
      providerType: null,
    }] as any,
  },
});
assert.equal(providerDefinedRule.engineTravelFee, 0, "provider_defined rule never adds an admin travel fee");

// Cross-currency USD fixed rules convert to HUF when currency is explicitly USD.
const hufConvertedFixedRules = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: { ...baseInput.service, price: 36500 },
  _preloaded: {
    ...rules,
    paymentMethodRules: [{
      id: "card-fixed",
      paymentMethod: "card",
      enabled: true,
      maintenanceMode: false,
      surchargeType: "fixed",
      surchargeValue: "2",
      discountType: "none",
      discountValue: "0",
      currency: "USD",
      priority: 1,
    }] as any,
    revenueShareRules: [{
      id: "rs-fixed",
      name: "Partner Fixed",
      enabled: true,
      participantType: "partner",
      sharePercent: "0",
      fixedAmount: "5",
      countryCode: null,
      currency: "USD",
    }] as any,
  },
});
assert.equal(hufConvertedFixedRules.paymentSurcharge, 730, "fixed $2 USD payment surcharge converts to 730 HUF");
assert.equal(hufConvertedFixedRules.revenueShares[0]?.amount, 1825, "fixed $5 USD revenue share converts to 1825 HUF");

// Local-currency-first fixed platform fee, commission fixedAmount, payment surcharge, and revenue share in HUF apply directly (no zeroing, no FX conversion).
const hufLocalAll = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: { ...baseInput.service, price: 36500 },
  _preloaded: {
    platformFeeRules: [{
      id: "pf-hu-fixed",
      name: "HU Fixed Platform Fee",
      enabled: true,
      priority: 1,
      feeType: "fixed",
      percentValue: "0",
      fixedAmount: "1500",
      countryCode: "HU",
      currency: "HUF",
      targetScope: "country",
    }] as any,
    commissionRules: [{
      id: "comm-hu",
      name: "HU Commission + Fixed",
      enabled: true,
      priority: 1,
      commissionPercent: "10",
      fixedAmount: "500",
      countryCode: "HU",
      currency: "HUF",
    }] as any,
    paymentMethodRules: [{
      id: "card-hu-fixed",
      paymentMethod: "card",
      enabled: true,
      maintenanceMode: false,
      surchargeType: "fixed",
      surchargeValue: "300",
      discountType: "none",
      discountValue: "0",
      currency: "HUF",
      priority: 1,
    }] as any,
    travelFeeRules: [],
    revenueShareRules: [{
      id: "rs-hu-fixed",
      name: "HU Partner Fixed",
      enabled: true,
      participantType: "partner",
      sharePercent: "0",
      fixedAmount: "1000",
      countryCode: "HU",
      currency: "HUF",
    }] as any,
  },
});
assert.equal(hufLocalAll.platformFee, 1500, "fixed HUF platform fee applies directly instead of being zeroed");
assert.equal(hufLocalAll.commissionAmount, 4150, "10% of 36500 (3650) + 500 HUF fixed commission = 4150 HUF");
assert.equal(hufLocalAll.paymentSurcharge, 300, "fixed 300 HUF payment surcharge applies directly");
assert.equal(hufLocalAll.revenueShares[0]?.amount, 1000, "fixed 1000 HUF revenue share applies directly");

// Sub-service catalog price authored in USD converts cleanly onto an HUF booking.
const convertedSubService = runRevenueEngineSync({
  ...baseInput,
  visitType: "clinic",
  bookingCurrency: "HUF",
  providerCurrency: "HUF",
  rates: { USD: 1, HUF: 365 },
  service: undefined,
  subService: {
    basePrice: 100,
    platformFee: 5,
    currency: "USD",
    duration: 60,
  },
  _preloaded: {
    ...rules,
    platformFeeRules: [],
  },
});
assert.equal(convertedSubService.base, 36500, "sub-service priced at $100 USD converts to 36500 HUF on an HUF booking");
assert.equal(convertedSubService.platformFee, 1825, "sub-service platform fee of $5 USD converts to 1825 HUF");

console.log("Phase 3 canonical pricing engine tests passed");