import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { useTranslation } from "react-i18next";
import type { Pack } from "./use-items";

export type PackInput = Omit<Pack, "factor">;
export const basePack = (): PackInput => ({
  name: "",
  ratio: "1",
  unitCode: null,
  price: null,
  barcode: null,
});

export function PackEditor({
  base,
  packs,
  onChange,
  expanded,
  toggle,
  codes,
}: {
  base: string;
  packs: PackInput[];
  onChange: (packs: PackInput[]) => void;
  expanded: boolean;
  toggle: () => void;
  codes: { code: string; nameEn: string; nameAr: string }[];
}) {
  const { t, i18n } = useTranslation();
  const update = (i: number, patch: Partial<PackInput>) =>
    onChange(packs.map((p, n) => (n === i ? { ...p, ...patch } : p)));
  const stockUnit = base.trim() || t("packs.base");
  let factor = 1n;
  return (
    <section className="item-packs">
      <button type="button" className="item-packs-toggle" aria-expanded={expanded} onClick={toggle}>
        <span>
          {t("packs.section")}
          <small>{t("packs.hint")}</small>
        </span>
        <i className={expanded ? "pi pi-chevron-up" : "pi pi-chevron-down"} aria-hidden />
      </button>
      {expanded && (
        <div>
          {packs.map((pack, i) => {
            const previous = i === 1 ? stockUnit : packs[i - 1]?.name || t("inventory.items.unit");
            factor *= /^[1-9][0-9]{0,14}$/.test(pack.ratio) ? BigInt(pack.ratio) : 0n;
            return (
              <div className="item-pack" key={i}>
                {i === 0 ? (
                  <div className="item-pack-base">
                    <small>{t("packs.base")}</small>
                    <bdi>{stockUnit}</bdi>
                  </div>
                ) : (
                  <label>
                    {t("packs.name")}
                    <InputText
                      value={pack.name}
                      maxLength={20}
                      onChange={(e) => update(i, { name: e.target.value })}
                    />
                  </label>
                )}
                {i > 0 && (
                  <label>
                    {t("packs.count", { unit: previous })}
                    <InputText
                      dir="ltr"
                      inputMode="numeric"
                      maxLength={15}
                      value={pack.ratio}
                      onChange={(e) => update(i, { ratio: e.target.value })}
                    />
                  </label>
                )}
                <label>
                  {t("packs.barcode")}
                  <InputText
                    dir="ltr"
                    value={pack.barcode ?? ""}
                    maxLength={100}
                    onChange={(e) => update(i, { barcode: e.target.value || null })}
                  />
                </label>
                <label>
                  {t("packs.price")}
                  <InputText
                    dir="ltr"
                    inputMode="decimal"
                    value={pack.price ?? ""}
                    onChange={(e) => update(i, { price: e.target.value || null })}
                  />
                </label>
                {i > 0 && (
                  <>
                    <Dropdown
                      aria-label={t("packs.code")}
                      placeholder={t("packs.code")}
                      options={codes}
                      optionLabel={i18n.language.startsWith("ar") ? "nameAr" : "nameEn"}
                      optionValue="code"
                      value={pack.unitCode}
                      showClear
                      onChange={(e) =>
                        update(i, { unitCode: (e.value as string | undefined) ?? null })
                      }
                    />
                    <output aria-live="polite">
                      {factor > 1n && (
                        <>
                          <bdi>{pack.name || t("inventory.items.unit")}</bdi> ={" "}
                          <bdi dir="ltr">{factor.toString()}</bdi> <bdi>{stockUnit}</bdi>
                        </>
                      )}
                    </output>
                    {i === packs.length - 1 && (
                      <Button
                        type="button"
                        icon="pi pi-times"
                        severity="secondary"
                        text
                        aria-label={t("packs.remove")}
                        onClick={() => onChange(packs.slice(0, -1))}
                      />
                    )}
                  </>
                )}
              </div>
            );
          })}
          {packs.length < 16 && (
            <Button
              type="button"
              icon="pi pi-plus"
              text
              label={t("packs.add")}
              onClick={() => onChange([...packs, { ...basePack(), ratio: "" }])}
            />
          )}
        </div>
      )}
    </section>
  );
}
