import { ReplenishmentService } from "@erp/core";
import { ReplenishmentQueryDto } from "./dto/replenishment-query.dto.js";
import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Patch, Post, Put, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import {
  AccountMappingError,
  AccountMappingService,
  AttachmentService,
  GoodsReceiptError,
  GoodsReceiptService,
  ItemError,
  ItemService,
  StockCountError,
  StockCountService,
  StockIssueError,
  StockIssueService,
  StockLevelService,
  StockMovementService,
  UnmappedAccountError,
  WarehouseError,
  WarehouseService,
  type AccountMappingEntry,
  type AccountMappingKey,
  type GoodsReceiptDetail,
  type GoodsReceiptListPage,
  type GoodsReceiptResult,
  type ItemListPage,
  type ItemSummary,
  type StockCountPostResult,
  type StockCountRecordResult,
  type StockCountDetail,
  type StockCountSummary,
  type StockIssueDetail,
  type StockIssueListPage,
  type StockIssueResult,
  type StockLevelEntry,
  type StockMovementPage,
  type WarehouseListPage,
  type WarehouseSummary,
} from "@erp/core";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { CorrelationId } from "../common/correlation-id.decorator.js";
import { IdempotencyKey, OptionalIdempotencyKey } from "../common/idempotency-key.decorator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { ItemGroupDto } from "./dto/item-unit.dto.js";
import { CreateItemDto } from "./dto/create-item.dto.js";
import { CreateGoodsReceiptDto } from "./dto/create-goods-receipt.dto.js";
import { CreateStockIssueDto } from "./dto/create-stock-issue.dto.js";
import { CreateWarehouseDto } from "./dto/create-warehouse.dto.js";
import { ItemGroupCountsQueryDto, ItemsQueryDto } from "./dto/items-query.dto.js";
import { RecordStockCountDto } from "./dto/record-stock-count.dto.js";
import { SetAccountMappingDto } from "./dto/set-account-mapping.dto.js";
import { InventoryDocumentsQueryDto, InventoryDocumentsExportQueryDto } from "./dto/inventory-documents-query.dto.js";
import { StockCountsQueryDto } from "./dto/stock-counts-query.dto.js";
import { StockLevelsExportQueryDto } from "./dto/stock-levels-export-query.dto.js";
import { StockLevelsQueryDto } from "./dto/stock-levels-query.dto.js";
import { InventoryExportService } from "./inventory-export.service.js";
import { StockMovementsQueryDto } from "./dto/stock-movements-query.dto.js";
import { StockMovementsExportQueryDto } from "./dto/stock-movements-export-query.dto.js";
import { UpdateItemDto } from "./dto/update-item.dto.js";
import { UpdateWarehouseDto } from "./dto/update-warehouse.dto.js";
import { WarehousesQueryDto } from "./dto/warehouses-query.dto.js";
import { CompanyDocumentService } from "../documents/company-document.service.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { SUPPORTED_DOCUMENT_LANGUAGES, type SupportedDocumentLanguage } from "../i18n/server-i18n.js";
import { goodsReceiptToPdfHtml } from "./exports/goods-receipt-export.js";
import { stockIssueToPdfHtml } from "./exports/stock-issue-export.js";
import { stockCountToPdfHtml } from "./exports/stock-count-export.js";
import { localizedCompanyName } from "../common/company-name.js";

@Controller("v1")
export class InventoryController {
  constructor(private readonly documents: CompanyDocumentService,
    private readonly replenishment: ReplenishmentService,
    private readonly warehouses: WarehouseService,
    private readonly items: ItemService,
    private readonly accountMappings: AccountMappingService,
    private readonly stockLevels: StockLevelService,
    private readonly goodsReceipts: GoodsReceiptService,
    private readonly stockIssues: StockIssueService,
    private readonly stockCounts: StockCountService,
    private readonly exports: InventoryExportService,
    private readonly movements: StockMovementService,
    private readonly prisma: PrismaService,
    private readonly attachments: AttachmentService,
  ) {}

