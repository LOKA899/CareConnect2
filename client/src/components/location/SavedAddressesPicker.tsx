/**
 * SavedAddressesPicker
 *
 * Renders a list of the user's saved addresses with:
 *  - Select from existing addresses
 *  - Add / edit address using standard structured address fields
 *    (with optional PlacesAutocomplete quick-fill helper at the top)
 *  - Delete / set-default
 *
 * Used in: booking drawer (home visit step), profile address tab, patient dashboard
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation } from "@tanstack/react-query";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  MapPin,
  Plus,
  Star,
  Pencil,
  Trash2,
  CheckCircle2,
  Home,
  Briefcase,
  Users,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PlacesAutocomplete, type StructuredAddress } from "./PlacesAutocomplete";

export interface SavedAddress {
  id: string;
  userId: string;
  nickname: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  latitude?: number | null;
  longitude?: number | null;
  formattedAddress?: string;
  placeId?: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

interface SavedAddressesPickerProps {
  selectedId?: string | null;
  onSelect: (address: SavedAddress | null) => void;
  showManageOnly?: boolean;
  className?: string;
}

const NICKNAME_ICONS: Record<string, React.ReactNode> = {
  Home: <Home className="h-4 w-4" />,
  Work: <Briefcase className="h-4 w-4" />,
  Office: <Briefcase className="h-4 w-4" />,
  Family: <Users className="h-4 w-4" />,
};

function getNicknameIcon(nickname: string) {
  return NICKNAME_ICONS[nickname] ?? <MapPin className="h-4 w-4" />;
}

export function formatSavedAddress(addr: Partial<SavedAddress>): string {
  const street = [addr.addressLine1, addr.addressLine2].filter((v) => v?.trim()).join(", ");
  const cityLine = [addr.city, addr.state, addr.postalCode].filter((v) => v?.trim()).join(", ");
  const assembled = [street, cityLine, addr.country?.trim()].filter(Boolean).join(", ");
  if (assembled) return assembled;
  return addr.formattedAddress?.trim() || "";
}

function hasValidCoords(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !(lat === 0 && lng === 0)
  );
}

const SAVED_ADDRESSES_KEY = ["/api/locations/saved-addresses"];

// ── Address Form ──────────────────────────────────────────────────────────────

interface AddressFormState {
  nickname: string;
  isCustomNickname: boolean;
  customNickname: string;
  searchQuery: string;
  addressLine1: string;
  addressLine2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  latitude?: number;
  longitude?: number;
  placeId?: string;
  formattedAddress?: string;
}

const PRESET_NICKNAMES = ["Home", "Work", "Office", "Parents", "Relative"];

function buildInitialForm(initial?: Partial<SavedAddress> | null): AddressFormState {
  const rawNick = initial?.nickname?.trim() || "Home";
  const isPreset = PRESET_NICKNAMES.includes(rawNick);
  return {
    nickname: isPreset ? rawNick : "Other",
    isCustomNickname: !isPreset,
    customNickname: isPreset ? "" : rawNick,
    searchQuery: initial?.formattedAddress ?? "",
    addressLine1: initial?.addressLine1 ?? "",
    addressLine2: initial?.addressLine2 ?? "",
    city: initial?.city ?? "",
    state: initial?.state ?? "",
    postalCode: initial?.postalCode ?? "",
    country: initial?.country ?? "",
    latitude: typeof initial?.latitude === "number" ? initial.latitude : undefined,
    longitude: typeof initial?.longitude === "number" ? initial.longitude : undefined,
    placeId: initial?.placeId,
    formattedAddress: initial?.formattedAddress,
  };
}

function AddressFormDialog({
  open,
  onClose,
  initial,
  onSave,
  saving,
}: {
  open: boolean;
  onClose: () => void;
  initial?: Partial<SavedAddress> | null;
  onSave: (payload: {
    nickname: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state?: string;
    postalCode?: string;
    country: string;
    latitude?: number;
    longitude?: number;
    placeId?: string;
    formattedAddress?: string;
  }) => void;
  saving: boolean;
}) {
  const { t } = useTranslation();
  const nicknameLabel = (nickname: string) =>
    t(`saved_addresses.nickname_${nickname.toLowerCase()}`, nickname);

  const [form, setForm] = useState<AddressFormState>(() => buildInitialForm(initial));

  const updateGeoField = (
    key: "addressLine1" | "city" | "state" | "postalCode" | "country",
    value: string,
  ) => {
    // Clear stale pinned coordinates whenever any geocodable field changes manually
    // so the server re-geocodes accurately on save.
    setForm((f) => ({
      ...f,
      [key]: value,
      latitude: undefined,
      longitude: undefined,
      placeId: undefined,
      formattedAddress: undefined,
    }));
  };

  const handleAutocompleteChange = (rawText: string, structured?: StructuredAddress) => {
    if (structured) {
      setForm((f) => ({
        ...f,
        searchQuery: rawText,
        addressLine1: structured.addressLine1 ?? f.addressLine1,
        addressLine2: structured.addressLine2 ?? f.addressLine2,
        city: structured.city ?? f.city,
        state: structured.state ?? f.state,
        postalCode: structured.postalCode ?? f.postalCode,
        country: structured.country ?? f.country,
        latitude: structured.latitude,
        longitude: structured.longitude,
        placeId: structured.placeId,
        formattedAddress: structured.formattedAddress ?? rawText,
      }));
    } else {
      setForm((f) => ({ ...f, searchQuery: rawText }));
    }
  };

  const effectiveNickname = form.isCustomNickname
    ? form.customNickname.trim()
    : form.nickname;

  const isValid =
    effectiveNickname.length > 0 &&
    form.addressLine1.trim().length > 0 &&
    form.city.trim().length > 0 &&
    form.country.trim().length > 0;

  const pinned = hasValidCoords(form.latitude, form.longitude);

  const handleSubmit = () => {
    if (!isValid) return;
    const formatted =
      form.formattedAddress?.trim() ||
      formatSavedAddress({
        addressLine1: form.addressLine1,
        addressLine2: form.addressLine2,
        city: form.city,
        state: form.state,
        postalCode: form.postalCode,
        country: form.country,
      });

    onSave({
      nickname: effectiveNickname,
      addressLine1: form.addressLine1.trim(),
      addressLine2: form.addressLine2.trim() || undefined,
      city: form.city.trim(),
      state: form.state.trim() || undefined,
      postalCode: form.postalCode.trim() || undefined,
      country: form.country.trim(),
      latitude: form.latitude,
      longitude: form.longitude,
      placeId: form.placeId,
      formattedAddress: formatted,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {initial?.id
              ? t("saved_addresses.edit_title", "Edit Address")
              : t("saved_addresses.add_title", "Add Address")}
          </DialogTitle>
          <DialogDescription>
            {initial?.id
              ? t("saved_addresses.edit_description", "Update this saved address.")
              : t("saved_addresses.add_description", "Enter a full address for home visits and distance calculation.")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          {/* Nickname chips */}
          <div className="space-y-1.5">
            <Label>{t("saved_addresses.label", "Label")}</Label>
            <div className="flex gap-2 flex-wrap">
              {[...PRESET_NICKNAMES, "Other"].map((n) => {
                const active = n === "Other" ? form.isCustomNickname : !form.isCustomNickname && form.nickname === n;
                return (
                  <button
                    key={n}
                    type="button"
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        nickname: n,
                        isCustomNickname: n === "Other",
                      }))
                    }
                    className={cn(
                      "px-3 py-1 rounded-md text-xs font-medium border transition-colors",
                      active
                        ? "bg-primary text-primary-foreground border-primary"
                        : "border-border text-foreground hover:bg-muted dark:border-border",
                    )}
                    data-testid={`btn-nickname-${n.toLowerCase()}`}
                  >
                    {nicknameLabel(n)}
                  </button>
                );
              })}
            </div>
            {form.isCustomNickname && (
              <Input
                className="mt-2"
                placeholder={t("saved_addresses.custom_label_placeholder", "Custom label (e.g. Gym, Aunt's house)")}
                value={form.customNickname}
                onChange={(e) => setForm((f) => ({ ...f, customNickname: e.target.value }))}
                data-testid="input-custom-nickname"
              />
            )}
          </div>

          {/* Autocomplete quick-fill helper */}
          <div className="space-y-1.5">
            <Label>{t("saved_addresses.quick_search", "Search address to autofill (optional)")}</Label>
            <PlacesAutocomplete
              value={form.searchQuery}
              onChange={handleAutocompleteChange}
              placeholder={t("saved_addresses.address_placeholder", "Start typing street, city, or postal code…")}
              data-testid="input-address-autocomplete"
            />
          </div>

          {/* Standard structured address fields */}
          <div className="space-y-3 pt-1 border-t border-border">
            <div className="space-y-1.5">
              <Label htmlFor="addr-line1">
                {t("saved_addresses.street_line1", "Street address")} <span className="text-destructive">*</span>
              </Label>
              <Input
                id="addr-line1"
                value={form.addressLine1}
                onChange={(e) => updateGeoField("addressLine1", e.target.value)}
                placeholder={t("saved_addresses.street_line1_placeholder", "e.g. Semmelweis utca 10")}
                autoComplete="address-line1"
                data-testid="input-address-line1"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="addr-line2">
                {t("saved_addresses.street_line2", "Apartment, suite, floor, or unit")}
              </Label>
              <Input
                id="addr-line2"
                value={form.addressLine2}
                onChange={(e) => setForm((f) => ({ ...f, addressLine2: e.target.value }))}
                placeholder={t("saved_addresses.street_line2_placeholder", "e.g. Apt 4B, 2nd floor, door code (optional)")}
                autoComplete="address-line2"
                data-testid="input-address-line2"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="addr-city">
                  {t("saved_addresses.city", "City")} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="addr-city"
                  value={form.city}
                  onChange={(e) => updateGeoField("city", e.target.value)}
                  placeholder={t("saved_addresses.city_placeholder", "e.g. Budapest")}
                  autoComplete="address-level2"
                  data-testid="input-address-city"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="addr-state">
                  {t("saved_addresses.state", "State / Province / County")}
                </Label>
                <Input
                  id="addr-state"
                  value={form.state}
                  onChange={(e) => updateGeoField("state", e.target.value)}
                  placeholder={t("saved_addresses.state_placeholder", "Optional")}
                  autoComplete="address-level1"
                  data-testid="input-address-state"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="addr-postal">
                  {t("saved_addresses.postal_code", "Postal / ZIP code")}
                </Label>
                <Input
                  id="addr-postal"
                  value={form.postalCode}
                  onChange={(e) => updateGeoField("postalCode", e.target.value)}
                  placeholder={t("saved_addresses.postal_code_placeholder", "e.g. 1051")}
                  autoComplete="postal-code"
                  data-testid="input-address-postal"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="addr-country">
                  {t("saved_addresses.country", "Country")} <span className="text-destructive">*</span>
                </Label>
                <Input
                  id="addr-country"
                  value={form.country}
                  onChange={(e) => updateGeoField("country", e.target.value)}
                  placeholder={t("saved_addresses.country_placeholder", "e.g. Hungary")}
                  autoComplete="country-name"
                  data-testid="input-address-country"
                />
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-xs pt-0.5">
              {pinned ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="text-emerald-700 dark:text-emerald-400">
                    {t("saved_addresses.coords_pinned", "Map location verified for distance calculation.")}
                  </span>
                </>
              ) : (
                <>
                  <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span className="text-muted-foreground">
                    {t("saved_addresses.coords_on_save", "Map location will be looked up automatically when you save.")}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("common.cancel", "Cancel")}
          </Button>
          <Button
            onClick={handleSubmit}
            disabled={saving || !isValid}
            data-testid="btn-save-address"
          >
            {saving
              ? t("common.saving", "Saving…")
              : t("saved_addresses.save", "Save Address")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function SavedAddressesPicker({
  selectedId,
  onSelect,
  showManageOnly = false,
  className,
}: SavedAddressesPickerProps) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const nicknameLabel = (nickname: string) =>
    t(`saved_addresses.nickname_${nickname.toLowerCase()}`, nickname);
  const [addOpen, setAddOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<SavedAddress | null>(null);

  const { data: addresses = [], isLoading } = useQuery<SavedAddress[]>({
    queryKey: SAVED_ADDRESSES_KEY,
  });

  const createMut = useMutation({
    mutationFn: async (payload: Parameters<Parameters<typeof AddressFormDialog>[0]["onSave"]>[0]) => {
      const res = await apiRequest("POST", "/api/locations/saved-addresses", {
        ...payload,
        isDefault: addresses.length === 0,
      });
      return res.json();
    },
    onSuccess: (newAddr: SavedAddress) => {
      queryClient.invalidateQueries({ queryKey: SAVED_ADDRESSES_KEY });
      setAddOpen(false);
      toast({ title: t("saved_addresses.saved", "Address saved") });
      if (!showManageOnly) onSelect(newAddr);
    },
    onError: () =>
      toast({
        title: t("saved_addresses.save_failed", "Failed to save address"),
        variant: "destructive",
      }),
  });

  const updateMut = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: Parameters<Parameters<typeof AddressFormDialog>[0]["onSave"]>[0];
    }) => {
      const res = await apiRequest("PUT", `/api/locations/saved-addresses/${id}`, payload);
      return res.json();
    },
    onSuccess: (updatedAddr: SavedAddress) => {
      queryClient.invalidateQueries({ queryKey: SAVED_ADDRESSES_KEY });
      setEditTarget(null);
      toast({ title: t("saved_addresses.updated", "Address updated") });
      if (!showManageOnly && selectedId === updatedAddr.id) {
        onSelect(updatedAddr);
      }
    },
    onError: () =>
      toast({
        title: t("saved_addresses.update_failed", "Failed to update address"),
        variant: "destructive",
      }),
  });

  const deleteMut = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("DELETE", `/api/locations/saved-addresses/${id}`);
      return res.json();
    },
    onSuccess: (_data, id) => {
      queryClient.invalidateQueries({ queryKey: SAVED_ADDRESSES_KEY });
      if (selectedId === id) onSelect(null);
      toast({ title: t("saved_addresses.removed", "Address removed") });
    },
    onError: () =>
      toast({
        title: t("saved_addresses.remove_failed", "Failed to remove address"),
        variant: "destructive",
      }),
  });

  const defaultMut = useMutation({
    mutationFn: async (id: string) => {
      const res = await apiRequest("POST", `/api/locations/saved-addresses/${id}/set-default`);
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: SAVED_ADDRESSES_KEY }),
    onError: () =>
      toast({
        title: t("saved_addresses.default_failed", "Failed to update default"),
        variant: "destructive",
      }),
  });

  if (isLoading) {
    return (
      <div className={cn("space-y-2", className)}>
        {[0, 1].map((i) => (
          <div key={i} className="h-16 rounded-lg bg-muted animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div className={cn("space-y-2", className)}>
      {addresses.map((addr) => {
        const isSelected = addr.id === selectedId;
        return (
          <div
            key={addr.id}
            className={cn(
              "group flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors",
              isSelected
                ? "border-primary bg-primary/5"
                : "border-border hover:border-primary/40 hover:bg-muted/40",
              showManageOnly && "cursor-default",
            )}
            onClick={() => !showManageOnly && onSelect(addr)}
            data-testid={`saved-address-${addr.id}`}
          >
            <div
              className={cn(
                "mt-0.5 p-1.5 rounded-md",
                isSelected ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
              )}
            >
              {getNicknameIcon(addr.nickname)}
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-medium text-sm">{nicknameLabel(addr.nickname)}</span>
                {addr.isDefault && (
                  <Badge variant="secondary" className="text-xs py-0">
                    {t("saved_addresses.default", "Default")}
                  </Badge>
                )}
                {isSelected && !showManageOnly && (
                  <CheckCircle2 className="h-4 w-4 text-primary ms-auto flex-shrink-0" />
                )}
              </div>
              <p className="text-xs text-muted-foreground mt-0.5 break-words">
                {formatSavedAddress(addr) || t("saved_addresses.no_details", "No address details")}
              </p>
            </div>
            <div className="flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity flex-shrink-0">
              {!addr.isDefault && (
                <button
                  type="button"
                  title={t("saved_addresses.set_default", "Set as default")}
                  onClick={(e) => {
                    e.stopPropagation();
                    defaultMut.mutate(addr.id);
                  }}
                  className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                  data-testid={`btn-set-default-${addr.id}`}
                >
                  <Star className="h-3.5 w-3.5" />
                </button>
              )}
              <button
                type="button"
                title={t("common.edit", "Edit")}
                onClick={(e) => {
                  e.stopPropagation();
                  setEditTarget(addr);
                }}
                className="p-1 rounded hover:bg-muted text-muted-foreground hover:text-foreground"
                data-testid={`btn-edit-address-${addr.id}`}
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title={t("common.delete", "Delete")}
                onClick={(e) => {
                  e.stopPropagation();
                  deleteMut.mutate(addr.id);
                }}
                className="p-1 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive"
                data-testid={`btn-delete-address-${addr.id}`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        );
      })}

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full gap-2"
        onClick={() => setAddOpen(true)}
        data-testid="btn-add-new-address"
      >
        <Plus className="h-4 w-4" />
        {t("saved_addresses.add_new", "Add New Address")}
      </Button>

      {addOpen && (
        <AddressFormDialog
          key="add-address"
          open={addOpen}
          onClose={() => setAddOpen(false)}
          onSave={(payload) => createMut.mutate(payload)}
          saving={createMut.isPending}
        />
      )}

      {editTarget && (
        <AddressFormDialog
          key={`edit-${editTarget.id}`}
          open={!!editTarget}
          onClose={() => setEditTarget(null)}
          initial={editTarget}
          onSave={(payload) => updateMut.mutate({ id: editTarget.id, payload })}
          saving={updateMut.isPending}
        />
      )}
    </div>
  );
}
