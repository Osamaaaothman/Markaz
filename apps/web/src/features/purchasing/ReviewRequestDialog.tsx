import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { localizedName } from "../../shared/lib/localized-name";
import { LineField } from "../../shared/ui/LineField";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { Money } from "@erp/shared";
import { type StockLevelEntry, useStockLevels } from "../inventory/use-stock-levels";
import { approvalIssue, trimQuantity } from "./request-lines";

// Sum of per-warehouse balances using the same exact-decimal type as stock-availability.
function totalOf(entries: readonly StockLevelEntry[]): string {
  return entries.reduce((sum, e) => sum.add(Money.of(e.quantity, "SAR")), Money.zero("SAR")).toDecimalString(4);
}
import { useAcceptPurchaseRequest, usePurchaseRequest } from "./use-purchasing";

// Partial approval: every line gets its own quantity, from zero (refused) up to what was requested. The rows are
// plain divs, not a PrimeReact table — its cells do not re-render while the parent's state changes, which would
// leave the inputs stuck.
export function ReviewRequestDialog({ id, onHide }: { id: string | null; onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { data, isPending, isError } = usePurchaseRequest(id);
  const accept = useAcceptPurchaseRequest();
  const [values, setValues] = useState<Record<string, string>>({});
  const [seededFor, setSeededFor] = useState<string | null>(null);

  // Each time the dialog opens for a request, start from a clean state.
  useEffect(() => {
    if (id === null) {
      setSeededFor(null);
      return;
    }
    accept.reset();
    setValues({});
    // Reset only when it opens for a request.
  }, [id]);

  // Prefill every line with what was requested, once the detail has arrived.
  useEffect(() => {
    if (id === null || !data || seededFor === data.id) return;
    setValues(Object.fromEntries(data.lines.map((line): [string, string] => [line.id, trimQuantity(line.quantity)])));
    setSeededFor(data.id);
  }, [id, data, seededFor]);

  // Stock per item across warehouses; the endpoint needs stock:read, otherwise the column shows a dash.
  const stock = useStockLevels({ warehouseId: null, belowReorderOnly: false });
  const stockLoaded = stock.data !== undefined;
  const stockByItem = new Map<string, StockLevelEntry[]>();
  for (const entry of stock.data ?? []) {
    if (!Money.of(entry.quantity, "SAR").isPositive()) continue;
    stockByItem.set(entry.itemId, [...(stockByItem.get(entry.itemId) ?? []), entry]);
  }

  const rows = data?.lines.map((line) => ({ requested: line.quantity, approved: values[line.id] ?? "" })) ?? [];
  const issue = data ? approvalIssue(rows) : null;
  const issueMessage =
    issue === "notNumber"
      ? t("purchasing.review.approvalNotNumber")
      : issue === "overRequested"
        ? t("purchasing.review.approvalOver")
        : issue === "nothingApproved"
          ? t("purchasing.review.approvalNothing")
          : null;

  return (
    <Dialog
      header={data ? t("purchasing.review.dialogTitle", { number: data.number }) : t("purchasing.review.title")}
      visible={id !== null}
      onHide={onHide}
      className="erp-dialog erp-dialog--wide"
      modal
      style={{ width: "min(56rem, 96vw)" }}
    >
      {isError ? (
        <p className="erp-page__error">{t("status.error")}</p>
      ) : isPending || !data ? (
        <PageSkeleton />
      ) : (
        <div className="erp-form">
          <div className="erp-lines">
            {data.lines.map((line) => (
              <div key={line.id} className="erp-lines__row">
                <LineField label={t("inventory.items.title")}>
                  <span className="erp-lines__account">
                    {line.itemCode} — {localizedName({ name: line.itemName, nameAr: line.itemNameAr }, i18n.language)}
                  </span>
                </LineField>
                <LineField label={t("purchasing.requestedQuantity")}>
                  <span>
                    <bdi>
                      {trimQuantity(line.quantity)} {line.unit}
                    </bdi>
                  </span>
                </LineField>
                <LineField
                  label={t("purchasing.warehouseStock")}
                  hint={
                    stockByItem.has(line.itemId) ? (
                      <div className="erp-field__hint">
                        {(stockByItem.get(line.itemId) ?? []).map((s) => (
                          <div key={s.warehouseId} style={{ display: "flex", justifyContent: "space-between", gap: "0.75rem" }}>
                            <span>{localizedName({ name: s.warehouseName, nameAr: s.warehouseNameAr }, i18n.language)}</span>
                            <bdi>
                              {trimQuantity(s.quantity)} {s.baseUnit}
                            </bdi>
                          </div>
                        ))}
                      </div>
                    ) : null
                  }
                >
                  <span>
                    <bdi>
                      {!stockLoaded
                        ? "—"
                        : stockByItem.has(line.itemId)
                          ? `${trimQuantity(totalOf(stockByItem.get(line.itemId) ?? []))} ${stockByItem.get(line.itemId)?.[0]?.baseUnit ?? ""}`
                          : t("purchasing.noWarehouseStock")}
                    </bdi>
                  </span>
                </LineField>
                <LineField label={t("purchasing.approvedQuantity")}>
                  <InputText
                    dir="ltr"
                    value={values[line.id] ?? ""}
                    onChange={(e) => setValues((current) => ({ ...current, [line.id]: e.target.value }))}
                    className="erp-lines__amount"
                  />
                </LineField>
                <Button
                  type="button"
                  label={t("purchasing.review.refuseLine")}
                  size="small"
                  text
                  severity="danger"
                  onClick={() => setValues((current) => ({ ...current, [line.id]: "0" }))}
                />
              </div>
            ))}
          </div>
          {issueMessage ? <p className="erp-field__error">{issueMessage}</p> : null}
          {accept.isError ? <p className="erp-auth-card__error">{t("purchasing.review.acceptError")}</p> : null}
          <div className="erp-form__actions">
            <Button type="button" label={t("actions.cancel")} text onClick={onHide} />
            <Button
              type="button"
              label={t("purchasing.review.accept")}
              disabled={issue !== null}
              loading={accept.isPending}
              onClick={() =>
                accept.mutate(
                  {
                    id: data.id,
                    lines: data.lines.map((line) => ({ lineId: line.id, approvedQuantity: (values[line.id] ?? "0").trim() })),
                  },
                  { onSuccess: onHide },
                )
              }
            />
          </div>
        </div>
      )}
    </Dialog>
  );
}
