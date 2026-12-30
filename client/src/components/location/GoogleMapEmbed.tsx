import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { ExternalLink, MapPin, Navigation } from "lucide-react";
import { cn } from "@/lib/utils";

const MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || "";
const SOLUTION_ID = "gmp_mcp_codeassist_v1_aistudio";

export interface GoogleMapEmbedProps {
  /** Exact latitude (optional if address or placeId is provided). */
  latitude?: number | string | null;
  /** Exact longitude (optional if address or placeId is provided). */
  longitude?: number | string | null;
  /** Human-readable address or venue label. */
  address?: string | null;
  /** Google Place ID for exact place pinning. */
  placeId?: string | null;
  /** Accessible iframe title. */
  title?: string;
  /** Map zoom level (0–21). */
  zoom?: number;
  /** Embed mode: "place" shows a pin; "view" shows the area without a pin. */
  mode?: "place" | "view";
  /** Map type: "roadmap" or "satellite". */
  mapType?: "roadmap" | "satellite";
  /** Pixel height of the iframe (minimum 200px). */
  height?: number;
  /** Whether to show "Open in Google Maps" and "Get Directions" links below. */
  showActions?: boolean;
  /** Whether to include a "Get Directions" link. */
  showDirections?: boolean;
  /** Whether to show the fallback address box when the embedded map is unavailable. */
  showFallbackAddress?: boolean;
  className?: string;
  "data-testid"?: string;
}

function parseCoord(value: number | string | null | undefined, min: number, max: number): number | null {
  if (value === null || value === undefined || value === "") return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) return null;
  return num;
}

export function GoogleMapEmbed({
  latitude,
  longitude,
  address,
  placeId,
  title,
  zoom = 15,
  mode = "place",
  mapType = "roadmap",
  height = 240,
  showActions = true,
  showDirections = true,
  showFallbackAddress = true,
  className,
  "data-testid": testId,
}: GoogleMapEmbedProps) {
  const { t, i18n } = useTranslation();

  const lat = parseCoord(latitude, -90, 90);
  const lng = parseCoord(longitude, -180, 180);
  const hasCoords = lat !== null && lng !== null && !(lat === 0 && lng === 0);
  const cleanAddress = (address ?? "").trim();
  const cleanPlaceId = (placeId ?? "").trim();
  const hasLocation = hasCoords || Boolean(cleanAddress) || Boolean(cleanPlaceId);

  const lang = (i18n.language || "en").split("-")[0];
  const region = lang === "hu" ? "HU" : undefined;
  const safeHeight = Math.max(200, height);

  const embedUrl = useMemo(() => {
    if (!MAPS_KEY || !hasLocation) return null;

    const params = new URLSearchParams();
    params.set("key", MAPS_KEY);
    params.set("solution_id", SOLUTION_ID);
    params.set("zoom", String(zoom));
    params.set("maptype", mapType);
    params.set("language", lang);
    if (region) params.set("region", region);

    if (mode === "view" && hasCoords) {
      params.set("center", `${lat},${lng}`);
      return `https://www.google.com/maps/embed/v1/view?${params.toString()}`;
    }

    if (cleanPlaceId) {
      params.set("q", `place_id:${cleanPlaceId}`);
    } else if (hasCoords) {
      params.set("q", `${lat},${lng}`);
    } else {
      params.set("q", cleanAddress);
    }

    return `https://www.google.com/maps/embed/v1/place?${params.toString()}`;
  }, [hasLocation, hasCoords, lat, lng, cleanAddress, cleanPlaceId, zoom, mapType, mode, lang, region]);

  const queryParam = cleanPlaceId
    ? undefined
    : hasCoords
      ? `${lat},${lng}`
      : cleanAddress;

  const openUrl = useMemo(() => {
    if (!hasLocation) return null;
    const params = new URLSearchParams({ api: "1" });
    if (cleanPlaceId) {
      params.set("query", cleanAddress || (hasCoords ? `${lat},${lng}` : cleanPlaceId));
      params.set("query_place_id", cleanPlaceId);
    } else if (queryParam) {
      params.set("query", queryParam);
    }
    return `https://www.google.com/maps/search/?${params.toString()}`;
  }, [hasLocation, cleanPlaceId, cleanAddress, hasCoords, lat, lng, queryParam]);

  const directionsUrl = useMemo(() => {
    if (!hasLocation) return null;
    const params = new URLSearchParams({ api: "1" });
    if (cleanPlaceId) {
      params.set("destination", cleanAddress || (hasCoords ? `${lat},${lng}` : cleanPlaceId));
      params.set("destination_place_id", cleanPlaceId);
    } else if (queryParam) {
      params.set("destination", queryParam);
    }
    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }, [hasLocation, cleanPlaceId, cleanAddress, hasCoords, lat, lng, queryParam]);

  if (!hasLocation) {
    return null;
  }

  // If there is no embedUrl (e.g. no Maps API key) and showFallbackAddress is disabled,
  // do not render duplicate fallback content or orphan action links.
  if (!embedUrl && !showFallbackAddress) {
    return null;
  }

  return (
    <div className={cn("space-y-2", className)} data-testid={testId}>
      {embedUrl ? (
        <div
          className="rounded-lg overflow-hidden border border-border bg-muted"
          style={{ minHeight: safeHeight }}
        >
          <iframe
            title={title || cleanAddress || t("common.map_location", "Location map")}
            src={embedUrl}
            className="w-full block"
            style={{ border: 0, height: safeHeight, minHeight: 200 }}
            loading="lazy"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      ) : showFallbackAddress ? (
        <div className="rounded-lg border border-dashed border-border bg-muted/40 p-4 flex items-center gap-2 text-sm text-muted-foreground">
          <MapPin className="h-4 w-4 shrink-0" />
          <span>{cleanAddress || `${lat}, ${lng}`}</span>
        </div>
      ) : null}

      {showActions && (openUrl || directionsUrl) && (
        <div className="flex flex-wrap items-center gap-4 text-xs">
          {openUrl && (
            <a
              href={openUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              {t("booking.open_in_google_maps", "Open in Google Maps")}
            </a>
          )}
          {showDirections && directionsUrl && (
            <a
              href={directionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
            >
              <Navigation className="h-3.5 w-3.5" />
              {t("booking.get_directions", "Get Directions")}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
