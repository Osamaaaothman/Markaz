import { Prisma, PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { ChartOfAccountsService, type AccountType } from "../accounting/chart-of-accounts.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { TrialBalanceService } from "../accounting/trial-balance.service.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { GoodsReceiptService } from "../inventory/goods-receipt.service.js";
import { ItemService } from "../inventory/item.service.js";
import { WarehouseService } from "../inventory/warehouse.service.js";
import { PartyService } from "../parties/party.service.js";
import { TaxCodeService } from "../purchasing/tax-code.service.js";
import { PaymentService } from "../payments/payment.service.js";
import { SalesInvoiceService } from "../sales/sales-invoice.service.js";
import { PosApprovalService } from "./approval.service.js";
import { PosCatalogService } from "./catalog.service.js";
import { cashierPerformance } from "./reports.js";
import { PosSetupService } from "./register.service.js";
import { PosSaleService, type Tender } from "./sale.service.js";
import { PosSessionService } from "./session.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Point of sale — a whole shift against a real database", () => {
  // Inventory setup uses the client default. Give local Docker the same budget as the integration hooks.
  // Checkout and refund keep their explicit production transaction limits.
  const prisma = new PrismaClient({ transactionOptions: { maxWait: 10_000, timeout: 60_000 } });
  const audit = new PrismaAuditLogger(prisma);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const trialBalance = new TrialBalanceService(prisma);
  const mappings = new AccountMappingService(prisma, audit);
  const invoices = new SalesInvoiceService(prisma, engine, mappings, audit);
  const payments = new PaymentService(prisma, engine, mappings, audit);
  const companyId = newId();
  const cashier = { id: newId(), companyId };
  const manager = { id: newId(), companyId };
  const permissions = { can: (id: string): Promise<boolean> => Promise.resolve(id === manager.id) };
  const hasher = {
    hash: (pin: string) => Promise.resolve(`h:${pin}`),
    verify: (hash: string, pin: string) => Promise.resolve(hash === `h:${pin}`),
  };
  const approvals = new PosApprovalService(prisma, permissions, hasher, audit);
  const setup = new PosSetupService(prisma, audit);
  const sessions = new PosSessionService(prisma, engine, mappings, approvals, audit);
  const till = new PosSaleService(prisma, invoices, payments, approvals);
  const catalog = new PosCatalogService(prisma, audit);
  const cid = (): string => newId();
  const today = new Date();
  const year = today.getUTCFullYear();

  let acc: Record<string, string>;
  let warehouseId: string;
  let water: string;
  let dates: string;
  let walkIn: string;
  let regular: string;
  let registerId: string;
  let sessionId: string;

  const balance = async (accountId: string): Promise<string> => {
    const row = (await trialBalance.compute(companyId)).lines.find((l) => l.accountId === accountId);
    return new Prisma.Decimal(row?.debitTotal ?? 0).minus(row?.creditTotal ?? 0).toFixed(4);
  };
  const onHand = async (itemId: string): Promise<string> =>
    (await prisma.itemWarehouseStock.findFirstOrThrow({ where: { companyId, itemId, warehouseId } })).quantity.toFixed(0);

  async function sell(
    lines: { itemId: string; quantity: string; discountPercent?: string }[],
    pay: (payable: string) => Tender[],
    extra: { customerId?: string; clientKey?: string; approval?: { approverId: string; pin: string } } = {},
  ) {
    const quote = await till.quote(companyId, { lines });
    return till.checkout(
      { sessionId, clientKey: extra.clientKey ?? cid(), lines, expectedPayable: quote.payable, tenders: pay(quote.payable), customerId: extra.customerId, approval: extra.approval },
      cashier,
      cid(),
    );
  }
  const cashOnly = (amount: string): Tender[] => [{ method: "CASH", amount }];
  const cardOnly = (amount: string): Tender[] => [{ method: "CARD", amount, reference: "AUTH1" }];

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `POS Test ${companyId}`, defaultCurrency: "SAR" } });
    for (const [user, name] of [[cashier, "cashier"], [manager, "manager"]] as const)
      await prisma.user.create({ data: { id: user.id, companyId, ref: `TEST-${name}`, email: `${name}-${companyId}@pos.test`, passwordHash: "x" } });
    const fiscalYear = await prisma.fiscalYear.create({
      data: { id: newId(), companyId, name: `FY${year}-${companyId}`, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) },
    });
    await prisma.fiscalPeriod.create({
      data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) },
    });
    const chart = new ChartOfAccountsService(prisma, audit);
    const make = async (code: string, type: AccountType, parentId?: string, isPostable = true): Promise<string> =>
      (await chart.create({ code, name: code, type, isPostable, ...(parentId ? { parentId } : {}) }, manager, cid())).id;
    const cashParent = await make("1000", "ASSET", undefined, false);
    const bankParent = await make("1100", "ASSET", undefined, false);
    acc = {
      drawer: await make("1001", "ASSET", cashParent),
      safe: await make("1002", "ASSET", cashParent),
      card: await make("1101", "ASSET", bankParent),
      inventory: await make("1040", "ASSET"),
      grni: await make("2010", "LIABILITY"),
      ar: await make("1200", "ASSET"),
      revenue: await make("4100", "REVENUE"),
      vat: await make("2300", "LIABILITY"),
      cogs: await make("5100", "EXPENSE"),
      overShort: await make("5900", "EXPENSE"),
    };
    const actor = manager;
    await mappings.set("CASH_ACCOUNTS_PARENT", cashParent, actor, cid());
    await mappings.set("BANK_ACCOUNTS_PARENT", bankParent, actor, cid());
    for (const [key, name] of [
      ["INVENTORY", "inventory"], ["GRNI", "grni"], ["ACCOUNTS_RECEIVABLE", "ar"], ["SALES_REVENUE", "revenue"],
      ["VAT_OUTPUT", "vat"], ["COST_OF_GOODS_SOLD", "cogs"], ["POS_CASH_OVER_SHORT", "overShort"],
    ] as const)
      await mappings.set(key, acc[name]!, actor, cid());

    const taxCodes = new TaxCodeService(prisma, audit);
    const vat15 = (await taxCodes.addSaudiDefaults(actor, cid())).find((c) => c.code === "VAT15")!.id;
    warehouseId = (await new WarehouseService(prisma, audit).create({ code: "SHOP", name: "Shop" }, actor, cid())).id;
    const items = new ItemService(prisma, audit);
    water = (await items.create({ code: "WTR", name: "Water", unit: "PCE" }, actor, cid())).id;
    dates = (await items.create({ code: "DTS", name: "Dates", unit: "KG" }, actor, cid())).id;
    await setup.saveItemProfile(water, { price: "11.50", priceIncludesTax: true, taxCodeId: vat15, barcodes: ["6281000000001"] }, actor, cid());
    await setup.saveItemProfile(dates, { price: "10", priceIncludesTax: true, taxCodeId: vat15, category: "food", barcodes: [] }, actor, cid());
    const parties = new PartyService(prisma, audit);
    const customer = async (name: string): Promise<string> =>
      (await parties.create({ name, kind: "CUSTOMER" }, actor, cid())).id;
    walkIn = await customer("Cash customer");
    regular = await customer("Regular");
    await new GoodsReceiptService(prisma, engine, mappings, audit).create(
      { warehouseId, documentDate: today, lines: [{ itemId: water, quantity: "100", unitCost: "4" }, { itemId: dates, quantity: "50", unitCost: "3" }] },
      actor,
      cid(),
      newId(),
    );
    registerId = (
      await setup.saveRegister(
        null,
        { code: "T1", name: "Till 1", warehouseId, drawerAccountId: acc.drawer!, safeAccountId: acc.safe!, cardAccountId: acc.card!, walkInCustomerId: walkIn, maxDiscountPercent: "5" },
        actor,
        cid(),
      )
    ).id;
    await setup.saveSettings({ barcodeRules: [], loyaltyPointsPerUnit: "1", summaryEmails: [] }, actor, cid());
    await approvals.setPin("4321", manager, cid());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("opens one session per register and moves the float into the drawer", async () => {
    sessionId = (await sessions.open(registerId, "500", cashier, cid())).id;
    await expect(sessions.open(registerId, "1", manager, cid())).rejects.toMatchObject({ code: "SESSION_ALREADY_OPEN" });
    expect(await balance(acc.drawer!)).toBe("500.0000");
  });

  it("sells: invoice, receipts, stock out of the register's warehouse, all paid", async () => {
    const first = await sell([{ itemId: water, quantity: "2" }], cashOnly);
    expect(first.payable).toBe("23.00");
    for (let i = 0; i < 9; i += 1) await sell([{ itemId: water, quantity: "1" }], cashOnly);
    for (let i = 0; i < 5; i += 1) await sell([{ itemId: water, quantity: "1" }], cardOnly);
    for (let i = 0; i < 5; i += 1)
      await sell([{ itemId: water, quantity: "1" }, { itemId: dates, quantity: "1" }], (p) => [
        { method: "CASH", amount: "10.00" },
        { method: "CARD", amount: new Prisma.Decimal(p).minus(10).toFixed(2), reference: "SIMULATED" },
      ]);
    expect(await onHand(water)).toBe("79");
    expect(await onHand(dates)).toBe("45");
    const open = await prisma.salesInvoice.findMany({ where: { companyId, documentType: "INVOICE" }, include: { paymentAllocations: true } });
    expect(open).toHaveLength(20);
    for (const invoice of open) {
      const paid = invoice.paymentAllocations.reduce((sum, a) => sum.plus(a.amount), new Prisma.Decimal(0));
      expect(paid.toFixed(4)).toBe(invoice.totalGross.toFixed(4));
    }
    expect(await balance(acc.ar!)).toBe("0.0000");
  });

  it("returns the same sale for a repeated submission and refuses a stale total", async () => {
    const clientKey = cid();
    const lines = [{ itemId: water, quantity: "1" }];
    const [a, b] = await Promise.all([sell(lines, cashOnly, { clientKey }), sell(lines, cashOnly, { clientKey })]);
    expect(a.id).toBe(b.id);
    expect(await till.recover(cashier, sessionId, clientKey)).toEqual(a);
    expect(await till.recover(manager, sessionId, clientKey)).toBeNull();
    expect(await till.recover(cashier, cid(), clientKey)).toBeNull();
    await expect(sell(lines, (amount) => [{ method: "CARD", amount }])).rejects.toMatchObject({ code: "PAYMENT_MISMATCH" });
    await expect(till.refund({ sessionId, clientKey, originalInvoiceId: a.invoiceId, lines: [], refundMethod: "CASH" }, cashier, cid()))
      .rejects.toMatchObject({ code: "DUPLICATE" });
    await expect(sell([{ itemId: water, quantity: "2" }], cashOnly, { clientKey })).rejects.toMatchObject({ code: "DUPLICATE" });
    expect(await onHand(water)).toBe("78");
    await expect(
      till.checkout({ sessionId, clientKey: cid(), lines, expectedPayable: "1.00", tenders: cashOnly("1.00") }, cashier, cid()),
    ).rejects.toMatchObject({ code: "PRICE_CHANGED" });
    await expect(
      till.checkout({ sessionId, clientKey: cid(), lines, expectedPayable: "11.50", tenders: cashOnly("11.00") }, cashier, cid()),
    ).rejects.toMatchObject({ code: "PAYMENT_MISMATCH" });
  });

  it("asks for a manager PIN above the discount limit", async () => {
    const lines = [{ itemId: water, quantity: "1", discountPercent: "20" }];
    await expect(sell(lines, cashOnly)).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    await expect(sell(lines, cashOnly, { approval: { approverId: manager.id, pin: "0000" } })).rejects.toMatchObject({ code: "APPROVAL_REJECTED" });
    const sale = await sell(lines, cashOnly, { approval: { approverId: manager.id, pin: "4321" } });
    expect(sale.payable).toBe("9.20");
    expect((await prisma.posSale.findFirstOrThrow({ where: { id: sale.id } })).approverId).toBe(manager.id);
  });

  it("earns points for a named customer and claws them back on return", async () => {
    const sale = await sell([{ itemId: water, quantity: "4" }], cashOnly, { customerId: regular });
    const points = async () => (await catalog.customers(companyId, "Regular"))[0]!.points;
    expect(await points()).toBe("46");
    const found = await till.findSale(companyId, sale.invoiceNumber);
    const stockBefore = await onHand(water);
    const refund = await till.refund(
      { sessionId, clientKey: cid(), originalInvoiceId: found.invoiceId, lines: [{ originalLineId: found.lines[0]!.id, quantity: "2" }], refundMethod: "CASH" },
      cashier,
      cid(),
    );
    expect(refund.payable).toBe("23.00");
    expect(Number(await onHand(water))).toBe(Number(stockBefore) + 2);
    expect(await points()).toBe("23");
    await expect(
      till.refund(
        { sessionId, clientKey: cid(), originalInvoiceId: found.invoiceId, lines: [{ originalLineId: found.lines[0]!.id, quantity: "3" }], refundMethod: "CASH" },
        cashier,
        cid(),
      ),
    ).rejects.toMatchObject({ code: "OVER_RETURN" });
  });

  it("closes with the count: variance posted, drawer empty, ledger balanced, Z report frozen", async () => {
    await sessions.move({ sessionId, kind: "CASH_OUT", amount: "50", reason: "to safe", approval: { approverId: manager.id, pin: "4321" } }, cashier, cid());
    const x = await sessions.report(companyId, sessionId);
    expect(x.salesCount).toBe(23);
    expect(x.returnsCount).toBe(1);
    expect(await balance(acc.drawer!)).toBe(x.cash.expected);
    const counted = new Prisma.Decimal(x.cash.expected).toDecimalPlaces(2).minus(1).toFixed(2);
    await expect(sessions.close({ sessionId, countedCash: counted }, cashier, cid())).rejects.toMatchObject({ code: "NOTE_REQUIRED" });
    const z = await sessions.close({ sessionId, countedCash: counted, countedCard: x.card.expected, note: "one riyal missing" }, cashier, cid());

    expect(z.status).toBe("CLOSED");
    expect(await balance(acc.drawer!)).toBe("0.0000");
    expect(await balance(acc.overShort!)).toBe(new Prisma.Decimal(z.cash.variance!).negated().toFixed(4));
    // The safe paid out the float, took back the cash-out and the counted drawer.
    expect(await balance(acc.safe!)).toBe(new Prisma.Decimal(counted).plus(50).minus(500).toFixed(4));
    expect(await balance(acc.card!)).toBe(x.card.expected);
    const totals = (await trialBalance.compute(companyId)).lines.reduce(
      (sum, l) => sum.plus(l.debitTotal).minus(l.creditTotal),
      new Prisma.Decimal(0),
    );
    expect(totals.toFixed(4)).toBe("0.0000");
    expect(await sessions.report(companyId, sessionId)).toEqual(z);
    await expect(sell([{ itemId: water, quantity: "1" }], cashOnly)).rejects.toMatchObject({ code: "SESSION_NOT_OPEN" });
    await expect(prisma.posSession.update({ where: { id: sessionId }, data: { closeNote: "edited" } })).rejects.toThrow();

    const performance = await cashierPerformance(prisma, companyId, new Date(today.getTime() - 86_400_000), new Date(today.getTime() + 86_400_000));
    expect(performance[0]).toMatchObject({ cashierId: cashier.id, sales: 23, returns: 1 });
  });

  it("gives the till a catalogue with stock, holds a cart once, and keeps companies apart", async () => {
    const all = await catalog.catalog(cashier, registerId);
    expect(all.items.map((i) => i.code).sort()).toEqual(["DTS", "WTR"]);
    expect(all.stock.find((s) => s.itemId === dates)?.quantity).toBe("45.0000");
    expect((await catalog.catalog(cashier, registerId, new Date(Date.now() + 60_000))).items).toHaveLength(0);
    const held = await catalog.hold({ registerId, label: "0500000000", cart: { lines: [] } }, cashier);
    await expect(catalog.recall({ ...cashier, companyId: newId() }, held.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await prisma.posRegister.update({ where: { id: registerId, companyId }, data: { cashierIds: [cashier.id] } });
    const other = { id: newId(), companyId };
    await expect(catalog.catalog(other, registerId)).rejects.toMatchObject({ code: "NOT_YOUR_REGISTER" });
    await expect(catalog.heldCarts(other, registerId)).rejects.toMatchObject({ code: "NOT_YOUR_REGISTER" });
    await expect(catalog.hold({ registerId, label: "Other", cart: {} }, other)).rejects.toMatchObject({ code: "NOT_YOUR_REGISTER" });
    await expect(catalog.recall(other, held.id)).rejects.toMatchObject({ code: "NOT_YOUR_REGISTER" });
    expect(await catalog.heldCarts(cashier, registerId)).toHaveLength(1);
    await catalog.recall(cashier, held.id);
    await expect(catalog.recall(cashier, held.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(catalog.catalog({ ...cashier, companyId: newId() }, registerId)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
