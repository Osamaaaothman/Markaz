import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { usePermissions } from "../../shared/auth/use-permissions";
import { apiClient } from "../../shared/api/client";
import { formatDateTime } from "../../shared/lib/format-date";
import { useAddonCatalog } from "./use-addons";
import "./addons.css";

interface InvoiceLink {
  id: string;
  status: string;
  amount: string;
  expiresAt: string;
  url: string | null;
}

export function InvoiceGatewayLink({ invoiceId }: { invoiceId: string }) {
  const { can } = usePermissions();
  return can("addon:read") ? <GatewayPanel invoiceId={invoiceId} /> : null;
}
function GatewayPanel({ invoiceId }: { invoiceId: string }) {
  const { t, i18n } = useTranslation("addons");
  const { can } = usePermissions();
  const catalog = useAddonCatalog();
  const addon = catalog.data?.addons.find((a) => a.key === "moyasar");
  const connection = addon?.connections.find(
    (c) =>
      c.environment === "SANDBOX" &&
      c.testedAt.SANDBOX &&
      ["ACTIVE", "DEGRADED"].includes(c.status),
  );
  const path = "/v1/addons/connections/" + connection?.id + "/invoices/" + invoiceId + "/link";
  const enabled = Boolean(connection && addon?.state !== "NOT_ENTITLED");
  const query = useQuery({
    queryKey: ["gateway-link", path],
    gcTime:0,
    enabled,
    queryFn: async () => (await apiClient.get<{ link: InvoiceLink | null }>(path)).data,
    refetchInterval: (q) => (q.state.data?.link?.status === "CREATING" ? 4000 : false),
  });
  const action = useMutation({
    retry:false,
    mutationFn: async (id: string | null) => {
      if (id) await apiClient.delete(path + "/" + id);
      else await apiClient.post(path);
    },
    onSettled: async () => {
      await query.refetch();
    },
  });
  if (!enabled) return null;
  const link = query.data?.link;
  const writable =
    can("sales_invoice:create") &&
    addon?.state !== "READ_ONLY" &&
    !query.isError &&
    !query.isPending;
  const open = link?.status === "OPEN" && Date.parse(link.expiresAt) > Date.now();
  const status = link?.status === "OPEN" && !open ? "EXPIRED" : (link?.status ?? "EMPTY");
  return (
    <section className="gateway-panel">
      <div className="gateway-detail">
        <strong>{t("gateway.title")}</strong>
        <span role="status">
          {query.isPending
            ? t("gateway.loading")
            : query.isError
              ? t("errors.UNKNOWN")
              : t("gateway." + status)}
        </span>
        {link ? <bdi dir="ltr">{link.amount} SAR</bdi> : null}
        {open && link ? (
          <small>
            {t("gateway.until", { when: formatDateTime(link.expiresAt, i18n.language) })}
          </small>
        ) : null}
        {action.isError ? (
          <span className="addons-bad" role="alert">
            {t("gateway.error")}
          </span>
        ) : null}
      </div>
      <div className="addons-actions">
        {open && link?.url ? (
          <a className="erp-button-link" href={link.url} target="_blank" rel="noopener noreferrer">
            {t("gateway.open")}
          </a>
        ) : null}
        {writable && open && link ? (
          <Button
            type="button"
            outlined
            severity="danger"
            label={t("gateway.cancel")}
            loading={action.isPending}
            onClick={() => action.mutate(link.id)}
          />
        ) : null}
        {writable && ["EMPTY", "CANCELLED", "EXPIRED", "FAILED"].includes(status) ? (
          <Button
            type="button"
            label={t("gateway.create")}
            loading={action.isPending}
            onClick={() => action.mutate(null)}
          />
        ) : null}
        <Button
          type="button"
          text
          label={t("gateway.refresh")}
          disabled={action.isPending}
          loading={query.isFetching}
          onClick={() => {
            action.reset();
            void query.refetch();
          }}
        />
      </div>
    </section>
  );
}
