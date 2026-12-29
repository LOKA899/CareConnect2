/**
 * StandardAddressFields
 *
 * Single canonical structured address form used everywhere an address is
 * added, saved, or edited across GoldenLife:
 *   - Saved Addresses (Home, Work, Office, etc.)
 *   - Booking Wizard inline home-visit address
 *   - Member / Client Profile address
 *   - Family Member add/edit address
 *   - Provider Practice / Clinic address
 *   - Provider Permanent / Legal address
 *   - Admin Invoice Template billing address
 *
 * Field order, labels, placeholders, autocomplete attributes, and formatting
 * are intentionally identical across every surface.
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2, MapPin } from "lucide-react";
import { cn } from "@/lib/utils";
import { PlacesAutocomplete, type StructuredAddress } from "./PlacesAutocomplete";

export interface StandardAddressValue {
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude?: number | null;
  longitude?: number | null;
  placeId?: string;
  formattedAddress?: string;
}

export interface StandardAddressRequiredFields {
  addressLine1?: boolean;
  city?: boolean;
  state?: boolean;
  postalCode?: boolean;
  country?: boolean;
}

export interface StandardAddressTestIds {
  search?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface StandardAddressFieldsProps {
  value: StandardAddressValue;
  onChange: (next: StandardAddressValue) => void;
  idPrefix: string;
  showSearch?: boolean;
  searchLabel?: string;
  searchPlaceholder?: string;
  showCoordsStatus?: boolean;
  coordsHintOnSave?: string;
  requiredFields?: StandardAddressRequiredFields;
  compact?: boolean;
  disabled?: boolean;
  testIds?: StandardAddressTestIds;
  className?: string;
}

export const EMPTY_STANDARD_ADDRESS: StandardAddressValue = {
  addressLine1: "",
  addressLine2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "",
  latitude: undefined,
  longitude: undefined,
  placeId: undefined,
  formattedAddress: undefined,
};

export function hasValidAddressCoords(
  lat?: number | null,
  lng?: number | null,
): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

/**
 * Formats any structured address object into a single consistent display line:
 *   `<street line 1>, <apt/suite>, <city>, <state>, <postal>, <country>`
 */
export function formatStandardAddress(
  addr: Partial<StandardAddressValue>,
): string {
  const street = [addr.addressLine1, addr.addressLine2]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(", ");
  const cityLine = [addr.city, addr.state, addr.postalCode]
    .map((v) => v?.trim())
    .filter(Boolean)
    .join(", ");
  const assembled = [street, cityLine, addr.country?.trim()]
    .filter(Boolean)
    .join(", ");
  if (assembled) return assembled;
  return addr.formattedAddress?.trim() || "";
}

/**
 * Applies a Google Places autocomplete selection (or raw typed search text)
 * to a `StandardAddressValue` while keeping all non-empty manual details safe.
 */
export function applyStructuredAddress(
  current: StandardAddressValue,
  rawText: string,
  structured?: StructuredAddress,
): StandardAddressValue {
  if (!structured) return current;
  return {
    ...current,
    addressLine1: structured.addressLine1 ?? current.addressLine1,
    addressLine2: structured.addressLine2 ?? current.addressLine2,
    city: structured.city ?? current.city,
    state: structured.state ?? current.state,
    postalCode: structured.postalCode ?? current.postalCode,
    country: structured.country ?? current.country,
    latitude: structured.latitude,
    longitude: structured.longitude,
    placeId: structured.placeId,
    formattedAddress: structured.formattedAddress ?? rawText,
  };
}

