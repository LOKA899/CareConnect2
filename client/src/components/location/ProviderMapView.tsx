import { useEffect, useRef, useState } from "react";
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

const LEAFLET_CSS_ID = "leaflet-css-cdn";

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Fallback city coordinates for common Hungarian / Iranian cities
const CITY_COORDS: Record<string, [number, number]> = {
  budapest: [47.4979, 19.0402],
  debrecen: [47.5316, 21.6273],
  miskolc: [48.1035, 20.7784],
  pécs: [46.0727, 18.2329],
  pecs: [46.0727, 18.2329],
  győr: [47.6875, 17.6504],
  gyor: [47.6875, 17.6504],
  nyíregyháza: [47.9554, 21.7166],
  nyiregyhaza: [47.9554, 21.7166],
  kecskemét: [46.9066, 19.6918],
  kecskemet: [46.9066, 19.6918],
  székesfehérvár: [47.1865, 18.4122],
  szekesfehervar: [47.1865, 18.4122],
  tehran: [35.6892, 51.389],
  تهران: [35.6892, 51.389],
  isfahan: [32.6539, 51.6660],
  اصفهان: [32.6539, 51.6660],
  mashhad: [36.2605, 59.6168],
  مشهد: [36.2605, 59.6168],
  shiraz: [29.5918, 52.5837],
  شیراز: [29.5918, 52.5837],
  tabriz: [38.0962, 46.2738],
  تبریز: [38.0962, 46.2738],
};

function getCityCoords(city?: string | null): [number, number] | null {
  if (!city) return null;
  const key = city.toLowerCase().trim();
  return CITY_COORDS[key] ?? null;
}

function getProviderCoords(p: ProviderWithUser): [number, number] | null {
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
      return [lat, lng];
    }
  }
  const userCity = (p.user as any)?.city ?? (p as any).city;
  return getCityCoords(userCity);
}

function ensureLeafletCss() {
  if (document.getElementById(LEAFLET_CSS_ID)) return;
  const link = document.createElement("link");
  link.id = LEAFLET_CSS_ID;
  link.rel = "stylesheet";
  link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
  document.head.appendChild(link);
}

