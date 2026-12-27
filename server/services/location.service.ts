/**
 * Location Service — Phase D Location Intelligence Foundation
 *
 * Provides:
 *  - Haversine distance calculation (pure math, no API key needed)
 *  - Address autocomplete via free OpenStreetMap Photon API (no API key needed)
 *  - Geocoding / reverse geocoding via Google Geocoding API when GOOGLE_MAPS_API_KEY
 *    is set, with automatic fallback to free OpenStreetMap Nominatim (no billing)
 *  - Address normalization
 *  - Home visit coverage validation
 *  - Place details lookup (when Google key is configured)
 *
 * All external geocoding/autocomplete calls are centralised here.
 * Never call Google or OSM APIs directly from components.
 */

const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY;
const OSM_USER_AGENT = "GoldenLife-CareConnect/1.0 (https://goldenlife.health)";
const FETCH_TIMEOUT_MS = 6000;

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

// ── Google Geocoding API ───────────────────────────────────────────────────────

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
  results: GoogleGeocodingResult[];
}

/**
 * Geocode a free-text address string.
 * Uses Google Geocoding API when GOOGLE_MAPS_API_KEY is set, otherwise falls
 * back to the free OpenStreetMap Nominatim API (no billing required).
 */
export async function geocodeAddress(
  address: string,
  lang?: string,
): Promise<GeocodeResult | null> {
  if (GOOGLE_MAPS_API_KEY) {
    try {
      const url = new URL(
        "https://maps.googleapis.com/maps/api/geocode/json",
      );
      url.searchParams.set("address", address);
      url.searchParams.set("key", GOOGLE_MAPS_API_KEY);
      if (lang) url.searchParams.set("language", lang);

      const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (resp.ok) {
        const data = (await resp.json()) as GoogleGeocodingResponse;
        if (data.status === "OK" && data.results.length) {
          return parseGeocodeResult(data.results[0]);
        }
      }
    } catch (err) {
      console.error("[location] geocodeAddress (Google) error:", err);
    }
  }

  return geocodeWithNominatim(address, lang);
}

/**
 * Reverse geocode a lat/lng pair to a structured address.
 * Uses Google when configured, otherwise falls back to free OSM Nominatim.
 */
