import { ImportButton } from "../../shared/ui/imports/ImportButton";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Column } from "primereact/column";
import { DataGrid } from "../../shared/ui/DataGrid";
import { TabView, TabPanel } from "primereact/tabview";
import { InputSwitch } from "primereact/inputswitch";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { usePermissions } from "../../shared/auth/use-permissions";
import { localizedName } from "../../shared/lib/localized-name";
import { useDebouncedValue } from "../../shared/lib/use-debounced-value";
import { CopyId } from "../../shared/ui/CopyId";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { CreatedDialog, type CreatedInfo } from "../../shared/ui/CreatedDialog";
import { PartyFormDialog } from "./PartyFormDialog";
import { partyKindIcon } from "./party-kind";
import { useParties, type PartyKind, type PartySummary } from "./use-parties";
import { AttachmentsButton } from "../attachments/AttachmentsButton";

const LEGACY_KINDS = new Set(["COMPANY", "PERSON", "OTHER"]);

const TABS: { kind: PartyKind | null; labelKey: string; icon: string }[] = [
  { kind: "SUPPLIER", labelKey: "parties.tabs.suppliers", icon: "pi pi-truck" },
  { kind: "CUSTOMER", labelKey: "parties.tabs.customers", icon: "pi pi-shopping-bag" },
  { kind: "EMPLOYEE", labelKey: "parties.tabs.employees", icon: "pi pi-id-card" },
  { kind: null, labelKey: "parties.tabs.others", icon: "pi pi-tag" },
];

