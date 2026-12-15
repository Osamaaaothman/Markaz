import { useTranslation } from "react-i18next";
import { Tag } from "primereact/tag";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useExternalReferences } from "./use-addons";

// "Where did this record come from": one text badge per outside object; nothing when there is none.
export function ExternalReferences({
  entityType,
  entityId,
}: {
  readonly entityType: "sales_invoice" | "payment" | "party";
  readonly entityId: string;
}): React.JSX.Element | null {
  const { t } = useTranslation("addons");
  const { can } = usePermissions();
  const { data } = useExternalReferences(entityType, entityId, can("addon:read"));
  if (!data?.length) return null;
  return (
    <p style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}>
      <span>{t("references")}</span>
      {data.map((reference) => {
        const name = t(`catalog.${reference.addonKey}.name`, { defaultValue: reference.addonKey });
        const badge = <Tag value={`${name} · ${reference.externalId}`} severity={reference.environment === "PRODUCTION" ? "info" : "warning"} />;
        return reference.externalUrl?.startsWith("https://") ? (
          <a key={reference.id} href={reference.externalUrl} target="_blank" rel="noreferrer">
            {badge}
          </a>
        ) : (
          <span key={reference.id}>{badge}</span>
        );
      })}
    </p>
  );
}
