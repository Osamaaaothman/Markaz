import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import { SalesInvoiceService } from "@erp/core";
import { ComplianceAdminService } from "../compliance/compliance-admin.service.js";
import { PrismaService } from "../prisma/prisma.service.js";

export interface PosReceipt {
  readonly kind: "SALE" | "RETURN";
  readonly number: string;
  readonly issuedAt: string;
  readonly company: { readonly name: string; readonly nameAr: string | null; readonly vatNumber: string | null; readonly address: string; readonly phone: string | null };
  readonly register: { readonly width: number; readonly header: string | null; readonly footer: string | null };
  readonly lines: readonly { readonly description: string; readonly descriptionAr: string | null; readonly quantity: string; readonly total: string }[];
  readonly net: string;
  readonly tax: string;
  readonly gross: string;
  readonly payable: string;
  readonly discount: string;
  readonly cashReceived: string;
  readonly change: string;
  readonly payments: readonly { readonly method: string; readonly amount: string }[];
  readonly currency: string;
  // The tax QR comes from the compliance pack; this module only shows it.
  readonly qrImage: string | null;
  readonly qrPending: boolean;
  readonly receiptToken: string;
}

// Everything printed on a till receipt. Nothing about staff or the customer: the same object is
// served to the public digital-receipt link.
@Injectable()
export class PosReceiptService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(SalesInvoiceService) private readonly invoices: SalesInvoiceService,
    private readonly compliance: ComplianceAdminService,
  ) {}

  async byId(companyId: string, posSaleId: string): Promise<PosReceipt> {
    return this.build(await this.prisma.posSale.findFirst({ where: { id: posSaleId, companyId } }));
  }

  async byToken(token: string): Promise<PosReceipt> {
    // The token is 256 random-ish bits and unique across companies; it is the only credential.
    return this.build(token.length >= 32 ? await this.prisma.posSale.findUnique({ where: { receiptToken: token } }) : null);
  }

  private async build(sale: Awaited<ReturnType<PrismaService["posSale"]["findFirst"]>>): Promise<PosReceipt> {
    if (!sale) throw new NotFoundException();
    const { companyId } = sale;
    const [invoice, company, session, payments] = await Promise.all([
      this.invoices.get(companyId, sale.salesInvoiceId),
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
      this.prisma.posSession.findFirstOrThrow({ where: { id: sale.sessionId, companyId } }),
      this.prisma.posSalePayment.findMany({ where: { companyId, posSaleId: sale.id } }),
    ]);
    const register = await this.prisma.posRegister.findFirstOrThrow({ where: { id: session.registerId, companyId } });
    const items = await this.prisma.item.findMany({
      where: { companyId, id: { in: invoice.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])) } },
      select: { id: true, nameAr: true },
    });
    const header = await this.prisma.salesInvoice.findFirstOrThrow({ where: { id: invoice.id, companyId }, select: { egsUnitId: true, invoiceDate: true } });
    const record = header.egsUnitId ? await this.compliance.invoiceRecord(companyId, invoice.id) : null;
    const qrImage = record?.qrImageDataUrl ?? record?.dataPreviewQrImageDataUrl ?? null;
    const arabic = new Map(items.map((i) => [i.id, i.nameAr]));
    const money = (...values: string[]): string => values.reduce((sum, v) => sum.plus(v), sale.totalGross.minus(sale.totalGross)).toFixed(2);
    return {
      kind: sale.kind === "RETURN" ? "RETURN" : "SALE",
      number: invoice.number,
      issuedAt: header.invoiceDate.toISOString(),
      company: {
        name: company.name,
        nameAr: company.nameAr,
        vatNumber: company.vatNumber,
        address: [company.buildingNumber, company.streetName, company.district, company.city].filter(Boolean).join(" "),
        phone: company.phone,
      },
      register: { width: register.receiptWidth, header: register.receiptHeader, footer: register.receiptFooter },
      lines: invoice.lines.map((l) => ({
        description: l.description,
        descriptionAr: l.itemId ? (arabic.get(l.itemId) ?? null) : null,
        quantity: l.quantity,
        total: money(l.netAmount, l.taxAmount),
      })),
      net: money(invoice.totalNet),
      tax: money(invoice.totalTax),
      gross: money(invoice.totalGross),
      payable: sale.payable.toFixed(2),
      discount: sale.discountTotal.toFixed(2),
      cashReceived: sale.tenderedCash.toFixed(2),
      change: sale.changeDue.toFixed(2),
      payments: payments.map((p) => ({ method: p.method, amount: p.amount.toFixed(2) })),
      currency: invoice.currency,
      qrImage,
      qrPending: header.egsUnitId !== null && qrImage === null,
      receiptToken: sale.receiptToken,
    };
  }
}
