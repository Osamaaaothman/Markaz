import { strToU8, zipSync } from "fflate";
import type { GoodsReceiptSummary, StockIssueSummary } from "@erp/core";
import { renderReportShell } from "../../accounting/exports/report-document.util.js";
import { escapeHtml } from "../../common/html-escape.js";
import { getDocumentTranslator, type SupportedDocumentLanguage } from "../../i18n/server-i18n.js";

export type InventoryDocument = GoodsReceiptSummary | StockIssueSummary;
export type InventoryList = "goods-receipts" | "stock-issues";

export async function inventoryReport(
  kind: InventoryList,
  docs: readonly InventoryDocument[],
  language: SupportedDocumentLanguage,
  currency: string,
) {
  const t = await getDocumentTranslator(language);
  const name = (en: string, ar: string | null) => (language === "ar" && ar ? ar : en);
  const receipts = kind === "goods-receipts";
  const title = t(receipts ? "stockLists.receipts" : "stockLists.issues");
  const headings = [
    t("goodsReceipt.number"), t("goodsReceipt.date"), t("goodsReceipt.warehouse"),
    ...(receipts ? [t("goodsReceipt.supplier"), t("goodsReceipt.purchaseOrder")] : [t("stockIssue.costCenter")]),
    t("goodsReturn.code"), t("goodsReceipt.item"), t("goodsReceipt.unit"), t("goodsReceipt.qty"),
    `${t("goodsReceipt.unitCost")} (${currency})`, `${t("goodsReceipt.value")} (${currency})`,
  ];
  const rows = docs.flatMap((doc) => doc.lines.map((line) => [
    doc.number, doc.documentDate, name(doc.warehouseName, doc.warehouseNameAr),
    ...("partyName" in doc
      ? [name(doc.partyName ?? "", doc.partyNameAr), doc.purchaseOrderNumber ?? ""]
      : [doc.costCenterRef]),
    line.itemCode, name(line.itemName, line.itemNameAr), line.unit, line.quantity, line.unitCost, line.value,
  ]));
  return { language, title, headings, rows, count: docs.length };
}

type Report = Awaited<ReturnType<typeof inventoryReport>>;

export async function inventoryReportPdf(report: Report, companyName: string): Promise<string> {
  const { language, title, headings, rows, count } = report;
  const t = await getDocumentTranslator(language);
  const body = rows.map((row) => `<tr>${row.map((v, i) =>
    `<td${i >= row.length - 3 ? ' class="amount"' : ""}><bdi>${escapeHtml(v || "—")}</bdi></td>`
  ).join("")}</tr>`).join("");
  return renderReportShell({
    language, companyName, documentTitle: title, title,
    subtitle: t("stockLists.summary", { documents: count, lines: rows.length }),
    bodyHtml: `<table><thead><tr>${headings.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>
      <tbody>${body || `<tr><td colspan="${headings.length}">${escapeHtml(t("stockLists.empty"))}</td></tr>`}</tbody></table>`,
    extraCss: `@page { size: A4 landscape; margin: 12mm; }
      th, td { font-size: 8pt; padding: 5pt; overflow-wrap: anywhere; line-height: 1.6; }
      thead { display: table-header-group; } tr { break-inside: avoid; }
      tbody tr:nth-child(even) { background: #f8fafc; }
      td.amount { text-align: end; font-variant-numeric: tabular-nums; }`,
  });
}

// A single-sheet OOXML workbook. Inline strings keep codes, leading zeros and formula-like user
// input literal. Numeric cells use the decimal text directly; Excel loses precision past 15 digits.
export function inventoryReportXlsx({ language, title, headings, rows }: Report): Buffer {
  const xml = (v: string) => escapeHtml(v.replace(/[^\x09\x0a\x0d\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, ""));
  const sheetRows = [headings, ...rows].map((row, r) => {
    const cells = row.map((v, c) => {
      const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
      if (r > 0 && c >= row.length - 3 && /^-?\d+(\.\d+)?$/.test(v) && v.replace(/\D/g, "").length <= 15)
        return `<c r="${ref}" t="n"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
    });
    return `<row r="${r + 1}">${cells.join("")}</row>`;
  }).join("");
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const relationship = (type: string, target: string) => strToU8(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`
  );
  const lastColumn = String.fromCharCode(64 + headings.length);
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
      <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
    </Types>`),
    "_rels/.rels": relationship("officeDocument", "xl/workbook.xml"),
    "xl/_rels/workbook.xml.rels": relationship("worksheet", "worksheets/sheet1.xml"),
    "xl/workbook.xml": strToU8(`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${xml(title)}" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/worksheets/sheet1.xml": strToU8(`<worksheet xmlns="${main}">
      <sheetViews><sheetView workbookViewId="0" rightToLeft="${language === "ar" ? "1" : "0"}"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols><col min="1" max="${headings.length}" width="22" customWidth="1"/></cols>
      <sheetData>${sheetRows}</sheetData><autoFilter ref="A1:${lastColumn}${rows.length + 1}"/>
    </worksheet>`),
  }, { level: 1 }));
}
