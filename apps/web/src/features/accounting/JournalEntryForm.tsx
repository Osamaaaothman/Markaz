import { useDocumentDraft } from "../documents/use-document-draft";
import { DraftBar } from "../documents/DraftBar";
import { LineField } from "../../shared/ui/LineField";
import { zodResolver } from "@hookform/resolvers/zod";
import { KNOWN_CURRENCY_CODES, Money } from "@erp/shared";
import { useEffect, useState } from "react";
import { Controller, useFieldArray, useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { z } from "zod";
import { AxiosError } from "axios";
import { usePermissions } from "../../shared/auth/use-permissions";
import { localizedName } from "../../shared/lib/localized-name";
import { useAccounts } from "./use-accounts";
import { useFiscalPeriods } from "./use-fiscal-periods";
import { usePostJournalEntry, type PostJournalEntryInput } from "./use-post-journal-entry";
import { formatMoney } from "../../shared/lib/money";
import { toDateOnlyIsoString } from "../../shared/lib/format-date";
import type { CreatedInfo } from "../../shared/ui/CreatedDialog";

const lineSchema = z
  .object({
    accountId: z.string().min(1, "required"),
    debit: z.string(),
    credit: z.string(),
    description: z.string(),
  })
  .refine(
    (line) => {
      const hasDebit = line.debit.trim().length > 0;
      const hasCredit = line.credit.trim().length > 0;
      return hasDebit !== hasCredit;
    },
    { message: "exactlyOneAmount", path: ["debit"] },
  );

const formSchema = z
  .object({
    fiscalPeriodId: z.string().min(1, "required"),
    entryDate: z.date(),
    postingDate: z.date(),
    currency: z.string().min(1, "required"),
    lines: z.array(lineSchema).min(2, "minLines"),
  })
  .refine(
    (data) => {
      try {
        let debitTotal = Money.zero(data.currency);
        let creditTotal = Money.zero(data.currency);
        for (const line of data.lines) {
          if (line.debit.trim()) debitTotal = debitTotal.add(Money.of(line.debit, data.currency));
          if (line.credit.trim()) creditTotal = creditTotal.add(Money.of(line.credit, data.currency));
        }
        return debitTotal.equals(creditTotal) && debitTotal.isPositive();
      } catch {
        return false;
      }
    },
    { message: "mustBalance", path: ["lines"] },
  );

type FormValues = z.infer<typeof formSchema>;

const EMPTY_LINE = { accountId: "", debit: "", credit: "", description: "" };

export interface JournalEntryFormProps {
  readonly visible: boolean;
  readonly onHide: () => void;
  // Called with a summary of the saved entry so the page can show it in a dialog.
  readonly onCreated?: (info: CreatedInfo, entryId: string) => void;
}

export function JournalEntryForm({ visible, onHide, onCreated }: JournalEntryFormProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const { data: accounts } = useAccounts();
  const { data: fiscalPeriods } = useFiscalPeriods();
  const { can } = usePermissions();
  const [overrideReason, setOverrideReason] = useState("");


  const {
    control,
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isDirty },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      fiscalPeriodId: "",
      entryDate: new Date(),
      postingDate: new Date(),
      currency: "SAR",
      lines: [EMPTY_LINE, EMPTY_LINE],
    },
  });

  const { fields, append, remove } = useFieldArray({ control, name: "lines" });
  const values = watch();
  const draft = useDocumentDraft("journal_entry", values, (saved) => reset(saved), visible && (isDirty || values.lines.some((l) => l.accountId || l.debit || l.credit || l.description)));
  const postEntry = usePostJournalEntry(draft.id);
  const currency = watch("currency");
  const lines = watch("lines");

  // A line the auto-new-line-on-Enter feature added but the user never touched — dropped silently
  // right before validation runs, instead of blocking the save button or forcing a manual delete.
  const isBlankLine = (l: FormValues["lines"][number]): boolean => l.accountId === "" && l.debit.trim() === "" && l.credit.trim() === "" && l.description.trim() === "";

  useEffect(() => {
    if (visible) {
      reset();
      postEntry.reset();
      setOverrideReason("");
    }
    // Deliberately keyed on `visible` alone — reset()/postEntry.reset() are
    // stable identities (react-hook-form/TanStack Query), and re-running this
    // whenever `postEntry` itself changes would fight the mutation it's supposed
    // to be clearing.
  }, [visible]);

  const totals = lines.reduce(
    (acc, line) => {
      try {
        if (line.debit?.trim()) acc.debit = acc.debit.add(Money.of(line.debit, currency || "SAR"));
        if (line.credit?.trim()) acc.credit = acc.credit.add(Money.of(line.credit, currency || "SAR"));
      } catch {
        /* invalid amount — surfaced by field-level validation instead */
      }
      return acc;
    },
    { debit: Money.zero(currency || "SAR"), credit: Money.zero(currency || "SAR") },
  );

  // Accounts owned by a subledger among the chosen lines. The server refuses them unless an override reason is sent.
  const controlled = (accounts ?? []).filter((a) => a.controlSource && lines.some((l) => l.accountId === a.id));
  const mayOverride = can("journal_entry:override_control");
  const postErrorCode = postEntry.error instanceof AxiosError ? (postEntry.error.response?.data as { error?: { code?: string } } | undefined)?.error?.code : undefined;

  const submitWithCleanup = (e: React.BaseSyntheticEvent): void => {
    const blankIndexes = watch("lines").reduce<number[]>((acc, l, i) => (isBlankLine(l) ? [...acc, i] : acc), []);
    if (blankIndexes.length > 0) remove(blankIndexes);
    void onSubmit(e);
  };

  const onSubmit = handleSubmit(async (values) => {
    if (!draft.ready || !await draft.save()) return;
    const input: PostJournalEntryInput = {
      fiscalPeriodId: values.fiscalPeriodId,
      entryDate: toDateOnlyIsoString(values.entryDate),
      postingDate: toDateOnlyIsoString(values.postingDate),
      currency: values.currency,
      ...(controlled.length > 0 && mayOverride && overrideReason.trim().length >= 5 ? { controlOverrideReason: overrideReason.trim() } : {}),
      lines: values.lines.map((line) => ({
        accountId: line.accountId,
        ...(line.debit.trim() ? { debit: line.debit } : {}),
        ...(line.credit.trim() ? { credit: line.credit } : {}),
        ...(line.description.trim() ? { description: line.description } : {}),
      })),
    };
    postEntry.mutate(input, {
      onSuccess: (saved) => {
        void draft.complete();
        onCreated?.({
          title: t("accounting.journalEntries.new"),
          headline: saved.number,
          rows: [
            { label: t("created.date"), value: input.entryDate, ltr: true },
            { label: t("created.currency"), value: input.currency },
            { label: t("created.debit"), value: formatMoney(totals.debit.toDecimalString(4), input.currency), ltr: true },
            { label: t("created.credit"), value: formatMoney(totals.credit.toDecimalString(4), input.currency), ltr: true },
            { label: t("created.lines"), value: String(input.lines.length) },
          ],
        }, saved.journalEntryId);
        onHide();
      },
    });
  });

  return (
    <Dialog
      header={t("accounting.journalEntries.new")}
      visible={visible}
      onHide={onHide}
      className="erp-dialog"
      modal
    >
      <DraftBar draft={draft} />
      <form onSubmit={(e) => { e.preventDefault(); submitWithCleanup(e); }} noValidate className="erp-form">
        <div className="erp-form__row">
          <div className="erp-field">
            <label htmlFor="fiscalPeriodId">{t("accounting.journalEntries.fiscalPeriod")}</label>
            <Controller
              control={control}
              name="fiscalPeriodId"
              render={({ field }) => (
                <Dropdown
                  inputId="fiscalPeriodId"
                  value={field.value}
                  onChange={(e) => field.onChange(e.value)}
                  options={(fiscalPeriods ?? []).map((p) => ({
                    label: `${t("accounting.journalEntries.fiscalPeriod")} ${p.periodNumber}`,
                    value: p.id,
                  }))}
                  className={errors.fiscalPeriodId ? "p-invalid" : ""}
                />
              )}
            />
          </div>
          <div className="erp-field">
            <label htmlFor="currency">{t("accounting.journalEntries.currency")}</label>
            <Controller
              control={control}
              name="currency"
              render={({ field }) => (
                <Dropdown
                  inputId="currency"
                  value={field.value}
                  onChange={(e) => field.onChange(e.value)}
                  options={KNOWN_CURRENCY_CODES.map((code) => ({ label: code, value: code }))}
                  className={errors.currency ? "p-invalid" : ""}
                />
              )}
            />
          </div>
        </div>

        <div className="erp-form__row">
          <div className="erp-field">
            <label htmlFor="entryDate">{t("accounting.journalEntries.entryDate")}</label>
            <Controller
              control={control}
              name="entryDate"
              render={({ field }) => (
                <Calendar inputId="entryDate" value={field.value} onChange={(e) => field.onChange(e.value)} dateFormat="yy-mm-dd" />
              )}
            />
          </div>
          <div className="erp-field">
            <label htmlFor="postingDate">{t("accounting.journalEntries.postingDate")}</label>
            <Controller
              control={control}
              name="postingDate"
              render={({ field }) => (
                <Calendar inputId="postingDate" value={field.value} onChange={(e) => field.onChange(e.value)} dateFormat="yy-mm-dd" />
              )}
            />
          </div>
        </div>

        <h3 className="erp-form__section-title">{t("accounting.journalEntries.lines")}</h3>
        <div className="erp-lines">
          {fields.map((field, index) => (
            <div key={field.id} className="erp-lines__row">
              <Controller
                control={control}
                name={`lines.${index}.accountId`}
                render={({ field: f }) => (
                  <LineField label={t("accounting.journalEntries.account")}><Dropdown
                    value={f.value}
                    onChange={(e) => f.onChange(e.value)}
                    options={(accounts ?? []).map((a) => ({
                      label: `${a.code} — ${localizedName(a, i18n.language)}${a.controlSource ? ` (${t("controlAccounts.badge")})` : ""}`,
                      value: a.id,
                    }))}
                    filter
                    placeholder={t("accounting.journalEntries.account")}
                    className={errors.lines?.[index]?.accountId ? "p-invalid erp-lines__account" : "erp-lines__account"}
                  /></LineField>
                )}
              />
              <LineField label={t("accounting.journalEntries.debit")}><InputText
                placeholder={t("accounting.journalEntries.debit")}
                {...register(`lines.${index}.debit`)}
                className={`erp-lines__amount${errors.lines?.[index]?.debit ? " p-invalid" : ""}`}
              /></LineField>
              <LineField label={t("accounting.journalEntries.credit")}><InputText
                placeholder={t("accounting.journalEntries.credit")}
                {...register(`lines.${index}.credit`)}
                className="erp-lines__amount"
              /></LineField>
              <LineField label={t("accounting.journalEntries.description")}><InputText
                placeholder={t("accounting.journalEntries.description")}
                {...register(`lines.${index}.description`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && index === fields.length - 1) {
                    e.preventDefault();
                    append(EMPTY_LINE);
                  }
                }}
                className="erp-lines__description"
              /></LineField>
              <Button
                type="button"
                icon="pi pi-trash"
                text
                severity="danger"
                aria-label={t("actions.removeLine")}
                onClick={() => remove(index)}
                disabled={fields.length <= 2}
              />
            </div>
          ))}
        </div>
        <Button
          type="button"
          data-erp-add-line
          label={t("actions.addLine")}
          icon="pi pi-plus"
          text
          onClick={() => append(EMPTY_LINE)}
        />

        <div className="erp-lines__totals">
          <span>
            {t("accounting.journalEntries.totalDebit")}: <strong>{formatMoney(totals.debit.toDecimalString(), currency || "SAR")}</strong>
          </span>
          <span>
            {t("accounting.journalEntries.totalCredit")}: <strong>{formatMoney(totals.credit.toDecimalString(), currency || "SAR")}</strong>
          </span>
        </div>

        {errors.lines?.root?.message ? (
          <p className="erp-field__error">{t(`validation.${errors.lines.root.message}`)}</p>
        ) : null}

        {controlled.length > 0 ? (
          <div className="erp-field">
            <p className="erp-field__error">
              {t("controlAccounts.warning", { accounts: controlled.map((a) => `${a.code} — ${localizedName(a, i18n.language)}`).join(", ") })}
            </p>
            {mayOverride ? (
              <>
                <label htmlFor="controlOverrideReason">{t("controlAccounts.overrideReason")}</label>
                <InputText id="controlOverrideReason" value={overrideReason} maxLength={500} onChange={(e) => setOverrideReason(e.target.value)} />
                <small>{t("controlAccounts.overrideHint")}</small>
              </>
            ) : null}
          </div>
        ) : null}

        {postEntry.isError ? (
          <p className="erp-auth-card__error">{t(postErrorCode === "CONTROL_ACCOUNT_MANUAL_POSTING" ? "controlAccounts.refused" : "accounting.journalEntries.postError")}</p>
        ) : null}

        <div className="erp-form__actions">
          <Button type="button" label={t("actions.cancel")} outlined onClick={onHide} />
          <Button type="submit" label={t("accounting.journalEntries.submit")} loading={postEntry.isPending} disabled={!draft.ready || draft.status === "completed"} />
        </div>
      </form>
    </Dialog>
  );
}
