import { useEffect, useMemo, useState } from "react";
import {
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useAdvancedMarkerRef,
  useMap,
} from "@vis.gl/react-google-maps";
import type { ProviderWithUser } from "@shared/schema";
import { Star, MapPin, Navigation2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useTranslation } from "react-i18next";
import { Link } from "wouter";
import { useCurrency } from "@/lib/currency";

interface Props {
  providers: ProviderWithUser[];
  isLoading?: boolean;
}

interface LatLngLiteral {
  lat: number;
  lng: number;
}

const MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || "";
const DEFAULT_CENTER: LatLngLiteral = { lat: 47.4979, lng: 19.0402 };
const SOLUTION_ATTRIBUTION_IDS = ["gmp_mcp_codeassist_v1_aistudio"];

const TYPE_COLORS: Record<string, string> = {
  physician: "#2563eb",
  mental_health: "#7c3aed",
  nutrition: "#65a30d",
  rehabilitation: "#059669",
  dental: "#0891b2",
  alternative_medicine: "#0d9488",
  nursing: "#e11d48",
};

// Fallback city coordinates for common Hungarian / Iranian cities when a provider lacks exact pin coords
const CITY_COORDS: Record<string, LatLngLiteral> = {
  budapest: { lat: 47.4979, lng: 19.0402 },
  debrecen: { lat: 47.5316, lng: 21.6273 },
  miskolc: { lat: 48.1035, lng: 20.7784 },
  pécs: { lat: 46.0727, lng: 18.2329 },
  pecs: { lat: 46.0727, lng: 18.2329 },
  győr: { lat: 47.6875, lng: 17.6504 },
  gyor: { lat: 47.6875, lng: 17.6504 },
  nyíregyháza: { lat: 47.9554, lng: 21.7166 },
  nyiregyhaza: { lat: 47.9554, lng: 21.7166 },
  kecskemét: { lat: 46.9066, lng: 19.6918 },
  kecskemet: { lat: 46.9066, lng: 19.6918 },
  székesfehérvár: { lat: 47.1865, lng: 18.4122 },
  szekesfehervar: { lat: 47.1865, lng: 18.4122 },
  tehran: { lat: 35.6892, lng: 51.389 },
  تهران: { lat: 35.6892, lng: 51.389 },
  isfahan: { lat: 32.6539, lng: 51.666 },
  اصفهان: { lat: 32.6539, lng: 51.666 },
  mashhad: { lat: 36.2605, lng: 59.6168 },
  مشهد: { lat: 36.2605, lng: 59.6168 },
  shiraz: { lat: 29.5918, lng: 52.5837 },
  شیراز: { lat: 29.5918, lng: 52.5837 },
  tabriz: { lat: 38.0962, lng: 46.2738 },
  تبریز: { lat: 38.0962, lng: 46.2738 },
};

function getCityCoords(city?: string | null): LatLngLiteral | null {
  if (!city) return null;
  const key = city.toLowerCase().trim();
  return CITY_COORDS[key] ?? null;
}

function getProviderCoords(p: ProviderWithUser): LatLngLiteral | null {
  const rawLat = (p as any).latitude;
  const rawLng = (p as any).longitude;
  if (rawLat !== null && rawLat !== undefined && rawLng !== null && rawLng !== undefined) {
    const lat = Number(rawLat);
    const lng = Number(rawLng);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0)
    ) {
      return { lat, lng };
    }
  }
  const userCity = (p.user as any)?.city ?? (p as any).city;
  return getCityCoords(userCity);
}

interface ProviderMarkerProps {
  provider: ProviderWithUser;
  position: LatLngLiteral;
  isSelected: boolean;
  onSelect: (p: ProviderWithUser) => void;
  onClose: () => void;
  formatAmount: (amount: number) => string;
  dir: "ltr" | "rtl";
}

