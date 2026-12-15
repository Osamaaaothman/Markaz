import { useQuery } from "@tanstack/react-query";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { TabPanel, TabView } from "primereact/tabview";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { apiClient } from "../../shared/api/client";
import { formatDateTime } from "../../shared/lib/format-date";
import { localizedName } from "../../shared/lib/localized-name";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useCurrentUser } from "../../shared/auth/use-current-user";
import { formatAmount } from "../../shared/lib/money";
import { type Named, type SessionReport } from "./pos-api";
import type { BarcodeRule } from "./pos-cart";
import { agentUrl, setAgentUrl, validAgentUrl } from "./receipt-print";
import { ReportView } from "./ShiftDialogs";
import { usePosError } from "./use-pos-error";
import "./pos.css";

function ListState({ query }: { query: { isPending: boolean; isError: boolean; data: unknown[] | undefined; refetch: () => Promise<unknown> } }): React.JSX.Element | null {
  const { t } = useTranslation("pos");
  if (query.isPending) return <li role="status">{t("common.loading")}</li>;
  if (query.isError) return <li className="pos-error pos-row" role="alert">{t("errors.UNKNOWN")}<Button outlined label={t("common.retry")} onClick={() => void query.refetch()} /></li>;
  return query.data?.length ? null : <li className="pos-empty">{t("admin.none")}</li>;
}

interface Option extends Named {
  code?: string;
  email?: string;
}

interface Options {
  warehouses: Option[];
  cashAccounts: Option[];
  bankAccounts: Option[];
  customers: Option[];
  egsUnits: Option[];
  users: { id: string; email: string }[];
  taxCodes: Option[];
}

type FieldKind = "text" | "decimal" | "date" | "bool" | "select" | "multi";

interface Field {
  name: string;
  kind: FieldKind;
  options?: { value: string; label: string }[];
}

type Values = Record<string, string | boolean>;

const scalar = (value: unknown): string | boolean => (typeof value === "boolean" || typeof value === "string" ? value : typeof value === "number" ? String(value) : "");

const read = async <T,>(url: string): Promise<T> => (await apiClient.get<T>(url)).data;

// One small form for the flat records of this page (register, item price, offer).
function RecordDialog({ title, fields, initial, onClose, onSave }: { title: string; fields: Field[]; initial: Values; onClose: () => void; onSave: (values: Values) => Promise<void> }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [values, setValues] = useState<Values>(initial);
  const { error, busy, guard } = usePosError();
  const set = (name: string, value: string | boolean): void => setValues((v) => ({ ...v, [name]: value }));
  return (
    <Dialog header={title} visible onHide={onClose} className="pos-dialog">
      <form
        className="pos-form"
        onSubmit={(e) => {
          e.preventDefault();
          void guard(async () => {
            await onSave(values);
            onClose();
          });
        }}
      >
        {fields.map((field) => (
          <label key={field.name}>
            <span>{t(`field.${field.name}`)}</span>
            {field.kind === "bool" ? (
              <input type="checkbox" checked={values[field.name] === true} onChange={(e) => set(field.name, e.target.checked)} />
            ) : field.kind === "multi" ? (
              <select
                multiple
                value={String(values[field.name] ?? "").split(",").filter(Boolean)}
                onChange={(e) => set(field.name, Array.from(e.target.selectedOptions, (o) => o.value).join(","))}
              >
                {field.options?.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            ) : field.kind === "select" ? (
              <select value={String(values[field.name] ?? "")} onChange={(e) => set(field.name, e.target.value)}>
                <option value="">—</option>
                {field.options?.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            ) : (
              <InputText type={field.kind === "date" ? "date" : "text"} inputMode={field.kind === "decimal" ? "decimal" : "text"} value={String(values[field.name] ?? "")} onChange={(e) => set(field.name, e.target.value)} />
            )}
          </label>
        ))}
        {error && <p className="pos-error">{error}</p>}
        <Button type="submit" label={t("common.save")} loading={busy} />
      </form>
    </Dialog>
  );
}

// Empty optional fields are left out; the API rejects unknown or blank-typed values.
const compact = (values: Values): Record<string, string | boolean> => Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ""));