export function ProviderMapView({ providers, isLoading }: Props) {
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const { t, i18n } = useTranslation();
  const { format: formatAmount } = useCurrency();
  const [selectedProvider, setSelectedProvider] = useState<ProviderWithUser | null>(null);
  const [mapReady, setMapReady] = useState(false);

  useEffect(() => {
    if (!mapRef.current || mapInstanceRef.current) return;
    let cancelled = false;

    ensureLeafletCss();

    import("leaflet").then((L) => {
      if (cancelled || !mapRef.current || mapInstanceRef.current) return;

      const map = L.map(mapRef.current, { zoomControl: true, scrollWheelZoom: false }).setView(
        [47.4979, 19.0402],
        7,
      );
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 18,
      }).addTo(map);

      mapInstanceRef.current = map;
      setMapReady(true);
    });

    return () => {
      cancelled = true;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
      setMapReady(false);
    };
  }, []);

  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current) return;
    let cancelled = false;

    import("leaflet").then((L) => {
      if (cancelled) return;
      const map = mapInstanceRef.current;
      if (!map) return;

      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];

      const pinIcon = (color: string) =>
        L.divIcon({
          className: "",
          html: `<div style="width:32px;height:32px;background:${color};border:2px solid white;border-radius:50% 50% 50% 0;transform:rotate(-45deg);box-shadow:0 2px 6px rgba(0,0,0,.25);display:flex;align-items:center;justify-content:center;">
                   <span style="transform:rotate(45deg);font-size:14px;color:white;font-weight:700;display:block;margin:auto;padding-top:2px;">✚</span>
                 </div>`,
          iconSize: [32, 32],
          iconAnchor: [16, 32],
          popupAnchor: [0, -34],
        });

      const typeColors: Record<string, string> = {
        physician:            "#2563eb",
        mental_health:        "#7c3aed",
        nutrition:            "#65a30d",
        rehabilitation:       "#059669",
        dental:               "#0891b2",
        alternative_medicine: "#0d9488",
        nursing:              "#e11d48",
      };

      const bounds: [number, number][] = [];
      const dir = i18n.dir();
      const viewProfileLabel = escapeHtml(t("common.view_profile", "View Profile"));
      const defaultProviderLabel = escapeHtml(t("common.provider", "Provider"));

      for (const p of providers) {
        const coords = getProviderCoords(p);
        if (!coords) continue;

        const providerType = String((p as any).providerType ?? (p as any).provider_type ?? "physician");
        const color = typeColors[providerType] ?? "#2563eb";
        const rawName = `${p.user?.firstName ?? ""} ${p.user?.lastName ?? ""}`.trim();
        const name = escapeHtml(rawName || t("common.provider", "Provider"));
        const city = escapeHtml((p.user as any)?.city ?? (p as any).city ?? "");
        const typeLabel = escapeHtml(providerType.replace(/_/g, " ")) || defaultProviderLabel;
        const rating = Number((p as any).rating ?? 0).toFixed(1);
        const fee = (p as any).consultationFee ?? (p as any).consultation_fee;
        const feeLabel = fee
          ? escapeHtml(t("providers.map_from_fee", "From {{amount}}", { amount: formatAmount(Number(fee)) }))
          : "";
        const profileHref = `/provider/${encodeURIComponent(String(p.id))}`;

        const marker = L.marker(coords, { icon: pinIcon(color) })
          .bindPopup(
            `<div dir="${dir}" style="min-width:180px;font-family:sans-serif;">
               <div style="font-weight:700;font-size:14px;margin-bottom:4px;">${name}</div>
               <div style="font-size:12px;color:#555;margin-bottom:4px;text-transform:capitalize;">${typeLabel}${city ? ` • ${city}` : ""}</div>
               <div style="font-size:12px;color:#f59e0b;margin-bottom:6px;">★ ${escapeHtml(rating)}</div>
               ${feeLabel ? `<div style="font-size:12px;margin-bottom:8px;">${feeLabel}</div>` : ""}
               <a href="${profileHref}" style="display:block;background:#2563eb;color:white;text-align:center;padding:6px 10px;border-radius:6px;text-decoration:none;font-size:12px;font-weight:600;">${viewProfileLabel}</a>
             </div>`,
            { maxWidth: 240 },
          )
          .addTo(map);

        marker.on("click", () => setSelectedProvider(p));
        markersRef.current.push(marker);
        bounds.push(coords);
      }

      if (bounds.length === 1) {
        map.setView(bounds[0], 12);
      } else if (bounds.length > 1) {
        map.fitBounds(bounds as any, { padding: [40, 40], maxZoom: 13 });
      }
    });

    return () => {
      cancelled = true;
    };
  }, [mapReady, providers, formatAmount, i18n, t]);

  const providersWithCoords = providers.filter((p) => getProviderCoords(p) !== null);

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
            { label: t("common.physicians", "Physicians"), color: "#2563eb" },
            { label: t("common.mental_health_pros", "Mental Health"), color: "#7c3aed" },
            { label: t("common.nutrition_pros", "Nutrition"), color: "#65a30d" },
            { label: t("common.rehabilitation_pros", "Rehab"), color: "#059669" },
            { label: t("common.dental_pros", "Dental"), color: "#0891b2" },
            { label: t("common.alternative_medicine_pros", "Holistic"), color: "#0d9488" },
            { label: t("common.nursing_pros", "Nursing"), color: "#e11d48" },
          ].map((item) => (
            <span key={item.label} className="flex items-center gap-1">
              <span className="inline-block w-3 h-3 rounded-full border border-white shadow-sm" style={{ background: item.color }} />
              {item.label}
            </span>
          ))}
        </div>
      </div>

      <div
        ref={mapRef}
        className="rounded-xl border bg-muted overflow-hidden"
        style={{ height: 460 }}
        data-testid="provider-map"
      />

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
