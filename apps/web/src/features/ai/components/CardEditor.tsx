import { isAxiosError } from "axios";
import { Checkbox } from "primereact/checkbox";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { localizedName } from "../../../shared/lib/localized-name";
import { PartyPicker } from "../../accounting/PartyPicker";
import { useAccounts } from "../../accounting/use-accounts";
import { useAllEmployees } from "../../hr/use-hr";
import { useAllItems } from "../../inventory/use-items";
import { useAllWarehouses } from "../../inventory/use-warehouses";
import { useTaxCodes } from "../../purchasing/use-invoicing";
import { fetchItemForm, reviseItem, type ChangeItem, type RevisedItem, type FormSchema } from "../ai-api";
import { useAiStore } from "../ai-store";
import { issueMessage } from "../issue-message";
import { valueLabel } from "../value-label";
import "./card-editor.css";

type Args = Record<string, unknown>;

// Internal links the user never types (a file the user attached, an order line picked by the server).
const HIDDEN = new Set(["sourceFileId", "purchaseOrderLineId"]);

// Fields that name a record: the user picks it from a list instead of typing a code or an id.
type Picker = "party" | "supplier" | "customer" | "account" | "warehouse" | "item" | "tax" | "employee";
const PICKERS: Record<string, Picker> = {
  partyId: "party",
  supplierId: "supplier",
  customerId: "customer",
  cashAccountCode: "account",
  accountCode: "account",
  sourceAccountCode: "account",
  warehouseCode: "warehouse",
  itemCode: "item",
  taxCode: "tax",
  employeeId: "employee",
};

const isDate = (s: FormSchema): boolean => s.pattern === "^\\d{4}-\\d{2}-\\d{2}$";
const isDecimal = (s: FormSchema): boolean => s.pattern === "^\\d{1,15}(\\.\\d{1,4})?$";
// A nullable/optional field is an anyOf with null in JSON Schema; the real shape is the other branch.
const shapeOf = (s: FormSchema): FormSchema => s.anyOf?.find((b) => b.type !== "null") ?? s;
const typeOf = (s: FormSchema): string | undefined => (Array.isArray(s.type) ? s.type.find((x) => x !== "null") : s.type);
const isBlank = (value: unknown): boolean => value == null || (typeof value === "string" && !value.trim());

// Removes fields the user emptied, so an optional field left blank is simply not sent.
function clean(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(clean);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).filter(([, v]) => !isBlank(v)).map(([k, v]) => [k, clean(v)]));
  }
  return value;
}

interface EditorProps {
  conversationId: string;
  change: ChangeItem;
  onSaved: (result: RevisedItem) => Promise<void>;
  focusField?: string | undefined;
  onClose: () => void;
  onSavingChange?: (saving: boolean) => void;
}

interface EditError {
  code: string;
  paths?: string[];
}

// The server normally infers a single warehouse. A warning means it couldn't do so.
function editSchema(schema: FormSchema, needsWarehouse: boolean): FormSchema {
  if (!needsWarehouse || !schema.properties?.warehouseCode) return schema;
  const { warehouseCode, ...others } = schema.properties;
  return { ...schema, properties: { warehouseCode, ...others }, required: [...(schema.required ?? []), "warehouseCode"] };
}

// Match the server's dot-separated field paths, including indexes in a document's lines.
function missingFields(schema: FormSchema, values: Args, prefix = ""): string[] {
  const missing: string[] = [];
  for (const [key, sub] of Object.entries(schema.properties ?? {})) {
    if (HIDDEN.has(key)) continue;
    const value = values[key];
    const path = prefix + key;
    const shape = shapeOf(sub);
    if (isBlank(value)) {
      if (schema.required?.includes(key)) missing.push(path);
    } else if (Array.isArray(value) && shape.items) {
      const item = shapeOf(shape.items);
      if (value.length < (shape.minItems ?? 0)) missing.push(path);
      (value as Args[]).forEach((row, i) => missing.push(...missingFields(item, row, path + "." + i + ".")));
    } else if (typeof value === "object") {
      missing.push(...missingFields(shape, value as Args, path + "."));
    }
  }
  return missing;
}

