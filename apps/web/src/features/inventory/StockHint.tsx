import { useTranslation } from "react-i18next";

export function StockHint({
  unit,
  onHand,
  exceeded,
  scope = "warehouse",
}: {
  unit?:string|undefined;
  onHand: string | null;
  exceeded: boolean;
  scope?: "warehouse" | "company";
}): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <small
      className={exceeded || onHand === null ? "erp-field__warning" : "erp-field__hint"}
      role={exceeded ? "alert" : undefined}
    >
      {onHand === null
        ? t("inventory.stockLevels.unavailable")
        : t(scope === "company" ? "inventory.stockLevels.availableCompanyQuantity" : "inventory.stockLevels.availableQuantity", { quantity: [onHand, unit].filter(Boolean).join(" ") })}
      {exceeded ? ` — ${t("inventory.stockLevels.exceeded")}` : ""}
    </small>
  );
}
