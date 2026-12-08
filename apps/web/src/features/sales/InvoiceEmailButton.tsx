import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { newId } from "@erp/shared";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { apiClient } from "../../shared/api/client";

interface Attempt {
  readonly id: string;
  readonly recipient: string;
  readonly status: string;
  readonly errorCode: string | null;
  readonly createdAt: string;
}

const KNOWN = new Set(["EMAIL_NOT_CONFIGURED", "INVOICE_NOT_ACCEPTED", "EMAIL_DELIVERY_UNCERTAIN"]);

export function InvoiceEmailButton({ invoiceId, canSend }: { readonly invoiceId: string; readonly canSend: boolean }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const qc = useQueryClient();
  const base = `/v1/sales-invoices/${invoiceId}/email`;
  const history = useQuery({ queryKey: ["invoiceEmails", invoiceId], queryFn: async () => (await apiClient.get<Attempt[]>(base)).data, enabled: open });
  const reload = () => void qc.invalidateQueries({ queryKey: ["invoiceEmails", invoiceId] });
  const send = useMutation({
    meta: { feedback: "dialog" },
    mutationFn: () => apiClient.post(base, { to: to.trim(), language: i18n.language }, { headers: { "Idempotency-Key": newId() } }),
    onSettled: reload,
  });
  const check = useMutation({ mutationFn: (id: string) => apiClient.post(`${base}/${id}/refresh`), onSettled: reload });
  const code = (send.error as { response?: { data?: { error?: { code?: string } } } } | null)?.response?.data?.error?.code;

  return (
    <>
      <Button type="button" label={t("sales.invoiceEmail.button")} icon="pi pi-envelope" outlined onClick={() => setOpen(true)} />
      <Dialog header={t("sales.invoiceEmail.title")} visible={open} onHide={() => setOpen(false)} style={{ width: "min(34rem, 96vw)" }}>
        {canSend ? (
          <div className="erp-form">
            <div className="erp-field">
              <label htmlFor="invoiceEmailTo">{t("sales.invoiceEmail.to")}</label>
              <InputText id="invoiceEmailTo" type="email" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} />
            </div>
            <div className="erp-form__actions">
              <Button type="button" label={t("sales.invoiceEmail.send")} icon="pi pi-send" disabled={!/^\S+@\S+\.\S+$/.test(to.trim())} loading={send.isPending} onClick={() => send.mutate()} />
            </div>
          </div>
        ) : null}
        {send.isError ? <p role="alert" className="erp-field__error">{t(`sales.invoiceEmail.errors.${code && KNOWN.has(code) ? code : "generic"}`)}</p> : null}
        <ul>
          {(history.data ?? []).map((attempt) => (
            <li key={attempt.id}>
              <bdi dir="ltr">{attempt.recipient}</bdi> · {t(`sales.invoiceEmail.statuses.${attempt.status}`, { defaultValue: attempt.status })} ·{" "}
              <bdi>{new Date(attempt.createdAt).toLocaleString(i18n.language)}</bdi>
              <Button type="button" text size="small" label={t("sales.invoiceEmail.check")} onClick={() => check.mutate(attempt.id)} />
            </li>
          ))}
        </ul>
      </Dialog>
    </>
  );
}
