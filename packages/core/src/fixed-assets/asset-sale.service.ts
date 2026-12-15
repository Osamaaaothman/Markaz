import { Prisma, type PrismaClient } from "@erp/db";
import type { AccountMappingService } from "../inventory/account-mapping.service.js";
import type { SalesInvoiceResult, SalesInvoiceService } from "../sales/sales-invoice.service.js";
import type { FixedAssetDisposalService } from "./disposal.service.js";
import { FixedAssetError, type FixedAssetActor } from "./fixed-asset-common.js";

export interface AssetSaleInput {
  readonly customerId: string;
  readonly saleDate: Date;
  // Net of VAT.
  readonly price: string;
  readonly taxCodeId: string;
  readonly description?: string | null;
  readonly egsUnitId?: string | undefined;
}

// Selling an asset is an ordinary tax invoice (the compliance pack signs or clears it like any other) plus the asset's
// derecognition, both in the invoice's own transaction. The invoice line credits the sale clearing account instead of
// revenue; the disposal entry debits it, so it nets to zero and only the gain or loss reaches profit and loss.
// REVIEW: VAT on the sale of a used asset follows the tax code the user picks; the accountant must confirm the treatment.
export class FixedAssetSaleService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly invoices: SalesInvoiceService,
    private readonly disposals: FixedAssetDisposalService,
    private readonly accountMappings: AccountMappingService,
  ) {}

  async sell(assetId: string, input: AssetSaleInput, actor: FixedAssetActor, correlationId: string, idempotencyKey: string): Promise<SalesInvoiceResult> {
    const price = new Prisma.Decimal(input.price);
    if (!price.greaterThan(0)) throw new FixedAssetError("AMOUNT_INVALID", "The sale price must be above zero");
    const asset = await this.prisma.fixedAsset.findFirst({ where: { id: assetId, companyId: actor.companyId } });
    if (!asset) throw new FixedAssetError("ASSET_NOT_FOUND", "Asset not found");
    const result = await this.prisma.$transaction(async (tx) => {
      const clearing = await this.accountMappings.resolve(tx, actor.companyId, "FIXED_ASSET_SALE_CLEARING");
      const description = input.description?.trim() || `${asset.number} -- ${asset.nameAr ?? asset.name}`;
      return this.invoices.createInvoice(
        {
          customerId: input.customerId,
          invoiceDate: input.saleDate,
          actualDeliveryDate: input.saleDate,
          egsUnitId: input.egsUnitId,
          lines: [{ description, quantity: "1", unitPrice: price.toFixed(4), taxCodeId: input.taxCodeId, revenueAccountId: clearing }],
        },
        actor,
        correlationId,
        `asset-invoice:${assetId}:${idempotencyKey}`,
        tx,
        (saleTx, invoice) => this.disposals.recordSale(saleTx, { assetId, saleDate: input.saleDate, proceeds: invoice.net, clearingAccountId: clearing, salesInvoiceId: invoice.id, reason: `Sold on invoice ${invoice.number}` }, actor, correlationId),
      );
    });
    await this.invoices.auditPosted("sales_invoice.posted", result, actor, correlationId);
    return result;
  }
}