export async function reverseGeocode(
  coords: Coordinates,
  lang?: string,
): Promise<GeocodeResult | null> {
  if (GOOGLE_MAPS_API_KEY) {
    try {
      const url = new URL(
        "https://maps.googleapis.com/maps/api/geocode/json",
      );
      url.searchParams.set("latlng", `${coords.latitude},${coords.longitude}`);
      url.searchParams.set("key", GOOGLE_MAPS_API_KEY);
      if (lang) url.searchParams.set("language", lang);

      const resp = await fetch(url.toString(), { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (resp.ok) {
        const data = (await resp.json()) as GoogleGeocodingResponse;
        if (data.status === "OK" && data.results.length) {
          return parseGeocodeResult(data.results[0]);
        }
      }
    } catch (err) {
      console.error("[location] reverseGeocode (Google) error:", err);
    }
  }

  return reverseGeocodeWithNominatim(coords, lang);
}

// ── Free OpenStreetMap Fallbacks (Photon + Nominatim, no API key / billing) ───

interface PhotonFeature {
  geometry?: { coordinates?: [number, number] };
  properties?: {
    osm_type?: string;
    osm_id?: number;
    name?: string;
    housenumber?: string;
    street?: string;
    city?: string;
    town?: string;
    village?: string;
    district?: string;
    county?: string;
    state?: string;
    postcode?: string;
    country?: string;
  };
}

/**
 * Free address autocomplete backed by Photon (Komoot / OpenStreetMap).
 * Returns structured addresses with coordinates — no API key or billing needed.
 */
export async function autocompleteAddress(
  query: string,
  lang?: string,
  limit = 6,
): Promise<GeocodeResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 3) return [];

  try {
    const url = new URL("https://photon.komoot.io/api/");
    url.searchParams.set("q", trimmed);
    url.searchParams.set("limit", String(Math.min(Math.max(limit, 1), 10)));
    // Photon supports en, de, fr natively; omit others to keep multilingual results
    const normalizedLang = lang?.split("-")[0].toLowerCase();
    if (normalizedLang === "en" || normalizedLang === "de" || normalizedLang === "fr") {
      url.searchParams.set("lang", normalizedLang);
    }

    const resp = await fetch(url.toString(), {
      headers: { "User-Agent": OSM_USER_AGENT },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) return [];

    const data = (await resp.json()) as { features?: PhotonFeature[] };
    const features = data.features ?? [];

    const results: GeocodeResult[] = [];
    for (const f of features) {
      const coords = f.geometry?.coordinates;
      const p = f.properties;
      if (!coords || coords.length < 2 || !p) continue;
      const [lng, lat] = coords;
      if (!isValidCoordinates(lat, lng)) continue;

      const streetPart = [p.street, p.housenumber].filter(Boolean).join(" ").trim();
      const addressLine1 = streetPart || p.name || undefined;
      const city = p.city || p.town || p.village || p.district || p.county || undefined;
      const formattedParts = [
        p.name && p.name !== streetPart ? p.name : undefined,
        streetPart || undefined,
        city,
        p.state && p.state !== city ? p.state : undefined,
        p.postcode,
        p.country,
      ].filter(Boolean);
      const formattedAddress = formattedParts.join(", ");
      if (!formattedAddress) continue;

      results.push({
        addressLine1,
        city,
        state: p.state || undefined,
        postalCode: p.postcode || undefined,
        country: p.country || undefined,
        latitude: lat,
        longitude: lng,
        formattedAddress,
        placeId: p.osm_id ? `osm:${p.osm_type ?? "N"}:${p.osm_id}` : undefined,
      });
    }
    return results;
  } catch (err) {
    console.error("[location] autocompleteAddress (Photon) error:", err);
    return [];
  }
}

interface NominatimAddress {
  house_number?: string;
  road?: string;
  pedestrian?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  suburb?: string;
  state?: string;
  postcode?: string;
  country?: string;
}

interface NominatimResult {
  lat: string;
  lon: string;
  display_name: string;
  osm_type?: string;
  osm_id?: number;
  address?: NominatimAddress;
}

function parseNominatimResult(r: NominatimResult): GeocodeResult | null {
  const lat = parseFloat(r.lat);
  const lng = parseFloat(r.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !isValidCoordinates(lat, lng)) {
    return null;
  }
  const a = r.address ?? {};
  const street = a.road || a.pedestrian;
  const addressLine1 = [street, a.house_number].filter(Boolean).join(" ").trim() || undefined;
  const city = a.city || a.town || a.village || a.municipality || a.suburb || undefined;

  return {
    addressLine1,
    city,
    state: a.state || undefined,
    postalCode: a.postcode || undefined,
    country: a.country || undefined,
    latitude: lat,
    longitude: lng,
    formattedAddress: r.display_name,
    placeId: r.osm_id ? `osm:${r.osm_type ?? "N"}:${r.osm_id}` : undefined,
  };
}

async function geocodeWithNominatim(
  address: string,
  lang?: string,
): Promise<GeocodeResult | null> {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.set("q", address);
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");
    url.searchParams.set("limit", "1");

    const headers: Record<string, string> = { "User-Agent": OSM_USER_AGENT };
    if (lang) headers["Accept-Language"] = lang;

    const resp = await fetch(url.toString(), {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as NominatimResult[];
    if (!data.length) return null;
    return parseNominatimResult(data[0]);
  } catch (err) {
    console.error("[location] geocodeWithNominatim error:", err);
    return null;
  }
}

async function reverseGeocodeWithNominatim(
  coords: Coordinates,
  lang?: string,
): Promise<GeocodeResult | null> {
  try {
    const url = new URL("https://nominatim.openstreetmap.org/reverse");
    url.searchParams.set("lat", String(coords.latitude));
    url.searchParams.set("lon", String(coords.longitude));
    url.searchParams.set("format", "jsonv2");
    url.searchParams.set("addressdetails", "1");

    const headers: Record<string, string> = { "User-Agent": OSM_USER_AGENT };
    if (lang) headers["Accept-Language"] = lang;

    const resp = await fetch(url.toString(), {
      headers,
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!resp.ok) return null;

    const data = (await resp.json()) as NominatimResult;
    return parseNominatimResult(data);
  } catch (err) {
    console.error("[location] reverseGeocodeWithNominatim error:", err);
    return null;
  }
}

/**
 * Look up a place by its Google Place ID.
 */
export async function getPlaceDetails(
  placeId: string,
): Promise<GeocodeResult | null> {
  if (!GOOGLE_MAPS_API_KEY) return null;

  try {
    const url = new URL(
      "https://maps.googleapis.com/maps/api/geocode/json",
    );
    url.searchParams.set("place_id", placeId);
    url.searchParams.set("key", GOOGLE_MAPS_API_KEY);

    const resp = await fetch(url.toString());
    if (!resp.ok) return null;

    const data = (await resp.json()) as GoogleGeocodingResponse;
    if (data.status !== "OK" || !data.results.length) return null;

    return parseGeocodeResult(data.results[0]);
  } catch (err) {
    console.error("[location] getPlaceDetails error:", err);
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
 * booking calls for the same address stay fast and polite to OSM Nominatim.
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

  const result = await geocodeAddress(trimmed, lang);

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

  // Fallback to city + country if the full street string didn't match OSM (e.g. clinic name in street field)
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
 * Return true when the server has a GOOGLE_MAPS_API_KEY configured.
 */
export function isMapsConfigured(): boolean {
  return Boolean(GOOGLE_MAPS_API_KEY);
}
