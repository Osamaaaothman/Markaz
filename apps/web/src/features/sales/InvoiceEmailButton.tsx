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
  readonly trackingAvailable: boolean;
  readonly recipient: string;
  readonly status: string;
  readonly errorCode: string | null;
  readonly createdAt: string;
}

const KNOWN = new Set(["EMAIL_NOT_CONFIGURED", "INVOICE_NOT_ACCEPTED", "EMAIL_DELIVERY_UNCERTAIN"]);

export function InvoiceEmailButton({
  number,
  invoiceId,
  canSend,
}: {
  readonly number: string;
  readonly invoiceId: string;
  readonly canSend: boolean;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const qc = useQueryClient();
  const base = `/v1/sales-invoices/${invoiceId}/email`;
  const history = useQuery({
    queryKey: ["invoiceEmails", invoiceId],
    queryFn: async () => (await apiClient.get<Attempt[]>(base)).data,
    enabled: open,
  });
  const reload = () => void qc.invalidateQueries({ queryKey: ["invoiceEmails", invoiceId] });
  const send = useMutation({
    meta: { feedback: "dialog" },
    mutationFn: () =>
      apiClient.post(
        base,
        { to: to.trim(), language: i18n.language },
        { headers: { "Idempotency-Key": newId() } },
      ),
    onSettled: reload,
  });
  const check = useMutation({
    mutationFn: (id: string) =>
      apiClient.post<{ trackingAvailable: boolean }>(`${base}/${id}/refresh`),
    onSettled: reload,
  });
  const code = (send.error as { response?: { data?: { error?: { code?: string } } } } | null)
    ?.response?.data?.error?.code;

  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim());
  return (
    <>
      <Button
        type="button"
        label={t("sales.invoiceEmail.button")}
        icon="pi pi-envelope"
        outlined
        onClick={() => setOpen(true)}
      />
      <Dialog
        className="invoice-mail-dialog"
        header={t("sales.invoiceEmail.title")}
        visible={open}
        closable={!send.isPending}
        closeOnEscape={!send.isPending}
        onHide={() => {
          setOpen(false);
          setTo("");
          send.reset();
          check.reset();
        }}
        style={{ width: "min(34rem, 96vw)" }}
      >
        <div className="invoice-mail">
          <div className="invoice-mail__file">
            <i className="pi pi-file-pdf" aria-hidden="true" />
            <div>
              <strong>
                <bdi>{number}</bdi>
              </strong>
              <div>{t("sales.invoiceEmail.files")}</div>
            </div>
          </div>
          {canSend ? (
            <form
              className="erp-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (valid && !send.isSuccess && !send.isPending) send.mutate();
              }}
            >
              <div className="erp-field">
                <label htmlFor="invoiceEmailTo">{t("sales.invoiceEmail.to")}</label>
                <InputText
                  id="invoiceEmailTo"
                  type="email"
                  dir="ltr"
                  value={to}
                  disabled={send.isPending}
                  onChange={(e) => {
                    send.reset();
                    setTo(e.target.value);
                  }}
                />
                {to && !valid ? (
                  <small role="alert" className="erp-field__error">
                    {t("sales.invoiceEmail.invalid")}
                  </small>
                ) : null}
              </div>
              <div className="erp-form__actions">
                <Button
                  type="submit"
                  label={t("sales.invoiceEmail.send")}
                  icon="pi pi-send"
                  disabled={!valid || send.isSuccess}
                  loading={send.isPending}
                />
              </div>
            </form>
          ) : null}
          {send.isError ? (
            <p role="alert" className="erp-field__error">
              {t(`sales.invoiceEmail.errors.${code && KNOWN.has(code) ? code : "generic"}`)}
            </p>
          ) : null}
          {send.isSuccess && (!history.data?.length || history.data[0]?.status === "ACCEPTED") && (
            <p role="status">{t("sales.invoiceEmail.accepted")}</p>
          )}
          <h3>{t("sales.invoiceEmail.history")}</h3>
          {history.isPending ? (
            <p role="status">{t("sales.invoiceEmail.loading")}</p>
          ) : history.isError ? (
            <div role="alert">
              {t("sales.invoiceEmail.loadError")}{" "}
              <Button
                text
                label={t("sales.invoiceEmail.retry")}
                onClick={() => void history.refetch()}
              />
            </div>
          ) : (
            !history.data.length && <p>{t("sales.invoiceEmail.empty")}</p>
          )}
          <ul>
            {(history.data ?? []).map((attempt) => (
              <li key={attempt.id}>
                <div>
                  <bdi dir="ltr">{attempt.recipient}</bdi>
                  <small>
                    <bdi>{new Date(attempt.createdAt).toLocaleString(i18n.language)}</bdi>
                  </small>
                </div>
                <div>
                  <strong
                    className={
                      ["BOUNCED", "FAILED", "COMPLAINED", "UNKNOWN"].includes(attempt.status)
                        ? "erp-field__error"
                        : ""
                    }
                  >
                    {t(`sales.invoiceEmail.statuses.${attempt.status}`, {
                      defaultValue: attempt.status,
                    })}
                  </strong>
                  {attempt.trackingAvailable ? (
                    <Button
                      type="button"
                      text
                      size="small"
                      disabled={check.isPending}
                      loading={check.isPending && check.variables === attempt.id}
                      label={t("sales.invoiceEmail.check")}
                      onClick={() => check.mutate(attempt.id)}
                    />
                  ) : (
                    attempt.status === "ACCEPTED" && (
                      <small>{t("sales.invoiceEmail.untracked")}</small>
                    )
                  )}
                  {check.isError && check.variables === attempt.id && (
                    <small role="alert">{t("sales.invoiceEmail.checkError")}</small>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
    </>
  );
}
