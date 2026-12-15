import type { PrismaClient } from "@erp/db";
import type { EmailTransport } from "../notifications/email-transport.js";
import { SalesInvoiceEmailService } from "./sales-invoice-email.service.js";

const service = (
  record: {
    reportedAt?: Date;
    status: string;
    signedXml: string | null;
    clearedXml: string | null;
  } | null,
) =>
  new SalesInvoiceEmailService(
    { zatcaInvoiceRecord: { findFirst: () => Promise.resolve(record) } } as unknown as PrismaClient,
    {} as EmailTransport,
  );
const attach = async (record: Parameters<typeof service>[0]): Promise<string | null> =>
  (await service(record).xmlAttachment("c", "i", "INV-1"))?.content.toString() ?? null;

describe("which XML goes with an emailed invoice", () => {
  it("sends only the PDF when the company does not issue e-invoices", async () => {
    await expect(attach(null)).resolves.toBeNull();
  });

  it("prefers the cleared copy, and gives the signed one only once reported", async () => {
    await expect(
      attach({ status: "CLEARED", signedXml: "<signed/>", clearedXml: "<cleared/>" }),
    ).resolves.toBe("<cleared/>");
    await expect(
      attach({ status: "REPORTED", signedXml: "<signed/>", clearedXml: null }),
    ).resolves.toBe("<signed/>");
  });

  it("requires evidence of reporting before using a signed copy after warnings", async () => {
    const record = { status: "ACCEPTED_WITH_WARNINGS", signedXml: "<signed/>", clearedXml: null };
    await expect(attach(record)).rejects.toMatchObject({ code: "INVOICE_NOT_ACCEPTED" });
    await expect(attach({ ...record, reportedAt: new Date() })).resolves.toBe("<signed/>");
  });

  it.each(["PENDING", "SUBMITTING", "REJECTED", "FAILED_RETRYABLE"])(
    "refuses to send while the invoice is %s",
    async (status) => {
      await expect(
        attach({ status, signedXml: null, clearedXml: "<stale/>" }),
      ).rejects.toMatchObject({ code: "INVOICE_NOT_ACCEPTED" });
      await expect(
        attach({ status, signedXml: "<signed/>", clearedXml: null }),
      ).rejects.toMatchObject({ code: "INVOICE_NOT_ACCEPTED" });
    },
  );
});
