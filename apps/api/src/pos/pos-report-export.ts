import type { SessionReport } from "@erp/core";
import { renderReportShell } from "../accounting/exports/report-document.util.js";
import { escapeHtml } from "../common/html-escape.js";
import type { SupportedDocumentLanguage } from "../i18n/server-i18n.js";

type Translate = (key: string) => string;

// The rows of an X or Z report, shared by the PDF and the spreadsheet so the two cannot differ.
export function reportRows(report: SessionReport, t: Translate): [string, string][] {
  const money = (v: string | null): string => (v === null ? "—" : Number(v).toFixed(2));
  return [
    [t("pos.session"), report.number],
    [t("pos.register"), report.registerName],
    [t("pos.cashier"), report.cashier],
    [t("pos.openedAt"), report.openedAt.slice(0, 16).replace("T", " ")],
    [t("pos.closedAt"), report.closedAt ? report.closedAt.slice(0, 16).replace("T", " ") : "—"],
    [t("pos.openingFloat"), money(report.openingFloat)],
    [t("pos.cashIn"), money(report.cashIn)],
    [t("pos.cashOut"), money(report.cashOut)],
    [t("pos.salesCount"), String(report.salesCount)],
    [t("pos.returnsCount"), String(report.returnsCount)],
    [t("pos.salesTotal"), money(report.total.sales)],
    [t("pos.returnsTotal"), money(report.total.returns)],
    [t("pos.salesTax"), money(report.tax.sales)],
    [t("pos.returnsTax"), money(report.tax.returns)],
    [t("pos.discounts"), money(report.discounts)],
    ...report.byMethod.flatMap((m): [string, string][] => [
      [`${t(`pos.method.${m.method}`)} — ${t("pos.salesTotal")}`, money(m.sales)],
      [`${t(`pos.method.${m.method}`)} — ${t("pos.returnsTotal")}`, money(m.returns)],
    ]),
    ...report.byCategory.map((c): [string, string] => [`${t("pos.category")}: ${c.category ?? "—"}`, money(c.net)]),
    [t("pos.expectedCash"), money(report.cash.expected)],
    [t("pos.countedCash"), money(report.cash.counted)],
    [t("pos.cashVariance"), money(report.cash.variance)],
    [t("pos.expectedCard"), money(report.card.expected)],
    [t("pos.countedCard"), money(report.card.counted)],
    [t("pos.note"), report.note ?? "—"],
  ];
}

export function sessionReportHtml(report: SessionReport, language: SupportedDocumentLanguage, companyName: string, t: Translate): string {
  const body = reportRows(report, t)
    .map(([label, value]) => `<tr><td>${escapeHtml(label)}</td><td class="num"><bdi>${escapeHtml(value)}</bdi></td></tr>`)
    .join("");
  const title = t(report.status === "CLOSED" ? "pos.zReport" : "pos.xReport");
  return renderReportShell({
    language,
    documentTitle: `${title} ${report.number}`,
    companyName,
    title,
    subtitle: `${report.number} — ${report.registerName}`,
    bodyHtml: `<table><tbody>${body}</tbody></table>`,
  });
}
