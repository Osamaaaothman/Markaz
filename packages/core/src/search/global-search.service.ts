import type { PrismaClient } from "@erp/db";
import type { IPermissionService } from "../contracts.js";

export interface SearchHit {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
}

const PER_KIND = 5;

type Finder = (companyId: string, q: string) => Promise<SearchHit[]>;

// Searches records by number or name. A kind is searched only when the actor may read it.
export class GlobalSearchService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly permissions: IPermissionService,
  ) {}

  async search(companyId: string, actorId: string, rawQuery: string): Promise<SearchHit[]> {
    const q = rawQuery.trim().slice(0, 100);
    if (q.length < 2) return [];
    const finders = this.finders();
    const results = await Promise.all(
      Object.entries(finders).map(async ([resource, find]) =>
        (await this.permissions.can(actorId, "read", resource, companyId)) ? find(companyId, q) : [],
      ),
    );
    return results.flat();
  }

  private finders(): Record<string, Finder> {
    const like = (q: string) => ({ contains: q, mode: "insensitive" as const });
    const byNumber = (companyId: string, q: string) => ({
      where: { companyId, number: like(q) },
      select: { id: true, number: true },
      orderBy: { number: "desc" as const },
      take: PER_KIND,
    });
    const numbered = (kind: string, rows: Promise<{ id: string; number: string }[]>): Promise<SearchHit[]> =>
      rows.then((found) => found.map((r) => ({ kind, id: r.id, title: r.number })));

    return {
      party: async (companyId, q) =>
        (
          await this.prisma.party.findMany({
            where: { companyId, OR: [{ name: like(q) }, { nameAr: like(q) }, { vatNumber: like(q) }] },
            select: { id: true, name: true },
            orderBy: { name: "asc" },
            take: PER_KIND,
          })
        ).map((p) => ({ kind: "party", id: p.id, title: p.name })),
      item: async (companyId, q) =>
        (
          await this.prisma.item.findMany({
            where: { companyId, OR: [{ code: like(q) }, { name: like(q) }, { nameAr: like(q) }] },
            select: { id: true, code: true, name: true },
            orderBy: { code: "asc" },
            take: PER_KIND,
          })
        ).map((i) => ({ kind: "item", id: i.id, title: `${i.code} · ${i.name}` })),
      account: async (companyId, q) =>
        (
          await this.prisma.account.findMany({
            where: { companyId, OR: [{ code: { startsWith: q } }, { name: like(q) }, { nameAr: like(q) }] },
            select: { id: true, code: true, name: true },
            orderBy: { code: "asc" },
            take: PER_KIND,
          })
        ).map((a) => ({ kind: "account", id: a.id, title: `${a.code} · ${a.name}` })),
      quotation: (c, q) => numbered("quotation", this.prisma.quotation.findMany(byNumber(c, q))),
      sales_order: (c, q) => numbered("sales_order", this.prisma.salesOrder.findMany(byNumber(c, q))),
      sales_invoice: (c, q) => numbered("sales_invoice", this.prisma.salesInvoice.findMany(byNumber(c, q))),
      purchase_order: (c, q) => numbered("purchase_order", this.prisma.purchaseOrder.findMany(byNumber(c, q))),
      supplier_invoice: (c, q) => numbered("supplier_invoice", this.prisma.supplierInvoice.findMany(byNumber(c, q))),
      payment: (c, q) => numbered("payment", this.prisma.payment.findMany(byNumber(c, q))),
      journal_entry: (c, q) => numbered("journal_entry", this.prisma.journalEntry.findMany(byNumber(c, q))),
    };
  }
}
