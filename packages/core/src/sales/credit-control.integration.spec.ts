import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { ChartOfAccountsService } from "../accounting/chart-of-accounts.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { PartyService } from "../parties/party.service.js";
import { TaxCodeService } from "../purchasing/tax-code.service.js";
import { CreditControlService } from "./credit-control.js";
import { SalesInvoiceService } from "./sales-invoice.service.js";
import { SalesOrderService } from "./sales-order.service.js";

const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Credit limits and payment terms — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const mappings = new AccountMappingService(prisma, audit);
  const invoices = new SalesInvoiceService(prisma, engine, mappings, audit);
  const orders = new SalesOrderService(prisma, audit);
  const credit = new CreditControlService(prisma, audit);
  const companyId = newId();
  const seller = { id: newId(), companyId };
  const manager = { id: newId(), companyId };
  let customerId: string;
  let taxCodeId: string;
  const today = new Date(new Date().toISOString().slice(0, 10));

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: "Credit test", defaultCurrency: "SAR" } });
    const year = today.getUTCFullYear();
    const startDate = new Date(Date.UTC(year, 0, 1));
    const endDate = new Date(Date.UTC(year, 11, 31));
    const fiscalYear = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: String(year), startDate, endDate } });
    await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, startDate, endDate } });
    const chart = new ChartOfAccountsService(prisma, audit);
    for (const [key, code, type] of [["ACCOUNTS_RECEIVABLE", "1200", "ASSET"], ["SALES_REVENUE", "4000", "REVENUE"], ["VAT_OUTPUT", "2300", "LIABILITY"]] as const) {
      const account = await chart.create({ code, name: code, type, isPostable: true }, manager, newId());
      await mappings.set(key, account.id, manager, newId());
    }
    taxCodeId = (await new TaxCodeService(prisma, audit).create(
      { code: "Z", name: "Zero", rate: "0", treatment: "ZERO_RATED" }, manager, newId(),
    )).id;
    customerId = (await new PartyService(prisma, audit).create({ name: "Limited", kind: "CUSTOMER" }, manager, newId())).id;
    for (const [actor, email] of [[seller, "seller"], [manager, "manager"]] as const) {
      await prisma.user.create({ data: { id: actor.id, companyId, ref: newId(), email: `${actor.id}-${email}@test.invalid`, passwordHash: "x" } });
    }
    const permission = await prisma.permission.upsert({ where: { code: "credit_limit:override" }, update: {}, create: { id: newId(), code: "credit_limit:override", description: "override" } });
    const role = await prisma.role.create({ data: { id: newId(), companyId, ref: newId(), name: "Manager" } });
    await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    await prisma.userRole.create({ data: { userId: manager.id, roleId: role.id } });
    await credit.setPartyTerms(customerId, { creditLimit: "1000", paymentTermDays: 30 }, manager, newId());
    await credit.setPolicy({ mode: "BLOCK", overdueDays: null }, manager, newId());
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const invoice = (amount: string, actor = seller, creditOverrideReason?: string) =>
    invoices.createInvoice({ customerId, invoiceDate: today, lines: [{ description: "Service", quantity: "1", unitPrice: amount, taxCodeId }], creditOverrideReason }, actor, newId(), newId());

  it("sets the due date from the payment terms and blocks past the limit unless a manager overrides", async () => {
    const first = await invoice("900");
    const row = await prisma.salesInvoice.findUniqueOrThrow({ where: { id: first.id } });
    expect(row.dueDate!.getTime() - today.getTime()).toBe(30 * 86_400_000);

    await expect(invoice("200")).rejects.toMatchObject({ code: "CREDIT_LIMIT_EXCEEDED" });
    await expect(invoice("200", seller, "please")).rejects.toMatchObject({ code: "CREDIT_OVERRIDE_NOT_ALLOWED" });
    await expect(
      orders.create({ customerId, orderDate: today, lines: [{ description: "Service", quantity: "1", unitPrice: "200", taxCodeId }] }, seller, newId()),
    ).rejects.toMatchObject({ code: "CREDIT_LIMIT_EXCEEDED" });

    const overridden = await invoice("200", manager, "Long-standing customer");
    expect(await prisma.auditLog.count({ where: { entityId: overridden.id, action: "credit_limit.overridden" } })).toBe(1);

    await credit.setPolicy({ mode: "WARN", overdueDays: 0 }, manager, newId());
    await expect(invoice("500")).resolves.toBeDefined();
    await expect(credit.status(companyId, customerId, "0")).resolves.toMatchObject({ exceeded: true, outstanding: "1600.0000" });
  });

  it("lets only one of two simultaneous invoices through the remaining room", async () => {
    await credit.setPolicy({ mode: "BLOCK", overdueDays: null }, manager, newId());
    await credit.setPartyTerms(customerId, { creditLimit: "1700", paymentTermDays: null }, manager, newId());
    const results = await Promise.allSettled([invoice("100"), invoice("100")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });
});
