import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { allocateDocumentNumber } from "../reference.js";
import { NumberFormatError, NumberFormatService, numberPrefix } from "./numbering-formats.js";

describe("numberPrefix", () => {
  it("builds prefix, branch and year in order", () => {
    expect(numberPrefix({ prefix: "INV", branchCode: "RYD", yearStyle: "YYYY" }, "FY2027")).toBe("INV-RYD-2027-");
    expect(numberPrefix({ prefix: "INV", branchCode: null, yearStyle: "YY" }, "FY2027")).toBe("INV-27-");
    expect(numberPrefix({ prefix: "INV", branchCode: null, yearStyle: "FISCAL" }, "FY2027")).toBe("INV-FY2027-");
  });
});

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Document number formats — real database", () => {
  const prisma = new PrismaClient();
  const service = new NumberFormatService(prisma, new PrismaAuditLogger(prisma));
  const companyId = newId();
  const otherCompanyId = newId();
  const actor = { id: "tester", companyId };
  const format = { prefix: "INV", branchCode: "RYD", yearStyle: "YYYY" as const, padding: 5 };
  const next = (company = companyId, year = "FY2027"): Promise<string> => prisma.$transaction((tx) => allocateDocumentNumber(tx, company, "sales_invoice_no", "INV", year));

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("applies a change to the next number only and keeps the sequence unbroken", async () => {
    expect(await next()).toBe("INV-FY2027-000001");
    await service.set("sales_invoice_no", format, actor, newId());
    expect(await next()).toBe("INV-RYD-2027-00002");
    expect(await next(companyId, "FY2028")).toBe("INV-RYD-2028-00001");
  });

  it("does not burn a number when the document fails", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await allocateDocumentNumber(tx, companyId, "sales_invoice_no", "INV", "FY2027");
        throw new Error("document failed");
      }),
    ).rejects.toThrow("document failed");
    expect(await next()).toBe("INV-RYD-2027-00003");
  });

  it("stays gapless and unique under concurrency", async () => {
    const numbers = await Promise.all(Array.from({ length: 8 }, () => next()));
    expect(numbers.sort()).toEqual(Array.from({ length: 8 }, (_, i) => `INV-RYD-2027-${String(i + 4).padStart(5, "0")}`));
  });

  it("is per company and previews the next number", async () => {
    expect(await next(otherCompanyId)).toBe("INV-FY2027-000001");
    const entry = (await service.list(companyId, "FY2027")).find((f) => f.documentType === "sales_invoice_no");
    expect(entry).toMatchObject({ customised: true, preview: "INV-RYD-2027-00012" });
  });

  it("previews the same POS shift number that opening a register allocates, including a custom format", async () => {
    const shift = () => prisma.$transaction((tx) => allocateDocumentNumber(tx, companyId, "pos_session_no", "PS", "FY2027"));
    const preview = async () => (await service.list(companyId, "FY2027")).find((entry) => entry.documentType === "pos_session_no");
    expect(await preview()).toMatchObject({ customised: false, preview: "PS-FY2027-000001" });
    expect(await shift()).toBe("PS-FY2027-000001");
    await service.set("pos_session_no", { ...format, prefix: "TILL" }, actor, newId());
    expect(await preview()).toMatchObject({ customised: true, preview: "TILL-RYD-2027-00002" });
    expect(await shift()).toBe("TILL-RYD-2027-00002");
  });

  it("refuses a prefix another document in the same table uses, and bad input", async () => {
    await expect(service.set("sales_credit_note_no", format, actor, newId())).rejects.toMatchObject({ code: "PREFIX_IN_USE" });
    await expect(service.set("sales_credit_note_no", { ...format, prefix: "INV", branchCode: null }, actor, newId())).rejects.toMatchObject({ code: "PREFIX_IN_USE" });
    await expect(service.set("sales_invoice_no", { ...format, prefix: "IN-V" }, actor, newId())).rejects.toBeInstanceOf(NumberFormatError);
    await expect(service.set("nope", format, actor, newId())).rejects.toMatchObject({ code: "UNKNOWN_DOCUMENT_TYPE" });
    await expect(service.set("constructor", format, actor, newId())).rejects.toMatchObject({ code: "UNKNOWN_DOCUMENT_TYPE" });
  });
});