interface RegisterRow extends Named {
  code: string;
  [key: string]: unknown;
}

const REGISTER_FIELDS = ["code", "name", "nameAr", "warehouseId", "drawerAccountId", "safeAccountId", "cardAccountId", "walkInCustomerId", "egsUnitId", "maxDiscountPercent", "varianceNoteThreshold", "receiptWidth", "receiptHeader", "receiptFooter", "blindClose", "isActive"] as const;

function Registers({ options }: { options: Options }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const list = useQuery({ queryKey: ["pos", "registers"], queryFn: () => read<RegisterRow[]>("/v1/pos/registers") });
  const [editing, setEditing] = useState<RegisterRow | "new" | null>(null);
  const choose = (rows: Option[]): { value: string; label: string }[] =>
    rows.map((r) => ({ value: r.id, label: `${r.code ? `${r.code} — ` : ""}${localizedName(r, i18n.language)}` }));
  const selects: Partial<Record<string, { value: string; label: string }[]>> = {
    warehouseId: choose(options.warehouses),
    drawerAccountId: choose(options.cashAccounts),
    safeAccountId: choose(options.cashAccounts),
    cardAccountId: choose(options.bankAccounts),
    walkInCustomerId: choose(options.customers),
    egsUnitId: choose(options.egsUnits),
    receiptWidth: [{ value: "80", label: "80 mm" }, { value: "58", label: "58 mm" }],
  };
  const fields: Field[] = REGISTER_FIELDS.map((name) => {
    const choices = selects[name];
    if (choices) return { name, kind: "select", options: choices };
    if (name === "blindClose" || name === "isActive") return { name, kind: "bool" };
    return { name, kind: name === "maxDiscountPercent" || name === "varianceNoteThreshold" ? "decimal" : "text" };
  });
  fields.push({ name: "cashierIds", kind: "multi", options: options.users.map((u) => ({ value: u.id, label: u.email })) });
  const initial = (row: RegisterRow | "new"): Values =>
    row === "new"
      ? { blindClose: true, isActive: true, receiptWidth: "80", maxDiscountPercent: "0" }
      : {
          ...Object.fromEntries(REGISTER_FIELDS.map((f) => [f, scalar(row[f])])),
          cashierIds: Array.isArray(row["cashierIds"]) ? row["cashierIds"].join(",") : "",
        };

  return (
    <>
      <Button label={t("admin.newRegister")} icon="pi pi-plus" onClick={() => setEditing("new")} />
      <ul className="pos-list">
        <ListState query={list} />
        {list.data?.map((r) => (
          <li key={r.id}>
            <button type="button" onClick={() => setEditing(r)}>
              <span>{r.code}</span>
              <span>{localizedName(r, i18n.language)}</span>
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <RecordDialog
          title={t("admin.registers")}
          fields={fields}
          initial={initial(editing)}
          onClose={() => setEditing(null)}
          onSave={async (values) => {
            const { receiptWidth, cashierIds, ...rest } = compact(values);
            const body = { ...rest, receiptWidth: Number(receiptWidth ?? 80), cashierIds: String(cashierIds ?? "").split(",").filter(Boolean) };
            if (editing === "new") await apiClient.post("/v1/pos/registers", body);
            else await apiClient.put(`/v1/pos/registers/${editing.id}`, body);
            await list.refetch();
          }}
        />
      )}
    </>
  );
}

interface ItemRow extends Named {
  code: string;
  price: string | null;
}

interface Profile {
  price: string | null;
  priceIncludesTax: boolean;
  taxCodeId: string | null;
  category: string | null;
  isFavourite: boolean;
  barcodes: string[];
}

function Items({ options }: { options: Options }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<{ item: ItemRow; profile: Profile } | null>(null);
  const list = useQuery({ queryKey: ["pos", "items", query], queryFn: () => read<ItemRow[]>(`/v1/pos/items?q=${encodeURIComponent(query)}`) });
  const fields: Field[] = [
    { name: "price", kind: "decimal" },
    { name: "priceIncludesTax", kind: "bool" },
    { name: "taxCodeId", kind: "select", options: options.taxCodes.map((c) => ({ value: c.id, label: `${c.code} — ${localizedName(c, i18n.language)}` })) },
    { name: "category", kind: "text" },
    { name: "isFavourite", kind: "bool" },
    { name: "barcodes", kind: "text" },
  ];
  return (
    <>
      <InputText placeholder={t("admin.searchItems")} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="pos-list">
        <ListState query={list} />
        {list.data?.map((item) => (
          <li key={item.id}>
            <button type="button" onClick={() => void read<Profile>(`/v1/pos/items/${item.id}/profile`).then((profile) => setEditing({ item, profile }))}>
              <span>{item.code}</span>
              <span>{localizedName(item, i18n.language)}</span>
              <span dir="ltr">{item.price ?? t("admin.noPrice")}</span>
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <RecordDialog
          title={localizedName(editing.item, i18n.language)}
          fields={fields}
          initial={{
            price: editing.profile.price ?? "",
            priceIncludesTax: editing.profile.priceIncludesTax,
            taxCodeId: editing.profile.taxCodeId ?? "",
            category: editing.profile.category ?? "",
            isFavourite: editing.profile.isFavourite,
            barcodes: editing.profile.barcodes.join(", "),
          }}
          onClose={() => setEditing(null)}
          onSave={async (values) => {
            await apiClient.put(`/v1/pos/items/${editing.item.id}/profile`, {
              ...compact({ ...values, barcodes: "" }),
              barcodes: String(values["barcodes"] ?? "").split(/[\s,،]+/).filter(Boolean),
            });
            await list.refetch();
          }}
        />
      )}
    </>
  );
}

interface PromotionRow extends Named {
  kind: string;
  isActive: boolean;
  [key: string]: unknown;
}

const PROMOTION_FIELDS = ["name", "nameAr", "kind", "itemId", "category", "value", "buyQuantity", "freeQuantity", "startsOn", "endsOn", "startTime", "endTime", "weekdays", "isActive"] as const;
const toMinutes = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
const toTime = (minutes: unknown): string => (typeof minutes === "number" ? `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}` : "");

function Offers(): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const list = useQuery({ queryKey: ["pos", "promotions"], queryFn: () => read<PromotionRow[]>("/v1/pos/promotions") });
  const items = useQuery({ queryKey: ["pos", "items", ""], queryFn: () => read<ItemRow[]>("/v1/pos/items?q=") });
  const [editing, setEditing] = useState<PromotionRow | "new" | null>(null);
  const fields: Field[] = PROMOTION_FIELDS.map((name) => {
    if (name === "kind") return { name, kind: "select", options: ["PERCENT", "AMOUNT", "BUY_X_GET_Y", "BUNDLE_PRICE"].map((k) => ({ value: k, label: t(`offer.${k}`) })) };
    if (name === "itemId") return { name, kind: "select", options: items.data?.map((i) => ({ value: i.id, label: localizedName(i, i18n.language) })) ?? [] };
    if (name === "isActive") return { name, kind: "bool" };
    if (name === "startsOn" || name === "endsOn") return { name, kind: "date" };
    return { name, kind: name === "value" ? "decimal" : "text" };
  });
  const initial = (row: PromotionRow | "new"): Values => {
    if (row === "new") return { isActive: true, kind: "PERCENT" };
    const text = (key: string): string => String(scalar(row[key]));
    return {
      name: row.name,
      nameAr: row.nameAr ?? "",
      kind: row.kind,
      itemId: text("itemId"),
      category: text("category"),
      value: text("value"),
      buyQuantity: text("buyQuantity"),
      freeQuantity: text("freeQuantity"),
      startsOn: text("startsOn").slice(0, 10),
      endsOn: text("endsOn").slice(0, 10),
      startTime: toTime(row["startMinute"]),
      endTime: toTime(row["endMinute"]),
      weekdays: Array.isArray(row["weekdays"]) ? row["weekdays"].join(",") : "",
      isActive: row.isActive,
    };
  };
  return (
    <>
      <Button label={t("admin.newOffer")} icon="pi pi-plus" onClick={() => setEditing("new")} />
      <ul className="pos-list">
        <ListState query={list} />
        {list.data?.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => setEditing(p)}>
              <span>{localizedName(p, i18n.language)}</span>
              <span>{t(`offer.${p.kind}`)}</span>
              <span>{p.isActive ? t("admin.active") : t("admin.inactive")}</span>
            </button>
          </li>
        ))}
      </ul>
      {editing && (
        <RecordDialog
          title={t("admin.offers")}
          fields={fields}
          initial={initial(editing)}
          onClose={() => setEditing(null)}
          onSave={async (values) => {
            const { buyQuantity, freeQuantity, startTime, endTime, weekdays, ...rest } = compact(values);
            const body = {
              ...rest,
              ...(buyQuantity ? { buyQuantity: Number(buyQuantity) } : {}),
              ...(freeQuantity ? { freeQuantity: Number(freeQuantity) } : {}),
              ...(startTime ? { startMinute: toMinutes(String(startTime)) } : {}),
              ...(endTime ? { endMinute: toMinutes(String(endTime)) } : {}),
              ...(weekdays ? { weekdays: String(weekdays).split(/[\s,،]+/).filter(Boolean).map(Number) } : {}),
            };
            if (editing === "new") await apiClient.post("/v1/pos/promotions", body);
            else await apiClient.put(`/v1/pos/promotions/${editing.id}`, body);
            await list.refetch();
          }}
        />
      )}
    </>
  );
}

