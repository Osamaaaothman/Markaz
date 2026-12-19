import { DocumentItem, DocumentUnit } from "../inventory/DocumentUnit";
import { DraftBar } from "../documents/DraftBar";
import { useDocumentDraft } from "../documents/use-document-draft";
import { LineField } from "../../shared/ui/LineField";
import { useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router-dom";
import { z } from "zod";
import { Button } from "primereact/button";
import { Column } from "primereact/column";
import { DataGrid } from "../../shared/ui/DataGrid";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { usePermissions } from "../../shared/auth/use-permissions";
import { formatCalendarDate } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { CreatedDialog, type CreatedInfo } from "../../shared/ui/CreatedDialog";
import { exportReport } from "../accounting/export-report";
import { useAllItems } from "../inventory/use-items";
import { useAllWarehouses } from "../inventory/use-warehouses";
import { trimQuantity } from "./request-lines";
import { RequestStatusTag } from "./StatusTags";
import {
  useCreatePurchaseRequest,
  usePurchaseRequest,
  usePurchaseRequests,
  useRejectPurchaseRequest,
  type PurchaseRequestStatus,
  type PurchaseRequestSummary,
} from "./use-purchasing";

const ALL = "ALL";
const STATUSES: readonly PurchaseRequestStatus[] = ["PENDING", "ACCEPTED", "PROCESSED", "REJECTED"];

export function PurchaseRequestsPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const [status, setStatus] = useState<PurchaseRequestStatus | null>(null);
  const [params, setParams] = useSearchParams();
  const [newOpen, setNewOpen] = useState(params.has("draft"));
  const closeNew = (): void => { setNewOpen(false); setParams((previous) => { const next = new URLSearchParams(previous); next.delete("draft"); return next; }, { replace: true }); };
  const viewId = params.get("view");
  const setViewId = (id: string | null): void => { setParams((previous) => { const next = new URLSearchParams(previous); if (id) next.set("view", id); else next.delete("view"); return next; }); };
  const [created, setCreated] = useState<CreatedInfo | null>(null);

  const { data, isPending, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = usePurchaseRequests(status);
  const requests = data?.pages.flatMap((page) => page.data) ?? [];

  return (
    <div className="erp-page">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("purchasing.requests.title")}</h1>
          <p className="erp-page__subtitle">{t("purchasing.requests.subtitle")}</p>
        </div>
        <PermissionButton allowed={can("purchase_request:create")} label={t("purchasing.requests.new")} icon="pi pi-plus" onClick={() => setNewOpen(true)} />
      </div>

      <div className="coa-toolbar">
        <div className="coa-levels">
          <span className="coa-levels__label">{t("purchasing.status")}</span>
          <Dropdown
            value={status ?? ALL}
            onChange={(e) => setStatus(e.value === ALL ? null : (e.value as PurchaseRequestStatus))}
            options={[
              { label: t("purchasing.allStatuses"), value: ALL },
              ...STATUSES.map((s) => ({ label: t(`purchasing.requestStatus.${s}`), value: s })),
            ]}
          />
        </div>
      </div>

      {isPending ? (
        <PageSkeleton />
      ) : isError ? (
        <div className="erp-page">
          <p className="erp-page__error">{t("status.error")}</p>
          <button type="button" className="erp-button-link" onClick={() => void refetch()}>
            {t("actions.retry")}
          </button>
        </div>
      ) : (
        <>
          <DataGrid onRowClick={(e) => setViewId((e.data as PurchaseRequestSummary).id)} more={{ hasMore: hasNextPage, loading: isFetchingNextPage, error: isFetchNextPageError, onLoadMore: () => void fetchNextPage() }} value={requests} className="erp-table" stripedRows showGridlines size="small" emptyMessage={t("status.empty")}>
            <Column header={t("purchasing.number")} style={{ width: "13rem" }} body={(row: PurchaseRequestSummary) => <span className="coa-code">{row.number}</span>} />
            <Column header={t("purchasing.date")} style={{ width: "8rem" }} body={(row: PurchaseRequestSummary) => formatCalendarDate(row.createdAt, i18n.language)} />
            <Column header={t("created.warehouse")} body={(row: PurchaseRequestSummary) => (row.warehouseName ? localizedName({ name: row.warehouseName, nameAr: row.warehouseNameAr }, i18n.language) : "—")} />
            <Column header={t("purchasing.requests.notes")} body={(row: PurchaseRequestSummary) => row.rejectionReason ?? row.notes ?? ""} />
            <Column header={t("purchasing.lineCount")} style={{ width: "6rem" }} align="right" body={(row: PurchaseRequestSummary) => row.lineCount} />
            <Column header={t("purchasing.status")} style={{ width: "11rem" }} body={(row: PurchaseRequestSummary) => <RequestStatusTag status={row.status} hasOrderedQuantity={row.hasOrderedQuantity} />} />
            <Column
              header=""
              style={{ width: "24rem" }}
              body={(row: PurchaseRequestSummary) => {
                const onlyOrder = row.orders.length === 1 ? row.orders[0] : undefined;
                return (
                  <div className="erp-row-actions">
                    <Button label={t("purchasing.view")} size="small" text onClick={() => setViewId(row.id)} />
                    {onlyOrder ? (
                      <Button label={t("purchasing.requests.openOrder")} size="small" text onClick={() => void navigate(`/purchasing/orders/${onlyOrder.id}`)} />
                    ) : row.orders.length > 1 ? (
                      <Button label={t("purchasing.requests.openOrders", { count: row.orders.length })} size="small" text onClick={() => setViewId(row.id)} />
                    ) : null}
                    <Button
                      icon="pi pi-print"
                      rounded
                      text
                      size="small"
                      aria-label={t("actions.print")}
                      tooltip={t("actions.print")}
                      onClick={() => void exportReport(`/v1/purchase-requests/${row.id}/pdf`, { lang: i18n.language }, row.number, "print")}
                    />
                  </div>
                );
              }}
            />
          </DataGrid>
        </>
      )}

      {newOpen ? <NewRequestDialog visible={newOpen} onHide={closeNew} onCreated={(info, id) => setCreated({ ...info, onOpen: () => setViewId(id) })} /> : null}
      <CreatedDialog info={created} onHide={() => setCreated(null)} />
      <RequestDetailDialog id={viewId} onHide={() => setViewId(null)} />
    </div>
  );
}

