import { randomUUID } from "node:crypto";
import { PrismaClient } from "@erp/db";
import { PrismaAuditLogger } from "@erp/core";
import { newId, SystemClock } from "@erp/shared";
import { createAddonPlatform } from "./addon-platform.js";

const dbTest = process.env.DATABASE_URL ? describe : describe.skip;
dbTest("sandbox invoice links", () => {
  const prisma = new PrismaClient();
  const clock = new SystemClock();
  const audit = new PrismaAuditLogger(prisma);
  const actor = { companyId: newId(), id: newId() };
  const other = newId();
  const secrets = { apiKey: "sk_test_" + randomUUID(), webhookSecret: randomUUID() };
  const previous = process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY;
  beforeAll(async () => {
    process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString("base64");
    for (const id of [actor.companyId, other])
      await prisma.company.create({
        data: { id, name: "Payment link fixture", defaultCurrency: "SAR" },
      });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    if (previous === undefined) delete process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY;
    else process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY = previous;
    await prisma.$disconnect();
  });

  it("isolates invoices, reserves once and verifies from provider on webhook and polling", async () => {
    const id = randomUUID();
    const pid = randomUUID();
    const url = "https://checkout.moyasar.com/invoices/" + id;
    let description = "";
    let posts = 0;
    const payment = {
      id: pid,
      amount: 10000,
      currency: "SAR",
      status: "paid",
      refunded: 0,
      invoice_id: id,
    };
    const invoice = () => ({
      id,
      amount: 10000,
      currency: "SAR",
      description,
      url,
      status: "initiated",
    });
    const transport = jest.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
      if (typeof input !== "string") throw new Error("Expected URL");
      const path = input.split("/v1/")[1];
      if (path === "payments?page=1") return Promise.resolve(Response.json({ payments: [] }));
      if (path === "invoices" && init?.method === "POST") {
        posts++;
        description = (
          JSON.parse(typeof init.body === "string" ? init.body : "") as { description: string }
        ).description;
        return Promise.resolve(Response.json(invoice()));
      }
      if (path === "invoices/" + id)
        return Promise.resolve(
          Response.json({ ...invoice(), status: "paid", payments: [payment] }),
        );
      if (path === "payments/" + pid) return Promise.resolve(Response.json(payment));
      return Promise.reject(new Error("Unexpected request"));
    });
    expect(createAddonPlatform(prisma, audit, clock, {}).registry.find("moyasar")).toBeUndefined();
    const platform = createAddonPlatform(prisma, audit, clock, {
      NODE_ENV: "test",
      ADDONS_MOYASAR: "sandbox",
      LICENSE_DEV_ADDONS: "addon.payments",
      ADDONS_PUBLIC_API_URL: "https://example.test",
    });
    const view = await platform.connections.create(
      actor,
      { addonKey: "moyasar", secrets, config: {}, acceptDataSharing: true },
      newId(),
    );
    await expect(platform.connections.goLive(actor, view.id, newId())).rejects.toMatchObject({
      code: "GO_LIVE_BLOCKED",
    });
    expect(transport).not.toHaveBeenCalled();
    expect(await platform.connections.test(actor, view.id, "SANDBOX", newId())).toEqual({
      ok: true,
    });
    const row = await platform.connections.require(actor.companyId, view.id);
    const local = await createMinimalSalesInvoice(actor.companyId);
    const foreign = await createMinimalSalesInvoice(other);
    const create = (invoiceId: string) =>
      platform.gatewayLinks.create(row, invoiceId, actor.id, newId());
    await expect(create(foreign)).rejects.toMatchObject({ code: "INVALID_FIELDS" });
    await Promise.all([create(local), create(local)]);
    expect(posts).toBe(1);
    expect(await platform.gatewayLinks.current(row, local)).toMatchObject({
      url,
      status: "OPEN",
      amount: "100.00",
    });
    const eventId = randomUUID();
    const receive = () =>
      platform.inbound.receive("moyasar", row.id, row.webhookToken, {
        headers: {},
        query: {},
        rawBody: Buffer.from(
          JSON.stringify({
            id: eventId,
            type: "payment_paid",
            live: false,
            secret_token: secrets.webhookSecret,
            data: { id: pid, amount: 1 },
          }),
        ),
      });
    expect(await receive()).toBe("ACCEPTED");
    expect(await receive()).toBe("DUPLICATE");
    const event = await prisma.integrationWebhookEvent.findFirstOrThrow({
      where: { companyId: actor.companyId, connectionId: row.id, externalEventId: eventId },
    });
    expect(await platform.inbound.reconcile(row.companyId, row.id, newId())).toBe("SUCCEEDED");
    expect(await platform.gatewayLinks.current(row, local)).toMatchObject({ status: "PAID" });
    await platform.inbound.processEvent(row.companyId, event.id, newId());
    expect(await platform.gatewayLinks.current(row, local)).toMatchObject({
      status: "PAID",
      url: null,
    });
    expect(await prisma.payment.count({ where: { companyId: actor.companyId } })).toBe(0);
    expect(
      await prisma.paymentLink.count({ where: { companyId: actor.companyId, paidPaymentId: pid } }),
    ).toBe(1);
  });
  async function createMinimalSalesInvoice(
    forCompanyId: string,
    egsUnitId?: string,
  ): Promise<string> {
    const unique = newId();
    const year = await prisma.fiscalYear.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        name: `FY-Test-${unique}`,
        startDate: new Date("2026-01-01"),
        endDate: new Date("2026-12-31"),
      },
    });
    const period = await prisma.fiscalPeriod.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        fiscalYearId: year.id,
        periodNumber: 1,
        startDate: new Date("2026-01-01"),
        endDate: new Date("2026-12-31"),
      },
    });
    const debitAccount = await prisma.account.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        ref: `ACC-D-${unique}`,
        code: `1-${unique}`,
        name: "Test Receivable",
        type: "ASSET",
        normalBalance: "DEBIT",
      },
    });
    const creditAccount = await prisma.account.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        ref: `ACC-C-${unique}`,
        code: `4-${unique}`,
        name: "Test Revenue",
        type: "REVENUE",
        normalBalance: "CREDIT",
      },
    });
    const journalEntry = await prisma.journalEntry.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        fiscalPeriodId: period.id,
        number: `JE-TEST-${unique}`,
        entryDate: new Date("2026-06-01"),
        postingDate: new Date("2026-06-01"),
        currency: "SAR",
        sourceModule: "sales",
        sourceDocumentType: "SALES_INVOICE",
        sourceDocumentId: newId(),
        actorId: newId(),
        correlationId: newId(),
        idempotencyKey: newId(),
        lines: {
          create: [
            {
              id: newId(),
              lineNumber: 1,
              accountId: debitAccount.id,
              debit: "100.0000",
              baseDebit: "100.0000",
            },
            {
              id: newId(),
              lineNumber: 2,
              accountId: creditAccount.id,
              credit: "100.0000",
              baseCredit: "100.0000",
            },
          ],
        },
      },
    });
    const customer = await prisma.party.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        ref: `PRT-${unique}`,
        name: "Test Customer",
        kind: "COMPANY",
      },
    });
    const invoice = await prisma.salesInvoice.create({
      data: {
        id: newId(),
        companyId: forCompanyId,
        documentType: "INVOICE",
        ...(egsUnitId ? { egsUnitId } : {}),
        number: `TEST-${unique}`,
        customerId: customer.id,
        invoiceDate: new Date("2026-06-01"),
        currency: "SAR",
        totalNet: "100.0000",
        totalTax: "0.0000",
        totalGross: "100.0000",
        journalEntryId: journalEntry.id,
        actorId: newId(),
        correlationId: newId(),
      },
    });
    return invoice.id;
  }
});
