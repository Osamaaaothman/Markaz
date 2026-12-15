import { Prisma } from "@erp/db";
import type { TransactionClient } from "../contracts.js";
import { PosError } from "./pos-errors.js";

const ZERO = new Prisma.Decimal(0);
const sum = (values: readonly Prisma.Decimal[]): Prisma.Decimal => values.reduce((a, b) => a.plus(b), ZERO);

export interface MoneyPair {
  readonly sales: string;
  readonly returns: string;
}

export interface SessionReport {
  readonly sessionId: string;
  readonly number: string;
  readonly registerId: string;
  readonly registerName: string;
  readonly cashier: string;
  readonly status: "OPEN" | "CLOSED";
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly note: string | null;
  readonly openingFloat: string;
  readonly cashIn: string;
  readonly cashOut: string;
  readonly drawerOpens: number;
  readonly salesCount: number;
  readonly returnsCount: number;
  readonly total: MoneyPair;
  readonly tax: MoneyPair;
  readonly discounts: string;
  readonly byMethod: readonly ({ readonly method: string } & MoneyPair)[];
  readonly byCategory: readonly { readonly category: string | null; readonly quantity: string; readonly net: string }[];
  readonly topItems: readonly { readonly description: string; readonly quantity: string; readonly net: string }[];
  readonly cash: { readonly expected: string; readonly counted: string | null; readonly variance: string | null };
  readonly card: { readonly expected: string; readonly counted: string | null; readonly variance: string | null };
}

// A closed session returns its stored Z report; an open one is worked out from what was posted.
export async function buildSessionReport(db: TransactionClient, companyId: string, sessionId: string): Promise<SessionReport> {
  const session = await db.posSession.findFirst({ where: { id: sessionId, companyId } });
  if (!session) throw new PosError("NOT_FOUND", "Session not found");
  if (session.status === "CLOSED" && session.zReport) return session.zReport as unknown as SessionReport;

  // One query at a time: this also runs inside the closing transaction.
  const register = await db.posRegister.findFirstOrThrow({ where: { id: session.registerId, companyId } });
  const cashier = await db.user.findFirst({ where: { id: session.cashierId, companyId }, select: { email: true } });
  const sales = await db.posSale.findMany({ where: { sessionId, companyId } });
  const movements = await db.posSessionMovement.findMany({ where: { sessionId, companyId } });
  const payments = await db.posSalePayment.findMany({ where: { companyId, posSaleId: { in: sales.map((s) => s.id) } } });
  const lines = await db.salesInvoiceLine.findMany({
    where: { salesInvoiceId: { in: sales.map((s) => s.salesInvoiceId) }, salesInvoice: { companyId } },
    select: { salesInvoiceId: true, itemId: true, description: true, quantity: true, netAmount: true },
  });
  const profiles = await db.itemSalesProfile.findMany({
    where: { companyId, itemId: { in: lines.flatMap((l) => (l.itemId ? [l.itemId] : [])) } },
    select: { itemId: true, category: true },
  });

  const add = <K>(map: Map<K, Prisma.Decimal>, key: K, value: Prisma.Decimal): void => {
    map.set(key, (map.get(key) ?? ZERO).plus(value));
  };
  const kindOfSale = new Map(sales.map((s) => [s.id, s.kind]));
  const kindOfInvoice = new Map(sales.map((s) => [s.salesInvoiceId, s.kind]));
  const methodTotal = (method: string, kind: string): Prisma.Decimal =>
    sum(payments.filter((p) => p.method === method && kindOfSale.get(p.posSaleId) === kind).map((p) => p.amount));
  const movementTotal = (kind: string): Prisma.Decimal => sum(movements.filter((m) => m.kind === kind).map((m) => m.amount));
  const pair = (pick: (s: (typeof sales)[number]) => Prisma.Decimal): MoneyPair => ({
    sales: sum(sales.filter((s) => s.kind === "SALE").map(pick)).toFixed(4),
    returns: sum(sales.filter((s) => s.kind === "RETURN").map(pick)).toFixed(4),
  });

  const category = new Map(profiles.map((p) => [p.itemId, p.category]));
  const categoryQuantity = new Map<string | null, Prisma.Decimal>();
  const categoryNet = new Map<string | null, Prisma.Decimal>();
  const itemQuantity = new Map<string, Prisma.Decimal>();
  const itemNet = new Map<string, Prisma.Decimal>();
  for (const line of lines) {
    // Returns count against what was sold.
    const sign = kindOfInvoice.get(line.salesInvoiceId) === "RETURN" ? -1 : 1;
    const key = line.itemId ? (category.get(line.itemId) ?? null) : null;
    add(categoryQuantity, key, line.quantity.times(sign));
    add(categoryNet, key, line.netAmount.times(sign));
    add(itemQuantity, line.description, line.quantity.times(sign));
    add(itemNet, line.description, line.netAmount.times(sign));
  }

  const cashIn = movementTotal("CASH_IN");
  const cashOut = movementTotal("CASH_OUT");
  const expectedCash = session.openingFloat.plus(cashIn).minus(cashOut).plus(methodTotal("CASH", "SALE")).minus(methodTotal("CASH", "RETURN"));
  const expectedCard = methodTotal("CARD", "SALE").minus(methodTotal("CARD", "RETURN"));

  return {
    sessionId: session.id,
    number: session.number,
    registerId: register.id,
    registerName: register.name,
    cashier: cashier?.email ?? session.cashierId,
    status: "OPEN",
    openedAt: session.openedAt.toISOString(),
    closedAt: null,
    note: null,
    openingFloat: session.openingFloat.toFixed(4),
    cashIn: cashIn.toFixed(4),
    cashOut: cashOut.toFixed(4),
    drawerOpens: movements.filter((m) => m.kind === "DRAWER_OPEN").length,
    salesCount: sales.filter((s) => s.kind === "SALE").length,
    returnsCount: sales.filter((s) => s.kind === "RETURN").length,
    total: pair((s) => s.totalGross),
    tax: pair((s) => s.totalTax),
    discounts: sum(sales.filter((s) => s.kind === "SALE").map((s) => s.discountTotal)).toFixed(4),
    byMethod: ["CASH", "CARD"].map((method) => ({
      method,
      sales: methodTotal(method, "SALE").toFixed(4),
      returns: methodTotal(method, "RETURN").toFixed(4),
    })),
    byCategory: [...categoryNet].map(([key, net]) => ({ category: key, quantity: (categoryQuantity.get(key) ?? ZERO).toFixed(4), net: net.toFixed(4) })),
    topItems: [...itemNet]
      .sort(([, a], [, b]) => b.comparedTo(a))
      .slice(0, 10)
      .map(([description, net]) => ({ description, quantity: (itemQuantity.get(description) ?? ZERO).toFixed(4), net: net.toFixed(4) })),
    cash: { expected: expectedCash.toFixed(4), counted: null, variance: null },
    card: { expected: expectedCard.toFixed(4), counted: null, variance: null },
  };
}

