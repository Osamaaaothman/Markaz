import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { Column } from "primereact/column";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useCurrentUser } from "../../shared/auth/use-current-user";
import { formatCalendarDate, toDateOnlyIsoString } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { useDebouncedValue } from "../../shared/lib/use-debounced-value";
import { DataGrid } from "../../shared/ui/DataGrid";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { exportFile } from "../accounting/export-report";
import type { GoodsReceiptSummary, useGoodsReceipts } from "./use-goods-receipts";
import type { StockIssueSummary, useStockIssues } from "./use-stock-issues";
import { useAllWarehouses } from "./use-warehouses";
import "./stock-documents.css";

type Doc = GoodsReceiptSummary | StockIssueSummary;
type FileAction = "xlsx" | "pdf" | "print";

export function useStockFilters() {
  const [search, setSearch] = useState("");
  const [warehouseId, setWarehouse] = useState<string | null>(null);
  const [from, setFrom] = useState<Date | null>(null);
  const [to, setTo] = useState<Date | null>(null);
  const term = useDebouncedValue(search.trim());
  const params = {
    ...(term ? { search: term } : {}),
    ...(warehouseId ? { warehouseId } : {}),
    ...(from ? { from: toDateOnlyIsoString(from) } : {}),
    ...(to ? { to: toDateOnlyIsoString(to) } : {}),
  };
  return { search, setSearch, from, setFrom, to, setTo, warehouseId, setWarehouse, params, typing: search.trim() !== term };
}

function Lines({ doc }: { doc: Doc }) {
  const { t, i18n } = useTranslation();
  return (
    <table className="stock-lines" aria-label={doc.number}>
      <thead><tr>
        <th>{t("inventory.items.code")}</th>
        <th>{t("inventory.items.displayName")}</th>
        <th>{t("inventory.items.unit")}</th>
        <th>{t("purchasing.quantity")}</th>
        <th>{t("inventory.movements.unitCost")}</th>
        <th>{t("inventory.stockLevels.value")}</th>
      </tr></thead>
      <tbody>{doc.lines.map((line) => (
        <tr key={line.lineNumber}>
          <td><bdi className="coa-code">{line.itemCode}</bdi></td>
          <td><bdi>{localizedName({ name: line.itemName, nameAr: line.itemNameAr }, i18n.language)}</bdi></td>
          <td><bdi>{line.unit}</bdi></td>
          <td><bdi dir="ltr">{line.quantity}</bdi></td>
          <td><bdi dir="ltr">{line.unitCost}</bdi></td>
          <td><bdi dir="ltr">{line.value}</bdi></td>
        </tr>
      ))}</tbody>
    </table>
  );
}

interface ListProps {
  kind: "goods-receipts" | "stock-issues";
  filters: ReturnType<typeof useStockFilters>;
  query: ReturnType<typeof useGoodsReceipts> | ReturnType<typeof useStockIssues>;
}