// Every field of a waiting card, generated from the tool's own input schema: lines, amounts, dates,
// the account, the warehouse, the party, the payment method. Saving sends the whole corrected card to
// the server, which checks it with the same rules as the proposal and returns the new preview.
export function CardEditor(props: EditorProps): React.JSX.Element {
  return <EditForm key={props.conversationId + ":" + props.change.key} {...props} />;
}

function EditForm({ conversationId, change, focusField, onSaved, onClose, onSavingChange }: EditorProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const formRef = useRef<HTMLFormElement>(null);
  const submitting = useRef(false);
  const [schema, setSchema] = useState<FormSchema | null>(null);
  const [values, setValues] = useState<Args>(change.args);
  const [saving, setSaving] = useState(false);
  const [retry, setRetry] = useState(0);
  const [revision, setRevision] = useState(change.revision);
  const draftKey = conversationId + ":" + change.key;
  const [restored, setRestored] = useState(false);
  const discardDraft = (): void => {
    useAiStore.setState((s) => {
      const edits = { ...s.edits };
      delete edits[draftKey];
      return { edits };
    });
  };
  const [error, setError] = useState<EditError | null>(null);
  const needsWarehouse = change.preview.warningKeys?.some((k) => k === "ai.warn.warehouseRequired" || k === "ai.error.WAREHOUSE_REQUIRED") === true;
  const allRemaining = change.tool === "purchasing_receiveOrder" || change.tool === "sales_createDeliveryNote";

  useEffect(() => {
    let live = true;
    fetchItemForm(conversationId, change.key)
      .then((form) => {
        if (!live) return;
        const draft = useAiStore.getState().edits[draftKey];
        const version = form.revision ?? change.revision;
        setRevision(version);
        setSchema(editSchema(form.schema, needsWarehouse));
        if (draft && draft.revision === version) {
          setValues(draft.values);
          setRestored(true);
        } else {
          setValues(form.args);
          if (draft) setError({ code: "CHANGE_STALE" });
        }
      })
      .catch((e: unknown) => { if (live) setError({ code: isAxiosError<{code?: string}>(e) ? e.response?.data.code ?? "NETWORK" : "NETWORK" }); });
    return () => { live = false; };
  }, [conversationId, change.key, change.revision, needsWarehouse, draftKey, retry]);

  useEffect(() => {
    if (!schema) return;
    const preferred = focusField ? formRef.current?.querySelector<HTMLElement>(`[data-field="${focusField}"] :is(input:not([disabled]), button)`) : null;
    (preferred ?? formRef.current?.querySelector<HTMLElement>(".ai-edit__fields :is(input:not([disabled]), button)"))?.focus();
  }, [schema, focusField]);

  useEffect(() => {
    if (!error) return;
    const control = formRef.current?.querySelector<HTMLElement>(".ai-edit__invalid :is(input:not([disabled]), button)");
    (control ?? formRef.current?.querySelector<HTMLElement>("[role=alert]"))?.focus();
  }, [error]);

  const save = async (): Promise<void> => {
    if (submitting.current || !schema) return;
    const missing = missingFields(schema, values);
    if (missing.length) {
      setError({ code: "INVALID_INPUT", paths: missing });
      return;
    }
    submitting.current = true;
    setSaving(true);
    onSavingChange?.(true);
    setError(null);
    try {
      const res = await reviseItem(conversationId, change.key, clean(values) as Args, i18n.language, revision);
      discardDraft();
      await onSaved(res);
    } catch (e) {
      const data = isAxiosError<{ code?: string; detail?: string }>(e) ? e.response?.data : undefined;
      const paths = data?.code === "INVALID_ARGUMENTS" && typeof data.detail === "string" ? data.detail.split(/,\s*/) : [];
      setError({ code: data?.code ?? "REVIEW_INTERRUPTED", paths });
    } finally {
      submitting.current = false;
      setSaving(false);
      onSavingChange?.(false);
    }
  };

  return (
    <form className="ai-edit ai-card-editor" ref={formRef} aria-label={t("ai.change.edit") + " · " + t(change.preview.titleKey)}
      aria-busy={saving || (!schema && !error)} noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      {schema ? (
        <fieldset className="ai-edit__fields" disabled={saving}>
          {restored ? <p className="ai-edit__hint" role="status">{t("ai.recovery.restoredEdit")}</p> : null}
          {change.tool === "sales_createInvoice" && Boolean(values.goodsDeliveryNoteId) && (!Array.isArray(values.lines) || values.lines.length === 0)
            ? <p className="ai-edit__hint">{t("ai.plan.deliveryLines")}</p> : null}
          <Fields schema={schema} value={values} error={error} allRemaining={allRemaining}
            needsWarehouse={needsWarehouse && (isBlank(values.warehouseCode) || values.warehouseCode === change.args.warehouseCode)}
            onChange={(next) => {
              if (submitting.current) return;
              setValues(next);
              setError(null);
              useAiStore.setState((s) => ({ edits: { ...s.edits, [draftKey]: { revision, values: next } } }));
            }} />
        </fieldset>
      ) : !error ? (
        <p className="ai-edit__loading" role="status"><i className="pi pi-spin pi-spinner" aria-hidden="true" /> {t("status.loading")}</p>
      ) : null}
      {error ? (
        <p className="ai-edit__error" role="alert" tabIndex={-1}>
          <i className="pi pi-exclamation-circle" aria-hidden="true" />
          {issueMessage(t, error.code)}
        </p>
      ) : schema ? <p className="ai-edit__hint">{t("ai.change.editHint")}</p> : null}
      <div className="ai-edit__actions">
        <button type="button" className="ai-btn ai-btn--ghost" disabled={saving} onClick={() => { discardDraft(); onClose(); }}>{t("ai.change.cancelEdit")}</button>
        {error && (!schema || error.code === "CHANGE_STALE") ? (
          <button type="button" className="ai-btn ai-btn--ghost" onClick={() => { setError(null); setRetry((n) => n + 1); }}>{t("ai.recovery.refresh")}</button>
        ) : null}
        <button type="submit" className="ai-btn ai-btn--primary" disabled={saving || !schema}>
          <i className={saving ? "pi pi-spin pi-spinner" : "pi pi-check"} aria-hidden="true" /> {t("ai.change.saveEdit")}
        </button>
      </div>
    </form>
  );
}