export function StandardAddressFields({
  value,
  onChange,
  idPrefix,
  showSearch = true,
  searchLabel,
  searchPlaceholder,
  showCoordsStatus = false,
  coordsHintOnSave,
  requiredFields = {},
  compact = false,
  disabled = false,
  testIds = {},
  className,
}: StandardAddressFieldsProps) {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState(value.formattedAddress ?? "");

  const updateGeoField = (
    key: "addressLine1" | "city" | "state" | "postalCode" | "country",
    fieldValue: string,
  ) => {
    // Clear stale pinned coordinates whenever a geocodable field changes manually
    // so coordinates can be re-verified or re-geocoded accurately on save.
    onChange({
      ...value,
      [key]: fieldValue,
      latitude: undefined,
      longitude: undefined,
      placeId: undefined,
      formattedAddress: undefined,
    });
  };

  const handleAutocompleteChange = (
    rawText: string,
    structured?: StructuredAddress,
  ) => {
    setSearchQuery(rawText);
    if (structured) {
      onChange(applyStructuredAddress(value, rawText, structured));
    }
  };

  const pinned = hasValidAddressCoords(value.latitude, value.longitude);
  const labelCls = compact ? "text-xs" : undefined;
  const inputCls = compact ? "h-9 text-sm" : undefined;
  const fieldSpace = compact ? "space-y-1" : "space-y-1.5";
  const gridGap = compact ? "gap-2" : "gap-3";
  const sectionSpace = compact ? "space-y-2.5" : "space-y-3";

  const requiredMark = <span className="text-destructive"> *</span>;

  return (
    <div className={cn(sectionSpace, className)}>
      {showSearch && (
        <div className={fieldSpace}>
          <Label htmlFor={`${idPrefix}-search`} className={labelCls}>
            {searchLabel ??
              t(
                "saved_addresses.quick_search",
                "Search address to autofill (optional)",
              )}
          </Label>
          <PlacesAutocomplete
            value={searchQuery}
            onChange={handleAutocompleteChange}
            disabled={disabled}
            placeholder={
              searchPlaceholder ??
              t(
                "saved_addresses.address_placeholder",
                "Start typing street, city, or postal code…",
              )
            }
            data-testid={testIds.search ?? `${idPrefix}-search`}
          />
        </div>
      )}

      <div
        className={cn(
          sectionSpace,
          showSearch && "pt-1 border-t border-border",
        )}
      >
        <div className={fieldSpace}>
          <Label htmlFor={`${idPrefix}-line1`} className={labelCls}>
            {t("saved_addresses.street_line1", "Street address")}
            {requiredFields.addressLine1 ? requiredMark : null}
          </Label>
          <Input
            id={`${idPrefix}-line1`}
            value={value.addressLine1}
            onChange={(e) => updateGeoField("addressLine1", e.target.value)}
            placeholder={t(
              "saved_addresses.street_line1_placeholder",
              "e.g. Semmelweis utca 10",
            )}
            autoComplete="address-line1"
            disabled={disabled}
            className={inputCls}
            data-testid={testIds.addressLine1 ?? `${idPrefix}-line1`}
          />
        </div>

        <div className={fieldSpace}>
          <Label htmlFor={`${idPrefix}-line2`} className={labelCls}>
            {t(
              "saved_addresses.street_line2",
              "Apartment, suite, floor, or unit",
            )}
          </Label>
          <Input
            id={`${idPrefix}-line2`}
            value={value.addressLine2}
            onChange={(e) => onChange({ ...value, addressLine2: e.target.value })}
            placeholder={t(
              "saved_addresses.street_line2_placeholder",
              "e.g. Apt 4B, 2nd floor, door code (optional)",
            )}
            autoComplete="address-line2"
            disabled={disabled}
            className={inputCls}
            data-testid={testIds.addressLine2 ?? `${idPrefix}-line2`}
          />
        </div>

        <div className={cn("grid grid-cols-1 sm:grid-cols-2", gridGap)}>
          <div className={fieldSpace}>
            <Label htmlFor={`${idPrefix}-city`} className={labelCls}>
              {t("saved_addresses.city", "City")}
              {requiredFields.city ? requiredMark : null}
            </Label>
            <Input
              id={`${idPrefix}-city`}
              value={value.city}
              onChange={(e) => updateGeoField("city", e.target.value)}
              placeholder={t(
                "saved_addresses.city_placeholder",
                "e.g. Budapest",
              )}
              autoComplete="address-level2"
              disabled={disabled}
              className={inputCls}
              data-testid={testIds.city ?? `${idPrefix}-city`}
            />
          </div>

          <div className={fieldSpace}>
            <Label htmlFor={`${idPrefix}-state`} className={labelCls}>
              {t("saved_addresses.state", "State / Province / County")}
              {requiredFields.state ? requiredMark : null}
            </Label>
            <Input
              id={`${idPrefix}-state`}
              value={value.state}
              onChange={(e) => updateGeoField("state", e.target.value)}
              placeholder={t("saved_addresses.state_placeholder", "Optional")}
              autoComplete="address-level1"
              disabled={disabled}
              className={inputCls}
              data-testid={testIds.state ?? `${idPrefix}-state`}
            />
          </div>
        </div>

        <div className={cn("grid grid-cols-1 sm:grid-cols-2", gridGap)}>
          <div className={fieldSpace}>
            <Label htmlFor={`${idPrefix}-postal`} className={labelCls}>
              {t("saved_addresses.postal_code", "Postal / ZIP code")}
              {requiredFields.postalCode ? requiredMark : null}
            </Label>
            <Input
              id={`${idPrefix}-postal`}
              value={value.postalCode}
              onChange={(e) => updateGeoField("postalCode", e.target.value)}
              placeholder={t(
                "saved_addresses.postal_code_placeholder",
                "e.g. 1051",
              )}
              autoComplete="postal-code"
              disabled={disabled}
              className={inputCls}
              data-testid={testIds.postalCode ?? `${idPrefix}-postal`}
            />
          </div>

          <div className={fieldSpace}>
            <Label htmlFor={`${idPrefix}-country`} className={labelCls}>
              {t("saved_addresses.country", "Country")}
              {requiredFields.country ? requiredMark : null}
            </Label>
            <Input
              id={`${idPrefix}-country`}
              value={value.country}
              onChange={(e) => updateGeoField("country", e.target.value)}
              placeholder={t(
                "saved_addresses.country_placeholder",
                "e.g. Hungary",
              )}
              autoComplete="country-name"
              disabled={disabled}
              className={inputCls}
              data-testid={testIds.country ?? `${idPrefix}-country`}
            />
          </div>
        </div>

        {showCoordsStatus && (
          <div className="flex items-center gap-1.5 text-xs pt-0.5">
            {pinned ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-emerald-700 dark:text-emerald-400">
                  {t(
                    "saved_addresses.coords_pinned",
                    "Map location verified for distance calculation.",
                  )}
                </span>
              </>
            ) : (
              <>
                <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                <span className="text-muted-foreground">
                  {coordsHintOnSave ??
                    t(
                      "saved_addresses.coords_on_save",
                      "Map location will be looked up automatically when you save.",
                    )}
                </span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
