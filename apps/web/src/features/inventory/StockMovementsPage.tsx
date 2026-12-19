import { useNavigate, useSearchParams } from "react-router-dom";
import { documentPath } from "../../shared/lib/document-path";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { Column } from "primereact/column";
import { DataGrid } from "../../shared/ui/DataGrid";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { Dialog } from "primereact/dialog";
import { ExportButtons } from "../../shared/ui/ExportButtons";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useCurrentUser } from "../../shared/auth/use-current-user";
import { exportReport, type ExportFormat } from "../accounting/export-report";
import { formatCalendarDate, toDateOnlyIsoString } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PartyPicker, type PartyLike } from "../accounting/PartyPicker";
import { useAllItems } from "./use-items";
import { useAllWarehouses } from "./use-warehouses";

type MovementType = "RECEIPT" | "ISSUE" | "COUNT_ADJUSTMENT" | "RETURN" | "COST_ADJUSTMENT";

interface MovementEntry {
  readonly id: string;
  readonly date: string;
  readonly itemId: string;
  readonly itemCode: string;
  readonly itemName: string;
  readonly itemNameAr: string | null;
  readonly baseUnit: string;
  readonly warehouseName: string;
  readonly warehouseNameAr: string | null;
  readonly movementType: MovementType;
  readonly quantity: string;
  readonly unitCost: string;
  readonly value: string;
  readonly sourceDocumentType: string;
  readonly partyName: string | null;
  readonly partyNameAr: string | null;
  readonly journalEntryId: string | null;
  readonly entryNumber: string;
}

