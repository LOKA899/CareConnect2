import type { Service, ServicePackageWithServices } from "@shared/schema";
import {
  getPackageSupportedVisitTypes,
  getServicePackageBuffers,
  getServicePackageDurationMinutes,
  isServicePackageBookable,
  type PackageVisitType,
} from "@shared/service-package-utils";
import { fromUSDSync } from "../services/currency";
import { roundBookingAmount } from "./math";

export interface ResolvedServicePackage {
  pkg: ServicePackageWithServices;
  anchorService: Service;
  durationMinutes: number;
  bufferBefore: number;
  bufferAfter: number;
  supportedVisitTypes: PackageVisitType[];
}

export function validateServicePackageForBooking(
  pkg: ServicePackageWithServices | undefined | null,
  opts: {
    providerId: string;
    visitType?: PackageVisitType;
    patientCountry?: string | null;
  },
): { ok: true; resolved: ResolvedServicePackage } | { ok: false; status: number; message: string } {
  if (!pkg) {
    return { ok: false, status: 404, message: "Service package not found" };
  }
  if (pkg.providerId !== opts.providerId) {
    return { ok: false, status: 400, message: "Selected service package does not belong to this provider." };
  }
  if (!isServicePackageBookable(pkg)) {
    return {
      ok: false,
      status: 400,
      message: "This service package is currently unavailable because one or more included services are inactive or under review.",
    };
  }
  if (opts.patientCountry) {
    for (const svc of pkg.services) {
      const svcCountry = (svc as any).countryCode;
      if (svcCountry && svcCountry !== opts.patientCountry) {
        return { ok: false, status: 404, message: "Service package not found" };
      }
    }
  }
  const supportedVisitTypes = getPackageSupportedVisitTypes(pkg.services);
  if (supportedVisitTypes.length === 0) {
    return {
      ok: false,
      status: 400,
      message: "This service package does not share a compatible visit type across its included services.",
    };
  }
  if (opts.visitType && !supportedVisitTypes.includes(opts.visitType)) {
    return {
      ok: false,
      status: 400,
      message: `This service package is not available for ${opts.visitType} visits.`,
    };
  }

  const anchorService = pkg.services[0];
  const durationMinutes = getServicePackageDurationMinutes(pkg);
  const { bufferBefore, bufferAfter } = getServicePackageBuffers(pkg);

  return {
    ok: true,
    resolved: {
      pkg,
      anchorService,
      durationMinutes,
      bufferBefore,
      bufferAfter,
      supportedVisitTypes,
    },
  };
}

/**
 * service_packages.price is persisted in USD (per ProviderServicesTab.tsx & provider-profile.tsx).
 * Convert to the provider's bookingCurrency using the live FX rates before handing to RevenueEngine.
 */
export function computePackagePriceInBookingCurrency(
  usdPrice: string | number,
  bookingCurrency: string,
  rates: Record<string, number>,
): number {
  const numUsd = Number(usdPrice ?? 0);
  if (!Number.isFinite(numUsd) || numUsd <= 0) return 0;
  const ccy = String(bookingCurrency || "USD").trim().toUpperCase();
  if (ccy === "USD") return roundBookingAmount(numUsd, "USD");
  const converted = fromUSDSync(numUsd, ccy, rates);
  return roundBookingAmount(converted, ccy);
}