  // ── Warehouses ──────────────────────────────────────────────────────────────

  @Get("replenishment")
  @RequirePermission("stock", "read")
  async replenishmentList(@CurrentUser() actor: CurrentUserPayload, @Query() query: ReplenishmentQueryDto) {
    const result = await this.replenishment.list(actor.companyId, query.warehouseId, query.cursor);
    if (!result) throw new NotFoundException();
    return result;
  }

  @Get("warehouses")
  @RequirePermission("warehouse", "read")
  listWarehouses(@CurrentUser() actor: CurrentUserPayload, @Query() query: WarehousesQueryDto): Promise<WarehouseListPage> {
    return this.warehouses.list(actor.companyId, query);
  }

  @Post("warehouses")
  @RequirePermission("warehouse", "create")
  createWarehouse(
    @Body() dto: CreateWarehouseDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<WarehouseSummary> {
    return this.mapWarehouseErrors(this.warehouses.create(dto, actor, correlationId));
  }

  @Patch("warehouses/:id")
  @RequirePermission("warehouse", "update")
  updateWarehouse(
    @Param("id") id: string,
    @Body() dto: UpdateWarehouseDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<WarehouseSummary> {
    return this.mapWarehouseErrors(this.warehouses.update(id, dto, actor, correlationId));
  }

  private async mapWarehouseErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof WarehouseError)) throw error;
      switch (error.code) {
        case "DUPLICATE_CODE":
          throw new ConflictException(error.message);
        case "WAREHOUSE_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "STOCK_ON_HAND":
          throw new ConflictException({ message: error.message, code: error.code });
      }
    }
  }

  // ── Items ───────────────────────────────────────────────────────────────────

  @Get("item-groups")
  @RequirePermission("item","read")
  itemGroups(@CurrentUser() actor:CurrentUserPayload) {
    return this.items.groups(actor.companyId);
  }

  @Get("item-groups/counts")
  @RequirePermission("item", "read")
  itemGroupCounts(@CurrentUser() actor: CurrentUserPayload, @Query() query: ItemGroupCountsQueryDto) {
    return this.items.groupCounts(actor.companyId, query);
  }

  @Post("item-groups")
  @RequirePermission("item","create")
  addItemGroup(@Body() dto:ItemGroupDto, @CurrentUser() actor:CurrentUserPayload, @CorrelationId() correlationId:string) {
    return this.mapItemErrors(this.items.saveGroup(null,dto,actor,correlationId));
  }

  @Patch("item-groups/:id")
  @RequirePermission("item","update")
  editItemGroup(@Param("id") id:string, @Body() dto:ItemGroupDto, @CurrentUser() actor:CurrentUserPayload, @CorrelationId() correlationId:string) {
    return this.mapItemErrors(this.items.saveGroup(id,dto,actor,correlationId));
  }

  @Get("items")
  @RequirePermission("item", "read")
  listItems(@CurrentUser() actor: CurrentUserPayload, @Query() query: ItemsQueryDto): Promise<ItemListPage> {
    return this.items.list(actor.companyId, query);
  }

  @Post("items")
  @RequirePermission("item", "create")
  createItem(@Body() dto: CreateItemDto, @CurrentUser() actor: CurrentUserPayload, @CorrelationId() correlationId: string): Promise<ItemSummary> {
    return this.mapItemErrors(this.items.create(dto, actor, correlationId));
  }

  @Patch("items/:id")
  @RequirePermission("item", "update")
  updateItem(
    @Param("id") id: string,
    @Body() dto: UpdateItemDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<ItemSummary> {
    return this.mapItemErrors(this.items.update(id, dto, actor, correlationId));
  }

  private async mapItemErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof ItemError)) throw error;
      switch (error.code) {
        case "DUPLICATE_CODE":
          throw new ConflictException(error.message);
        case "ITEM_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "ITEM_GROUP":
        case "ITEM_UNIT":
        case "BASE_IN_USE":
        case "BARCODE_IN_USE":
          throw new BadRequestException({message:error.message, code:error.code});
        case "STOCK_ON_HAND":
          throw new ConflictException({ message: error.message, code: error.code });
      }
    }
  }

  // ── Stock levels (read-only) ───────────────────────────────────────────────

  @Get("stock-levels")
  @RequirePermission("stock", "read")
  listStockLevels(@CurrentUser() actor: CurrentUserPayload, @Query() query: StockLevelsQueryDto): Promise<StockLevelEntry[]> {
    return this.stockLevels.list(actor.companyId, query);
  }

  @Get("stock-levels/export")
  @RequirePermission("stock", "read")
  async exportStockLevels(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: StockLevelsExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const { format, lang, ...filters } = query;
    const file = await this.exports.exportStockLevels(actor.companyId, filters, format, lang ?? "en");
    res.header("Content-Type", file.contentType);
    res.header("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }

  // ── Stock movements (the stock card; read-only) ────────────────────────────

  @Get("stock-movements")
  @RequirePermission("stock", "read")
  listStockMovements(@CurrentUser() actor: CurrentUserPayload, @Query() query: StockMovementsQueryDto): Promise<StockMovementPage> {
    return this.movements.list(actor.companyId, toMovementQuery(query));
  }

  @Get("stock-movements/export")
  @RequirePermission("stock", "read")
  async exportStockMovements(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: StockMovementsExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.exports.exportStockMovements(actor.companyId, { ...toMovementQuery(query), ...(query.movementId ? { movementId: query.movementId } : {}) }, query.format ?? "csv", query.lang ?? "en");
    res.header("Content-Type", file.contentType);
    res.header("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }

  // ── Account mapping (tenant config: which account each posting key lands in) ─

  @Get("account-mappings")
  @RequirePermission("account_mapping", "read")
  listAccountMappings(@CurrentUser() actor: CurrentUserPayload): Promise<AccountMappingEntry[]> {
    return this.accountMappings.list(actor.companyId);
  }

  @Put("account-mappings/:key")
  @RequirePermission("account_mapping", "update")
  setAccountMapping(
    @Param("key") key: string,
    @Body() dto: SetAccountMappingDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<AccountMappingEntry> {
    return this.mapAccountMappingErrors(
      this.accountMappings.set(key as AccountMappingKey, dto.accountId, actor, correlationId),
    );
  }

  private async mapAccountMappingErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (!(error instanceof AccountMappingError)) throw error;
      switch (error.code) {
        case "ACCOUNT_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "ACCOUNT_NOT_POSTABLE":
        case "ACCOUNT_NOT_GROUP":
        case "ACCOUNT_WRONG_TYPE":
          throw new BadRequestException(error.message);
      }
    }
  }

  // ── Goods receipts ──────────────────────────────────────────────────────────

  @Get("goods-receipts")
  @RequirePermission("goods_receipt", "read")
  listGoodsReceipts(@CurrentUser() actor: CurrentUserPayload, @Query() query: InventoryDocumentsQueryDto): Promise<GoodsReceiptListPage> {
    return this.goodsReceipts.list(actor.companyId, query);
  }

  @Get("goods-receipts/export")
  @RequirePermission("goods_receipt", "read")
  async exportGoodsReceipts(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: InventoryDocumentsExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.exports.exportDocuments(actor.companyId, "goods-receipts", query);
    res.header("Content-Type", file.contentType);
    res.header("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }

  @Get("goods-receipts/:id")
  @RequirePermission("goods_receipt", "read")
  async getGoodsReceipt(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<GoodsReceiptDetail> {
    const receipt = await this.goodsReceipts.get(id, actor.companyId);
    if (!receipt) throw new NotFoundException("Goods receipt not found");
    return receipt;
  }

  @Post("goods-receipts")
  @RequirePermission("goods_receipt", "create")
  createGoodsReceipt(
    @Body() dto: CreateGoodsReceiptDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<GoodsReceiptResult> {
    return this.mapGoodsReceiptErrors(
      this.goodsReceipts.create(
        {
          warehouseId: dto.warehouseId,
          ...(dto.partyId !== undefined ? { partyId: dto.partyId } : {}),
          documentDate: new Date(dto.documentDate),
          ...(dto.reference !== undefined ? { reference: dto.reference } : {}),
          lines: dto.lines,
        },
        actor,
        correlationId,
        idempotencyKey,
      ),
    );
  }

  private async mapGoodsReceiptErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof UnmappedAccountError) throw new BadRequestException(error.message);
      if (!(error instanceof GoodsReceiptError)) throw error;
      switch (error.code) {
        case "WAREHOUSE_NOT_FOUND":
        case "ITEM_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "NO_OPEN_PERIOD":
        case "EMPTY_RECEIPT":
          throw new BadRequestException(error.message);
      }
    }
  }

  // ── Stock issues ────────────────────────────────────────────────────────────

  @Get("stock-issues")
  @RequirePermission("stock_issue", "read")
  listStockIssues(@CurrentUser() actor: CurrentUserPayload, @Query() query: InventoryDocumentsQueryDto): Promise<StockIssueListPage> {
    return this.stockIssues.list(actor.companyId, query);
  }

  @Get("stock-issues/export")
  @RequirePermission("stock_issue", "read")
  async exportStockIssues(
    @CurrentUser() actor: CurrentUserPayload,
    @Query() query: InventoryDocumentsExportQueryDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const file = await this.exports.exportDocuments(actor.companyId, "stock-issues", query);
    res.header("Content-Type", file.contentType);
    res.header("Content-Disposition", `attachment; filename="${file.filename}"`);
    res.send(file.content);
  }

  @Get("stock-issues/:id")
  @RequirePermission("stock_issue", "read")
  async getStockIssue(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<StockIssueDetail> {
    const issue = await this.stockIssues.get(id, actor.companyId);
    if (!issue) throw new NotFoundException("Stock issue not found");
    return issue;
  }

  @Post("stock-issues")
  @RequirePermission("stock_issue", "create")
  createStockIssue(
    @Body() dto: CreateStockIssueDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<StockIssueResult> {
    return this.mapStockIssueErrors(
      this.stockIssues.create(
        {
          warehouseId: dto.warehouseId,
          costCenterRef: dto.costCenterRef,
          documentDate: new Date(dto.documentDate),
          lines: dto.lines,
        },
        actor,
        correlationId,
        idempotencyKey,
      ),
    );
  }

  private async mapStockIssueErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof UnmappedAccountError) throw new BadRequestException(error.message);
      if (!(error instanceof StockIssueError)) throw error;
      switch (error.code) {
        case "WAREHOUSE_NOT_FOUND":
        case "ITEM_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "NO_OPEN_PERIOD":
        case "EMPTY_ISSUE":
        case "INSUFFICIENT_STOCK":
          throw new BadRequestException(error.message);
      }
    }
  }

  // ── Stock counts (recorded as a draft, posted as a separate step) ──────────

  @Get("stock-counts")
  @RequirePermission("stock_count", "read")
  listStockCounts(@CurrentUser() actor: CurrentUserPayload, @Query() query: StockCountsQueryDto): Promise<StockCountSummary[]> {
    return this.stockCounts.list(actor.companyId, query);
  }

  // Accounts a count posting needs that are not linked yet. Declared before ":id". Keys only, so a stock user who may
  // not read the account mapping can still be told why posting is unavailable.
  @Get("stock-counts/missing-accounts")
  @RequirePermission("stock_count", "read")
  async stockCountMissingAccounts(@CurrentUser() actor: CurrentUserPayload): Promise<{ readonly missing: readonly string[] }> {
    const entries = await this.accountMappings.list(actor.companyId);
    const needed: readonly string[] = ["INVENTORY", "COUNT_GAIN", "COUNT_LOSS"];
    return { missing: entries.filter((e) => needed.includes(e.key) && e.accountId === null).map((e) => e.key) };
  }

  @Get("stock-counts/:id")
  @RequirePermission("stock_count", "read")
  async getStockCount(@Param("id") id: string, @CurrentUser() actor: CurrentUserPayload): Promise<StockCountDetail> {
    const count = await this.stockCounts.get(id, actor.companyId);
    if (!count) throw new NotFoundException("Stock count not found");
    return count;
  }

  @Post("stock-counts")
  @RequirePermission("stock_count", "create")
  recordStockCount(
    @OptionalIdempotencyKey() submissionKey: string | undefined,
    @Body() dto: RecordStockCountDto,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
  ): Promise<StockCountRecordResult> {
    return this.mapStockCountErrors(
      this.stockCounts.record(
        { warehouseId: dto.warehouseId, documentDate: new Date(dto.documentDate), lines: dto.lines },
        actor,
        correlationId,
        submissionKey,
      ),
    );
  }

  @Post("stock-counts/:id/post")
  @RequirePermission("stock_count", "post")
  postStockCount(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @CorrelationId() correlationId: string,
    @IdempotencyKey() idempotencyKey: string,
  ): Promise<StockCountPostResult> {
    return this.mapStockCountErrors(this.stockCounts.post(id, actor, correlationId, idempotencyKey));
  }

  private async mapStockCountErrors<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof UnmappedAccountError) throw new BadRequestException(error.message);
      if (!(error instanceof StockCountError)) throw error;
      switch (error.code) {
        case "WAREHOUSE_NOT_FOUND":
        case "ITEM_NOT_FOUND":
        case "COUNT_NOT_FOUND":
          throw new NotFoundException(error.message);
        case "EMPTY_COUNT":
        case "UNIT_COST_REQUIRED":
        case "ALREADY_POSTED":
        case "NO_OPEN_PERIOD":
          throw new BadRequestException(error.message);
      }
    }
  }

  // ── PDF exports ─────────────────────────────────────────────────────────────

  private async pdfCompanyContext(companyId: string, language: SupportedDocumentLanguage) {
    const [company, logo] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, nameAr: true, vatNumber: true, crNumber: true, buildingNumber: true, additionalNumber: true, streetName: true, additionalStreetName: true, district: true, city: true, postalCode: true, phone: true } }),
      this.attachments.getCompanyLogo(companyId).catch(() => null),
    ]);
    const logoDataUri = logo ? `data:${logo.contentType};base64,${Buffer.from(logo.bytes).toString("base64")}` : undefined;
    const sep = language === "ar" ? "، " : ", ";
    const building = [company.buildingNumber, company.additionalNumber].filter((p): p is string => Boolean(p?.trim())).join("-");
    const sellerAddress = [building, company.streetName, company.additionalStreetName, company.district, company.city, company.postalCode].filter(Boolean).join(sep).trim() || null;
    return { company, logoDataUri, sellerAddress };
  }

  @Get("goods-receipts/:id/pdf")
  @RequirePermission("goods_receipt", "read")
  async goodsReceiptPdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const receipt = await this.goodsReceipts.get(id, actor.companyId);
    if (!receipt) throw new NotFoundException("Goods receipt not found");
    const { company, logoDataUri, sellerAddress } = await this.pdfCompanyContext(actor.companyId, language);
    const raw = await this.prisma.goodsReceipt.findUnique({ where: { id }, select: { actorId: true, createdAt: true } }).catch(() => null);
    const issuer = raw?.actorId ? await this.prisma.user.findUnique({ where: { id: raw.actorId }, select: { email: true } }).catch(() => null) : null;
    const pdf = await this.documents.render(actor.companyId, language, await goodsReceiptToPdfHtml({ receipt, language, companyName: localizedCompanyName(company, language), logoDataUri, sellerVatNumber: company.vatNumber, sellerCrNumber: company.crNumber, sellerAddress, sellerPhone: company.phone, issuedBy: issuer?.email ?? null, issuedAt: raw?.createdAt.toISOString() ?? null }));
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${receipt.number}.pdf"`);
    res.send(pdf);
  }

  @Get("stock-issues/:id/pdf")
  @RequirePermission("stock_issue", "read")
  async stockIssuePdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const issue = await this.stockIssues.get(id, actor.companyId);
    if (!issue) throw new NotFoundException("Stock issue not found");
    const { company, logoDataUri, sellerAddress } = await this.pdfCompanyContext(actor.companyId, language);
    const raw = await this.prisma.stockIssue.findUnique({ where: { id }, select: { actorId: true, createdAt: true } }).catch(() => null);
    const issuer = raw?.actorId ? await this.prisma.user.findUnique({ where: { id: raw.actorId }, select: { email: true } }).catch(() => null) : null;
    const pdf = await this.documents.render(actor.companyId, language, await stockIssueToPdfHtml({ issue, language, companyName: localizedCompanyName(company, language), logoDataUri, sellerVatNumber: company.vatNumber, sellerCrNumber: company.crNumber, sellerAddress, sellerPhone: company.phone, issuedBy: issuer?.email ?? null, issuedAt: raw?.createdAt.toISOString() ?? null }));
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${issue.number}.pdf"`);
    res.send(pdf);
  }

  @Get("stock-counts/:id/pdf")
  @RequirePermission("stock_count", "read")
  async stockCountPdf(
    @Param("id") id: string,
    @CurrentUser() actor: CurrentUserPayload,
    @Res({ passthrough: true }) res: Response,
    @Query("lang") lang?: string,
  ): Promise<void> {
    const language: SupportedDocumentLanguage = (SUPPORTED_DOCUMENT_LANGUAGES as readonly string[]).includes(lang ?? "") ? (lang as SupportedDocumentLanguage) : "en";
    const count = await this.stockCounts.get(id, actor.companyId);
    if (!count) throw new NotFoundException("Stock count not found");
    const { company, logoDataUri, sellerAddress } = await this.pdfCompanyContext(actor.companyId, language);
    const raw = await this.prisma.stockCount.findUnique({ where: { id }, select: { actorId: true, createdAt: true } }).catch(() => null);
    const issuer = raw?.actorId ? await this.prisma.user.findUnique({ where: { id: raw.actorId }, select: { email: true } }).catch(() => null) : null;
    const pdf = await this.documents.render(actor.companyId, language, await stockCountToPdfHtml({ count, language, companyName: localizedCompanyName(company, language), logoDataUri, sellerVatNumber: company.vatNumber, sellerCrNumber: company.crNumber, sellerAddress, sellerPhone: company.phone, issuedBy: issuer?.email ?? null, issuedAt: raw?.createdAt.toISOString() ?? null }));
    res.header("Content-Type", "application/pdf");
    res.header("Content-Disposition", `attachment; filename="${count.number}.pdf"`);
    res.send(pdf);
  }
}

function toMovementQuery(query: StockMovementsQueryDto) {
  return {
    ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
    ...(query.limit !== undefined ? { limit: query.limit } : {}),
    ...(query.itemId !== undefined ? { itemId: query.itemId } : {}),
    ...(query.warehouseId !== undefined ? { warehouseId: query.warehouseId } : {}),
    ...(query.customerId ? { customerId: query.customerId } : {}),
    ...(query.supplierId ? { supplierId: query.supplierId } : {}),
    ...(query.movementType !== undefined ? { movementType: query.movementType } : {}),
    ...(query.from !== undefined ? { from: new Date(query.from) } : {}),
    ...(query.to !== undefined ? { to: new Date(query.to) } : {}),
  };
}
