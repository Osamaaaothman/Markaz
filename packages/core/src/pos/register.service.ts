import { Prisma, type PosPromotion, type PosRegister, type PosSettings, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAuditLogger } from "../contracts.js";
import { paymentCashAccounts } from "../payments/payment-accounts.js";
import type { BarcodeRule } from "./barcode-rules.js";
import { PosError, type PosActor } from "./pos-errors.js";
import type { PromotionKind } from "./pos-pricing.js";

export interface RegisterInput {
  readonly code: string;
  readonly name: string;
  readonly nameAr?: string | undefined;
  readonly warehouseId: string;
  readonly drawerAccountId: string;
  readonly safeAccountId: string;
  readonly cardAccountId?: string | undefined;
  readonly walkInCustomerId: string;
  readonly egsUnitId?: string | undefined;
  readonly maxDiscountPercent?: string | undefined;
  readonly varianceNoteThreshold?: string | undefined;
  readonly blindClose?: boolean | undefined;
  readonly receiptWidth?: number | undefined;
  readonly receiptHeader?: string | undefined;
  readonly receiptFooter?: string | undefined;
  readonly cashierIds?: readonly string[] | undefined;
  readonly isActive?: boolean | undefined;
}

export interface ItemProfileInput {
  readonly price: string;
  readonly priceIncludesTax: boolean;
  readonly taxCodeId: string;
  readonly category?: string | undefined;
  readonly isFavourite?: boolean | undefined;
  readonly barcodes: readonly string[];
}

export interface PromotionInput {
  readonly name: string;
  readonly nameAr?: string | undefined;
  readonly kind: PromotionKind;
  readonly itemId?: string | undefined;
  readonly category?: string | undefined;
  readonly value?: string | undefined;
  readonly buyQuantity?: number | undefined;
  readonly freeQuantity?: number | undefined;
  readonly startsOn?: Date | undefined;
  readonly endsOn?: Date | undefined;
  readonly weekdays?: readonly number[] | undefined;
  readonly startMinute?: number | undefined;
  readonly endMinute?: number | undefined;
  readonly isActive?: boolean | undefined;
}

export interface PosSettingsInput {
  readonly barcodeRules: readonly BarcodeRule[];
  readonly loyaltyPointsPerUnit: string;
  readonly summaryEmails: readonly string[];
}

const blank = (v: string | undefined): string | null => (v?.trim() ? v.trim() : null);
const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