function ProviderMarker({
  provider,
  position,
  isSelected,
  onSelect,
  onClose,
  formatAmount,
  dir,
}: ProviderMarkerProps) {
  const { t } = useTranslation();
  const [markerRef, marker] = useAdvancedMarkerRef();

  const providerType = String((provider as any).providerType ?? (provider as any).provider_type ?? "physician");
  const color = TYPE_COLORS[providerType] ?? "#2563eb";
  const rawName = `${provider.user?.firstName ?? ""} ${provider.user?.lastName ?? ""}`.trim();
  const name = rawName || t("common.provider", "Provider");
  const city = (provider.user as any)?.city ?? (provider as any).city ?? "";
  const typeLabel = providerType.replace(/_/g, " ") || t("common.provider", "Provider");
  const rating = Number((provider as any).rating ?? 0).toFixed(1);
  const fee = (provider as any).consultationFee ?? (provider as any).consultation_fee;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={name}
        onClick={() => onSelect(provider)}
      >
        <Pin background={color} borderColor="#ffffff" glyphColor="#ffffff" />
      </AdvancedMarker>
      {isSelected && marker && (
        <InfoWindow anchor={marker} onCloseClick={onClose} maxWidth={240}>
          <div dir={dir} className="min-w-[180px] text-foreground space-y-1.5 p-0.5">
            <div className="font-semibold text-sm leading-tight">{name}</div>
            <div className="text-xs text-muted-foreground capitalize">
              {typeLabel}
              {city ? ` • ${city}` : ""}
            </div>
            <div className="text-xs text-amber-500 font-medium">★ {rating}</div>
            {fee ? (
              <div className="text-xs font-medium">
                {t("providers.map_from_fee", "From {{amount}}", { amount: formatAmount(Number(fee)) })}
              </div>
            ) : null}
            <Link
              href={`/provider/${encodeURIComponent(String(provider.id))}`}
              className="block mt-2 bg-primary text-primary-foreground text-center py-1.5 px-2.5 rounded-md text-xs font-semibold hover:opacity-90"
            >
              {t("common.view_profile", "View Profile")}
            </Link>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function FitBoundsHelper({ points }: { points: LatLngLiteral[] }) {
  const map = useMap();

  const boundsKey = useMemo(
    () => points.map((pt) => `${pt.lat.toFixed(4)},${pt.lng.toFixed(4)}`).join("|"),
    [points],
  );

  useEffect(() => {
    if (!map || points.length === 0) return;

    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(12);
      return;
    }

    const bounds = new window.google.maps.LatLngBounds();
    points.forEach((pt) => bounds.extend(pt));
    map.fitBounds(bounds, 48);
  }, [map, boundsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

export function ProviderMapView({ providers, isLoading }: Props) {
  const { t, i18n } = useTranslation();
  const { format: formatAmount } = useCurrency();
  const [selectedProvider, setSelectedProvider] = useState<ProviderWithUser | null>(null);

  const providersWithCoords = useMemo(
    () =>
      providers
        .map((provider) => {
          const coords = getProviderCoords(provider);
          return coords ? { provider, coords } : null;
        })
        .filter((entry): entry is { provider: ProviderWithUser; coords: LatLngLiteral } => entry !== null),
    [providers],
  );

  const allPoints = useMemo(() => providersWithCoords.map((e) => e.coords), [providersWithCoords]);
  const dir = i18n.dir() === "rtl" ? "rtl" : "ltr";

  if (isLoading) {
    return (
      <div className="rounded-xl border bg-card overflow-hidden h-[500px] animate-pulse flex items-center justify-center">
        <Navigation2 className="h-8 w-8 text-muted-foreground animate-bounce" />
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-sm text-muted-foreground">
        <span className="flex items-center gap-1.5 shrink-0">
          <MapPin className="h-4 w-4" />
          {providersWithCoords.length > 0
            ? t("providers.map_showing", "Showing {{n}} provider(s) on map", { n: providersWithCoords.length })
            : t("providers.map_no_coords", "No provider locations available yet")}
        </span>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
          {[
            { label: t("common.physicians", "Physicians"), color: TYPE_COLORS.physician },
            { label: t("common.mental_health_pros", "Mental Health"), color: TYPE_COLORS.mental_health },
            { label: t("common.nutrition_pros", "Nutrition"), color: TYPE_COLORS.nutrition },
            { label: t("common.rehabilitation_pros", "Rehab"), color: TYPE_COLORS.rehabilitation },
            { label: t("common.dental_pros", "Dental"), color: TYPE_COLORS.dental },
            { label: t("common.alternative_medicine_pros", "Holistic"), color: TYPE_COLORS.alternative_medicine },
            { label: t("common.nursing_pros", "Nursing"), color: TYPE_COLORS.nursing },
          ].map((item) => (
            <span key={item.label} className="flex items-center gap-1">
              <span
                className="inline-block w-3 h-3 rounded-full border border-white shadow-sm"
                style={{ background: item.color }}
              />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      <div
        className="rounded-xl border bg-muted overflow-hidden"
        style={{ height: 460, minHeight: 320 }}
        data-testid="provider-map"
      >
        {MAPS_KEY ? (
          <GoogleMap
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={SOLUTION_ATTRIBUTION_IDS}
            defaultCenter={allPoints[0] ?? DEFAULT_CENTER}
            defaultZoom={allPoints.length === 1 ? 12 : 7}
            gestureHandling="cooperative"
            mapTypeControl={false}
            streetViewControl={false}
            style={{ width: "100%", height: "100%" }}
          >
            <FitBoundsHelper points={allPoints} />
            {providersWithCoords.map(({ provider, coords }) => (
              <ProviderMarker
                key={String(provider.id)}
                provider={provider}
                position={coords}
                isSelected={selectedProvider?.id === provider.id}
                onSelect={setSelectedProvider}
                onClose={() => setSelectedProvider(null)}
                formatAmount={formatAmount}
                dir={dir}
              />
            ))}
          </GoogleMap>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-sm text-muted-foreground p-6 text-center">
            <MapPin className="h-8 w-8 opacity-60" />
            <p>{t("providers.map_unavailable", "Interactive map is currently unavailable.")}</p>
          </div>
        )}
      </div>

      {selectedProvider && (
        <div className="rounded-lg border bg-card p-4 flex items-start justify-between gap-4">
          <div className="flex-1 min-w-0">
            <p className="font-semibold">
              {`${selectedProvider.user?.firstName ?? ""} ${selectedProvider.user?.lastName ?? ""}`.trim()}
            </p>
            <p className="text-sm text-muted-foreground capitalize">
              {String((selectedProvider as any).providerType ?? t("common.provider", "Provider")).replace(/_/g, " ")}
              {(selectedProvider.user as any)?.city ? ` • ${(selectedProvider.user as any).city}` : ""}
            </p>
            <div className="flex items-center gap-1 mt-1">
              <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
              <span className="text-sm">{Number((selectedProvider as any).rating ?? 0).toFixed(1)}</span>
              <Badge variant="outline" className="text-xs ms-2">
                {(selectedProvider as any).status}
              </Badge>
            </div>
          </div>
          <Button asChild size="sm">
            <Link href={`/provider/${selectedProvider.id}`}>
              {t("common.view_profile", "View Profile")}
            </Link>
          </Button>
        </div>
      )}

      {providersWithCoords.length === 0 && (
        <p className="text-center text-sm text-muted-foreground py-4">
          {t("providers.map_hint", "Provider locations appear on the map once they set up their clinic address.")}
        </p>
      )}
    </div>
  );
}
