/**
 * PlacesAutocomplete — Google Places API (New) address autocomplete input.
 *
 * Uses @vis.gl/react-google-maps `useMapsLibrary("places")` with
 * `AutocompleteSuggestion.fetchAutocompleteSuggestions` and
 * `AutocompleteSessionToken` for cost-efficient billing sessions.
 * Resolves full structured address fields and coordinates via
 * `place.fetchFields(...)` on selection, then resets the session token.
 * Halts cleanly on quota/API errors with a manual Retry button (no auto-retry).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useMapsLibrary } from "@vis.gl/react-google-maps";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { MapPin, Loader2, AlertCircle, RotateCw } from "lucide-react";
import { cn } from "@/lib/utils";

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

interface PredictionItem {
  id: string;
  mainText: string;
  secondaryText: string;
  fullText: string;
  suggestion: google.maps.places.AutocompleteSuggestion;
}

const MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) || "";

function isQuotaError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? "");
  const code = String((err as { code?: unknown; status?: unknown })?.code ?? (err as { status?: unknown })?.status ?? "");
  const combined = `${raw} ${code}`.toUpperCase();
  return (
    combined.includes("RESOURCE_EXHAUSTED") ||
    combined.includes("OVER_QUERY_LIMIT") ||
    combined.includes("QUOTA") ||
    combined.includes("429")
  );
}

function parseAddressComponents(
  components: Array<{
    longText?: string | null;
    shortText?: string | null;
    long_name?: string;
    short_name?: string;
    types: string[];
  }> = [],
) {
  const getLong = (types: string[]) => {
    const match = components.find((c) => types.some((t) => c.types.includes(t)));
    return match?.longText ?? match?.long_name ?? "";
  };
  const getShort = (types: string[]) => {
    const match = components.find((c) => types.some((t) => c.types.includes(t)));
    return match?.shortText ?? match?.short_name ?? "";
  };

  const streetNumber = getLong(["street_number"]);
  const route = getLong(["route"]);
  const addressLine1 = [streetNumber, route].filter(Boolean).join(" ") || undefined;

  return {
    addressLine1,
    city: getLong(["locality", "postal_town", "sublocality_level_1"]) || undefined,
    state: getLong(["administrative_area_level_1"]) || undefined,
    postalCode: getShort(["postal_code"]) || undefined,
    country: getLong(["country"]) || undefined,
  };
}

function extractCoord(value: unknown): number | undefined {
  if (typeof value === "function") {
    const num = Number((value as () => number)());
    return Number.isFinite(num) ? num : undefined;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : undefined;
}

export function PlacesAutocomplete({
  value,
  onChange,
  placeholder = "Enter address",
  className,
  disabled,
  "data-testid": testId,
}: PlacesAutocompleteProps) {
  const { t, i18n } = useTranslation();
  const places = useMapsLibrary("places");
  const containerRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  const sessionTokenRef = useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const skipNextSearchRef = useRef(false);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const requestSeqRef = useRef(0);

  onChangeRef.current = onChange;

  const [suggestions, setSuggestions] = useState<PredictionItem[]>([]);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [retryCounter, setRetryCounter] = useState(0);

  const lang = (i18n.language || "en").split("-")[0];
  const canUsePlaces = Boolean(MAPS_KEY && places?.AutocompleteSuggestion);

  const resetSession = useCallback(() => {
    if (places?.AutocompleteSessionToken) {
      sessionTokenRef.current = new places.AutocompleteSessionToken();
    } else {
      sessionTokenRef.current = null;
    }
  }, [places]);

  useEffect(() => {
    if (places?.AutocompleteSessionToken && !sessionTokenRef.current) {
      sessionTokenRef.current = new places.AutocompleteSessionToken();
    }
  }, [places]);

  useEffect(() => {
    if (!canUsePlaces || disabled) return;

    if (skipNextSearchRef.current) {
      skipNextSearchRef.current = false;
      return;
    }

    const q = value.trim();
    if (q.length < 3) {
      setSuggestions([]);
      setOpen(false);
      setActiveIndex(-1);
      setErrorMsg(null);
      setLoading(false);
      lastFetchedKeyRef.current = null;
      return;
    }

    const fetchKey = `${lang}:${q}:${retryCounter}`;
    if (lastFetchedKeyRef.current === fetchKey) return;

    const timer = window.setTimeout(async () => {
      const seq = ++requestSeqRef.current;
      lastFetchedKeyRef.current = fetchKey;
      setLoading(true);
      setErrorMsg(null);

      try {
        if (!places) return;
        if (!sessionTokenRef.current && places.AutocompleteSessionToken) {
          sessionTokenRef.current = new places.AutocompleteSessionToken();
        }

        const request: google.maps.places.AutocompleteRequest = {
          input: q,
          language: lang,
          sessionToken: sessionTokenRef.current ?? undefined,
        };

        const { suggestions: raw } =
          await places.AutocompleteSuggestion.fetchAutocompleteSuggestions(request);

        if (seq !== requestSeqRef.current) return;

        const items: PredictionItem[] = (raw ?? [])
          .filter((s) => Boolean(s.placePrediction))
          .map((s, idx) => {
            const pred = s.placePrediction!;
            const mainText = pred.mainText?.text ?? pred.text?.text ?? "";
            const secondaryText = pred.secondaryText?.text ?? "";
            const fullText = pred.text?.text ?? [mainText, secondaryText].filter(Boolean).join(", ");
            return {
              id: pred.placeId || `${fullText}-${idx}`,
              mainText,
              secondaryText,
              fullText,
              suggestion: s,
            };
          });

        setSuggestions(items);
        setOpen(items.length > 0);
        setActiveIndex(-1);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setSuggestions([]);
        setOpen(false);
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent("gmp-quota-exceeded"));
          setErrorMsg(t("booking.address_quota_error", "Address search limit reached. You can type your address manually."));
        } else {
          setErrorMsg(t("booking.address_search_error", "Unable to load address suggestions right now."));
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [value, lang, retryCounter, canUsePlaces, disabled, places, t]);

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

  const handleSelect = async (item: PredictionItem) => {
    const prediction = item.suggestion.placePrediction;
    if (!prediction) return;

    skipNextSearchRef.current = true;
    setSuggestions([]);
    setOpen(false);
    setActiveIndex(-1);
    setErrorMsg(null);
    setLoading(true);

    try {
      const place = prediction.toPlace();
      await place.fetchFields({
        fields: ["formattedAddress", "location", "addressComponents", "id"],
      });

      const parsed = parseAddressComponents((place.addressComponents ?? []) as any[]);
      const formattedAddress = place.formattedAddress ?? item.fullText;
      const lat = place.location ? extractCoord(place.location.lat) : undefined;
      const lng = place.location ? extractCoord(place.location.lng) : undefined;

      const structured: StructuredAddress = {
        ...parsed,
        latitude: lat,
        longitude: lng,
        formattedAddress,
        placeId: place.id ?? prediction.placeId,
      };

      lastFetchedKeyRef.current = `${lang}:${formattedAddress.trim()}:${retryCounter}`;
      onChangeRef.current(formattedAddress, structured);
    } catch (err) {
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent("gmp-quota-exceeded"));
        setErrorMsg(t("booking.address_quota_error", "Address search limit reached. You can type your address manually."));
      } else {
        setErrorMsg(t("booking.address_details_error", "Could not fetch full address details."));
      }
      onChangeRef.current(item.fullText, {
        formattedAddress: item.fullText,
        placeId: prediction.placeId,
      });
    } finally {
      setLoading(false);
      resetSession();
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter" && activeIndex >= 0 && suggestions[activeIndex]) {
      e.preventDefault();
      void handleSelect(suggestions[activeIndex]);
    } else if (e.key === "Escape") {
      setOpen(false);
      setActiveIndex(-1);
    }
  };

  const handleRetry = () => {
    lastFetchedKeyRef.current = null;
    setErrorMsg(null);
    setRetryCounter((c) => c + 1);
  };

  return (
    <div ref={containerRef} className="relative space-y-1">
      <div className="relative">
        <MapPin className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        {loading && (
          <Loader2 className="absolute end-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground animate-spin pointer-events-none" />
        )}
        <Input
          value={value}
          onChange={(e) => {
            setErrorMsg(null);
            onChange(e.target.value);
          }}
          onFocus={() => {
            if (suggestions.length > 0) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className={cn("ps-9", loading && "pe-9", className)}
          disabled={disabled}
          data-testid={testId}
          autoComplete="off"
          role={canUsePlaces ? "combobox" : undefined}
          aria-expanded={canUsePlaces ? open : undefined}
          aria-autocomplete={canUsePlaces ? "list" : undefined}
        />
      </div>

      {errorMsg && (
        <div className="flex items-center justify-between gap-2 text-xs text-destructive" role="alert">
          <span className="flex items-center gap-1 min-w-0">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{errorMsg}</span>
          </span>
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1 text-primary hover:underline font-medium shrink-0"
          >
            <RotateCw className="h-3 w-3" />
            {t("common.retry", "Retry")}
          </button>
        </div>
      )}

      {open && suggestions.length > 0 && (
        <div
          role="listbox"
          className="absolute z-50 mt-1 w-full rounded-md border bg-popover text-popover-foreground shadow-md max-h-64 overflow-y-auto"
          data-testid={testId ? `${testId}-suggestions` : "address-suggestions"}
        >
          {suggestions.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === activeIndex}
              onMouseDown={(e) => {
                e.preventDefault();
                void handleSelect(item);
              }}
              onMouseEnter={() => setActiveIndex(idx)}
              className={cn(
                "w-full text-start px-3 py-2 text-sm flex items-start gap-2 transition-colors",
                idx === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-muted",
              )}
            >
              <MapPin className="h-3.5 w-3.5 mt-0.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block font-medium truncate">{item.mainText}</span>
                {item.secondaryText && (
                  <span className="block text-xs text-muted-foreground truncate">
                    {item.secondaryText}
                  </span>
                )}
              </span>
            </button>
          ))}
          <div className="px-3 py-1 text-[10px] text-muted-foreground border-t text-end">
            Powered by Google
          </div>
        </div>
      )}
    </div>
  );
}