const lineSchema = z.object({
  unitName:z.string().optional(),
  itemId: z.string().min(1, "required"),
  quantity: z.string().regex(/^\d{1,15}(\.\d{1,4})?$/, "positiveAmount").refine((v) => /[1-9]/.test(v), "positiveAmount"),
});
const requestSchema = z.object({
  warehouseId: z.string().min(1, "required"),
  notes: z.string(),
  lines: z.array(lineSchema).min(1, "atLeastOneLine"),
});
type RequestFormValues = z.infer<typeof requestSchema>;
const EMPTY_LINE = { itemId: "", quantity: "" };

function NewRequestDialog({ visible, onHide, onCreated }: { visible: boolean; onHide: () => void; onCreated: (info: CreatedInfo, requestId: string) => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { data: items } = useAllItems();
  const { data: warehouses } = useAllWarehouses();
  const {
    control,
    setValue,
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors },
  } = useForm<RequestFormValues>({ resolver: zodResolver(requestSchema), defaultValues: { warehouseId: "", notes: "", lines: [EMPTY_LINE] } });
  const values = watch();
  const draft = useDocumentDraft("purchase_request", values, reset, Boolean(values.warehouseId || values.notes || values.lines.some((line) => line.itemId || line.quantity)));
  const create = useCreatePurchaseRequest(draft.id);
  const { fields, append, remove } = useFieldArray({ control, name: "lines" });

  // A line the auto-new-line-on-Enter feature added but the user never touched — dropped silently
  // right before validation runs, instead of blocking the save button or forcing a manual delete.
  const isBlankLine = (l: RequestFormValues["lines"][number]): boolean => l.itemId === "" && l.quantity.trim() === "";
  const submitWithCleanup = (e: React.BaseSyntheticEvent): void => {
    const blankIndexes = watch("lines").reduce<number[]>((acc, l, i) => (isBlankLine(l) ? [...acc, i] : acc), []);
    if (blankIndexes.length > 0) remove(blankIndexes);
    void onSubmit(e);
  };

  useEffect(() => {
    if (!visible) return;
    create.reset();
    reset({ warehouseId: "", notes: "", lines: [EMPTY_LINE] });
    // Reset only when the dialog opens.
  }, [visible]);

  const onSubmit = handleSubmit(async (values) => {
    if (!await draft.save()) return;
    create.mutate(
      { warehouseId: values.warehouseId, ...(values.notes.trim() ? { notes: values.notes.trim() } : {}), lines: values.lines },
      {
        onSuccess: (saved) => {
          void draft.complete();
          const warehouse = warehouses?.find((w) => w.id === saved.warehouseId);
          onCreated({
            title: t("purchasing.requests.new"),
            headline: saved.number,
            rows: [
              { label: t("created.status"), value: t(`purchasing.requestStatus.${saved.status}`) },
              { label: t("created.warehouse"), value: warehouse ? localizedName(warehouse, i18n.language) : "" },
              { label: t("created.lines"), value: String(saved.lineCount) },
              { label: t("created.notes"), value: saved.notes ?? "" },
            ],
          }, saved.id);
          onHide();
        },
      },
    );
  });

  return (
    <Dialog header={t("purchasing.requests.new")} visible={visible} onHide={onHide} className="erp-dialog" modal style={{ width: "min(46rem, 96vw)" }}>
      <DraftBar draft={draft} />
      <form onSubmit={(e) => { e.preventDefault(); submitWithCleanup(e); }} noValidate className="erp-form">
        <div className="erp-field">
          <label htmlFor="prWarehouse">{t("created.warehouse")}</label>
          <Controller
            control={control}
            name="warehouseId"
            render={({ field }) => (
              <Dropdown
                inputId="prWarehouse"
                value={field.value || null}
                onChange={(e) => field.onChange((e.value as string | null) ?? "")}
                options={(warehouses ?? []).map((w) => ({ label: `${w.code} — ${localizedName(w, i18n.language)}`, value: w.id }))}
                filter
                placeholder={t("purchasing.requests.chooseWarehouse")}
                className={errors.warehouseId ? "p-invalid" : ""}
              />
            )}
          />
          {errors.warehouseId ? <small className="erp-field__error">{t("purchasing.requests.warehouseRequired")}</small> : null}
        </div>
        <div className="erp-field">
          <label htmlFor="prNotes">{t("purchasing.requests.notes")}</label>
          <InputTextarea id="prNotes" rows={2} {...register("notes")} />
        </div>
        <h3 className="erp-form__section-title">{t("purchasing.lines")}</h3>
        <div className="erp-lines">
          {fields.map((field, index) => (
            <div key={field.id} className="erp-lines__row">
              <Controller
                control={control}
                name={`lines.${index}.itemId`}
                render={({ field: f }) => (
                  <>
                    <DocumentItem items={items} id={f.value} invalid={!!errors.lines?.[index]?.itemId} onChange={selected=>{
                      f.onChange(selected.itemId);
                      setValue(`lines.${index}.unitName`,selected.unitName);

                    }}/>
                    <DocumentUnit items={items} id={f.value} name={watch(`lines.${index}.unitName`)} onChange={selected=>setValue(`lines.${index}.unitName`,selected.unitName,{shouldDirty:true})}/>
                  </>
                )}
              />
              <LineField label={t("purchasing.quantity")}><InputText
                placeholder={t("purchasing.quantity")}
                dir="ltr"
                {...register(`lines.${index}.quantity`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && index === fields.length - 1) {
                    e.preventDefault();
                    append(EMPTY_LINE);
                  }
                }}
                className={`erp-lines__amount${errors.lines?.[index]?.quantity ? " p-invalid" : ""}`}
              /></LineField>
              <Button type="button" icon="pi pi-trash" text severity="danger" aria-label={t("actions.removeLine")} onClick={() => remove(index)} disabled={fields.length <= 1} />
            </div>
          ))}
        </div>
        <Button type="button" data-erp-add-line label={t("actions.addLine")} icon="pi pi-plus" text onClick={() => append(EMPTY_LINE)} />
        {errors.lines?.root?.message ? <p className="erp-field__error">{t(`validation.${errors.lines.root.message}`)}</p> : null}
        {create.isError ? <p className="erp-auth-card__error">{t("purchasing.requests.createError")}</p> : null}
        <div className="erp-form__actions">
          <Button type="button" label={t("actions.cancel")} text onClick={onHide} />
          <Button type="submit" label={t("actions.save")} loading={create.isPending} disabled={!draft.ready} />
        </div>
      </form>
    </Dialog>
  );
}

