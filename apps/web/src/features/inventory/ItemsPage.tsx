import { GroupPicker, groupPaths } from "./GroupPicker";
import { useGroups, useItemGroupCounts } from "./use-items";
import { itemGroupTree } from "./item-group-tree";
import { ItemGroupBrowser } from "./ItemGroupBrowser";
import "./item-groups.css";
import { useSearchParams } from "react-router-dom";
import { ImportButton } from "../../shared/ui/imports/ImportButton";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Column } from "primereact/column";
import { DataGrid } from "../../shared/ui/DataGrid";
import { ApiImage } from "../../shared/ui/ApiImage";
import { InputSwitch } from "primereact/inputswitch";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { usePermissions } from "../../shared/auth/use-permissions";
import { localizedName } from "../../shared/lib/localized-name";
import { useDebouncedValue } from "../../shared/lib/use-debounced-value";
import { CopyId } from "../../shared/ui/CopyId";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { PermissionButton } from "../../shared/ui/PermissionButton";
import { ItemFormDialog } from "./ItemFormDialog";
import { useItems, type ItemSummary } from "./use-items";

export function ItemsPage(): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const [params, setParams] = useSearchParams();
  const recordId = params.get("view");
  const [query, setQuery] = useState("");
  const [includeInactive, setIncludeInactive] = useState(false);
  const groups = useGroups();
  const requestedId = !recordId ? params.get("group") : null;
  const direct = !recordId && params.get("direct") === "1";
  const groupId = groups.data?.some((g) => g.id === requestedId) ? requestedId : null;
  const paths = useMemo(() => groupPaths(groups.data ?? []), [groups.data]);
  const hasChildren = groups.data?.some((g) => g.parentId === groupId);
  const currentView = useRef<HTMLDivElement>(null);
  const selectedGroup = !!groupId && (!hasChildren || direct);
  const ungrouped = direct && !requestedId;
  const showTable = !!recordId || (groups.isSuccess && (selectedGroup || ungrouped));
  const navigate = (id: string | null, onlyDirect = false) => {
    const page = currentView.current;
    if (page && page.getBoundingClientRect().top < 0) page.scrollIntoView({ block: "start" });
    setParams({ ...(id ? { group: id } : {}), ...(onlyDirect ? { direct: "1" } : {}) });
  };
  const [dialogItem, setDialogItem] = useState<ItemSummary | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const debouncedQuery = useDebouncedValue(query.trim());
  const counts = useItemGroupCounts(debouncedQuery, includeInactive, !recordId);
  const tree = useMemo(
    () => itemGroupTree(groups.data ?? [], counts.data ?? []),
    [groups.data, counts.data],
  );
  const parentId = direct ? groupId : (tree.byId.get(groupId ?? "")?.parentId ?? null);
  const parentName = tree.byId.get(parentId ?? "")?.name ?? t("packs.all");
  const {
    data,
    isPending,
    isError,
    refetch,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
  } = useItems(
    {
      ...(groupId && !recordId ? { groupId } : {}),
      ...(direct ? { groupScope: "direct" } : {}),
      q: recordId ? "" : debouncedQuery,
      ...(recordId ? { recordId } : {}),
      includeInactive: !!recordId || includeInactive,
    },
    showTable,
  );
  const items = data?.pages.flatMap((page) => page.data) ?? [];

  const openDialog = (item: ItemSummary | null): void => {
    setDialogItem(item);
    setDialogOpen(true);
  };

  return (
    <div className="erp-page item-groups-page" ref={currentView}>
      <div className="erp-page__header">
        <div>
          <h1 className="erp-page__title">{t("inventory.items.title")}</h1>
          <p className="erp-page__subtitle">{t("inventory.items.subtitle")}</p>
        </div>
        <div className="erp-page__header-actions">
          {can("item:create") ? <ImportButton kind="items" /> : null}
          <PermissionButton
            allowed={can("item:create")}
            label={t("inventory.items.add")}
            icon="pi pi-plus"
            onClick={() => openDialog(null)}
          />
        </div>
      </div>

      <div className="coa-toolbar">
        {recordId ? (
          <button
            className="erp-button-link"
            type="button"
            onClick={() => setParams({}, { replace: true })}
          >
            {t("shell.showAll")}
          </button>
        ) : (
          <div className="coa-search">
            <i className="pi pi-search" aria-hidden="true" />
            <InputText
              type="search"
              maxLength={100}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("packs.search")}
              aria-label={t("packs.search")}
            />
          </div>
        )}
        {!recordId && (
          <GroupPicker
            value={groupId}
            onChange={(id) => {
              setQuery("");
              navigate(id);
            }}
            manage
            actionsOnly
          />
        )}
        <label className="coa-levels" htmlFor="itemsInactive">
          <InputSwitch
            disabled={!!recordId}
            inputId="itemsInactive"
            checked={!!recordId || includeInactive}
            onChange={(e) => setIncludeInactive(Boolean(e.value))}
          />
          <span className="coa-levels__label">{t("inventory.items.showInactive")}</span>
        </label>
      </div>

      {!recordId && (groups.isPending || (!showTable && counts.isPending)) ? (
        <PageSkeleton />
      ) : !recordId && (groups.isError || (!showTable && counts.isError)) ? (
        <div role="alert">
          <p className="erp-page__error">{t("status.error")}</p>
          <button
            type="button"
            className="erp-button-link"
            onClick={() => {
              if (groups.isError) void groups.refetch();
              if (counts.isError) void counts.refetch();
            }}
          >
            {t("actions.retry")}
          </button>
        </div>
      ) : (
        !recordId && (
          <ItemGroupBrowser
            tree={tree}
            groupId={groupId}
            direct={direct && showTable}
            showTable={showTable}
            query={debouncedQuery}
            clearSearch={() => setQuery("")}
            navigate={navigate}
            countsReady={counts.isSuccess}
          />
        )
      )}
      {showTable &&
        (isPending ? (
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
            <DataGrid
              {...(can("item:update")
                ? {
                    onRowClick: (event: { data: unknown }) => openDialog(event.data as ItemSummary),
                  }
                : {})}
              more={{
                hasMore: hasNextPage,
                loading: isFetchingNextPage,
                error: isFetchNextPageError,
                onLoadMore: () => void fetchNextPage(),
              }}
              searchable={false}
              value={items}
              className="erp-table"
              stripedRows
              showGridlines
              size="small"
              emptyMessage={t("status.empty")}
            >
              <Column
                header=""
                style={{ width: "4rem" }}
                body={(row: ItemSummary) => (
                  <ApiImage
                    path={row.pictureId ? `/v1/items/${row.id}/picture` : null}
                    version={row.pictureId}
                    className="mk-thumb"
                    fallback={
                      <span className="mk-thumb mk-thumb--empty">
                        <i className="pi pi-image" aria-hidden="true" />
                      </span>
                    }
                  />
                )}
              />
              <Column
                field="code"
                header={t("inventory.items.code")}
                style={{ width: "8rem" }}
                body={(row: ItemSummary) => <span className="coa-code">{row.code}</span>}
              />
              <Column
                header={t("inventory.items.displayName")}
                style={{ minWidth: "11rem" }}
                body={(row: ItemSummary) => (
                  <span className="coa-name">{localizedName(row, i18n.language)}</span>
                )}
              />
              <Column
                header={t("packs.group")}
                style={{ minWidth: "9rem" }}
                body={(row: ItemSummary) => <bdi>{paths.get(row.groupId ?? "") ?? "—"}</bdi>}
              />
              <Column field="unit" header={t("inventory.items.unit")} style={{ width: "6rem" }} />
              <Column
                header={t("inventory.items.reorderPoint")}
                style={{ width: "8rem" }}
                align="right"
                body={(row: ItemSummary) => <span className="coa-amount">{row.reorderPoint}</span>}
              />
              <Column
                header={t("inventory.id")}
                style={{ width: "8rem" }}
                body={(row: ItemSummary) => <CopyId value={row.ref} uuid={row.id} />}
              />
              <Column
                header={t("inventory.items.status")}
                style={{ width: "8rem" }}
                body={(row: ItemSummary) => (
                  <Tag
                    value={
                      row.isActive ? t("inventory.items.active") : t("inventory.items.inactive")
                    }
                    severity={row.isActive ? "success" : "warning"}
                  />
                )}
              />
              <Column
                header=""
                style={{ width: "4rem" }}
                body={(row: ItemSummary) => (
                  <PermissionButton
                    allowed={can("item:update")}
                    icon="pi pi-pencil"
                    rounded
                    text
                    severity="secondary"
                    aria-label={t("inventory.items.edit")}
                    onClick={() => openDialog(row)}
                  />
                )}
              />
            </DataGrid>
          </>
        ))}

      {!recordId && (groupId || showTable) && (
        <div className="item-group-footer">
          <button type="button" className="item-group-back" onClick={() => navigate(parentId)}>
            <i className="pi pi-arrow-left" aria-hidden="true" />
            {t("packs.backToGroup", { name: parentName })}
          </button>
        </div>
      )}

      <ItemFormDialog
        defaultGroup={groupId}
        item={dialogItem}
        visible={dialogOpen}
        onHide={() => setDialogOpen(false)}
      />
    </div>
  );
}
