import { accountingDay } from "../sales/sales-lines.js";
import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { ChartOfAccountsService } from "../accounting/chart-of-accounts.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { TrialBalanceService } from "../accounting/trial-balance.service.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { WarehouseService } from "../inventory/warehouse.service.js";
import { PartyService } from "../parties/party.service.js";
import { PosSetupService } from "../pos/register.service.js";
import { SupplierInvoiceService } from "../purchasing/supplier-invoice.service.js";
import { TaxCodeService } from "../purchasing/tax-code.service.js";
import { SalesInvoiceService } from "../sales/sales-invoice.service.js";
import { loadOutstanding } from "./outstanding.js";
import { DocumentTrailService } from "../documents/document-trail.service.js";
import { PaymentService } from "./payment.service.js";
import { CashExpenseService } from "./cash-expense.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Payments and allocation — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const trialBalance = new TrialBalanceService(prisma);
  const mappings = new AccountMappingService(prisma, audit);
  const taxCodes = new TaxCodeService(prisma, audit);
  const sales = new SalesInvoiceService(prisma, engine, mappings, audit);
  const purchases = new SupplierInvoiceService(prisma, engine, mappings, audit);
  const payments = new PaymentService(prisma, engine, mappings, audit);

  const companyId = newId();
  const actor = { id: "cashier", companyId };
  const cid = (): string => newId();
  const today = new Date(accountingDay(new Date(), "Asia/Riyadh") + "T00:00:00Z");
  const year = today.getUTCFullYear();

  let acc: Record<string, string>;
  let customerId: string;
  let otherCustomerId: string;
  let supplierId: string;
  let vat0: string;
  let invoiceId: string;
  let secondInvoiceId: string;
  let supplierInvoiceId: string;

  async function balance(accountId: string): Promise<number> {
    const row = (await trialBalance.compute(companyId)).lines.find(
      (l) => l.accountId === accountId,
    );
    return row ? Number(row.debitTotal) - Number(row.creditTotal) : 0;
  }

  const outstandingOf = async (
    id: string,
    side: "SALES" | "SUPPLIER",
  ): Promise<string | undefined> =>
    (await loadOutstanding(prisma, companyId, side, { ids: [id] }))[0]?.outstanding.toFixed(4);

  beforeAll(async () => {
    await prisma.company.create({
      data: { id: companyId, name: `Payments Test ${companyId}`, defaultCurrency: "SAR" },
    });
    const fiscalYear = await prisma.fiscalYear.create({
      data: {
        id: newId(),
        companyId,
        name: `FY${year}-${companyId.slice(0, 6)}`,
        startDate: new Date(Date.UTC(year, 0, 1)),
        endDate: new Date(Date.UTC(year, 11, 31)),
      },
    });
    await prisma.fiscalPeriod.create({
      data: {
        id: newId(),
        companyId,
        fiscalYearId: fiscalYear.id,
        periodNumber: 1,
        startDate: new Date(Date.UTC(year, 0, 1)),
        endDate: new Date(Date.UTC(year, 11, 31)),
      },
    });
    const make = async (
      code: string,
      name: string,
      type: string,
      normalBalance: string,
      isPostable = true,
    ): Promise<string> =>
      (
        await prisma.account.create({
          data: {
            id: newId(),
            ref: `TEST-${code}-${companyId.slice(0, 6)}`,
            companyId,
            code,
            name,
            type,
            normalBalance,
            isPostable,
          },
        })
      ).id;
    acc = {
      bank: await make("1010", "Bank", "ASSET", "DEBIT"),
      ar: await make("1200", "Accounts receivable", "ASSET", "DEBIT"),
      ap: await make("2100", "Accounts payable", "LIABILITY", "CREDIT"),
      revenue: await make("4100", "Sales", "REVENUE", "CREDIT"),
      vatOut: await make("2300", "Output VAT", "LIABILITY", "CREDIT"),
      rent: await make("5200", "Rent", "EXPENSE", "DEBIT"),
      vatIn: await make("1300", "Input VAT", "ASSET", "DEBIT"),
      assetsGroup: await make("1", "Assets", "ASSET", "DEBIT", false),
    };
    const bankFolder = await prisma.account.create({
      data: {
        id: newId(),
        ref: "BANKS-" + companyId,
        companyId,
        code: "BANKS",
        name: "Banks",
        type: "ASSET",
        normalBalance: "DEBIT",
        isPostable: false,
      },
    });
    await prisma.account.update({ where: { id: acc.bank! }, data: { parentId: bankFolder.id } });
    await mappings.set("BANK_ACCOUNTS_PARENT", bankFolder.id, actor, cid());
    await mappings.set("ACCOUNTS_RECEIVABLE", acc.ar!, actor, cid());
    await mappings.set("ACCOUNTS_PAYABLE", acc.ap!, actor, cid());
    await mappings.set("SALES_REVENUE", acc.revenue!, actor, cid());
    await mappings.set("VAT_OUTPUT", acc.vatOut!, actor, cid());
    await mappings.set("VAT_INPUT", acc.vatIn!, actor, cid());

    vat0 = (await taxCodes.addSaudiDefaults(actor, cid())).find((c) => c.code === "VAT0")!.id;
    const party = async (name: string) =>
      (
        await prisma.party.create({
          data: {
            id: newId(),
            ref: `TEST-${name}-${companyId.slice(0, 6)}`,
            companyId,
            name,
            kind: "COMPANY",
          },
        })
      ).id;
    customerId = await party("C1");
    otherCustomerId = await party("C2");
    supplierId = await party("S1");

    const service = (price: string) => ({
      description: "Consulting",
      quantity: "1",
      unitPrice: price,
      taxCodeId: vat0,
    });
    invoiceId = (
      await sales.createInvoice(
        { customerId, invoiceDate: today, lines: [service("1000")] },
        actor,
        cid(),
        newId(),
      )
    ).id;
    secondInvoiceId = (
      await sales.createInvoice(
        { customerId, invoiceDate: today, lines: [service("300")] },
        actor,
        cid(),
        newId(),
      )
    ).id;
    supplierInvoiceId = (
      await purchases.create(
        {
          supplierId,
          supplierInvoiceNumber: "RENT-1",
          invoiceDate: today,
          lines: [
            {
              kind: "EXPENSE",
              accountId: acc.rent!,
              quantity: "1",
              unitPrice: "500",
              taxCodeId: vat0,
            },
          ],
        },
        actor,
        cid(),
        newId(),
      )
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("books a part-payment against an invoice: bank in, receivable down, invoice still owes the rest", async () => {
    const bank = await balance(acc.bank!);
    const ar = await balance(acc.ar!);

    const receipt = await payments.create(
      {
        direction: "RECEIPT",
        partyId: customerId,
        paymentDate: today,
        amount: "600",
        cashAccountId: acc.bank!,
        method: "BANK_TRANSFER",
        allocations: [{ invoiceId, amount: "600" }],
      },
      actor,
      cid(),
      newId(),
    );
    expect(receipt.number).toMatch(/^RCT-.*-000001$/);
    expect(receipt.unallocated).toBe("0.0000");
    expect(await balance(acc.bank!)).toBeCloseTo(bank + 600, 4);
    expect(await balance(acc.ar!)).toBeCloseTo(ar - 600, 4);
    expect(await outstandingOf(invoiceId, "SALES")).toBe("400.0000");
    expect(await sales.get(companyId, invoiceId)).toMatchObject({
      settlementStatus: "PARTIAL",
      outstandingAmount: "400.0000",
    });
    expect(
      (await sales.list(companyId, { customerId })).data.find((row) => row.id === invoiceId),
    ).toMatchObject({ settlementStatus: "PARTIAL", outstandingAmount: "400.0000" });
  });

  it("refuses more than an invoice owes, more than the payment, a repeat, and another party's invoice", async () => {
    const attempt = (
      allocations: { invoiceId: string; amount: string }[],
      amount = "1000",
      partyId = customerId,
    ) =>
      payments.create(
        {
          direction: "RECEIPT",
          partyId,
          paymentDate: today,
          amount,
          cashAccountId: acc.bank!,
          method: "BANK_TRANSFER",
          allocations,
        },
        actor,
        cid(),
        newId(),
      );

    await expect(attempt([{ invoiceId, amount: "400.0001" }])).rejects.toMatchObject({
      code: "OVER_ALLOCATED",
    });
    await expect(
      attempt(
        [
          { invoiceId, amount: "400" },
          { invoiceId: secondInvoiceId, amount: "300" },
        ],
        "500",
      ),
    ).rejects.toMatchObject({ code: "ALLOCATION_EXCEEDS_PAYMENT" });
    await expect(
      attempt([
        { invoiceId, amount: "1" },
        { invoiceId, amount: "1" },
      ]),
    ).rejects.toMatchObject({ code: "DUPLICATE_ALLOCATION" });
    await expect(attempt([{ invoiceId, amount: "1" }], "1", otherCustomerId)).rejects.toMatchObject(
      { code: "INVOICE_NOT_FOUND" },
    );
    // Nothing was booked by any of them.
    expect(await outstandingOf(invoiceId, "SALES")).toBe("400.0000");
  });

  it("keeps what is not allocated on account, and the receivable follows the ledger", async () => {
    const receipt = await payments.create(
      {
        direction: "RECEIPT",
        partyId: customerId,
        paymentDate: today,
        amount: "800",
        cashAccountId: acc.bank!,
        method: "CHEQUE",
        reference: "CHQ-77",
        allocations: [
          { invoiceId, amount: "400" },
          { invoiceId: secondInvoiceId, amount: "300" },
        ],
      },
      actor,
      cid(),
      newId(),
    );
    expect(receipt.unallocated).toBe("100.0000");
    expect(await outstandingOf(invoiceId, "SALES")).toBe("0.0000");
    expect(await sales.get(companyId, invoiceId)).toMatchObject({
      settlementStatus: "SETTLED",
      outstandingAmount: "0.0000",
    });
    expect(await payments.openInvoices(companyId, customerId, "RECEIPT")).toEqual([]);

    // Invoices 1300 - receipts 1400 = -100: the customer has 100 on account.
    expect(await balance(acc.ar!)).toBeCloseTo(-100, 4);
  });

  it("counts a credit note against an invoice as settling it", async () => {
    const third = (
      await sales.createInvoice(
        {
          customerId,
          invoiceDate: today,
          lines: [{ description: "Work", quantity: "1", unitPrice: "200", taxCodeId: vat0 }],
        },
        actor,
        cid(),
        newId(),
      )
    ).id;
    await sales.createCreditNote(
      {
        originalInvoiceId: third,
        creditDate: today,
        lines: [{ description: "Discount", quantity: "1", unitPrice: "50", taxCodeId: vat0 }],
      },
      actor,
      cid(),
      newId(),
    );
    expect(await outstandingOf(third, "SALES")).toBe("150.0000");
    expect(await sales.get(companyId, third)).toMatchObject({ settlementStatus: "PARTIAL", outstandingAmount: "150.0000" });
    await expect(
      payments.create(
        {
          direction: "RECEIPT",
          partyId: customerId,
          paymentDate: today,
          amount: "200",
          cashAccountId: acc.bank!,
          method: "BANK_TRANSFER",
          allocations: [{ invoiceId: third, amount: "200" }],
        },
        actor,
        cid(),
        newId(),
      ),
    ).rejects.toMatchObject({ code: "OVER_ALLOCATED" });
  });

  it("settles an old on-account balance against a new invoice without posting anything new", async () => {
    const before = await payments.partyBalance(companyId, customerId, "RECEIPT");
    expect(before.totalUnallocated).toBe("100.0000");

    const fresh = (
      await sales.createInvoice(
        {
          customerId,
          invoiceDate: today,
          lines: [{ description: "New work", quantity: "1", unitPrice: "40", taxCodeId: vat0 }],
        },
        actor,
        cid(),
        newId(),
      )
    ).id;
    const result = await payments.settle(
      {
        partyId: customerId,
        direction: "RECEIPT",
        allocations: [{ invoiceId: fresh, amount: "40" }],
      },
      actor,
      cid(),
    );
    expect(result.totalAllocated).toBe("40.0000");
    expect(await outstandingOf(fresh, "SALES")).toBe("0.0000");

    const after = await payments.partyBalance(companyId, customerId, "RECEIPT");
    expect(after.totalUnallocated).toBe("60.0000");

    // The invoice is now fully settled: asking for one more riyal is "more than it owes", not "not found".
    await expect(
      payments.settle(
        {
          partyId: customerId,
          direction: "RECEIPT",
          allocations: [{ invoiceId: fresh, amount: "1" }],
        },
        actor,
        cid(),
      ),
    ).rejects.toMatchObject({ code: "OVER_ALLOCATED" });
  });

  it("refuses to settle more than the party has on account", async () => {
    const big = (
      await sales.createInvoice(
        {
          customerId,
          invoiceDate: today,
          lines: [{ description: "Big job", quantity: "1", unitPrice: "1000", taxCodeId: vat0 }],
        },
        actor,
        cid(),
        newId(),
      )
    ).id;
    await expect(
      payments.settle(
        {
          partyId: customerId,
          direction: "RECEIPT",
          allocations: [{ invoiceId: big, amount: "1000" }],
        },
        actor,
        cid(),
      ),
    ).rejects.toMatchObject({ code: "INSUFFICIENT_BALANCE" });
    // Nothing was allocated: the balance is exactly as the previous test left it.
    expect((await payments.partyBalance(companyId, customerId, "RECEIPT")).totalUnallocated).toBe(
      "60.0000",
    );
  });

  it("pays a supplier: payable down, bank out, supplier invoice part-settled", async () => {
    const ap = await balance(acc.ap!);
    const bank = await balance(acc.bank!);
    const payment = await payments.create(
      {
        direction: "PAYMENT",
        partyId: supplierId,
        paymentDate: today,
        amount: "300",
        cashAccountId: acc.bank!,
        method: "BANK_TRANSFER",
        allocations: [{ invoiceId: supplierInvoiceId, amount: "300" }],
      },
      actor,
      cid(),
      newId(),
    );
    expect(payment.number).toMatch(/^PAY-.*-000001$/);
    expect(await balance(acc.ap!)).toBeCloseTo(ap + 300, 4); // debit reduces the credit balance
    expect(await balance(acc.bank!)).toBeCloseTo(bank - 300, 4);
    expect(await outstandingOf(supplierInvoiceId, "SUPPLIER")).toBe("200.0000");
    expect((await payments.openInvoices(companyId, supplierId, "PAYMENT"))[0]?.outstanding).toBe(
      "200.0000",
    );
  });

  it("refuses a group or non-asset account as the bank, and lists payments newest first", async () => {
    await expect(
      payments.create(
        {
          direction: "RECEIPT",
          partyId: customerId,
          paymentDate: today,
          amount: "1",
          cashAccountId: acc.assetsGroup!,
          method: "BANK_TRANSFER",
          allocations: [],
        },
        actor,
        cid(),
        newId(),
      ),
    ).rejects.toMatchObject({ code: "CASH_ACCOUNT_INVALID" });
    await expect(
      payments.create(
        {
          direction: "RECEIPT",
          partyId: customerId,
          paymentDate: today,
          amount: "1",
          cashAccountId: acc.revenue!,
          method: "BANK_TRANSFER",
          allocations: [],
        },
        actor,
        cid(),
        newId(),
      ),
    ).rejects.toMatchObject({ code: "CASH_ACCOUNT_INVALID" });

    const page = await payments.list(companyId, { direction: "RECEIPT" });
    expect(page.data.every((p) => /^RCT-/.test(p.number))).toBe(true);
    expect(page.data.length).toBe(2);
    expect((await trialBalance.compute(companyId)).isBalanced).toBe(true);
  });

  it("keeps companies apart", async () => {
    const stranger = { id: "stranger", companyId: newId() };
    await expect(
      payments.create(
        {
          direction: "RECEIPT",
          partyId: customerId,
          paymentDate: today,
          amount: "1",
          cashAccountId: acc.bank!,
          method: "BANK_TRANSFER",
          allocations: [],
        },
        stranger,
        cid(),
        newId(),
      ),
    ).rejects.toMatchObject({ code: "PARTY_NOT_FOUND" });
  });

  it("reads one payment back: the bank account, what each invoice took, what stayed on account; nothing for another company", async () => {
    const page = await payments.list(companyId, { limit: "100" });
    const supplierPayment = page.data.find(
      (p) => p.direction === "PAYMENT" && p.partyId === supplierId,
    )!;
    const detail = (await payments.get(supplierPayment.id, companyId))!;
    expect(detail).toMatchObject({
      number: supplierPayment.number,
      direction: "PAYMENT",
      amount: supplierPayment.amount,
      allocated: supplierPayment.allocated,
    });
    expect(detail.allocations).toHaveLength(1);
    expect(detail.allocations[0]).toMatchObject({
      invoiceId: supplierInvoiceId,
      invoiceKind: "SUPPLIER",
      amount: "300.0000",
    });
    expect(detail.allocations[0]!.invoiceNumber).toMatch(/^SI-/);
    expect(Number(detail.unallocated)).toBeCloseTo(Number(detail.amount) - 300, 4);
    expect(detail.cashAccountCode).toBe("1010");
    expect(
      await prisma.journalEntry.count({ where: { id: detail.journalEntryId, companyId } }),
    ).toBe(1);

    const receipt = page.data.find((p) => p.direction === "RECEIPT")!;
    const read = (await payments.get(receipt.id, companyId))!;
    expect(read.allocations.every((a) => a.invoiceKind === "SALES")).toBe(true);

    expect(await payments.get(supplierPayment.id, newId())).toBeNull();
    expect(await payments.get(newId(), companyId)).toBeNull();
  });
  it("does not traverse a shared payment into another invoice or that customer's other payments", async () => {
    const makeInvoice = () => sales.createInvoice({ customerId, invoiceDate: today, lines: [{ description: "Trail service", quantity: "1", unitPrice: "100", taxCodeId: vat0, revenueAccountId: acc.revenue! }] }, actor, cid(), newId());
    const first = await makeInvoice(), second = await makeInvoice();
    const shared = await payments.create({ direction: "RECEIPT", partyId: customerId, paymentDate: today, amount: "100", cashAccountId: acc.bank!, method: "BANK_TRANSFER", allocations: [{ invoiceId: first.id, amount: "50" }, { invoiceId: second.id, amount: "50" }] }, actor, cid(), newId());
    const other = await payments.create({ direction: "RECEIPT", partyId: customerId, paymentDate: today, amount: "50", cashAccountId: acc.bank!, method: "BANK_TRANSFER", allocations: [{ invoiceId: second.id, amount: "50" }] }, actor, cid(), newId());
    const trail = new DocumentTrailService(prisma, { can: () => Promise.resolve(true) });
    const graph = await trail.trail("sales_invoice", first.id, actor);
    expect(graph.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([first.id, shared.id]));
    expect(graph.nodes.map((n) => n.id)).not.toEqual(expect.arrayContaining([second.id]));
    expect(graph.nodes.map((n) => n.id)).not.toContain(other.id);
    const paymentGraph = await trail.trail("payment", shared.id, actor);
    expect(paymentGraph.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([first.id, second.id, shared.id]));
    expect(paymentGraph.nodes.map((n) => n.id)).not.toContain(other.id);
    const allowed = new DocumentTrailService(prisma, { can: (_id, _action, kind) => Promise.resolve(kind === "sales_invoice") });
    expect((await allowed.trail("sales_invoice", first.id, actor)).nodes.map((n) => n.id)).toEqual([first.id]);
    await expect(trail.trail("sales_invoice", first.id, { ...actor, companyId: newId() })).rejects.toThrow("NOT_FOUND");
  });

  it("books a transfer fee and its VAT with the payment, and reverses all of it", async () => {
    acc.fees = (await prisma.account.create({ data: { id: newId(), ref: `FEES-${companyId}`, companyId, code: "5300", name: "Bank fees", type: "EXPENSE", normalBalance: "DEBIT" } })).id;
    const base = { direction: "PAYMENT" as const, partyId: supplierId, paymentDate: today, amount: "100", cashAccountId: acc.bank!, method: "BANK_TRANSFER" as const, allocations: [] };
    await expect(payments.create({ ...base, bankFee: "10", bankFeeTax: "1.5" }, actor, cid(), newId())).rejects.toMatchObject({ key: "BANK_FEES_EXPENSE" });
    await mappings.set("BANK_FEES_EXPENSE", acc.fees, actor, cid());
    await expect(payments.create({ ...base, bankFee: "1", bankFeeTax: "2" }, actor, cid(), newId())).rejects.toMatchObject({ code: "BANK_FEE_INVALID" });
    await expect(payments.create({ ...base, direction: "RECEIPT", partyId: customerId, bankFee: "1" }, actor, cid(), newId())).rejects.toMatchObject({ code: "BANK_FEE_INVALID" });

    const before = { bank: await balance(acc.bank!), ap: await balance(acc.ap!), vat: await balance(acc.vatIn!) };
    const paid = await payments.create({ ...base, bankFee: "10", bankFeeTax: "1.5" }, actor, cid(), newId());
    expect(await payments.get(paid.id, companyId)).toMatchObject({ amount: "100.0000", bankFee: "10.0000", bankFeeTax: "1.5000" });
    expect(await balance(acc.bank!)).toBeCloseTo(before.bank - 111.5, 4);
    expect(await balance(acc.ap!)).toBeCloseTo(before.ap + 100, 4);
    expect(await balance(acc.fees)).toBeCloseTo(10, 4);
    expect(await balance(acc.vatIn!)).toBeCloseTo(before.vat + 1.5, 4);

    await payments.reverse({ paymentId: paid.id, reversalDate: today }, actor, cid(), newId());
    expect(await balance(acc.bank!)).toBeCloseTo(before.bank, 4);
    expect(await balance(acc.fees)).toBeCloseTo(0, 4);
    expect(await balance(acc.vatIn!)).toBeCloseTo(before.vat, 4);
  });

  it("derives recoverable transfer VAT from an active company code and counts the signed fee once per posting date", async () => {
    const fees = await prisma.account.create({
      data: { id: newId(), ref: newId(), companyId, code: "5310", name: "Transfer fees", type: "EXPENSE", normalBalance: "DEBIT" },
    });
    await mappings.set("BANK_FEES_EXPENSE", fees.id, actor, cid());
    const vat = (await taxCodes.list(companyId, false)).find((c) => c.code === "VAT15")!;
    const day = new Date(Date.UTC(year, 0, 1));
    const reversalDay = new Date(Date.UTC(year, 0, 2));
    const vatReport = new CashExpenseService(prisma, engine, mappings, audit);
    const base = {
      direction: "PAYMENT" as const, partyId: supplierId, paymentDate: day, amount: "10000", cashAccountId: acc.bank!,
      method: "BANK_TRANSFER" as const, allocations: [], bankFee: "10", bankFeeTaxCodeId: vat.id, bankFeeTaxDeductible: true,
    };
    const create = (overrides: Partial<typeof base> & { bankFeeTax?: string }) =>
      payments.create({ ...base, ...overrides }, actor, cid(), newId());
    await expect(create({ bankFeeTax: "1.4" })).rejects.toMatchObject({ code: "BANK_FEE_INVALID" });
    await expect(create({ bankFeeTaxDeductible: false })).rejects.toMatchObject({ code: "BANK_FEE_TAX_INVALID" });
    await expect(create({ bankFeeTaxCodeId: newId() })).rejects.toMatchObject({ code: "BANK_FEE_TAX_INVALID" });
    await expect(create({ bankFee: "0" })).rejects.toMatchObject({ code: "BANK_FEE_TAX_INVALID" });

    const key = newId();
    const [posted, retry] = await Promise.all([
      payments.create(base, actor, cid(), key),
      payments.create(base, actor, cid(), key),
    ]);
    expect(retry).toEqual(posted);
    expect(await prisma.payment.count({ where: { companyId, journalEntryId: posted.journalEntryId } })).toBe(1);
    await expect(payments.create({ ...base, amount: "20000" }, actor, cid(), key)).rejects.toMatchObject({ code: "PAYMENT_KEY_CONFLICT" });
    expect(posted.unallocated).toBe("10000.0000");
    expect(await payments.get(posted.id, companyId)).toMatchObject({
      bankFee: "10.0000", bankFeeTax: "1.5000", bankFeeTaxCodeId: vat.id, bankFeeTaxRate: "15.0000",
    });
    const journal = await prisma.journalEntry.findFirstOrThrow({
      where: { id: posted.journalEntryId, companyId }, include: { lines: { orderBy: { lineNumber: "asc" } } },
    });
    expect(journal.lines.map((line) => [line.accountId, line.debit.toFixed(4), line.credit.toFixed(4)])).toEqual([
      [acc.ap, "10000.0000", "0.0000"],
      [fees.id, "10.0000", "0.0000"],
      [acc.vatIn, "1.5000", "0.0000"],
      [acc.bank, "0.0000", "10011.5000"],
    ]);
    expect((await vatReport.vatLines(companyId, day, day, false)).lines).toHaveLength(0);
    expect((await vatReport.vatLines(newId(), day, day, true)).lines).toHaveLength(0);
    const reverse = await payments.reverse({ paymentId: posted.id, reversalDate: reversalDay }, actor, cid(), newId());
    const report = await vatReport.vatLines(companyId, day, day, true);
    expect(report.lines.filter((line) => line.paymentId === posted.id)).toMatchObject([
      { net: "10.0000", tax: "1.5000", taxRate: "15.0000", supplierName: null },
    ]);
    expect((await vatReport.vatLines(companyId, reversalDay, reversalDay, true)).lines.filter((line) => line.paymentId === reverse.id))
      .toMatchObject([{ net: "-10.0000", tax: "-1.5000", taxRate: "15.0000" }]);
    expect(await vatReport.vatLines(companyId, day, reversalDay, true)).toMatchObject({ totalTax: "0.0000", totalNet: "0.0000" });

    const reduced = await taxCodes.create({ code: "FEE5", name: "Test rate", treatment: "STANDARD", rate: "5" }, actor, cid());
    const custom = await create({ bankFee: "10.1", bankFeeTaxCodeId: reduced.id });
    await taxCodes.update(reduced.id, { isActive: false }, actor, cid());
    await expect(create({ bankFeeTaxCodeId: reduced.id })).rejects.toMatchObject({ code: "BANK_FEE_TAX_INVALID" });
    expect(await payments.get(custom.id, companyId)).toMatchObject({ bankFeeTaxRate: "5.0000", bankFeeTax: "0.5100" });
    await payments.reverse({ paymentId: custom.id, reversalDate: day }, actor, cid(), newId());
    const untaxed = await create({ bankFeeTaxCodeId: vat0, bankFeeTaxDeductible: false });
    expect(await payments.get(untaxed.id, companyId)).toMatchObject({ bankFeeTax: "0.0000" });
    expect((await vatReport.vatLines(companyId, day, day, true)).lines.some((line) => line.paymentId === untaxed.id)).toBe(false);
    await payments.reverse({ paymentId: untaxed.id, reversalDate: day }, actor, cid(), newId());
    expect((await trialBalance.compute(companyId)).isBalanced).toBe(true);
  });

  it("does not bypass subledger controls through a free-choice voucher counter-account", async () => {
    await expect(payments.create({
      direction: "RECEIPT", counterpartyKind: "ACCOUNT", counterAccountId: acc.ar!,
      paymentDate: today, amount: "10", cashAccountId: acc.bank!, method: "BANK_TRANSFER", allocations: [],
    }, actor, cid(), newId())).rejects.toMatchObject({ code: "COUNTER_ACCOUNT_INVALID" });
  });

  it("keeps a till-linked receipt, invoice and journal intact on a standalone reversal attempt", async () => {
    const chart = new ChartOfAccountsService(prisma, audit);
    const folder = await chart.create({ code: "1700", name: "Cash", type: "ASSET", isPostable: false }, actor, cid());
    await mappings.set("CASH_ACCOUNTS_PARENT", folder.id, actor, cid());
    const cashAccount = (code: string) => chart.create({ code, name: code, type: "ASSET", isPostable: true, parentId: folder.id }, actor, cid());
    const drawer = await cashAccount("1701");
    const safe = await cashAccount("1702");
    const warehouse = await new WarehouseService(prisma, audit).create({ code: "SHOP", name: "Shop" }, actor, cid());
    const customer = await new PartyService(prisma, audit).create({ name: "Walk-in", kind: "CUSTOMER" }, actor, cid());
    const register = await new PosSetupService(prisma, audit).saveRegister(null, {
      code: "T1", name: "Till", warehouseId: warehouse.id, walkInCustomerId: customer.id,
      drawerAccountId: drawer.id, safeAccountId: safe.id,
    }, actor, cid());
    const invoice = await sales.createInvoice({
      customerId: customer.id, invoiceDate: today,
      lines: [{ description: "Service", quantity: "1", unitPrice: "10", taxCodeId: vat0 }],
    }, actor, cid(), newId());
    const receipt = await payments.create({
      direction: "RECEIPT", partyId: customer.id, paymentDate: today, amount: "10", method: "CASH",
      cashAccountId: drawer.id, allocations: [{ invoiceId: invoice.id, amount: "10" }],
    }, actor, cid(), newId());
    // Model the register's ownership of the posted receipt. The general payment service must honor it.
    const session = await prisma.posSession.create({
      data: { id: newId(), companyId, registerId: register.id, number: "PS-1", cashierId: actor.id, openingFloat: 0 },
    });
    const sale = await prisma.posSale.create({
      data: {
        id: newId(), companyId, sessionId: session.id, clientKey: newId(), requestHash: "a".repeat(64), kind: "SALE", salesInvoiceId: invoice.id,
        customerId: customer.id, totalGross: 10, totalTax: 0, payable: 10, tenderedCash: 10, cashierId: actor.id, receiptToken: newId(),
      },
    });
    await prisma.posSalePayment.create({
      data: { id: newId(), companyId, posSaleId: sale.id, method: "CASH", amount: 10, paymentId: receipt.id },
    });
    expect(await payments.get(receipt.id, companyId)).toMatchObject({ fromPointOfSale: true });
    const journals = await prisma.journalEntry.count({ where: { companyId } });
    await expect(payments.reverse({ paymentId: receipt.id, reversalDate: today }, actor, cid(), newId()))
      .rejects.toMatchObject({ code: "POS_PAYMENT_REVERSAL_BLOCKED" });
    expect(await prisma.payment.findFirstOrThrow({ where: { id: receipt.id, companyId } })).toMatchObject({ voidedAt: null, reversedByPaymentId: null });
    expect(await sales.get(companyId, invoice.id)).toMatchObject({ outstandingAmount: "0.0000" });
    expect(await prisma.journalEntry.count({ where: { companyId } })).toBe(journals);
    expect(await balance(drawer.id)).toBe(10);
  });
});
