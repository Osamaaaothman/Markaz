import { issuedFooter } from "../../documents/document-issued-footer.js";
import type { PurchaseRequestDetail } from "@erp/core";
import { renderReportShell } from "../../accounting/exports/report-document.util.js";
import { escapeHtml } from "../../common/html-escape.js";
import { getDocumentTranslator, type SupportedDocumentLanguage } from "../../i18n/server-i18n.js";

// Quantities arrive as fixed-point strings straight from the database. Trimming the
// trailing zeros as text keeps the printed value exact — running them through Number
// would lose precision on large or long-fraction quantities.
function trimQuantity(value: string): string {
  const trimmed = value.trim();
  if (!trimmed.includes(".")) return trimmed;
  const [whole = "", fraction = ""] = trimmed.split(".");
  const significant = fraction.replace(/0+$/, "");
  return significant ? `${whole}.${significant}` : whole;
}

export async function purchaseRequestToPdfHtml(params: {
  readonly request: PurchaseRequestDetail;
  readonly language: SupportedDocumentLanguage;
  readonly companyName: string;
  readonly logoDataUri?: string | undefined;
  readonly sellerVatNumber?: string | null;
  readonly sellerCrNumber?: string | null;
  readonly sellerAddress?: string | null;
  readonly sellerPhone?: string | null;
  readonly issuedBy?: string | null;
  readonly issuedAt?: string | null;
}): Promise<string> {
  const t = await getDocumentTranslator(params.language);
  const { request } = params;
  const warehouse = params.language === "ar" && request.warehouseNameAr ? request.warehouseNameAr : request.warehouseName;
  const status = t(`purchaseRequest.statuses.${request.status}`);
  const showApproved = request.lines.some((l) => l.approvedQuantity !== null);

  const sellerDetailLines = [
    ...(params.sellerVatNumber?.trim() ? [`${t("seller.vatNumber")}: ${params.sellerVatNumber}`] : []),
    ...(params.sellerCrNumber?.trim() ? [`${t("seller.crNumber")}: ${params.sellerCrNumber}`] : []),
    ...(params.sellerAddress?.trim() ? [params.sellerAddress] : []),
    ...(params.sellerPhone?.trim() ? [`${t("seller.phone")}: ${params.sellerPhone}`] : []),
  ];

  const metaRows = [
    [t("purchaseRequest.number"), request.number],
    [t("purchaseRequest.date"), request.createdAt.slice(0, 10)],
    ...(warehouse ? [[t("purchaseRequest.warehouse"), warehouse]] : []),
    [t("purchaseRequest.status"), status],
  ]
    .map(([k, v]) => `<tr><th>${escapeHtml(k ?? "")}</th><td>${escapeHtml(v ?? "")}</td></tr>`)
    .join("");

  const lineRows = request.lines
    .map((l) => {
      const item = params.language === "ar" && l.itemNameAr ? l.itemNameAr : l.itemName;
      const approved = l.approvedQuantity === null ? "—" : trimQuantity(l.approvedQuantity);
      return `<tr>
        <td>${escapeHtml(l.itemCode)}</td>
        <td>${escapeHtml(item)}</td>
        <td>${escapeHtml(l.unit)}</td>
        <td class="amount">${escapeHtml(trimQuantity(l.quantity))}</td>
        ${showApproved ? `<td class="amount">${escapeHtml(approved)}</td>` : ""}
        <td>${escapeHtml(l.notes ?? "—")}</td>
      </tr>`;
    })
    .join("");

  const extraCss = `
  .pr-meta { display: flex; justify-content: right; margin-block-end: 14pt; }
  table.pr-meta-table { width: auto; border: none; }
  table.pr-meta-table th, table.pr-meta-table td { border: none; padding: 2pt 6pt; background: none; font-size: 9pt; white-space: nowrap; }
  table.pr-meta-table th { color: #666; font-weight: 400; }
  table.pr-meta-table td { font-weight: 600; text-align: end; }
  table.pr-lines th { background: #1a1a1a; color: #fff; border-color: #1a1a1a; font-size: 9pt; }
  table.pr-lines td { font-size: 9pt; }
  table.pr-lines tbody tr:nth-child(even) td { background: #f9f9fb; }
  .pr-notes { font-size: 8.5pt; color: #555; margin-block-start: 8pt; }
  .pr-rejection { font-size: 8.5pt; color: #555; margin-block-start: 8pt; }
  `;

  return renderReportShell({
    language: params.language,
    documentTitle: `${t("purchaseRequest.title")} ${request.number}`,
    companyName: params.companyName,
    ...(params.logoDataUri ? { logoDataUri: params.logoDataUri } : {}),
    sellerDetailLines,
    title: t("purchaseRequest.title"),
    subtitle: "",
    extraCss,
    bodyHtml: `
<div class="pr-meta"><table class="pr-meta-table">${metaRows}</table></div>
<table class="pr-lines">
<thead><tr>
  <th>${escapeHtml(t("purchaseRequest.code"))}</th>
  <th>${escapeHtml(t("purchaseRequest.item"))}</th>
  <th>${escapeHtml(t("purchaseRequest.unit"))}</th>
  <th class="amount">${escapeHtml(t("purchaseRequest.qty"))}</th>
  ${showApproved ? `<th class="amount">${escapeHtml(t("purchaseRequest.approvedQty"))}</th>` : ""}
  <th>${escapeHtml(t("purchaseRequest.notes"))}</th>
</tr></thead>
<tbody>${lineRows}</tbody>
</table>
${request.notes ? `<p class="pr-notes">${escapeHtml(request.notes)}</p>` : ""}
${request.rejectionReason ? `<p class="pr-rejection"><strong>${escapeHtml(t("purchaseRequest.rejectionReason"))}:</strong> ${escapeHtml(request.rejectionReason)}</p>` : ""}`,
    footerHtml: issuedFooter(params, { issuedBy: t("document.issuedBy"), issuedAt: t("document.issuedAt"), notice: t("purchaseRequest.computerGenerated") }),
  });
}