// Registers, what an item sells for at the till, offers and company-wide till settings.
export class PosSetupService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  listRegisters(companyId: string): Promise<PosRegister[]> {
    return this.prisma.posRegister.findMany({ where: { companyId }, orderBy: { code: "asc" } });
  }

  async saveRegister(id: string | null, input: RegisterInput, actor: PosActor, correlationId: string): Promise<PosRegister> {
    await this.validateRegister(input, actor.companyId);
    const data = {
      code: input.code.trim(),
      name: input.name.trim(),
      nameAr: blank(input.nameAr),
      warehouseId: input.warehouseId,
      drawerAccountId: input.drawerAccountId,
      safeAccountId: input.safeAccountId,
      cardAccountId: input.cardAccountId || null,
      walkInCustomerId: input.walkInCustomerId,
      egsUnitId: input.egsUnitId || null,
      maxDiscountPercent: input.maxDiscountPercent ?? "0",
      varianceNoteThreshold: input.varianceNoteThreshold ?? "0",
      blindClose: input.blindClose ?? true,
      receiptWidth: input.receiptWidth ?? 80,
      receiptHeader: blank(input.receiptHeader),
      receiptFooter: blank(input.receiptFooter),
      cashierIds: [...(input.cashierIds ?? [])],
      isActive: input.isActive ?? true,
    };
    let row: PosRegister;
    try {
      if (id) {
        const existing = await this.prisma.posRegister.findFirst({ where: { id, companyId: actor.companyId } });
        if (!existing) throw new PosError("NOT_FOUND", "Register not found");
        // Moving a drawer mid-shift would strand its cash.
        if (await this.prisma.posSession.findFirst({ where: { registerId: id, companyId: actor.companyId, status: "OPEN" } }))
          throw new PosError("SESSION_ALREADY_OPEN", "Close the register's session before changing it");
        row = await this.prisma.posRegister.update({ where: { id }, data });
      } else {
        row = await this.prisma.posRegister.create({ data: { id: newId(), companyId: actor.companyId, ...data } });
      }
    } catch (error) {
      if (isUniqueViolation(error)) throw new PosError("DUPLICATE", "That register code or drawer account is already used");
      throw error;
    }
    await this.audit.log({ actorId: actor.id, action: id ? "pos_register.updated" : "pos_register.created", entityType: "PosRegister", entityId: row.id, after: { ...data }, correlationId });
    return row;
  }

  private async validateRegister(input: RegisterInput, companyId: string): Promise<void> {
    const invalid = (message: string): PosError => new PosError("REGISTER_INVALID", message);
    if (!input.code.trim() || !input.name.trim()) throw invalid("A register needs a code and a name");
    if (!(await this.prisma.warehouse.findFirst({ where: { id: input.warehouseId, companyId, isActive: true } }))) throw invalid("Warehouse not found");
    const customer = await this.prisma.party.findFirst({ where: { id: input.walkInCustomerId, companyId, isActive: true } });
    if (!customer || !["CUSTOMER", "CUSTOMER_SUPPLIER"].includes(customer.kind)) throw invalid("The walk-in customer must be an active customer");
    if (input.egsUnitId && !(await this.prisma.egsUnit.findFirst({ where: { id: input.egsUnitId, companyId, isActive: true } }))) throw invalid("Issuing unit not found");
    const cash = new Set((await paymentCashAccounts(this.prisma, companyId, "CASH")).map((a) => a.id));
    if (!cash.has(input.drawerAccountId) || !cash.has(input.safeAccountId))
      throw new PosError("ACCOUNT_INVALID", "The drawer and the safe must be cash accounts");
    if (input.drawerAccountId === input.safeAccountId) throw new PosError("ACCOUNT_INVALID", "The drawer and the safe must differ");
    if (input.cardAccountId) {
      const bank = await paymentCashAccounts(this.prisma, companyId, "CARD");
      if (!bank.some((a) => a.id === input.cardAccountId)) throw new PosError("ACCOUNT_INVALID", "The card clearing account must be a bank account");
    }
  }

  async itemProfile(companyId: string, itemId: string) {
    const [profile, barcodes] = await Promise.all([
      this.prisma.itemSalesProfile.findFirst({ where: { itemId, companyId } }),
      this.prisma.itemBarcode.findMany({ where: { itemId, companyId, itemUnitId:null }, orderBy: { barcode: "asc" } }),
    ]);
    return {
      itemId,
      price: profile?.price.toFixed(4) ?? null,
      priceIncludesTax: profile?.priceIncludesTax ?? true,
      taxCodeId: profile?.taxCodeId ?? null,
      category: profile?.category ?? null,
      isFavourite: profile?.isFavourite ?? false,
      barcodes: barcodes.map((b) => b.barcode),
    };
  }

  async saveItemProfile(itemId: string, input: ItemProfileInput, actor: PosActor, correlationId: string): Promise<void> {
    const { companyId } = actor;
    if (!(await this.prisma.item.findFirst({ where: { id: itemId, companyId } }))) throw new PosError("NOT_FOUND", "Item not found");
    if (!(await this.prisma.taxCode.findFirst({ where: { id: input.taxCodeId, companyId, isActive: true } })))
      throw new PosError("NOT_FOUND", "Tax code not found");
    const barcodes = [...new Set(input.barcodes.map((b) => b.trim()).filter(Boolean))];
    const data = {
      price: input.price,
      priceIncludesTax: input.priceIncludesTax,
      taxCodeId: input.taxCodeId,
      category: blank(input.category),
      isFavourite: input.isFavourite ?? false,
      updatedAt: new Date(),
    };
    const before = await this.itemProfile(companyId, itemId);
    try {
      await this.prisma.$transaction([
        this.prisma.itemSalesProfile.upsert({ where: { itemId }, create: { itemId, companyId, ...data }, update: data }),
        this.prisma.itemBarcode.deleteMany({ where: { itemId, companyId, itemUnitId:null } }),
        this.prisma.itemBarcode.createMany({ data: barcodes.map((barcode) => ({ id: newId(), companyId, itemId, barcode })) }),
      ]);
    } catch (error) {
      if (isUniqueViolation(error)) throw new PosError("DUPLICATE", "A barcode already belongs to another item");
      throw error;
    }
    await this.audit.log({ actorId: actor.id, action: "item_sales_profile.saved", entityType: "Item", entityId: itemId, before: { ...before }, after: { ...input }, correlationId });
  }

  listPromotions(companyId: string): Promise<PosPromotion[]> {
    return this.prisma.posPromotion.findMany({ where: { companyId }, orderBy: { createdAt: "desc" } });
  }

  async savePromotion(id: string | null, input: PromotionInput, actor: PosActor, correlationId: string): Promise<PosPromotion> {
    const value = new Prisma.Decimal(input.value || "0");
    const buy = input.buyQuantity ?? 0;
    const free = input.freeQuantity ?? 0;
    const valid =
      !value.isNegative() &&
      !!input.name.trim() &&
      (input.kind !== "PERCENT" || (value.greaterThan(0) && value.lessThanOrEqualTo(100))) &&
      (input.kind !== "AMOUNT" || value.greaterThan(0)) &&
      (input.kind !== "BUY_X_GET_Y" || (buy > 0 && free > 0)) &&
      (input.kind !== "BUNDLE_PRICE" || (buy > 1 && value.greaterThan(0)));
    if (!valid) throw new PosError("INVALID_AMOUNT", "The offer's numbers do not make sense");
    if (input.itemId && !(await this.prisma.item.findFirst({ where: { id: input.itemId, companyId: actor.companyId } })))
      throw new PosError("NOT_FOUND", "Item not found");
    const data = {
      name: input.name.trim(),
      nameAr: blank(input.nameAr),
      kind: input.kind,
      itemId: input.itemId || null,
      category: blank(input.category),
      value,
      buyQuantity: buy,
      freeQuantity: free,
      startsOn: input.startsOn ?? null,
      endsOn: input.endsOn ?? null,
      weekdays: [...(input.weekdays ?? [])],
      startMinute: input.startMinute ?? null,
      endMinute: input.endMinute ?? null,
      isActive: input.isActive ?? true,
    };
    if (id && !(await this.prisma.posPromotion.findFirst({ where: { id, companyId: actor.companyId } })))
      throw new PosError("NOT_FOUND", "Offer not found");
    const row = id
      ? await this.prisma.posPromotion.update({ where: { id }, data })
      : await this.prisma.posPromotion.create({ data: { id: newId(), companyId: actor.companyId, ...data } });
    await this.audit.log({ actorId: actor.id, action: "pos_promotion.saved", entityType: "PosPromotion", entityId: row.id, after: { ...input }, correlationId });
    return row;
  }

  async settings(companyId: string): Promise<PosSettingsInput> {
    const row: PosSettings | null = await this.prisma.posSettings.findUnique({ where: { companyId } });
    return {
      barcodeRules: (row?.barcodeRules ?? []) as unknown as BarcodeRule[],
      loyaltyPointsPerUnit: row?.loyaltyPointsPerUnit.toFixed(4) ?? "0.0000",
      summaryEmails: row?.summaryEmails ?? [],
    };
  }

  async saveSettings(input: PosSettingsInput, actor: PosActor, correlationId: string): Promise<void> {
    const data = {
      barcodeRules: input.barcodeRules.map((r) => ({ ...r })),
      loyaltyPointsPerUnit: input.loyaltyPointsPerUnit,
      summaryEmails: [...input.summaryEmails],
      updatedBy: actor.id,
    };
    await this.prisma.posSettings.upsert({ where: { companyId: actor.companyId }, create: { companyId: actor.companyId, ...data }, update: data });
    await this.audit.log({ actorId: actor.id, action: "pos_settings.saved", entityType: "PosSettings", entityId: actor.companyId, after: { ...input }, correlationId });
  }
}