export interface SessionRow {
  readonly id: string;
  readonly number: string;
  readonly registerId: string;
  readonly cashier: string;
  readonly status: string;
  readonly openedAt: string;
  readonly closedAt: string | null;
  readonly cashVariance: string | null;
}

export interface CashierPerformance {
  readonly cashierId: string;
  readonly cashier: string;
  readonly sales: number;
  readonly returns: number;
  readonly salesTotal: string;
  readonly returnsTotal: string;
  readonly discounts: string;
  readonly averageBasket: string;
  readonly itemsPerBasket: string;
  readonly cashVariance: string;
}

export async function listSessions(db: TransactionClient, companyId: string, limit = 100): Promise<SessionRow[]> {
  const rows = await db.posSession.findMany({ where: { companyId }, orderBy: [{ openedAt: "desc" }], take: limit });
  const users = await db.user.findMany({ where: { companyId, id: { in: rows.map((r) => r.cashierId) } }, select: { id: true, email: true } });
  const email = new Map(users.map((u) => [u.id, u.email]));
  return rows.map((r) => ({
    id: r.id,
    number: r.number,
    registerId: r.registerId,
    cashier: email.get(r.cashierId) ?? r.cashierId,
    status: r.status,
    openedAt: r.openedAt.toISOString(),
    closedAt: r.closedAt?.toISOString() ?? null,
    cashVariance: r.countedCash && r.expectedCash ? r.countedCash.minus(r.expectedCash).toFixed(4) : null,
  }));
}

export async function cashierPerformance(db: TransactionClient, companyId: string, from: Date, to: Date): Promise<CashierPerformance[]> {
  const sales = await db.posSale.findMany({ where: { companyId, createdAt: { gte: from, lt: to } } });
  const sessions = await db.posSession.findMany({ where: { companyId, closedAt: { gte: from, lt: to } } });
  const lines = await db.salesInvoiceLine.groupBy({
    by: ["salesInvoiceId"],
    where: { salesInvoiceId: { in: sales.filter((s) => s.kind === "SALE").map((s) => s.salesInvoiceId) }, salesInvoice: { companyId } },
    _sum: { quantity: true },
  });
  const items = new Map(lines.map((l) => [l.salesInvoiceId, l._sum.quantity ?? ZERO]));
  const ids = [...new Set([...sales.map((s) => s.cashierId), ...sessions.map((s) => s.cashierId)])];
  const users = await db.user.findMany({ where: { companyId, id: { in: ids } }, select: { id: true, email: true } });
  return ids.map((id) => {
    const sold = sales.filter((s) => s.cashierId === id && s.kind === "SALE");
    const returned = sales.filter((s) => s.cashierId === id && s.kind === "RETURN");
    const total = sum(sold.map((s) => s.totalGross));
    const count = Math.max(sold.length, 1);
    return {
      cashierId: id,
      cashier: users.find((u) => u.id === id)?.email ?? id,
      sales: sold.length,
      returns: returned.length,
      salesTotal: total.toFixed(4),
      returnsTotal: sum(returned.map((s) => s.totalGross)).toFixed(4),
      discounts: sum(sold.map((s) => s.discountTotal)).toFixed(4),
      averageBasket: total.div(count).toFixed(4),
      itemsPerBasket: sum(sold.map((s) => items.get(s.salesInvoiceId) ?? ZERO)).div(count).toFixed(2),
      cashVariance: sum(
        sessions.filter((s) => s.cashierId === id).map((s) => (s.countedCash && s.expectedCash ? s.countedCash.minus(s.expectedCash) : ZERO)),
      ).toFixed(4),
    };
  });
}
