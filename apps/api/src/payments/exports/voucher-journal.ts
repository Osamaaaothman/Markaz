import type { PrismaClient } from "@erp/db";
import { Money } from "@erp/shared";
import { escapeHtml } from "../../common/html-escape.js";
import type { SupportedDocumentLanguage } from "../../i18n/server-i18n.js";

export interface VoucherJournal {
  readonly number: string;
  readonly currency: string;
  readonly lines: readonly {
    readonly accountCode: string;
    readonly accountName: string;
    readonly accountNameAr: string | null;
    readonly costCenter: string | null;
    readonly debit: string;
    readonly credit: string;
  }[];
}

export async function loadVoucherJournal(prisma: PrismaClient, companyId: string, journalEntryId: string): Promise<VoucherJournal> {
  const entry = await prisma.journalEntry.findFirstOrThrow({
    where: { id: journalEntryId, companyId },
    select: {
      number: true,
      currency: true,
      lines: {
        orderBy: { lineNumber: "asc" },
        select: { debit: true, credit: true, account: { select: { code: true, name: true, nameAr: true } }, costCenter: { select: { code: true } } },
      },
    },
  });
  return {
    number: entry.number,
    currency: entry.currency,
    lines: entry.lines.map((l) => ({
      accountCode: l.account.code,
      accountName: l.account.name,
      accountNameAr: l.account.nameAr,
      costCenter: l.costCenter?.code ?? null,
      debit: l.debit.toFixed(4),
      credit: l.credit.toFixed(4),
    })),
  };
}

// The posted entry as a table at the foot of a printed voucher: account, debit, credit and totals.
export function voucherJournalHtml(journal: VoucherJournal, language: SupportedDocumentLanguage, t: (key: string) => string): string {
  const money = (v: string): string => escapeHtml(Money.of(v, journal.currency).toDecimalString());
  const cell = (v: string): string => (Money.of(v, journal.currency).isZero() ? "" : money(v));
  const total = (side: "debit" | "credit"): string =>
    money(journal.lines.reduce((sum, l) => sum.add(Money.of(l[side], journal.currency)), Money.zero(journal.currency)).toDecimalString(4));
  const rows = journal.lines
    .map((l) => {
      const name = language === "ar" && l.accountNameAr ? l.accountNameAr : l.accountName;
      const center = l.costCenter ? ` (${l.costCenter})` : "";
      return `<tr><td>${escapeHtml(`${l.accountCode} — ${name}${center}`)}</td><td class="amount">${cell(l.debit)}</td><td class="amount">${cell(l.credit)}</td></tr>`;
    })
    .join("");
  return `<h3 style="font-size:10pt; margin-block: 16pt 4pt;">${escapeHtml(`${t("voucherJournal.title")} ${journal.number}`)}</h3>
<table class="voucher-journal">
<thead><tr><th>${escapeHtml(t("voucherJournal.account"))}</th><th class="amount">${escapeHtml(t("voucherJournal.debit"))}</th><th class="amount">${escapeHtml(t("voucherJournal.credit"))}</th></tr></thead>
<tbody>${rows}
<tr><th>${escapeHtml(t("voucherJournal.total"))}</th><th class="amount">${total("debit")}</th><th class="amount">${total("credit")}</th></tr>
</tbody>
</table>`;
}
