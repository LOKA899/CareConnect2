/**
 * Location Service — Phase D Location Intelligence Foundation
 *
 * Provides:
 *  - Haversine distance calculation (pure math, no API key needed)
 *  - Address autocomplete via Google Places API (New)
 *  - Geocoding / reverse geocoding via Google Geocoding API
 *  - Place details lookup via Google Places API (New)
 *  - Address normalization and home visit coverage validation
 *
 * All external geocoding/autocomplete calls are centralised here.
 * Never call external Maps APIs directly from UI components via REST.
 */

const SOLUTION_ID = "gmp_mcp_codeassist_v1_aistudio";
const FETCH_TIMEOUT_MS = 6000;

function getGoogleMapsApiKey(): string {
  return process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || "";
}

export class GoogleQuotaExceededError extends Error {
  readonly status = 429;
  constructor(message = "Google Maps Platform quota exceeded") {
    super(message);
    this.name = "GoogleQuotaExceededError";
  }
}

// ── Types ─────────────────────────────────────────────────────────────────────

export interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface StructuredAddress {
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
  placeId?: string;
}

export interface GeocodeResult extends StructuredAddress {
  formattedAddress: string;
}

export interface DistanceResult {
  distanceKm: number;
  distanceMiles: number;
  distanceText: string;
}

export interface CoverageResult {
  isEligible: boolean;
  distanceKm: number;
  providerRadiusKm: number;
  message: string;
}

// ── Distance Calculations ─────────────────────────────────────────────────────

const EARTH_RADIUS_KM = 6371;

/**
 * Haversine formula — great-circle distance between two coordinate pairs.
 * Returns distance in kilometres. No API key required.
 */
export function haversineDistance(
  from: Coordinates,
  to: Coordinates,
): number {
  const dLat = toRad(to.latitude - from.latitude);
  const dLng = toRad(to.longitude - from.longitude);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) *
      Math.cos(toRad(to.latitude)) *
      Math.sin(dLng / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Returns a human-readable distance string and both km / miles.
 */
export function calculateDistance(
  from: Coordinates,
  to: Coordinates,
): DistanceResult {
  const distanceKm = haversineDistance(from, to);
  const distanceMiles = distanceKm * 0.621371;
  const distanceText =
    distanceKm < 1
      ? `${Math.round(distanceKm * 1000)} m`
      : `${distanceKm.toFixed(1)} km`;

  return { distanceKm, distanceMiles, distanceText };
}

/**
 * Checks whether a patient location is within a provider's service radius.
 * Uses the provider's serviceRadiusKm (legacy) or maxTravelDistanceKm (Phase D).
 */
export function checkHomeVisitCoverage(
  patientCoords: Coordinates,
  providerCoords: Coordinates,
  radiusKm: number,
): CoverageResult {
  const distanceKm = haversineDistance(patientCoords, providerCoords);

  if (radiusKm <= 0) {
    return {
      isEligible: false,
      distanceKm,
      providerRadiusKm: radiusKm,
      message: "This provider does not offer home visits.",
    };
  }

  const isEligible = distanceKm <= radiusKm;
  return {
    isEligible,
    distanceKm,
    providerRadiusKm: radiusKm,
    message: isEligible
      ? `Within service area (${distanceKm.toFixed(1)} km away, radius ${radiusKm} km).`
      : `Outside service area. You are ${distanceKm.toFixed(1)} km away, but this provider only covers up to ${radiusKm} km.`,
  };
}

// ── Google Maps Platform APIs (Places API New + Geocoding API) ────────────────

interface GoogleGeocodingResult {
  geometry: { location: { lat: number; lng: number } };
  formatted_address: string;
  place_id: string;
  address_components: Array<{
    long_name: string;
    short_name: string;
    types: string[];
  }>;
}

interface GoogleGeocodingResponse {
  status: string;
  error_message?: string;
  results: GoogleGeocodingResult[];
}

interface PlacesNewAutocompleteSuggestion {
  placePrediction?: {
    placeId?: string;
    text?: { text?: string };
    structuredFormat?: {
      mainText?: { text?: string };
      secondaryText?: { text?: string };
    };
  };
}

interface PlacesNewDetailsResponse {
  id?: string;
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  addressComponents?: Array<{
    longText?: string;
    shortText?: string;
    types?: string[];
  }>;
}

/**
 * Geocode a free-text address string via Google Geocoding API.
 * Halts immediately on quota/auth errors (no auto-retry).
 */
export async function geocodeAddress(
  address: string,
  lang?: string,
): Promise<GeocodeResult | null> {
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) return null;

  try {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("address", address);
    url.searchParams.set("key", apiKey);
    if (lang) url.searchParams.set("language", lang);

    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (resp.status === 429) {
      throw new GoogleQuotaExceededError();
    }
    if (!resp.ok) return null;

    const data = (await resp.json()) as GoogleGeocodingResponse;
    if (data.status === "OVER_QUERY_LIMIT") {
      throw new GoogleQuotaExceededError(data.error_message || "Geocoding quota exceeded");
    }
    if (data.status === "OK" && data.results?.length) {
      return parseGeocodeResult(data.results[0]);
    }
    return null;
  } catch (err) {
    if (err instanceof GoogleQuotaExceededError) throw err;
    console.error("[location] geocodeAddress (Google) error:", err);
    return null;
  }
}

