import { useRef } from "react";
import { Dropdown } from "primereact/dropdown";
import { useTranslation } from "react-i18next";
import { LineField } from "../../shared/ui/LineField";
import { localizedName } from "../../shared/lib/localized-name";
import type { ItemSummary, Pack } from "./use-items";

type Selection = { itemId: string; unitName: string; unitFactor: string; unitPrice: string };
function selection(item?: ItemSummary, pack?: Pack): Selection {
  return {
    itemId: item?.id ?? "",
    unitName: pack?.name ?? item?.unit ?? "",
    unitFactor: pack?.factor ?? "1",
    unitPrice: pack?.price ?? "",
  };
}

export function DocumentItem({
  items,
  id,
  onChange,
  service = false,
  disabled = false,
  invalid = false,
}: {
  items: readonly ItemSummary[] | undefined;
  id: string;
  onChange: (line: Selection) => void;
  service?: boolean;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const search = useRef("");
  return (
    <LineField label={t(service ? "sales.item" : "inventory.items.title")}>
      <Dropdown
        className={invalid ? "p-invalid erp-lines__account" : "erp-lines__account"}
        placeholder={t(service ? "sales.serviceLine" : "inventory.items.title")}
        value={id || null}
        showClear={service}
        disabled={disabled}
        filter
        filterBy="label,barcodes"
        resetFilterOnHide
        options={(items ?? []).map((i) => ({
          label: i.code + " — " + localizedName(i, i18n.language),
          value: i.id,
          barcodes: i.units?.map((u) => u.barcode).join(" "),
        }))}
        onFilter={(e) => {
          search.current = e.filter.trim();
        }}
        onChange={(e) => {
          const item = items?.find((i) => i.id === e.value);
          const pack =
            item?.units?.find((u) => !!u.barcode && u.barcode === search.current) ??
            item?.units?.[0];
          onChange(selection(item, pack));
        }}
      />
    </LineField>
  );
}

export function DocumentUnit({
  items,
  id,
  name,
  onChange,
  locked = false,
}: {
  items: readonly ItemSummary[] | undefined;
  id: string;
  name?: string | undefined;
  onChange: (line: Selection) => void;
  locked?: boolean;
}) {
  const { t } = useTranslation();
  const item = items?.find((i) => i.id === id);
  if (!id) return null;
  const units = item?.units ?? [];
  const current = name || item?.unit;
  return (
    <LineField label={t("inventory.items.unit")}>
      {locked || units.length < 2 ? (
        <bdi>{current}</bdi>
      ) : (
        <Dropdown
          aria-label={t("inventory.items.unit")}
          value={current}
          options={units}
          optionLabel="name"
          optionValue="name"
          onChange={(e) =>
            onChange(
              selection(
                item,
                units.find((u) => u.name === e.value),
              ),
            )
          }
        />
      )}
    </LineField>
  );
}
