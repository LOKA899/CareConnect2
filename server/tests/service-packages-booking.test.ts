/**
 * Unit tests for bundled service package validation, visit-mode intersection,
 * duration/buffer resolution, and currency conversion.
 *
 * Run: npx tsx server/tests/service-packages-booking.test.ts
 */

import assert from "node:assert/strict";
import {
  getPackageSupportedVisitTypes,
  getServicePackageBuffers,
  getServicePackageDurationMinutes,
  intersectPackageAvailabilityWindow,
  isServicePackageBookable,
} from "../../shared/service-package-utils";
import {
  computePackagePriceInBookingCurrency,
  validateServicePackageForBooking,
} from "../lib/service-package-pricing";

const makeService = (overrides: Record<string, any> = {}) => ({
  id: "svc-1",
  providerId: "prov-1",
  name: "Initial Exam",
  duration: 30,
  bufferBefore: 5,
  bufferAfter: 10,
  locationMode: "both",
  isActive: true,
  deletedAt: null,
  pendingChangeStatus: null,
  availabilityHours: null,
  subServiceId: "sub-1",
  price: "50.00",
  currency: "USD",
  ...overrides,
});

const makePackage = (overrides: Record<string, any> = {}) => ({
  id: "pkg-1",
  providerId: "prov-1",
  name: "Complete Wellness Bundle",
  description: "Two-part checkup",
  price: "100.00", // stored in USD
  duration: null,
  isActive: true,
  sortOrder: 0,
  createdAt: new Date(),
  updatedAt: new Date(),
  services: [
    makeService({ id: "svc-1", duration: 30, bufferBefore: 5, bufferAfter: 10, locationMode: "both" }),
    makeService({ id: "svc-2", duration: 45, bufferBefore: 15, bufferAfter: 5, locationMode: "clinic_online" }),
  ],
  ...overrides,
});

// 1. Supported visit types must be the intersection across all included services
{
  const pkg = makePackage();
  assert.deepEqual(
    getPackageSupportedVisitTypes(pkg.services),
    ["clinic"],
    "both(clinic,home) ∩ clinic_online(clinic,online) = [clinic]",
  );

  // Provider mode further restricts allowed visit types
  assert.deepEqual(
    getPackageSupportedVisitTypes(pkg.services, ["home_visit", "telemedicine"]),
    [],
    "provider with only home/online cannot offer a clinic-only intersection package",
  );
  assert.deepEqual(
    getPackageSupportedVisitTypes(pkg.services, ["clinic_visit", "telemedicine"]),
    ["clinic"],
  );
}

// 2. Duration & buffer aggregation
{
  const pkgDefaultDur = makePackage({ duration: null });
  assert.equal(getServicePackageDurationMinutes(pkgDefaultDur), 75, "sums service durations (30 + 45) when pkg.duration is null");

  const pkgOverrideDur = makePackage({ duration: 60 });
  assert.equal(getServicePackageDurationMinutes(pkgOverrideDur), 60, "uses explicit pkg.duration when set");

  const buffers = getServicePackageBuffers(pkgDefaultDur);
  assert.deepEqual(buffers, { bufferBefore: 15, bufferAfter: 10 }, "takes max before & max after buffer across services");
}

// 3. Availability window intersection
{
  const win = intersectPackageAvailabilityWindow(
    [
      makeService({ availabilityHours: { clinic: { start: "09:00", end: "17:00" } } }),
      makeService({ availabilityHours: { clinic: { start: "10:30", end: "16:00" } } }),
    ],
    "clinic",
  );
  assert.deepEqual(win, { start: "10:30", end: "16:00" });
}

// 4. Bookability & server-side validation
{
  const valid = validateServicePackageForBooking(makePackage() as any, {
    providerId: "prov-1",
    visitType: "clinic",
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.resolved.anchorService.id, "svc-1");
    assert.equal(valid.resolved.durationMinutes, 75);
    assert.equal(valid.resolved.bufferBefore, 15);
    assert.equal(valid.resolved.bufferAfter, 10);
  }

  // Wrong provider
  const wrongProv = validateServicePackageForBooking(makePackage() as any, {
    providerId: "prov-other",
    visitType: "clinic",
  });
  assert.equal(wrongProv.ok, false);

  // Unsupported visit type
  const badVisit = validateServicePackageForBooking(makePackage() as any, {
    providerId: "prov-1",
    visitType: "online",
  });
  assert.equal(badVisit.ok, false);

  // Inactive / pending service makes bundle non-bookable
  const inactiveChild = makePackage({
    services: [makeService({ isActive: false }), makeService({ id: "svc-2" })],
  });
  assert.equal(isServicePackageBookable(inactiveChild as any), false);
  const resInactive = validateServicePackageForBooking(inactiveChild as any, {
    providerId: "prov-1",
    visitType: "clinic",
  });
  assert.equal(resInactive.ok, false);

  const pendingChild = makePackage({
    services: [makeService({ pendingChangeStatus: "pending" }), makeService({ id: "svc-2" })],
  });
  assert.equal(isServicePackageBookable(pendingChild as any), false);
}

// 5. USD -> bookingCurrency conversion
{
  const rates = { USD: 1, HUF: 380, IRR: 600000 };
  assert.equal(computePackagePriceInBookingCurrency("100.00", "USD", rates), 100);
  assert.equal(computePackagePriceInBookingCurrency("100.00", "HUF", rates), 38000);
  assert.equal(computePackagePriceInBookingCurrency("10.00", "IRR", rates), 6000000);
}

console.log("✅ service packages booking unit tests passed");