/**
 * Reverse geocode a lat/lng pair via Google Geocoding API.
 * Halts immediately on quota/auth errors (no auto-retry).
 */
export async function reverseGeocode(
  coords: Coordinates,
  lang?: string,
): Promise<GeocodeResult | null> {
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) return null;

  try {
    const url = new URL("https://maps.googleapis.com/maps/api/geocode/json");
    url.searchParams.set("latlng", `${coords.latitude},${coords.longitude}`);
    url.searchParams.set("key", apiKey);
    if (lang) url.searchParams.set("language", lang);

    const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (resp.status === 429) {
      throw new GoogleQuotaExceededError();
    }
    if (!resp.ok) return null;

    const data = (await resp.json()) as GoogleGeocodingResponse;
    if (data.status === "OVER_QUERY_LIMIT") {
      throw new GoogleQuotaExceededError(data.error_message || "Reverse geocoding quota exceeded");
    }
    if (data.status === "OK" && data.results?.length) {
      return parseGeocodeResult(data.results[0]);
    }
    return null;
  } catch (err) {
    if (err instanceof GoogleQuotaExceededError) throw err;
    console.error("[location] reverseGeocode (Google) error:", err);
    return null;
  }
}

/**
 * Address autocomplete backed by Google Places API (New).
 * Halts immediately on quota/auth errors (no auto-retry).
 */
export async function autocompleteAddress(
  query: string,
  lang?: string,
  limit = 6,
): Promise<GeocodeResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) return [];

  const apiKey = getGoogleMapsApiKey();
  if (!apiKey) return [];

  try {
    const body: Record<string, unknown> = { input: trimmed };
    const normalizedLang = lang?.split("-")[0].toLowerCase();
    if (normalizedLang) body.languageCode = normalizedLang;

    const resp = await fetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-Maps-Solution-ID": SOLUTION_ID,
        "X-Goog-FieldMask":
          "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (resp.status === 429) {
      throw new GoogleQuotaExceededError();
    }
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => null);
      if (errBody?.error?.status === "RESOURCE_EXHAUSTED") {
        throw new GoogleQuotaExceededError(errBody?.error?.message);
      }
      return [];
    }

    const data = (await resp.json()) as {
      suggestions?: PlacesNewAutocompleteSuggestion[];
    };

    const maxItems = Math.min(Math.max(limit, 1), 10);
    const results: GeocodeResult[] = [];

    for (const s of data.suggestions ?? []) {
      const pred = s.placePrediction;
      if (!pred?.text?.text) continue;
      results.push({
        addressLine1: pred.structuredFormat?.mainText?.text || undefined,
        formattedAddress: pred.text.text,
        placeId: pred.placeId || undefined,
      });
      if (results.length >= maxItems) break;
    }

    return results;
  } catch (err) {
    if (err instanceof GoogleQuotaExceededError) throw err;
    console.error("[location] autocompleteAddress (Google Places New) error:", err);
    return [];
  }
}