interface Settings {
  barcodeRules: BarcodeRule[];
  loyaltyPointsPerUnit: string;
  summaryEmails: string[];
}

function SettingsForm({ initial }: { initial: Settings }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [points, setPoints] = useState(initial.loyaltyPointsPerUnit);
  const [emails, setEmails] = useState(initial.summaryEmails.join(", "));
  const [rule, setRule] = useState<BarcodeRule | null>(initial.barcodeRules[0] ?? null);
  const [agent, setAgent] = useState(agentUrl());
  const [pin, setPin] = useState("");
  const [saved, setSaved] = useState(false);
  const { error, busy, guard } = usePosError();
  const number = (key: "itemDigits" | "valueDigits" | "decimals", value: string): void => setRule((r) => (r ? { ...r, [key]: Number(value) } : r));
  return (
    <form
      className="pos-form"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(false);
        if (!validAgentUrl(agent)) return;
        void guard(async () => {
          await apiClient.put("/v1/pos/settings", {
            barcodeRules: rule?.prefix ? [rule, ...initial.barcodeRules.slice(1)] : [],
            loyaltyPointsPerUnit: points || "0",
            summaryEmails: emails.split(/[\s,،;]+/).filter(Boolean),
          });
          setAgentUrl(agent);
          if (pin) await apiClient.post("/v1/pos/pin", { pin });
          setPin("");
          setSaved(true);
        });
      }}
    >
      <label>{t("settings.points")}<InputText inputMode="decimal" value={points} onChange={(e) => setPoints(e.target.value)} /></label>
      <label>{t("settings.emails")}<InputText dir="ltr" value={emails} onChange={(e) => setEmails(e.target.value)} /></label>
      <label>
        {t("settings.scalePrefix")}
        <InputText inputMode="numeric" value={rule?.prefix ?? ""} onChange={(e) => setRule({ itemDigits: 5, valueDigits: 5, decimals: 3, value: "WEIGHT", ...rule, prefix: e.target.value })} />
      </label>
      {rule?.prefix && (
        <>
          <label>{t("settings.itemDigits")}<InputText inputMode="numeric" value={String(rule.itemDigits)} onChange={(e) => number("itemDigits", e.target.value)} /></label>
          <label>{t("settings.valueDigits")}<InputText inputMode="numeric" value={String(rule.valueDigits)} onChange={(e) => number("valueDigits", e.target.value)} /></label>
          <label>{t("settings.decimals")}<InputText inputMode="numeric" value={String(rule.decimals)} onChange={(e) => number("decimals", e.target.value)} /></label>
          <label>
            {t("settings.scaleValue")}
            <select value={rule.value} onChange={(e) => setRule({ ...rule, value: e.target.value as BarcodeRule["value"] })}>
              <option value="WEIGHT">{t("settings.weight")}</option>
              <option value="PRICE">{t("settings.price")}</option>
            </select>
          </label>
        </>
      )}
      {!validAgentUrl(agent) && <p role="alert" className="pos-error">{t("settings.localOnly")}</p>}
      <label>{t("settings.printAgent")}<InputText dir="ltr" placeholder="http://127.0.0.1:9321" value={agent} onChange={(e) => setAgent(e.target.value)} /></label>
      <label>{t("settings.pin")}<InputText type="password" inputMode="numeric" autoComplete="new-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} /></label>
      {error && <p className="pos-error">{error}</p>}
      {saved && <p role="status">{t("settings.saved")}</p>}
      <Button type="submit" label={t("common.save")} loading={busy} />
    </form>
  );
}