export function RequestDetailDialog({ id, onHide }: { id: string | null; onHide: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const navigate = useNavigate();
  const { data, isPending } = usePurchaseRequest(id);
  // Partial approval only exists on requests reviewed after it was introduced; older ones show just what was asked.
  const showApproved = data?.lines.some((line) => line.approvedQuantity !== null) ?? false;
  const canReadOrders = can("purchase_order:read");
  return (
    <Dialog header={data?.number ?? t("purchasing.requests.title")} visible={id !== null} onHide={onHide} className="erp-dialog erp-dialog--wide" modal style={{ width: "min(56rem, 96vw)" }}>
      {isPending || !data ? (
        <PageSkeleton />
      ) : (
        <>
          <div className="erp-row-actions">
            <Button label={t("actions.exportPdf")} icon="pi pi-file-pdf" outlined onClick={() => void exportReport(`/v1/purchase-requests/${data.id}/pdf`, { lang: i18n.language }, data.number, "pdf")} />
            <Button label={t("actions.print")} icon="pi pi-print" outlined onClick={() => void exportReport(`/v1/purchase-requests/${data.id}/pdf`, { lang: i18n.language }, data.number, "print")} />
          </div>
          <p>
            <strong>{t("created.warehouse")}:</strong> {data.warehouseName ? localizedName({ name: data.warehouseName, nameAr: data.warehouseNameAr }, i18n.language) : "—"}
          </p>
          {data.notes ? <p>{data.notes}</p> : null}
          {data.rejectionReason ? <p className="erp-page__error">{data.rejectionReason}</p> : null}
          {data.orders.length > 0 ? (
            <div className="erp-row-actions">
              <strong>{t("purchasing.requests.linkedOrders")}:</strong>
              {data.orders.map((order) =>
                canReadOrders ? (
                  <Button key={order.id} label={order.number} size="small" text onClick={() => void navigate(`/purchasing/orders/${order.id}`)} />
                ) : (
                  <span key={order.id}>{order.number}</span>
                ),
              )}
            </div>
          ) : null}
          <DataGrid value={[...data.lines]} searchable={false} className="erp-table" stripedRows showGridlines size="small">
            <Column header={t("inventory.items.code")} body={(l: (typeof data.lines)[number]) => <span className="coa-code">{l.itemCode}</span>} />
            <Column header={t("inventory.items.displayName")} body={(l: (typeof data.lines)[number]) => localizedName({ name: l.itemName, nameAr: l.itemNameAr }, i18n.language)} />
            <Column header={t("purchasing.requestedQuantity")} align="right" body={(l: (typeof data.lines)[number]) => `${trimQuantity(l.quantity)} ${l.unit}`} />
            {showApproved ? <Column header={t("purchasing.approvedQuantity")} align="right" body={(l: (typeof data.lines)[number]) => (l.approvedQuantity === null ? "—" : `${trimQuantity(l.approvedQuantity)} ${l.unit}`)} /> : null}
            {showApproved ? <Column header={t("purchasing.orderedQuantity")} align="right" body={(l: (typeof data.lines)[number]) => `${trimQuantity(l.orderedQuantity)} ${l.unit}`} /> : null}
            {showApproved ? <Column header={t("purchasing.remainingQuantity")} align="right" body={(l: (typeof data.lines)[number]) => `${trimQuantity(l.remainingQuantity)} ${l.unit}`} /> : null}
          </DataGrid>
        </>
      )}
    </Dialog>
  );
}

export function RejectDialog({ id, closeRemaining = false, onHide }: { id: string | null; closeRemaining?: boolean; onHide: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const [reason, setReason] = useState("");
  const reject = useRejectPurchaseRequest();
  const title = closeRemaining ? t("purchasing.requests.closeRemaining") : t("purchasing.requests.reject");

  useEffect(() => {
    if (id !== null) {
      setReason("");
      reject.reset();
    }
    // Reset when opened for a request.
  }, [id]);

  return (
    <Dialog header={title} visible={id !== null} onHide={onHide} className="erp-dialog" modal style={{ width: "min(30rem, 96vw)" }}>
      <div className="erp-form">
        {closeRemaining ? <p className="erp-field__hint">{t("purchasing.requests.closeRemainingHint")}</p> : null}
        <div className="erp-field">
          <label htmlFor="rejectReason">{t("purchasing.requests.rejectReason")}</label>
          <InputTextarea id="rejectReason" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        {reject.isError ? <p className="erp-auth-card__error">{t("purchasing.requests.rejectError")}</p> : null}
        <div className="erp-form__actions">
          <Button type="button" label={t("actions.cancel")} text onClick={onHide} />
          <Button
            type="button"
            label={title}
            severity="danger"
            disabled={reason.trim() === ""}
            loading={reject.isPending}
            onClick={() => id && reject.mutate({ id, reason: reason.trim() }, { onSuccess: onHide })}
          />
        </div>
      </div>
    </Dialog>
  );
}