/**
 * Look up structured place details and coordinates via Google Places API (New).
 * Halts immediately on quota/auth errors (no auto-retry).
 */
export async function getPlaceDetails(
  placeId: string,
  lang?: string,
): Promise<GeocodeResult | null> {
  const apiKey = getGoogleMapsApiKey();
  if (!apiKey || !placeId.trim()) return null;

  try {
    const url = new URL(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId.trim())}`,
    );
    if (lang) url.searchParams.set("languageCode", lang.split("-")[0].toLowerCase());

    const resp = await fetch(url.toString(), {
      headers: {
        "X-Goog-Api-Key": apiKey,
        "X-Goog-Maps-Solution-ID": SOLUTION_ID,
        "X-Goog-FieldMask": "id,formattedAddress,location,addressComponents",
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    if (resp.status === 429) {
      throw new GoogleQuotaExceededError();
    }
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => null);
      if (errBody?.error?.status === "RESOURCE_EXHAUSTED") {
        throw new GoogleQuotaExceededError(errBody?.error?.message);
      }
      return null;
    }

    const data = (await resp.json()) as PlacesNewDetailsResponse;
    if (!data.formattedAddress) return null;

    const comps = data.addressComponents ?? [];
    const getLong = (types: string[]) =>
      comps.find((c) => c.types?.some((t) => types.includes(t)))?.longText ?? "";
    const getShort = (types: string[]) =>
      comps.find((c) => c.types?.some((t) => types.includes(t)))?.shortText ?? "";

    const streetNumber = getLong(["street_number"]);
    const route = getLong(["route"]);
    const addressLine1 = [streetNumber, route].filter(Boolean).join(" ") || undefined;

    const lat = data.location?.latitude;
    const lng = data.location?.longitude;

    return {
      addressLine1,
      city: getLong(["locality", "postal_town", "sublocality_level_1"]) || undefined,
      state: getLong(["administrative_area_level_1"]) || undefined,
      postalCode: getShort(["postal_code"]) || undefined,
      country: getLong(["country"]) || undefined,
      latitude: typeof lat === "number" && Number.isFinite(lat) ? lat : undefined,
      longitude: typeof lng === "number" && Number.isFinite(lng) ? lng : undefined,
      formattedAddress: data.formattedAddress,
      placeId: data.id || placeId.trim(),
    };
  } catch (err) {
    if (err instanceof GoogleQuotaExceededError) throw err;
    console.error("[location] getPlaceDetails (Google Places New) error:", err);
    return null;
  }
}

// ── Address parsing ────────────────────────────────────────────────────────────

function parseGeocodeResult(result: GoogleGeocodingResult): GeocodeResult {
  const components = result.address_components;

  const getComponent = (types: string[]): string =>
    components.find((c) => types.some((t) => c.types.includes(t)))?.long_name ??
    "";
  const getShort = (types: string[]): string =>
    components.find((c) => types.some((t) => c.types.includes(t)))?.short_name ??
    "";

  const streetNumber = getComponent(["street_number"]);
  const route = getComponent(["route"]);
  const addressLine1 = [streetNumber, route].filter(Boolean).join(" ") || undefined;

  return {
    addressLine1,
    city:
      getComponent(["locality", "postal_town", "sublocality_level_1"]) ||
      undefined,
    state: getComponent(["administrative_area_level_1"]) || undefined,
    postalCode: getShort(["postal_code"]) || undefined,
    country: getComponent(["country"]) || undefined,
    latitude: result.geometry.location.lat,
    longitude: result.geometry.location.lng,
    formattedAddress: result.formatted_address,
    placeId: result.place_id,
  };
}

/**
 * Normalise a free-text address: trim whitespace and strip blank strings.
 */
export function normalizeAddress(addr: Partial<StructuredAddress>): Partial<StructuredAddress> {
  return {
    ...addr,
    addressLine1: addr.addressLine1?.trim() || undefined,
    addressLine2: addr.addressLine2?.trim() || undefined,
    city: addr.city?.trim() || undefined,
    state: addr.state?.trim() || undefined,
    postalCode: addr.postalCode?.trim() || undefined,
    country: addr.country?.trim() || undefined,
  };
}

/**
 * Assemble a clean display string from standard address fields.
 */
export function buildFormattedAddress(addr: Partial<StructuredAddress>): string {
  const street = [addr.addressLine1, addr.addressLine2].filter((v) => v?.trim()).join(", ");
  const cityLine = [addr.city, addr.state, addr.postalCode].filter((v) => v?.trim()).join(", ");
  return [street, cityLine, addr.country?.trim()].filter(Boolean).join(", ");
}

/**
 * Safely parse a numeric or string coordinate into a finite number, or null.
 * Rejects null, undefined, blank strings, NaN, and Infinity.
 */
export function parseCoordinate(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(n) ? n : null;
}

/**
 * Validate that a coordinate pair is finite, non-zero (0,0), and within world bounds.
 */
export function isValidCoordinates(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 &&
    lng >= -180 && lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

// ── Geocoding cache & provider coordinate resolution ──────────────────────────

const GEOCODE_CACHE_MAX = 400;
const GEOCODE_POS_TTL_MS = 15 * 60 * 1000;
const GEOCODE_NEG_TTL_MS = 2 * 60 * 1000;
const geocodeCache = new Map<string, { expiresAt: number; result: GeocodeResult | null }>();

/**
 * Cached wrapper around geocodeAddress() so repeated quote, coverage, and
 * booking calls for the same address stay fast and quota-friendly.
 */
export async function geocodeAddressCached(
  address: string,
  lang?: string,
): Promise<GeocodeResult | null> {
  const trimmed = address.trim();
  if (trimmed.length < 3) return null;

  const key = `${(lang ?? "").split("-")[0].toLowerCase()}|${trimmed.toLowerCase()}`;
  const cached = geocodeCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  let result: GeocodeResult | null = null;
  try {
    result = await geocodeAddress(trimmed, lang);
  } catch (err) {
    if (err instanceof GoogleQuotaExceededError) {
      console.warn("[location] geocodeAddressCached halted: Google Maps quota exceeded");
      return null;
    }
    throw err;
  }

  if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
    const oldestKey = geocodeCache.keys().next().value;
    if (oldestKey) geocodeCache.delete(oldestKey);
  }
  geocodeCache.set(key, {
    expiresAt: Date.now() + (result ? GEOCODE_POS_TTL_MS : GEOCODE_NEG_TTL_MS),
    result,
  });

  return result;
}

/**
 * Determine whether a provider accepts home visits using either the boolean
 * flag (`home_visit_enabled` / `homeVisitEnabled`) or the `service_modes`
 * array (`"home_visit"` / `"home"`).
 */
export function providerOffersHomeVisits(prov: Record<string, any> | null | undefined): boolean {
  if (!prov) return false;
  if (prov.home_visit_enabled === true || prov.homeVisitEnabled === true) return true;
  const rawModes = prov.service_modes ?? prov.serviceModes;
  if (Array.isArray(rawModes)) {
    return rawModes.some((m) => {
      const s = String(m ?? "").toLowerCase();
      return s === "home_visit" || s === "home";
    });
  }
  return false;
}

/**
 * Build the best geocodable address string from a provider row (works with both
 * snake_case DB rows and camelCase Drizzle objects).
 */
export function getProviderAddressQuery(prov: Record<string, any> | null | undefined): string | null {
  if (!prov) return null;

  const clinicFormatted = (prov.clinic_formatted_address ?? prov.clinicFormattedAddress ?? "") as string;
  if (clinicFormatted && clinicFormatted.trim().length >= 5) {
    return clinicFormatted.trim();
  }

  const clinicLine1 = prov.clinic_address_line1 ?? prov.clinicAddressLine1;
  const permLine1 = prov.permanent_address_line1 ?? prov.permanentAddressLine1;
  const primaryLoc = prov.primary_service_location ?? prov.primaryServiceLocation;
  const businessAddr = prov.business_address ?? prov.businessAddress;

  const city = prov.city ?? prov.permanent_city ?? prov.permanentCity;
  const state = prov.state ?? prov.permanent_state_region ?? prov.permanentStateRegion;
  const postalCode =
    prov.clinic_postal_code ??
    prov.clinicPostalCode ??
    prov.permanent_postal_code ??
    prov.permanentPostalCode;
  const country =
    prov.permanent_country ??
    prov.permanentCountry ??
    prov.country ??
    prov.country_code ??
    prov.countryCode;

  // Prefer structured clinic address, then permanent address, then primary location.
  const street = [clinicLine1, permLine1, primaryLoc, businessAddr]
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .find((v) => v.length > 0 && !/^(n\/a|none|-+)$/i.test(v));

  const query = buildFormattedAddress({
    addressLine1: street,
    city: typeof city === "string" ? city : undefined,
    state: typeof state === "string" ? state : undefined,
    postalCode: typeof postalCode === "string" ? postalCode : undefined,
    country: typeof country === "string" ? country : undefined,
  });

  if (query.trim().length >= 3) return query;

  // Final fallback: city + country alone is still useful for approximate distance.
  const cityFallback = [city, country].filter((v) => typeof v === "string" && v.trim()).join(", ");
  return cityFallback.length >= 3 ? cityFallback : null;
}

/**
 * Resolve a provider's coordinates: uses stored numeric latitude/longitude when
 * valid, and otherwise geocodes their saved clinic/permanent address (cached).
 * Returns `{ coords, source }` where `source` tells callers if coords came from
 * the DB or fallback geocoding.
 */
export async function resolveProviderCoordinates(
  prov: Record<string, any> | null | undefined,
  lang?: string,
): Promise<{ coords: Coordinates | null; source: "stored" | "geocoded" | "city_fallback" | "none" }> {
  if (!prov) return { coords: null, source: "none" };

  const storedLat = parseCoordinate(prov.latitude);
  const storedLng = parseCoordinate(prov.longitude);
  if (storedLat !== null && storedLng !== null && isValidCoordinates(storedLat, storedLng)) {
    return { coords: { latitude: storedLat, longitude: storedLng }, source: "stored" };
  }

  const addrQuery = getProviderAddressQuery(prov);
  if (addrQuery) {
    const geo = await geocodeAddressCached(addrQuery, lang);
    if (
      geo &&
      geo.latitude !== undefined &&
      geo.longitude !== undefined &&
      isValidCoordinates(geo.latitude, geo.longitude)
    ) {
      return { coords: { latitude: geo.latitude, longitude: geo.longitude }, source: "geocoded" };
    }
  }

  // Fallback to city + country if the full street string didn't match (e.g. clinic name in street field)
  const city = prov.city ?? prov.permanent_city ?? prov.permanentCity;
  const postalCode =
    prov.clinic_postal_code ??
    prov.clinicPostalCode ??
    prov.permanent_postal_code ??
    prov.permanentPostalCode;
  const country =
    prov.permanent_country ??
    prov.permanentCountry ??
    prov.country ??
    prov.country_code ??
    prov.countryCode;
  const cityQuery = [postalCode, city, country]
    .filter((v) => typeof v === "string" && v.trim())
    .join(", ");
  if (cityQuery && cityQuery !== addrQuery) {
    const geo = await geocodeAddressCached(cityQuery, lang);
    if (
      geo &&
      geo.latitude !== undefined &&
      geo.longitude !== undefined &&
      isValidCoordinates(geo.latitude, geo.longitude)
    ) {
      return { coords: { latitude: geo.latitude, longitude: geo.longitude }, source: "city_fallback" };
    }
  }

  return { coords: null, source: "none" };
}

/**
 * Return true when the server has a Google Maps API key configured.
 */
export function isMapsConfigured(): boolean {
  return Boolean(getGoogleMapsApiKey());
}
