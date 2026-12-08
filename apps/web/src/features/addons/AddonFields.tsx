import { useTranslation } from "react-i18next";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import type { Field } from "./use-addons";

// Renders the fields an add-on's manifest declares. A stored secret is never shown, only its hint.
export function AddonFields({
  fields,
  values,
  hints,
  onChange,
}: {
  readonly fields: readonly Field[];
  readonly values: Readonly<Record<string, string>>;
  readonly hints?: ReadonlyArray<{ key: string; set: boolean; hint: string | null }>;
  readonly onChange: (key: string, value: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation("addons");
  return (
    <>
      {fields.map((field) => {
        const stored = hints?.find((item) => item.key === field.key);
        const id = `addon-field-${field.key}`;
        return (
          <label key={field.key} className="addons-field" htmlFor={id}>
            <span>
              {t(field.labelKey)}
              {field.required && !stored?.set ? " *" : ""}
            </span>
            {field.kind === "select" ? (
              <Dropdown
                inputId={id}
                value={values[field.key] ?? ""}
                options={(field.options ?? []).map((option) => ({ value: option.value, label: t(option.labelKey) }))}
                onChange={(event) => onChange(field.key, String(event.value))}
              />
            ) : (
              <InputText
                id={id}
                dir="ltr"
                type={field.kind === "secret" ? "password" : "text"}
                autoComplete="off"
                value={values[field.key] ?? ""}
                placeholder={stored?.set ? t("secretStored", { hint: stored.hint ?? "••••" }) : ""}
                onChange={(event) => onChange(field.key, event.target.value)}
              />
            )}
            <small>{t(field.helpKey)}</small>
          </label>
        );
      })}
    </>
  );
}
