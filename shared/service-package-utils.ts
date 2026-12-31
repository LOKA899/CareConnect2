export type PackageVisitType = "clinic" | "home" | "online";

export interface PackageServiceLike {
  id: string;
  duration?: number | null;
  timeSlotLength?: number | null;
  bufferBefore?: number | null;
  bufferAfter?: number | null;
  locationMode?: string | null;
  isActive?: boolean | null;
  deletedAt?: string | Date | null;
  pendingChangeStatus?: string | null;
  availabilityHours?: unknown;
  subService?: {
    durationMinutes?: number | null;
    locationMode?: string | null;
  } | null;
}

export interface ServicePackageLike<S extends PackageServiceLike = PackageServiceLike> {
  id: string;
  providerId?: string;
  name: string;
  description?: string | null;
  price: string | number;
  duration?: number | null;
  isActive?: boolean | null;
  services: S[];
}

export function visitTypesForLocationMode(value: unknown): PackageVisitType[] {
  const mode = String(value ?? "both").trim().toLowerCase();
  switch (mode) {
    case "clinic_only":
    case "clinic":
      return ["clinic"];
    case "home_only":
    case "home":
      return ["home"];
    case "online_only":
    case "online":
    case "video":
      return ["online"];
    case "clinic_online":
      return ["clinic", "online"];
    case "home_online":
      return ["home", "online"];
    case "all":
      return ["clinic", "home", "online"];
    case "both":
    default:
      return ["clinic", "home"];
  }
}

export function isServiceBookableInPackage(svc: PackageServiceLike | null | undefined): boolean {
  if (!svc) return false;
  if (svc.deletedAt) return false;
  if (svc.isActive === false) return false;
  if (svc.pendingChangeStatus === "pending") return false;
  return true;
}

export function isServicePackageBookable<S extends PackageServiceLike>(
  pkg: ServicePackageLike<S> | null | undefined,
): boolean {
  if (!pkg || pkg.isActive === false) return false;
  if (!Array.isArray(pkg.services) || pkg.services.length === 0) return false;
  return pkg.services.every(isServiceBookableInPackage);
}

/**
 * Returns the visit types supported by EVERY service in a bundled package.
 * Optional providerServiceModes further restricts to modes enabled on the provider.
 */
export function getPackageSupportedVisitTypes(
  services: PackageServiceLike[],
  providerServiceModes?: string[] | null,
): PackageVisitType[] {
  if (!Array.isArray(services) || services.length === 0) return [];
  const allModes: PackageVisitType[] = ["clinic", "home", "online"];
  let intersection = new Set<PackageVisitType>(allModes);

  for (const svc of services) {
    const locMode = svc.locationMode ?? svc.subService?.locationMode ?? "both";
    const allowed = new Set(visitTypesForLocationMode(locMode));
    intersection = new Set(Array.from(intersection).filter((vt) => allowed.has(vt)));
  }

  let result = allModes.filter((vt) => intersection.has(vt));

  if (Array.isArray(providerServiceModes) && providerServiceModes.length > 0) {
    const normalizedProv = new Set(providerServiceModes.map((m) => String(m).trim().toLowerCase()));
    result = result.filter((vt) => {
      if (vt === "clinic") return normalizedProv.has("clinic_visit") || normalizedProv.has("clinic");
      if (vt === "home") return normalizedProv.has("home_visit") || normalizedProv.has("home");
      if (vt === "online") return normalizedProv.has("telemedicine") || normalizedProv.has("online");
      return true;
    });
  }

  return result;
}

export function getServicePackageDurationMinutes(
  pkg: Pick<ServicePackageLike, "duration" | "services">,
): number {
  const explicit = Number(pkg.duration ?? 0);
  if (Number.isFinite(explicit) && explicit > 0) {
    return Math.round(explicit);
  }
  const summed = (pkg.services ?? []).reduce((sum, s) => {
    const dur = Number(s.duration ?? s.timeSlotLength ?? s.subService?.durationMinutes ?? 30);
    return sum + (Number.isFinite(dur) && dur > 0 ? dur : 30);
  }, 0);
  return Math.max(15, Math.round(summed || 30));
}

export function getServicePackageBuffers(
  pkg: Pick<ServicePackageLike, "services">,
): { bufferBefore: number; bufferAfter: number } {
  let bufferBefore = 0;
  let bufferAfter = 0;
  for (const s of pkg.services ?? []) {
    bufferBefore = Math.max(bufferBefore, Number(s.bufferBefore ?? 0) || 0);
    bufferAfter = Math.max(bufferAfter, Number(s.bufferAfter ?? 0) || 0);
  }
  return { bufferBefore, bufferAfter };
}

function hhmmToMins(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function minsToHhmm(m: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(m)));
  const hh = String(Math.floor(clamped / 60)).padStart(2, "0");
  const mm = String(clamped % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function intersectPackageAvailabilityWindow(
  services: PackageServiceLike[],
  visitType: PackageVisitType,
): { start?: string; end?: string } | null {
  let minStart: number | null = null;
  let maxEnd: number | null = null;

  for (const svc of services) {
    const win = (svc.availabilityHours as any)?.[visitType] as { start?: string; end?: string } | null | undefined;
    if (!win) continue;
    if (win.start) {
      const s = hhmmToMins(win.start);
      minStart = minStart === null ? s : Math.max(minStart, s);
    }
    if (win.end) {
      const e = hhmmToMins(win.end);
      maxEnd = maxEnd === null ? e : Math.min(maxEnd, e);
    }
  }

  if (minStart === null && maxEnd === null) return null;
  return {
    ...(minStart !== null ? { start: minsToHhmm(minStart) } : {}),
    ...(maxEnd !== null ? { end: minsToHhmm(maxEnd) } : {}),
  };
}
