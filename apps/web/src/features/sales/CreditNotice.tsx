import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { InputText } from "primereact/inputtext";
import { Message } from "primereact/message";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useDebouncedValue } from "../../shared/lib/use-debounced-value";
import { formatMoney } from "../../shared/lib/money";

interface CreditStatus {
  readonly mode: "OFF" | "WARN" | "BLOCK";
  readonly limit: string | null;
  readonly outstanding: string;
  readonly overdueAmount: string;
  readonly exceeded: boolean;
  readonly overdue: boolean;
}

// Shown while a sales order or invoice is being written. The server enforces BLOCK mode again.
export function CreditNotice({
  customerId,
  amount,
  currency,
  reason,
  onReason,
}: {
  customerId: string;
  amount: string;
  currency: string;
  reason: string;
  onReason: (value: string) => void;
}): React.JSX.Element | null {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const debounced = useDebouncedValue(amount, 400);
  const { data } = useQuery({
    queryKey: ["credit", "status", customerId, debounced],
    queryFn: async () => (await apiClient.get<CreditStatus>("/v1/credit-control/status", { params: { customerId, amount: debounced } })).data,
    enabled: can("credit_control:read"),
    staleTime: 10_000,
  });
  if (!data || data.mode === "OFF" || (!data.exceeded && !data.overdue)) return null;
  const blocked = data.mode === "BLOCK";
  const messages = [
    data.exceeded && data.limit !== null ? t("credit.exceeded", { limit: formatMoney(data.limit, currency), outstanding: formatMoney(data.outstanding, currency) }) : null,
    data.overdue ? t("credit.overdue", { amount: formatMoney(data.overdueAmount, currency) }) : null,
  ].filter(Boolean);
  return (
    <div className="erp-field">
      <Message severity={blocked ? "error" : "warn"} text={messages.join(" ")} />
      {blocked && can("credit_limit:override") ? (
        <>
          <label htmlFor="creditReason">{t("credit.overrideReason")}</label>
          <InputText id="creditReason" value={reason} maxLength={500} onChange={(e) => onReason(e.target.value)} />
        </>
      ) : blocked ? (
        <small className="erp-field__hint">{t("credit.askManager")}</small>
      ) : null}
    </div>
  );
}