function Shifts({ currency }: { currency: string }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const list = useQuery({
    queryKey: ["pos", "sessions"],
    queryFn: () => read<{ id: string; number: string; cashier: string; status: string; openedAt: string; cashVariance: string | null }[]>("/v1/pos/sessions"),
  });
  const { guard, error } = usePosError();
  const [report, setReport] = useState<SessionReport | null>(null);
  return (
    <>
      <ul className="pos-list">
        <ListState query={list} />
        {list.data?.map((s) => (
          <li key={s.id}>
            <button type="button" onClick={() => void guard(async () => setReport(await read<SessionReport>(`/v1/pos/reports/${s.id}`)))}>
              <span dir="ltr">{s.number}</span>
              <span>{formatDateTime(s.openedAt, i18n.language)}</span>
              <span>{s.cashier}</span>
              <span>{t(`status.${s.status}`)}</span>
              <span dir="ltr">{s.cashVariance === null ? "—" : formatAmount(s.cashVariance, currency)}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="pos-error">{error}</p>}
      {report && (
        <Dialog header={report.number} visible onHide={() => setReport(null)} className="pos-dialog">
          <ReportView management report={report} currency={currency} />
        </Dialog>
      )}
    </>
  );
}

function Cashiers({ currency }: { currency: string }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const list = useQuery({
    queryKey: ["pos", "performance", from, to],
    queryFn: () =>
      read<{ cashierId: string; cashier: string; sales: number; salesTotal: string; returnsTotal: string; discounts: string; averageBasket: string; itemsPerBasket: string; cashVariance: string }[]>(
        `/v1/pos/performance?from=${from}&to=${to}`,
      ),
  });
  const money = (v: string): string => formatAmount(v, currency);
  return (
    <>
      <div className="pos-actions">
        <InputText type="date" aria-label={t("field.startsOn")} value={from} onChange={(e) => setFrom(e.target.value)} />
        <InputText type="date" aria-label={t("field.endsOn")} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <ul className="pos-list"><ListState query={list} /></ul>
      <div className="pos-table-scroll">
      <table className="p-datatable-table pos-table">
        <thead>
          <tr>
            {["cashier", "sales", "salesTotal", "returnsTotal", "discounts", "averageBasket", "itemsPerBasket", "cashVariance"].map((h) => (
              <th key={h}>{t(`performance.${h}`)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {list.data?.map((row) => (
            <tr key={row.cashierId}>
              <td>{row.cashier}</td>
              <td>{row.sales}</td>
              <td dir="ltr">{money(row.salesTotal)}</td>
              <td dir="ltr">{money(row.returnsTotal)}</td>
              <td dir="ltr">{money(row.discounts)}</td>
              <td dir="ltr">{money(row.averageBasket)}</td>
              <td dir="ltr">{row.itemsPerBasket}</td>
              <td dir="ltr">{money(row.cashVariance)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}

function Transfers({ canManage }: { canManage: boolean }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const list = useQuery({
    queryKey: ["pos", "transfers"],
    queryFn: () => read<{ id: string; status: string; quantity: string; item: Named | null; from: Named | null; to: Named | null }[]>("/v1/pos/transfer-requests"),
  });
  const name = (n: Named | null): string => (n ? localizedName(n, i18n.language) : "—");
  const { error, busy, guard } = usePosError();
  const setStatus = (id: string, status: "DONE" | "CANCELLED"): void => void guard(async () => {
    await apiClient.post(`/v1/pos/transfer-requests/${id}/status`, { status });
    await list.refetch();
  });
  return (
    <ul className="pos-list">
      <ListState query={list} />
      {error && <li role="alert" className="pos-error">{error}</li>}
      {list.data?.map((r) => (
        <li key={r.id} className="pos-row">
          <span>{name(r.item)} × {Number(r.quantity)}</span>
          <span>{t("admin.fromTo", { from: name(r.from), to: name(r.to) })}</span>
          <span>{t(`status.${r.status}`)}</span>
          {canManage && r.status === "OPEN" && (
            <span className="pos-actions">
              <Button outlined disabled={busy} label={t("admin.done")} onClick={() => setStatus(r.id, "DONE")} />
              <Button outlined severity="danger" label={t("common.cancel")} onClick={() => setStatus(r.id, "CANCELLED")} />
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function PosAdminPage(): React.JSX.Element {
  const { t } = useTranslation("pos");
  const { can } = usePermissions();
  const currency = useCurrentUser().data?.companyDefaultCurrency;
  const canManage = can("pos:manage");
  const canRead = can("pos:read") && currency !== undefined;
  const options = useQuery({ queryKey: ["pos", "setup-options"], queryFn: () => read<Options>("/v1/pos/setup-options"), enabled: canManage });
  const settings = useQuery({ queryKey: ["pos", "settings"], queryFn: () => read<Settings>("/v1/pos/settings"), enabled: canManage });
  return (
    <div className="erp-page pos-admin">
      <div className="pos-row">
        <h1>{t("admin.title")}</h1>
        {can("pos:sell") && <Link to="/pos" className="erp-button-link">{t("admin.openTill")}</Link>}
      </div>
      {canManage && (options.isPending || settings.isPending) && <p role="status">{t("common.loading")}</p>}
      {canManage && (options.isError || settings.isError) && (
        <div role="alert" className="pos-row pos-error">
          {t("errors.UNKNOWN")}
          <Button outlined label={t("common.retry")} onClick={() => { void options.refetch(); void settings.refetch(); }} />
        </div>
      )}
      <TabView scrollable>
        {canRead && <TabPanel header={t("admin.shifts")}><Shifts currency={currency} /></TabPanel>}
        {canRead && <TabPanel header={t("admin.cashiers")}><Cashiers currency={currency} /></TabPanel>}
        {canRead && <TabPanel header={t("admin.transfers")}><Transfers canManage={canManage} /></TabPanel>}
        {canManage && options.data && <TabPanel header={t("admin.registers")}><Registers options={options.data} /></TabPanel>}
        {canManage && options.data && <TabPanel header={t("admin.items")}><Items options={options.data} /></TabPanel>}
        {canManage && <TabPanel header={t("admin.offers")}><Offers /></TabPanel>}
        {canManage && settings.data && <TabPanel header={t("admin.settings")}><SettingsForm initial={settings.data} /></TabPanel>}
      </TabView>
    </div>
  );
}
