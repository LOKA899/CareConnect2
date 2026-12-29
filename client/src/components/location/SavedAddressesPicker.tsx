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
import {
  StandardAddressFields,
  formatStandardAddress,
  type StandardAddressValue,
} from "./StandardAddressFields";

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
  return formatStandardAddress(addr);
}

const SAVED_ADDRESSES_KEY = ["/api/locations/saved-addresses"];

// ── Address Form ──────────────────────────────────────────────────────────────

interface AddressFormState {
  nickname: string;
  isCustomNickname: boolean;
  customNickname: string;
  address: StandardAddressValue;
}

const PRESET_NICKNAMES = ["Home", "Work", "Office", "Parents", "Relative"];

function buildInitialForm(initial?: Partial<SavedAddress> | null): AddressFormState {
  const rawNick = initial?.nickname?.trim() || "Home";
  const isPreset = PRESET_NICKNAMES.includes(rawNick);
  return {
    nickname: isPreset ? rawNick : "Other",
    isCustomNickname: !isPreset,
    customNickname: isPreset ? "" : rawNick,
    address: {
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
    },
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

  const effectiveNickname = form.isCustomNickname
    ? form.customNickname.trim()
    : form.nickname;

  const isValid =
    effectiveNickname.length > 0 &&
    form.address.addressLine1.trim().length > 0 &&
    form.address.city.trim().length > 0 &&
    form.address.country.trim().length > 0;

  const handleSubmit = () => {
    if (!isValid) return;
    const formatted =
      form.address.formattedAddress?.trim() ||
      formatStandardAddress(form.address);

    onSave({
      nickname: effectiveNickname,
      addressLine1: form.address.addressLine1.trim(),
      addressLine2: form.address.addressLine2.trim() || undefined,
      city: form.address.city.trim(),
      state: form.address.state.trim() || undefined,
      postalCode: form.address.postalCode.trim() || undefined,
      country: form.address.country.trim(),
      latitude: form.address.latitude ?? undefined,
      longitude: form.address.longitude ?? undefined,
      placeId: form.address.placeId,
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

          <StandardAddressFields
            idPrefix="addr"
            value={form.address}
            onChange={(address) => setForm((f) => ({ ...f, address }))}
            showSearch
            showCoordsStatus
            requiredFields={{ addressLine1: true, city: true, country: true }}
            testIds={{
              search: "input-address-autocomplete",
              addressLine1: "input-address-line1",
              addressLine2: "input-address-line2",
              city: "input-address-city",
              state: "input-address-state",
              postalCode: "input-address-postal",
              country: "input-address-country",
            }}
          />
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
