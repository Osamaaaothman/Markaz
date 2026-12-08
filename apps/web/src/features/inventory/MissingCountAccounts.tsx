import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { usePermissions } from "../../shared/auth/use-permissions";

// Why the post button is off, with the way to fix it for whoever may.
export function MissingCountAccounts({ missing }: { readonly missing: readonly string[] }): React.JSX.Element | null {
  const { t } = useTranslation();
  const { can } = usePermissions();
  if (missing.length === 0) return null;
  return (
    <p className="erp-auth-card__error">
      {t("inventory.stockCount.missingAccounts", { accounts: missing.map((k) => t(`inventory.accountMapping.keys.${k}`)).join(" · ") })}{" "}
      {can("account_mapping:update") ? <Link to="/setup">{t("inventory.stockCount.linkAccounts")}</Link> : null}
    </p>
  );
}
