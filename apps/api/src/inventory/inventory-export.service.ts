import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { GoodsReceiptService, StockIssueService, StockLevelService, StockMovementService, StockMovementExportLimitError, type StockMovementQuery, type StockLevelQuery } from "@erp/core";
import type { ExportedFile } from "../accounting/accounting-export.service.js";
import { CompanyDocumentService } from "../documents/company-document.service.js";
import type { SupportedDocumentLanguage } from "../i18n/server-i18n.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { stockLevelsToCsv, stockLevelsToPdfHtml } from "./exports/stock-levels-export.js";
import { localizedCompanyName } from "../common/company-name.js";
import { stockMovementsToCsv, stockMovementsToPdfHtml } from "./exports/stock-movements-export.js";

import type { InventoryDocumentsExportQueryDto } from "./dto/inventory-documents-query.dto.js";
import {
  inventoryReport, inventoryReportPdf, inventoryReportXlsx,
  type InventoryList, type InventoryDocument,
} from "./exports/inventory-documents-export.js";

@Injectable()
export class InventoryExportService {
  constructor(private readonly documents: CompanyDocumentService,
    private readonly prisma: PrismaService,
    private readonly stockLevels: StockLevelService,
    private readonly movements: StockMovementService,
    private readonly receipts: GoodsReceiptService,
    private readonly issues: StockIssueService,
  ) {}

  async exportDocuments(companyId: string, kind: InventoryList, query: InventoryDocumentsExportQueryDto): Promise<ExportedFile> {
    if (query.from && query.to && query.from > query.to) throw new BadRequestException("Invalid date range");
    const language = query.lang ?? "en";
    const service = kind === "goods-receipts" ? this.receipts : this.issues;
    const docs: InventoryDocument[] = [];
    let cursor: string | undefined;
    let lines = 0;
    do {
      const page = await service.list(companyId, { ...query, cursor, limit: "100" });
      for (const doc of page.data) {
        lines += doc.lineCount;
        if (lines > 20_000) throw new BadRequestException({ code: "INVENTORY_DOCUMENT_EXPORT_LIMIT" });
        docs.push(doc);
      }
      cursor = page.pageInfo.nextCursor ?? undefined;
    } while (cursor);
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: companyId }, select: { name: true, nameAr: true, defaultCurrency: true },
    });
    const report = await inventoryReport(kind, docs, language, company.defaultCurrency);
    if (query.format === "xlsx") {
      return {
        content: inventoryReportXlsx(report),
        contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        filename: kind + ".xlsx",
      };
    }
    const html = await inventoryReportPdf(report, localizedCompanyName(company, language));
    return {
      content: await this.documents.render(companyId, language, html, { landscape: true }),
      contentType: "application/pdf", filename: kind + ".pdf",
    };
  }

  async exportStockMovements(companyId: string, query: StockMovementQuery, format: "csv" | "pdf", lang: SupportedDocumentLanguage): Promise<ExportedFile> {
    if (query.from && query.to && query.from > query.to) throw new BadRequestException("Invalid date range");
    const entries = await this.movements.listForExport(companyId, query).catch((error: unknown) => {
      if (error instanceof StockMovementExportLimitError) throw new BadRequestException({ code: "STOCK_MOVEMENT_EXPORT_LIMIT" });
      throw error;
    });
    if (query.movementId && entries.length === 0) throw new NotFoundException("Movement not found");
    if (format === "csv") return { content: stockMovementsToCsv(entries), contentType: "text/csv; charset=utf-8", filename: "stock-movements.csv" };
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, nameAr: true, defaultCurrency: true } });
    const html = await stockMovementsToPdfHtml({ entries, language: lang, companyName: localizedCompanyName(company, lang), currency: company.defaultCurrency,
      from: query.from?.toISOString().slice(0, 10), to: query.to?.toISOString().slice(0, 10) });
    return { content: await this.documents.render(companyId, lang, html, { landscape: true }), contentType: "application/pdf", filename: "stock-movements.pdf" };
  }

  async exportStockLevels(
    companyId: string,
    query: StockLevelQuery,
    format: "csv" | "pdf",
    lang: SupportedDocumentLanguage,
  ): Promise<ExportedFile> {
    const [entries, company] = await Promise.all([
      this.stockLevels.list(companyId, query),
      this.prisma.company.findUniqueOrThrow({
        where: { id: companyId },
        select: { name: true, nameAr: true, defaultCurrency: true },
      }),
    ]);
    if (format === "csv") {
      return {
        content: stockLevelsToCsv(entries, company.defaultCurrency),
        contentType: "text/csv; charset=utf-8",
        filename: "stock-levels.csv",
      };
    }
    const html = await stockLevelsToPdfHtml({
      entries,
      language: lang,
      companyName: localizedCompanyName(company, lang),
      currency: company.defaultCurrency,
    });
    return { content: await this.documents.render(companyId, lang, html), contentType: "application/pdf", filename: "stock-levels.pdf" };
  }
}