interface FieldsProps {
  schema: FormSchema;
  value: Args;
  onChange: (next: Args) => void;
  error: EditError | null;
  prefix?: string;
  allRemaining?: boolean;
  needsWarehouse?: boolean;
}

function Fields({ schema, value, onChange, error, prefix = "", allRemaining, needsWarehouse }: FieldsProps): React.JSX.Element {
  const shape = shapeOf(schema);
  return (
    <>
      {Object.entries(shape.properties ?? {}).filter(([key]) => !HIDDEN.has(key)).map(([key, sub]) => (
        <Field key={key} name={key} path={prefix + key} schema={sub} value={value[key]} error={error}
          required={shape.required?.includes(key) ?? false} allRemaining={!!allRemaining && key === "lines"}
          attention={!!needsWarehouse && key === "warehouseCode"} onChange={(v) => onChange({ ...value, [key]: v })} />
      ))}
    </>
  );
}

interface FieldProps {
  name: string;
  path: string;
  schema: FormSchema;
  value: unknown;
  required: boolean;
  attention: boolean;
  allRemaining: boolean;
  error: EditError | null;
  onChange: (v: unknown) => void;
}

function Field({ name, path, schema, value, required, attention, allRemaining, error, onChange }: FieldProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const label = t(`ai.arg.${name}`, { defaultValue: t(`ai.col.${name}`, { defaultValue: name }) });
  const shape = shapeOf(schema);
  const type = typeOf(shape);
  const invalid = error?.paths?.includes(path) ?? false;
  const invalidClass = invalid ? " ai-edit__invalid" : "";

  // Keep linked values intact unless the reviewer explicitly replaces a reference.
  if (typeof value === "string" && value.startsWith("$ref:")) {
    return (
      <div className="ai-edit__field">
        <span>{label}</span>
        <span className="ai-edit__dependency">
          <i className="pi pi-link" aria-hidden="true" /> {t("ai.change.dependsOn", { key: value.slice(5).split(".")[0] })}
          <button type="button" className="ai-btn ai-btn--ghost" onClick={() => onChange(undefined)}
            aria-label={t("ai.change.replaceLink") + " · " + label}>{t("ai.change.replaceLink")}</button>
        </span>
      </div>
    );
  }

  if (type === "array" && shape.items) {
    const rows = Array.isArray(value) ? (value as Args[]) : [];
    const item = shapeOf(shape.items);
    if (typeOf(item) !== "object") return null;
    const canAdd = shape.maxItems === undefined || rows.length < shape.maxItems;
    const canRemove = !required || rows.length > (shape.minItems ?? 0);
    return (
      <fieldset className={"ai-edit__lines" + invalidClass}>
        <legend>{label}</legend>
        {allRemaining && !rows.length ? <p className="ai-edit__hint">{t("ai.change.allRemainingLines")}</p> : null}
        {rows.map((row, i) => (
          <div key={i} className="ai-edit__line">
            <span className="ai-edit__line-no">{i + 1}</span>
            <div className="ai-edit__line-fields">
              <Fields schema={item} value={row} prefix={path + "." + i + "."} error={error}
                onChange={(next) => onChange(rows.map((r, ri) => (ri === i ? next : r)))} />
            </div>
            {canRemove ? (
              <button type="button" className="ai-btn ai-btn--ghost ai-btn--danger" aria-label={t("ai.change.removeLine") + " " + (i + 1)} onClick={() => onChange(!required && rows.length === 1 ? undefined : rows.filter((_, ri) => ri !== i))}>
                <i className="pi pi-trash" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        ))}
        {canAdd ? (
          <button type="button" className="ai-btn ai-btn--ghost" onClick={() => onChange([...rows, {}])}>
            <i className="pi pi-plus" aria-hidden="true" /> {t("ai.change.addLine")}
          </button>
        ) : null}
      </fieldset>
    );
  }

  if (type === "object") {
    return (
      <fieldset className={"ai-edit__lines" + invalidClass}>
        <legend>{label}</legend>
        <div className="ai-edit__line-fields">
          <Fields schema={shape} value={(value as Args | undefined) ?? {}} prefix={path + "."} error={error} onChange={onChange} />
        </div>
      </fieldset>
    );
  }

  const id = `ai-edit-${name}-${uid}`;
  const validationKey = isBlank(value) ? "validation.required" : isDecimal(shape) ? "imports.errors.INVALID_DECIMAL" : "ai.error.INVALID_INPUT";
  const aria = { "aria-invalid": invalid, "aria-required": required, "aria-describedby": invalid ? id + "-hint" : undefined };
  const wrap = (control: React.ReactNode): React.JSX.Element => (
    <div data-field={name} className={"ai-edit__field" + invalidClass + (attention ? " ai-edit__attention" : "")}>
      <label htmlFor={id}>
        {attention && !invalid ? <i className="pi pi-exclamation-triangle" aria-hidden="true" /> : null}
        {label}{required ? <span aria-hidden="true"> *</span> : null}
      </label>
      {control}
      {invalid ? (
        <small id={id + "-hint"}>
          <i className="pi pi-exclamation-triangle" aria-hidden="true" />
          {t(validationKey)}
        </small>
      ) : null}
    </div>
  );

  if (type === "boolean") return wrap(<Checkbox inputId={id} {...aria} checked={value === true} onChange={(e) => onChange(e.checked === true)} />);
  if (shape.enum) {
    const options = shape.enum.map((option) => ({ label: valueLabel(i18n, String(option)), value: option }));
    return wrap(<Dropdown inputId={id} {...aria} value={value ?? null} options={options} showClear={!required} onChange={(e) => onChange(e.value ?? "")} />);
  }

  const picker = PICKERS[name];
  const text = typeof value === "string" ? value : typeof value === "number" ? String(value) : "";
  if (picker === "party" || picker === "supplier" || picker === "customer") {
    return wrap(
      <PartyPicker inputId={id} value={text || null} excludeEmployees {...(picker === "party" ? {} : { kind: picker === "supplier" ? "SUPPLIER" : "CUSTOMER" })} onChange={(p) => onChange(p?.id ?? "")} />,
    );
  }
  if (picker) {
    const Select = RECORD_SELECTS[picker];
    return wrap(<Select id={id} value={text} required={required} invalid={invalid} describedBy={aria["aria-describedby"]} onChange={onChange} />);
  }

  if (type === "number" || type === "integer") {
    return wrap(<InputText id={id} {...aria} type="number" inputMode={type === "integer" ? "numeric" : "decimal"} dir="ltr" value={text}
      onChange={(e) => onChange(e.target.value === "" ? undefined : e.target.valueAsNumber)} />);
  }
  if (isDate(shape)) return wrap(<InputText id={id} {...aria} type="date" dir="ltr" value={text} onChange={(e) => onChange(e.target.value)} />);
  if (isDecimal(shape)) return wrap(<InputText id={id} {...aria} inputMode="decimal" dir="ltr" value={text} onChange={(e) => onChange(e.target.value)} />);
  return wrap(<InputText id={id} {...aria} dir="auto" value={text} onChange={(e) => onChange(e.target.value)} />);
}

interface SelectProps {
  id: string;
  value: string;
  onChange: (code: string) => void;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  selectionOnly?: boolean;
}

interface NamedRecord {
  name: string;
  nameAr: string | null;
  code: string;
  value?: string;
}

interface RecordProps extends SelectProps {
  records: readonly NamedRecord[] | undefined;
  loading: boolean;
  placeholder?: string;
}

function RecordSelect({ id, value, onChange, records, loading, disabled = false, required, invalid, describedBy, placeholder = "", selectionOnly }: RecordProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const aria = { "aria-required": required, "aria-invalid": invalid, "aria-describedby": describedBy };
  if (selectionOnly && !records?.length && !loading) {
    return <Dropdown className="ai-warehouse-unavailable" inputId={id} {...aria} disabled placeholder={t("ai.change.warehouseUnavailable")} />;
  }
  // Keep the existing code editable when the user may not read this list.
  if (!records && !loading) {
    return <InputText id={id} {...aria} disabled={disabled} dir="auto" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
  }
  const options = (records ?? []).map((r) => ({ label: r.code + " · " + localizedName(r, i18n.language), value: r.value ?? r.code }));
  // Preserve references to an inactive record until the user replaces them.
  if (!selectionOnly && value && !options.some((o) => o.value === value)) options.unshift({ label: value, value });
  return <Dropdown inputId={id} {...aria} value={value || null} options={options} filter showClear={!required && !selectionOnly} disabled={disabled}
    loading={loading} placeholder={placeholder} onChange={(e) => onChange(typeof e.value === "string" ? e.value : "")} />;
}

// Each field loads only its own list. The quick fix and the full editor both submit warehouse codes.
export function WarehouseSelect(props: SelectProps): React.JSX.Element {
  const { t } = useTranslation();
  const { data, isLoading } = useAllWarehouses();
  return <RecordSelect {...props} records={data} loading={isLoading} placeholder={t("purchasing.requests.chooseWarehouse")} />;
}

function AccountSelect(props: SelectProps): React.JSX.Element {
  const { data, isLoading } = useAccounts();
  return <RecordSelect {...props} records={data} loading={isLoading} />;
}

function ItemSelect(props: SelectProps): React.JSX.Element {
  const { data, isLoading } = useAllItems();
  return <RecordSelect {...props} records={data} loading={isLoading} />;
}

function TaxSelect(props: SelectProps): React.JSX.Element {
  const { data, isLoading } = useTaxCodes(false);
  return <RecordSelect {...props} records={data} loading={isLoading} />;
}

function EmployeeSelect(props: SelectProps): React.JSX.Element {
  const { data, isLoading } = useAllEmployees();
  return <RecordSelect {...props} records={data?.map((e) => ({ ...e, code: e.ref, value: e.id }))} loading={isLoading} />;
}

const RECORD_SELECTS = { warehouse: WarehouseSelect, account: AccountSelect, item: ItemSelect, tax: TaxSelect, employee: EmployeeSelect };
