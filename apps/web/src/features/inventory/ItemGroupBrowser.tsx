import { useTranslation } from "react-i18next";
import { ItemGroupArt } from "./ItemGroupArt";
import type { itemGroupTree } from "./item-group-tree";

function subgroupIcon(name: string): string {
  if (/كابل|كوابل|[أا]سلاك|cables?|wir(e|ing)/i.test(name)) return "pi-bolt";
  if (/[إا]نارة|[إا]ضاءة|lighting|lamps/i.test(name)) return "pi-lightbulb";
  if (/قواطع|قاطع|breakers?/i.test(name)) return "pi-power-off";
  if (/طابع|printer/i.test(name)) return "pi-print";
  if (/ورق|دفاتر|paper|notebook/i.test(name)) return "pi-file";
  if (/[أا]قلام|كتابة|pens|writing/i.test(name)) return "pi-pencil";
  if (/سباكة|[أا]نابيب|plumbing|pipes/i.test(name)) return "pi-wrench";
  return "pi-box";
}

interface BrowserProps {
  tree: ReturnType<typeof itemGroupTree>;
  groupId: string | null;
  direct: boolean;
  showTable: boolean;
  countsReady: boolean;
  query: string;
  clearSearch: () => void;
  navigate: (id: string | null, direct?: boolean) => void;
}

export function ItemGroupBrowser({
  tree,
  groupId,
  direct,
  showTable,
  countsReady,
  query,
  clearSearch,
  navigate,
}: BrowserProps) {
  const { t, i18n } = useTranslation();
  const root = !groupId && !direct;
  const path = tree.trail(groupId);
  const children = tree.children.get(groupId) ?? [];
  const visible = children.filter(
    (group) =>
      !query ||
      tree.totals.get(group.id) ||
      group.name.toLocaleLowerCase(i18n.language).includes(query.toLocaleLowerCase(i18n.language)),
  );
  const count = tree.direct.get(groupId) ?? 0;
  const directLabel = t(groupId ? "packs.directItems" : "packs.ungrouped");
  const arrow = <i aria-hidden="true" className="pi pi-chevron-right" />;
  const directCard = !showTable && (root ? !visible.length && (!query || count > 0) : count > 0);

  return (
    <section className="item-group-browser" aria-label={t("packs.all")}>
      <div className="item-group-heading">
        {root ? (
          <h2>{t("packs.mainGroups")}</h2>
        ) : (
          <nav className="item-group-path" aria-label={t("shell.breadcrumb")}>
            <button type="button" onClick={() => navigate(null)}>
              {t("packs.all")}
            </button>
            {path.map((group) => (
              <span key={group.id}>
                {arrow}
                {group.id === groupId && !direct ? (
                  <strong aria-current="page">
                    <bdi>{group.name}</bdi>
                  </strong>
                ) : (
                  <button type="button" onClick={() => navigate(group.id)}>
                    <bdi>{group.name}</bdi>
                  </button>
                )}
              </span>
            ))}
            {direct && (
              <span>
                {arrow}
                <strong aria-current="page">{directLabel}</strong>
              </span>
            )}
          </nav>
        )}
        {root && visible.length > 0 && (!query || count > 0) && (
          <button
            type="button"
            className="item-group-ungrouped"
            onClick={() => navigate(null, true)}
          >
            <i className="pi pi-folder-open" aria-hidden="true" />
            {directLabel} <bdi>({count})</bdi>
          </button>
        )}
        {showTable && countsReady && (
          <span className="item-group-total">{t("packs.itemCount", { count })}</span>
        )}
      </div>
      {!showTable && (
        <div className={root ? "item-group-grid" : "item-group-grid item-group-grid--small"}>
          {visible.map((group) => {
            const branches = tree.children.get(group.id)?.length ?? 0;
            return (
              <button
                key={group.id}
                type="button"
                className="item-group-card"
                onClick={() => navigate(group.id)}
              >
                {root ? (
                  <ItemGroupArt name={group.name} />
                ) : (
                  <span className="item-group-icon">
                    <i
                      className={branches ? "pi pi-folder" : `pi ${subgroupIcon(group.name)}`}
                      aria-hidden="true"
                    />
                  </span>
                )}
                <span className="item-group-text">
                  <bdi>{group.name}</bdi>
                  <span className="item-group-meta">
                    <span>{t("packs.itemCount", { count: tree.totals.get(group.id) ?? 0 })}</span>
                    {branches > 0 && <span>{t("packs.childCount", { count: branches })}</span>}
                  </span>
                </span>
                {arrow}
              </button>
            );
          })}
          {directCard && (
            <button
              type="button"
              className={
                root ? "item-group-card item-group-ungrouped" : "item-group-card item-group-direct"
              }
              onClick={() => navigate(groupId, true)}
            >
              <span className="item-group-icon">
                <i className="pi pi-inbox" aria-hidden="true" />
              </span>
              <span className="item-group-text">
                {directLabel}
                <span className="item-group-meta">{t("packs.itemCount", { count })}</span>
              </span>
              {arrow}
            </button>
          )}
          {!visible.length && !directCard && (
            <div className="item-group-empty" role="status">
              {t("packs.noMatches")}
              <button className="erp-button-link" type="button" onClick={clearSearch}>
                {t("packs.clearSearch")}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