export function StockDocumentsList({ kind, filters, query }: ListProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can } = usePermissions();
  const currency = useCurrentUser().data?.companyDefaultCurrency ?? "SAR";
  const { data: warehouses } = useAllWarehouses();
  const [busy, setBusy] = useState<FileAction | null>(null);
  const [failed, setFailed] = useState(false);
  const receipts = kind === "goods-receipts";
  const create = can(receipts ? "goods_receipt:create" : "stock_issue:create");
  const createLabel = t(receipts ? "inventory.goodsReceipt.title" : "inventory.stockIssue.title");
  const add = () => void navigate(`/inventory/${kind}/new`);
  const rows = query.data?.pages.flatMap<Doc>((page) => page.data) ?? [];
  const exportDocs = async (action: FileAction) => {
    const format = action === "print" ? "pdf" : action;
    setBusy(action);
    setFailed(false);
    try {
      await exportFile(`/v1/${kind}/export`, {
        ...filters.params, format, lang: i18n.language.startsWith("ar") ? "ar" : "en",
      }, `${kind}.${format}`, action === "print" ? "print" : "download");
    } catch {
      setFailed(true);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="erp-page erp-page--wide">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t(receipts ? "inventory.goodsReceipt.listTitle" : "inventory.stockIssue.listTitle")}</h1>
          <p className="erp-page__subtitle">{t(receipts ? "inventory.goodsReceipt.listSubtitle" : "inventory.stockIssue.listSubtitle")}</p>
        </div>
        <PermissionButton allowed={create} label={createLabel} icon="pi pi-plus" onClick={add} />
      </div>
      <div className="stock-list-filters">
        <div className="erp-field">
          <label htmlFor="stockSearch">{t("stockLists.search")}</label>
          <InputText id="stockSearch" type="search" maxLength={150} placeholder={t("stockLists.searchHint")}
            value={filters.search} onChange={(e) => filters.setSearch(e.target.value)} />
        </div>
        <div className="erp-field">
          <label htmlFor="stockWarehouse">{t("inventory.stockLevels.warehouse")}</label>
          <Dropdown inputId="stockWarehouse" value={filters.warehouseId} showClear filter
            placeholder={t("inventory.stockLevels.allWarehouses")}
            options={(warehouses ?? []).map((w) => ({ label: localizedName(w, i18n.language), value: w.id }))}
            onChange={(e) => filters.setWarehouse(typeof e.value === "string" ? e.value : null)} />
        </div>
        <div className="erp-field">
          <label htmlFor="stockFrom">{t("accounting.incomeStatement.from")}</label>
          <Calendar inputId="stockFrom" value={filters.from} maxDate={filters.to ?? undefined} dateFormat="yy-mm-dd" showButtonBar onChange={(e) => filters.setFrom(e.value ?? null)} />
        </div>
        <div className="erp-field">
          <label htmlFor="stockTo">{t("accounting.incomeStatement.to")}</label>
          <Calendar inputId="stockTo" value={filters.to} minDate={filters.from ?? undefined} dateFormat="yy-mm-dd" showButtonBar onChange={(e) => filters.setTo(e.value ?? null)} />
        </div>
      </div>
      {failed ? <p role="alert" className="erp-page__error">{t("stockLists.error")}</p> : null}
      {query.isPending ? <PageSkeleton /> : query.isError && !query.isFetchNextPageError ? (
        <div className="erp-page__error">
          {t("status.error")} <button type="button" className="erp-button-link" onClick={() => void query.refetch()}>{t("actions.retry")}</button>
        </div>
      ) : (
        <DataGrid
          value={rows} searchable={false} stripedRows showGridlines size="small"
          emptyMessage={t("status.empty")} emptyAction={{ allowed: create, label: createLabel, onClick: add }}
          more={{ hasMore: query.hasNextPage, loading: query.isFetchingNextPage, error: query.isFetchNextPageError, onLoadMore: () => void query.fetchNextPage() }}
          onRowClick={(e) => void navigate(`/inventory/${kind}/${(e.data as Doc).id}`)}
          rowExpansionTemplate={(row) => <Lines doc={row as Doc} />}
          toolbar={<div className="erp-export-buttons">
            {(["xlsx", "pdf", "print"] as const).map((action) => (
              <Button key={action} type="button" outlined
                icon={action === "xlsx" ? "pi pi-file-excel" : action === "pdf" ? "pi pi-file-pdf" : "pi pi-print"}
                label={action === "xlsx" ? t("stockLists.excel") : action === "pdf" ? t("actions.exportPdf") : t("actions.print")}
                loading={busy === action} disabled={busy !== null || !rows.length || filters.typing}
                onClick={() => void exportDocs(action)} />
            ))}
          </div>}
        >
          <Column expander style={{ width: "3rem" }} />
          <Column header={t("purchasing.number")} body={(r: Doc) =>
            <Link className="erp-button-link coa-code" to={`/inventory/${kind}/${r.id}`}><bdi>{r.number}</bdi></Link>} />
          <Column header={t("inventory.goodsReceipt.documentDate")} body={(r: Doc) => formatCalendarDate(r.documentDate, i18n.language)} />
          <Column header={t("inventory.stockLevels.warehouse")} body={(r: Doc) => <bdi>{localizedName({ name: r.warehouseName, nameAr: r.warehouseNameAr }, i18n.language)}</bdi>} />
          {receipts ? <Column header={t("purchasing.supplier")} body={(r: GoodsReceiptSummary) =>
            r.partyName ? <bdi>{localizedName({ name: r.partyName, nameAr: r.partyNameAr }, i18n.language)}</bdi> : "—"} />
            : <Column header={t("documents.costCenter")} body={(r: StockIssueSummary) => <bdi>{r.costCenterRef}</bdi>} />}
          {receipts ? <Column header={t("documents.purchaseOrder")} body={(r: GoodsReceiptSummary) => <bdi>{r.purchaseOrderNumber ?? "—"}</bdi>} /> : null}
          <Column header={t("inventory.stockCount.lineCount")} body={(r: Doc) => r.lineCount} />
          <Column header={t("documents.totalValue")} body={(r: Doc) => <bdi>{formatMoney(r.totalValue, currency)}</bdi>} />
        </DataGrid>
      )}
    </div>
  );
}
