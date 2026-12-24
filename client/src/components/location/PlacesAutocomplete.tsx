/**
 * PlacesAutocomplete — reusable address autocomplete input.
 *
 * Uses Google Places Autocomplete when VITE_GOOGLE_MAPS_API_KEY is configured
 * (loads Google Maps JS API directly via a deduped <script> tag).
 *
 * When no Google API key is configured (zero-billing / early-stage mode),
 * automatically uses the free server-proxied OpenStreetMap Photon autocomplete
 * endpoint (/api/locations/autocomplete) so structured addresses and exact
 * latitude/longitude coordinates are still captured with no billing required.
 * Gracefully allows plain manual typing if offline or unreachable.
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { MapPin, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    google: any;
  }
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

interface PlacesAutocompleteProps {
  value: string;
  onChange: (rawText: string, structured?: StructuredAddress) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  "data-testid"?: string;
}

const MAPS_KEY = (import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY as string | undefined;

let mapsLoaded = false;
let mapsLoading = false;
let mapsFailed = false;
const mapsCallbacks: Array<(ok: boolean) => void> = [];

function loadMapsScript(apiKey: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (mapsLoaded) {
      resolve(true);
      return;
    }
    if (mapsFailed) {
      resolve(false);
      return;
    }
    mapsCallbacks.push(resolve);
    if (mapsLoading) return;
    mapsLoading = true;

    const script = document.createElement("script");
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&libraries=places`;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      mapsLoaded = true;
      mapsLoading = false;
      mapsCallbacks.splice(0).forEach((cb) => cb(true));
    };
    script.onerror = () => {
      mapsFailed = true;
      mapsLoading = false;
      mapsCallbacks.splice(0).forEach((cb) => cb(false));
    };
    document.head.appendChild(script);
  });
}

export function PlacesAutocomplete({
  value,
  onChange,
  placeholder = "Enter address",
  className,
  disabled,
  "data-testid": testId,
}: PlacesAutocompleteProps) {
  const { i18n } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const autocompleteRef = useRef<any>(null);
  const onChangeRef = useRef(onChange);
  const skipNextSearchRef = useRef(false);
  const containerRef = useRef<HTMLDivElement>(null);

  onChangeRef.current = onChange;

  const [googleReady, setGoogleReady] = useState(false);
  const [googleUnavailable, setGoogleUnavailable] = useState(!MAPS_KEY);
  const [loading, setLoading] = useState(false);

  // Free OpenStreetMap Photon autocomplete state
  const [suggestions, setSuggestions] = useState<StructuredAddress[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  useEffect(() => {
    if (!MAPS_KEY) {
      setGoogleUnavailable(true);
      return;
    }

    let cancelled = false;
    setLoading(true);
    loadMapsScript(MAPS_KEY).then((ok) => {
      if (cancelled) return;
      setLoading(false);
      if (ok && window.google?.maps?.places) {
        setGoogleReady(true);
        setGoogleUnavailable(false);
      } else {
        setGoogleUnavailable(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!googleReady || !inputRef.current || autocompleteRef.current) return;

    const ac = new window.google.maps.places.Autocomplete(inputRef.current, {
      types: ["address"],
      fields: [
        "formatted_address",
        "geometry",
        "place_id",
        "address_components",
      ],
    });

    ac.addListener("place_changed", () => {
      const place = ac.getPlace();
      if (!place?.geometry?.location) return;

      const structured = parsePlaceResult(place);
      onChangeRef.current(place.formatted_address ?? "", structured);
    });

    autocompleteRef.current = ac;

    return () => {
      window.google?.maps?.event?.clearInstanceListeners(ac);
      autocompleteRef.current = null;
    };
  }, [googleReady]);

  // Free OpenStreetMap autocomplete via backend proxy when Google Places isn't active
  useEffect(() => {
    if (!googleUnavailable || disabled) return;
    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }
    const q = value.trim();
    if (q.length < 3) {
      setSuggestions([]);
      setOpen(false);
      setActiveIndex(-1);
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const lang = i18n.language?.split("-")[0] || "en";
        const resp = await fetch(
          `/api/locations/autocomplete?q=${encodeURIComponent(q)}&lang=${encodeURIComponent(lang)}`,
          { credentials: "include", signal: controller.signal },
        );
        if (!resp.ok) {
          setSuggestions([]);
          setOpen(false);
          return;
        }
        const data = (await resp.json()) as { results?: StructuredAddress[] };
        const list = Array.isArray(data.results) ? data.results : [];
        setSuggestions(list);
        setOpen(list.length > 0);
        setActiveIndex(-1);
      } catch (err: any) {
        if (err?.name !== "AbortError") {
          setSuggestions([]);
          setOpen(false);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [value, googleUnavailable, disabled, i18n.language]);

  // Close dropdown on outside click
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  const selectSuggestion = (item: StructuredAddress) => {
    const label = item.formattedAddress ?? item.addressLine1 ?? "";
    skipNextSearchRef.current = true;
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    onChangeRef.current(label, item);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!googleUnavailable || !open || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0 && suggestions[activeIndex]) {
      e.preventDefault();
      selectSuggestion(suggestions[activeIndex]);
    } else if (e.key === "Escape") {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <MapPin className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
      {loading && (
        <Loader2 className="absolute end-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground animate-spin pointer-events-none" />
      )}
      <Input
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onFocus={() => {
          if (googleUnavailable && suggestions.length > 0) setOpen(true);
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={cn("ps-9", loading && "pe-9", className)}
        disabled={disabled}
        data-testid={testId}
        autoComplete="off"
        role={googleUnavailable ? "combobox" : undefined}
        aria-expanded={googleUnavailable ? open : undefined}
        aria-autocomplete={googleUnavailable ? "list" : undefined}
      />
      {googleUnavailable && open && suggestions.length > 0 && (
        <div
          role="listbox"
          className="absolute z-50 mt-1 w-full rounded-md border bg-popover text-popover-foreground shadow-md max-h-64 overflow-y-auto"
          data-testid={testId ? `${testId}-suggestions` : "address-suggestions"}
        >
          {suggestions.map((item, idx) => (
            <button
              key={item.placeId ?? `${item.latitude}-${item.longitude}-${idx}`}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              onMouseDown={(e) => {
                // Use mousedown so selection fires before input blur
                e.preventDefault();
                selectSuggestion(item);
              }}
              onMouseEnter={() => setActiveIndex(idx)}
              className={cn(
                "w-full text-start px-3 py-2 text-sm flex items-start gap-2 transition-colors",
                idx === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted",
              )}
            >
              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground" />
              <span className="line-clamp-2">{item.formattedAddress}</span>
            </button>
          ))}
          <div className="px-3 py-1 text-[10px] text-muted-foreground border-t text-end">
            © OpenStreetMap
          </div>
        </div>
      )}
    </div>
  );
}

function parsePlaceResult(place: any): StructuredAddress {
  const components: any[] = place.address_components ?? [];

  const getComp = (types: string[]): string =>
    components.find((c: any) =>
      types.some((t) => c.types.includes(t)),
    )?.long_name ?? "";
  const getShort = (types: string[]): string =>
    components.find((c: any) =>
      types.some((t) => c.types.includes(t)),
    )?.short_name ?? "";

  const streetNumber = getComp(["street_number"]);
  const route = getComp(["route"]);
  const addressLine1 =
    [streetNumber, route].filter(Boolean).join(" ") || undefined;

  return {
    addressLine1,
    city:
      getComp(["locality", "postal_town", "sublocality_level_1"]) || undefined,
    state: getComp(["administrative_area_level_1"]) || undefined,
    postalCode: getShort(["postal_code"]) || undefined,
    country: getComp(["country"]) || undefined,
    latitude: place.geometry?.location?.lat(),
    longitude: place.geometry?.location?.lng(),
    formattedAddress: place.formatted_address,
    placeId: place.place_id,
  };
}