function PartiesTab({
  kind,
  defaultKind,
  initialQuery,
}: {
  kind: PartyKind | null;
  defaultKind: PartyKind;
  initialQuery: string;
}): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const recordId = params.get("view");
  const [query, setQuery] = useState(initialQuery);
  const [created, setCreated] = useState<CreatedInfo | null>(null);
  const [includeInactive, setIncludeInactive] = useState(false);
  const [dialogParty, setDialogParty] = useState<PartySummary | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const debouncedQuery = useDebouncedValue(query);
  const { data, isPending, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useParties({
    q: recordId ? "" : debouncedQuery,
    ...(recordId ? {recordId} : {}),
    kind,
    includeInactive: !!recordId || includeInactive,
  });
  // The "others" tab (kind=null) shows only legacy kinds not covered by the main tabs.
  const parties = (data?.pages.flatMap((page) => page.data) ?? []).filter(
    (p) => kind !== null || LEGACY_KINDS.has(p.kind),
  );

  const openDialog = (party: PartySummary | null): void => {
    setDialogParty(party);
    setDialogOpen(true);
  };

  return (
    <div>
      <div className="erp-page__header" style={{ marginBlockEnd: "1rem" }}>
        <div className="coa-toolbar" style={{ flex: 1 }}>
          {recordId ? <button className="erp-button-link" type="button" onClick={()=>setParams(kind ? {kind} : {kind:"OTHER"}, {replace:true})}>{t("shell.showAll")}</button> : <div className="coa-search">
            <InputText
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("parties.searchPlaceholder")}
              aria-label={t("parties.searchPlaceholder")}
            />
          </div>}
          <div className="coa-levels">
            <label className="coa-levels" htmlFor={`partiesInactive-${kind}`}>
              <InputSwitch disabled={!!recordId} inputId={`partiesInactive-${kind}`} checked={!!recordId || includeInactive} onChange={(e) => setIncludeInactive(Boolean(e.value))} />
              <span className="coa-levels__label">{t("parties.showInactive")}</span>
            </label>
          </div>
        </div>
        <div className="erp-page__header-actions">
          {can("party:create") ? <ImportButton kind="parties" /> : null}
          <PermissionButton
            allowed={can("party:create")}
            label={t("parties.add")}
            icon="pi pi-plus"
            onClick={() => openDialog(null)}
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
          <DataGrid onRowClick={can("party:update") ? (e) => openDialog(e.data as PartySummary) : undefined} more={{ hasMore: hasNextPage, loading: isFetchingNextPage, error: isFetchNextPageError, onLoadMore: () => void fetchNextPage() }}
            searchable={false}
            value={parties}
            className="erp-table"
            stripedRows
            showGridlines
            size="small"
            emptyMessage={query.trim() ? t("parties.noResults") : t("status.empty")}
          >
            <Column
              header={t("parties.name")}
              body={(row: PartySummary) => (
                <span className="coa-cell" style={{ paddingInlineStart: 0 }}>
                  <i className={`${partyKindIcon(row.kind)} coa-icon`} aria-hidden="true" />
                  <span className="coa-name">{localizedName(row, i18n.language)}</span>
                  {row.kind === "CUSTOMER_SUPPLIER" ? <Tag value={t("parties.kinds.CUSTOMER_SUPPLIER")} severity="info" /> : null}
                </span>
              )}
            />
            <Column
              header={t("parties.id")}
              style={{ width: "8rem" }}
              headerClassName="coa-col-hide-sm"
              bodyClassName="coa-col-hide-sm"
              body={(row: PartySummary) => <CopyId value={row.ref} uuid={row.id} />}
            />
            <Column
              header={t("parties.phone")}
              headerClassName="coa-col-hide-sm"
              bodyClassName="coa-col-hide-sm"
              body={(row: PartySummary) => (row.phone ? <span className="coa-code">{row.phone}</span> : null)}
            />
            <Column
              header={t("parties.email")}
              headerClassName="coa-col-hide-sm"
              bodyClassName="coa-col-hide-sm"
              body={(row: PartySummary) => (row.email ? <span className="coa-code">{row.email}</span> : null)}
            />
            <Column
              header={t("parties.status")}
              style={{ width: "8rem" }}
              body={(row: PartySummary) => (
                <Tag value={row.isActive ? t("parties.active") : t("parties.inactive")} severity={row.isActive ? "success" : "warning"} />
              )}
            />
            <Column
              header=""
              style={{ width: "8rem" }}
              body={(row: PartySummary) => (
                <PermissionButton
                  allowed={can("party:update")}
                  label={t("parties.edit")}
                  icon="pi pi-pencil"
                  text
                  size="small"
                  onClick={() => openDialog(row)}
                />
              )}
            />
            <Column header="" style={{ width: "4rem" }} body={(row: PartySummary) => <AttachmentsButton ownerType="PARTY" ownerId={row.id} label={row.name} />} />
          </DataGrid>
        </>
      )}

      <PartyFormDialog party={dialogParty} visible={dialogOpen} onHide={() => setDialogOpen(false)} onCreated={setCreated} defaultKind={defaultKind} />
      <CreatedDialog info={created} onHide={() => setCreated(null)} />
    </div>
  );
}

export function PartiesPage(): React.JSX.Element {
  const [params, setParams] = useSearchParams();
  const kind = params.get("kind");
  const index = kind === "CUSTOMER_SUPPLIER" ? 0 : TABS.findIndex(tab => tab.kind === kind);
  const { t } = useTranslation();
  const ref = params.get("q") ?? "";
  const initialQuery = /^PRT-\d+$/.test(ref) ? ref : "";

  return (
    <div className="erp-page">
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("parties.title")}</h1>
          <p className="erp-page__subtitle">{t("parties.subtitle")}</p>
        </div>
      </div>

      <TabView key={initialQuery} className="erp-tabs" activeIndex={!kind ? 0 : index < 0 ? TABS.length-1 : index} onTabChange={e=>setParams({kind:TABS[e.index]?.kind ?? "OTHER"},{replace:true})}>
        {TABS.map((tab) => (
          <TabPanel key={tab.kind ?? "others"} header={t(tab.labelKey)} leftIcon={`${tab.icon} me-2`}>
            <PartiesTab kind={tab.kind} defaultKind={tab.kind ?? "COMPANY"} initialQuery={tab.kind === kind ? initialQuery : ""} />
          </TabPanel>
        ))}
      </TabView>
    </div>
  );
}