interface Page {
  readonly data: readonly MovementEntry[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

const ALL = "ALL";
const TYPES: readonly MovementType[] = ["RECEIPT", "ISSUE", "COUNT_ADJUSTMENT", "RETURN", "COST_ADJUSTMENT"];

// The stock card: every movement of every item. Read-only — movements are written only by the posting
// documents (receipt, issue, count, sales invoice), so there is nothing to edit here.
export function StockMovementsPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const { data: currentUser } = useCurrentUser();
  const currency = currentUser?.companyDefaultCurrency ?? "SAR";
  const { data: items } = useAllItems();
  const { data: warehouses } = useAllWarehouses();

  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [itemId, setItemId] = useState<string | null>(params.get("itemId"));
  const [warehouseId, setWarehouseId] = useState<string | null>(params.get("warehouseId"));
  const [customer, setCustomer] = useState<PartyLike | null>(null);
  const [supplier, setSupplier] = useState<PartyLike | null>(null);
  const [type, setType] = useState<MovementType | null>(null);
  const [from, setFrom] = useState<Date | null>(null);
  const [to, setTo] = useState<Date | null>(null);
  const [exportScope, setExportScope] = useState<"filtered" | "all">("filtered");
  const [selectedMovement, setSelectedMovement] = useState<MovementEntry | null>(null);
  const [exportError, setExportError] = useState(false);

  const openMovement = (row: MovementEntry): void => {
    const journal = row.journalEntryId && can("journal_entry:read") && documentPath("journal_entry", row.journalEntryId);
    if (journal) void navigate(journal);
    else {
      setExportError(false);
      setSelectedMovement(row);
    }
  };

  const filters: Record<string, string> = {
    ...(customer ? { customerId: customer.id } : {}),
    ...(supplier ? { supplierId: supplier.id } : {}),
    ...(itemId ? { itemId } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(type ? { movementType: type } : {}),
    ...(from ? { from: toDateOnlyIsoString(from) } : {}),
    ...(to ? { to: toDateOnlyIsoString(to) } : {}),
  };

  const { data, isPending, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery({
    queryKey: ["stockMovements", filters],
    queryFn: async ({ pageParam }) =>
      (await apiClient.get<Page>("/v1/stock-movements", { params: { ...filters, limit: "50", ...(pageParam ? { cursor: pageParam } : {}) } })).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 10_000,
    enabled: can("stock:read"),
  });
  const rows = data?.pages.flatMap((p) => p.data) ?? [];

  const exportMovements = async (format: ExportFormat, row?: MovementEntry): Promise<void> => {
    setExportError(false);
    try {
      const params = row ? { movementId: row.id } : exportScope === "all" ? {} : filters;
      await exportReport("/v1/stock-movements/export", { ...params, lang: i18n.language.startsWith("ar") ? "ar" : "en" }, row ? `stock-movement-${row.id}` : "stock-movements", format);
    } catch {
      setExportError(true);
    }
  };

  return (
    <div className="erp-page erp-page--wide">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("inventory.movements.title")}</h1>
          <p className="erp-page__subtitle">{t("inventory.movements.subtitle")}</p>
        </div>
        <div className="erp-page__header-actions">
          <div className="erp-field">
            <label htmlFor="mvExportScope">{t("inventory.movements.exportScope")}</label>
            <Dropdown inputId="mvExportScope" value={exportScope} onChange={(e) => setExportScope(e.value as "filtered" | "all")}
              options={[{ value: "filtered", label: t("inventory.movements.exportFiltered") }, { value: "all", label: t("inventory.movements.exportAll") }]} />
          </div>
          <ExportButtons onExport={(format) => exportMovements(format)} />
        </div>
      </div>

      <p className="erp-field__hint">{t("inventory.movements.exportHint")}</p>
      {exportError ? <p role="alert" className="erp-page__error">{t("inventory.movements.exportError")}</p> : null}

      <div className="erp-form__row">
        <div className="erp-field">
          <label htmlFor="mvItem">{t("inventory.movements.item")}</label>
          <Dropdown
            inputId="mvItem"
            value={itemId ?? ALL}
            onChange={(e) => setItemId(e.value === ALL ? null : (e.value as string))}
            options={[{ label: t("inventory.movements.allItems"), value: ALL }, ...(items ?? []).map((i) => ({ label: `${i.code} — ${localizedName(i, i18n.language)}`, value: i.id }))]}
            filter
          />
        </div>
        <div className="erp-field">
          <label htmlFor="mvWarehouse">{t("inventory.stockLevels.warehouse")}</label>
          <Dropdown
            inputId="mvWarehouse"
            value={warehouseId ?? ALL}
            onChange={(e) => setWarehouseId(e.value === ALL ? null : (e.value as string))}
            options={[{ label: t("inventory.stockLevels.allWarehouses"), value: ALL }, ...(warehouses ?? []).map((w) => ({ label: localizedName(w, i18n.language), value: w.id }))]}
          />
        </div>
        <div className="erp-field">
          <label htmlFor="mvType">{t("inventory.movements.type")}</label>
          <Dropdown
            inputId="mvType"
            value={type ?? ALL}
            onChange={(e) => setType(e.value === ALL ? null : (e.value as MovementType))}
            options={[{ label: t("inventory.movements.allTypes"), value: ALL }, ...TYPES.map((x) => ({ label: t(`inventory.movements.types.${x}`), value: x }))]}
          />
        </div>
        <div className="erp-field">
          <label htmlFor="mvFrom">{t("accounting.incomeStatement.from")}</label>
          <Calendar inputId="mvFrom" value={from} onChange={(e) => setFrom(e.value ?? null)} dateFormat="yy-mm-dd" showButtonBar />
        </div>
        <div className="erp-field">
          <label htmlFor="mvTo">{t("accounting.incomeStatement.to")}</label>
          <Calendar inputId="mvTo" value={to} onChange={(e) => setTo(e.value ?? null)} dateFormat="yy-mm-dd" showButtonBar />
        </div>
      </div>

      {can("party:read") ? (
        <div className="erp-form__row">
          <div className="erp-field">
            <label htmlFor="mvCustomer">{t("sales.customer")}</label>
            <PartyPicker excludeEmployees placeholder={t("stockLists.allCustomers")} inputId="mvCustomer" current={customer} value={customer?.id ?? null} onChange={setCustomer} />
          </div>
          <div className="erp-field">
            <label htmlFor="mvSupplier">{t("purchasing.supplier")}</label>
            <PartyPicker excludeEmployees placeholder={t("stockLists.allSuppliers")} inputId="mvSupplier" current={supplier} value={supplier?.id ?? null} onChange={setSupplier} />
          </div>
          {customer && supplier ? <span className="erp-field__hint">{t("stockLists.eitherParty")}</span> : null}
        </div>
      ) : null}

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
          <DataGrid onRowClick={(event) => openMovement(event.data as MovementEntry)} more={{ hasMore: hasNextPage, loading: isFetchingNextPage, error: isFetchNextPageError, onLoadMore: () => void fetchNextPage() }} value={rows} searchable={false} className="erp-table" stripedRows showGridlines size="small" emptyMessage={t("status.empty")}>
            <Column header={t("inventory.movements.exportRow")} style={{ width: "9rem" }} body={(r: MovementEntry) => <Button type="button" icon="pi pi-download" text label={t("inventory.movements.exportRow")} onClick={() => { setExportError(false); setSelectedMovement(r); }} />} />
            <Column header={t("inventory.movements.date")} style={{ width: "9rem" }} body={(r: MovementEntry) => formatCalendarDate(r.date, i18n.language)} />
            <Column header={t("inventory.items.code")} style={{ width: "9rem" }} body={(r: MovementEntry) => <span className="coa-code">{r.itemCode}</span>} />
            <Column header={t("inventory.items.displayName")} body={(r: MovementEntry) => localizedName({ name: r.itemName, nameAr: r.itemNameAr }, i18n.language)} />
            <Column header={t("inventory.stockLevels.warehouse")} body={(r: MovementEntry) => localizedName({ name: r.warehouseName, nameAr: r.warehouseNameAr }, i18n.language)} />
            <Column
              header={t("inventory.movements.type")}
              style={{ width: "10rem" }}
              body={(r: MovementEntry) => <Tag value={t(`inventory.movements.types.${r.movementType}`)} severity={Number(r.quantity) >= 0 ? "success" : "warning"} />}
            />
            <Column header={t("inventory.movements.source")} body={(r: MovementEntry) => t(`inventory.movements.sources.${r.sourceDocumentType}`, r.sourceDocumentType)} />
            <Column header={t("inventory.movements.party")} body={(r: MovementEntry) => r.partyName ? localizedName({ name: r.partyName, nameAr: r.partyNameAr }, i18n.language) : "—"} />
            <Column header={t("inventory.movements.entry")} style={{ width: "9rem" }} body={(r: MovementEntry) => <span className="coa-code">{r.entryNumber}</span>} />
            <Column header={t("purchasing.quantity")} align="right" body={(r: MovementEntry) => <strong><bdi dir="ltr">{r.quantity}</bdi> <bdi>{r.baseUnit}</bdi></strong>} />
            <Column header={t("inventory.movements.unitCost")} align="right" body={(r: MovementEntry) => formatMoney(r.unitCost, currency)} />
            <Column header={t("inventory.stockLevels.value")} align="right" body={(r: MovementEntry) => formatMoney(r.value, currency)} />
          </DataGrid>
        </>
      )}
      <Dialog header={t("inventory.movements.exportRow")} visible={selectedMovement !== null} onHide={() => setSelectedMovement(null)} className="erp-dialog" modal>
        {selectedMovement ? <>
          <p>{selectedMovement.itemCode} — {localizedName({ name: selectedMovement.itemName, nameAr: selectedMovement.itemNameAr }, i18n.language)}</p>
          <p>{t("inventory.movements.entry")}: <bdi>{selectedMovement.entryNumber}</bdi> · {t("purchasing.quantity")}: <bdi dir="ltr">{selectedMovement.quantity}</bdi> <bdi>{selectedMovement.baseUnit}</bdi></p>
          <ExportButtons onExport={(format) => exportMovements(format, selectedMovement)} />
          {exportError ? <p role="alert" className="erp-page__error">{t("inventory.movements.exportError")}</p> : null}
        </> : null}
      </Dialog>
    </div>
  );
}
