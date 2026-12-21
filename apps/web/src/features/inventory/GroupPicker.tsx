import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useGroups, useSaveGroup, type ItemGroup } from "./use-items";

export function groupPaths(groups: ItemGroup[], exclude?: string) {
  const byId = new Map(groups.map((g) => [g.id, g]));
  const paths = new Map<string, string>();
  for (const row of groups) {
    const names: string[] = [];
    let cursor: ItemGroup | undefined = row;
    while (cursor && cursor.id !== exclude && names.length <= groups.length) {
      names.unshift(cursor.name);
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
    if (!cursor) paths.set(row.id, names.join(" / "));
  }
  return paths;
}

export function GroupPicker({
  value,
  onChange,
  manage = false,
  exclude,
  all = false,
  actionsOnly = false,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  manage?: boolean;
  exclude?: string;
  all?: boolean;
  actionsOnly?: boolean;
}) {
  const { t } = useTranslation();
  const { can } = usePermissions();
  const { data: groups = [], isError } = useGroups();
  const [edit, setEdit] = useState<ItemGroup | null>(null);
  const save = useSaveGroup();
  const current = groups.find((g) => g.id === value);
  const options = actionsOnly
    ? []
    : [...groupPaths(groups, exclude)]
        .map(([id, label]) => ({ label, value: id }))
        .sort((a, b) => a.label.localeCompare(b.label));
  const label = exclude !== undefined ? t("packs.parent") : t("packs.group");
  const close = () => {
    save.reset();
    setEdit(null);
  };
  return (
    <>
      <div style={{ display: "flex", gap: 4, alignItems: "center", minWidth: 0 }}>
        {!actionsOnly && (
          <Dropdown
            aria-label={label}
            value={value}
            options={options}
            onChange={(e) => onChange((e.value as string | undefined) ?? null)}
            filter
            showClear
            placeholder={
              isError
                ? t("status.error")
                : all
                  ? t("packs.all")
                  : exclude !== undefined
                    ? t("packs.root")
                    : t("packs.ungrouped")
            }
            style={{ flex: 1, minWidth: "12rem", maxWidth: "100%" }}
          />
        )}
        {manage && can("item:create") && (
          <Button
            type="button"
            outlined
            icon={actionsOnly ? "pi pi-folder-plus" : "pi pi-plus"}
            label={actionsOnly ? t("packs.addGroup") : undefined}
            aria-label={t("packs.addGroup")}
            title={t("packs.addGroup")}
            onClick={() => setEdit({ id: "", name: "", parentId: value })}
          />
        )}
        {manage && current && can("item:update") && (
          <Button
            type="button"
            text
            icon="pi pi-pencil"
            aria-label={t("packs.editGroup")}
            title={t("packs.editGroup")}
            onClick={() => setEdit(current)}
          />
        )}
      </div>
      {edit && (
        <Dialog
          className="erp-dialog"
          visible
          onHide={close}
          header={t(edit.id ? "packs.editGroup" : "packs.addGroup")}
        >
          <div
            className="erp-form"
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
          >
            <label className="erp-field">
              {t("packs.groupName")}
              <InputText
                autoFocus
                value={edit.name}
                maxLength={120}
                onChange={(e) => setEdit({ ...edit, name: e.target.value })}
              />
            </label>
            <div className="erp-field">
              <span>{t("packs.parent")}</span>
              <GroupPicker
                exclude={edit.id}
                value={edit.parentId}
                onChange={(parentId) => setEdit({ ...edit, parentId })}
              />
            </div>
            {save.isError && (
              <small role="alert" className="erp-field__error">
                {t("packs.ITEM_GROUP")}
              </small>
            )}
            <div className="erp-form__actions">
              <Button text type="button" label={t("actions.cancel")} onClick={close} />
              <Button
                type="button"
                loading={save.isPending}
                disabled={!edit.name.trim()}
                label={t("actions.save")}
                onClick={() =>
                  save.mutate(edit, {
                    onSuccess: (g) => {
                      onChange(g.id);
                      close();
                    },
                  })
                }
              />
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}
