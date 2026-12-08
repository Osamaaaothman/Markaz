import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { PartyService } from "../parties/party.service.js";
import { PrismaAccountingEngine } from "./accounting-engine.service.js";
import { ChartOfAccountsService } from "./chart-of-accounts.service.js";
import { ControlAccountError, listManualControlEntries } from "./control-accounts.js";
import { PrismaNumberingService } from "./numbering.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Control accounts — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const chart = new ChartOfAccountsService(prisma, audit);
  const mappings = new AccountMappingService(prisma, audit);
  const parties = new PartyService(prisma, audit);
  const engine = new PrismaAccountingEngine(prisma, new PrismaNumberingService());
  const companyId = newId();
  const actor = { id: "tester", companyId };

  let periodId: string;
  let receivable: string;
  let revenue: string;
  let customers: string;

  const account = async (code: string, type: "ASSET" | "REVENUE", isPostable: boolean): Promise<string> =>
    (await chart.create({ code, name: `Control ${code}`, type, isPostable }, actor, newId())).id;

  const post = (sourceModule: string, debitId: string, controlOverrideReason?: string) =>
    engine.postEntry({
      companyId,
      fiscalPeriodId: periodId,
      entryDate: new Date(),
      postingDate: new Date(),
      currency: "SAR",
      lines: [{ accountId: debitId, debit: "100" }, { accountId: revenue, credit: "100" }],
      sourceModule,
      sourceDocumentType: sourceModule === "manual" ? "manual" : "sales_invoice",
      sourceDocumentId: newId(),
      actorId: actor.id,
      correlationId: newId(),
      idempotencyKey: newId(),
      ...(controlOverrideReason !== undefined ? { controlOverrideReason } : {}),
    });

  const source = async (id: string): Promise<string | null> => (await prisma.account.findUniqueOrThrow({ where: { id } })).controlSource;

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `Control Test ${companyId}`, defaultCurrency: "SAR" } });
    const year = new Date().getUTCFullYear();
    const range = { startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) };
    const fiscalYear = await prisma.fiscalYear.create({ data: { id: newId(), companyId, name: `FY${year}`, ...range } });
    periodId = (await prisma.fiscalPeriod.create({ data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, ...range } })).id;
    receivable = await account("1100", "ASSET", true);
    revenue = await account("4100", "REVENUE", true);
    customers = await account("12", "ASSET", false);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("flags a mapped receivable account and refuses a manual line on it", async () => {
    await mappings.set("ACCOUNTS_RECEIVABLE", receivable, actor, newId());
    expect(await source(receivable)).toBe("AR");
    await expect(post("manual", receivable)).rejects.toThrow(ControlAccountError);
    expect(await prisma.journalEntryLine.count({ where: { accountId: receivable } })).toBe(0);
  });

  it("lets the owning module post, and stores no override reason", async () => {
    const result = await post("sales", receivable);
    const entry = await prisma.journalEntry.findUniqueOrThrow({ where: { id: result.journalEntryId } });
    expect(entry.controlOverrideReason).toBeNull();
  });

  it("refuses to reverse that entry by hand without a reason, and accepts one with it", async () => {
    const result = await post("sales", receivable);
    await expect(engine.reverseEntry(result.journalEntryId, "wrong", actor.id, newId())).rejects.toThrow(ControlAccountError);
    await expect(engine.reverseEntry(result.journalEntryId, "wrong", actor.id, newId(), "accountant correction")).resolves.toBeDefined();
  });

  it("accepts a manual entry with a reason, records it, and lists it for review", async () => {
    const result = await post("manual", receivable, "opening balance");
    const rows = await listManualControlEntries(prisma, companyId);
    expect(rows).toEqual(expect.arrayContaining([expect.objectContaining({ journalEntryId: result.journalEntryId, overrideReason: "opening balance", controlSource: "AR", debit: "100.00" })]));
  });

  it("flags accounts created for a customer under the mapped ledger group", async () => {
    await mappings.set("CUSTOMER_LEDGER_PARENT", customers, actor, newId());
    await parties.create({ kind: "CUSTOMER", name: "Control customer" }, actor, newId());
    const child = await prisma.account.findFirstOrThrow({ where: { companyId, parentId: customers } });
    expect(child.controlSource).toBe("AR");
  });

  it("keeps the flag on a used account after remapping, and drops it from an unused one", async () => {
    const replacement = await account("1101", "ASSET", true);
    await mappings.set("ACCOUNTS_RECEIVABLE", replacement, actor, newId());
    expect(await source(receivable)).toBe("AR");
    expect(await source(replacement)).toBe("AR");
    await mappings.set("ACCOUNTS_RECEIVABLE", receivable, actor, newId());
    expect(await source(replacement)).toBeNull();
  });
});
