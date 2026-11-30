import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { ApprovalPolicyService } from "../approvals/approval-policy.service.js";
import { ApprovalService } from "../approvals/approval.service.js";
import { DocumentTrailService } from "../documents/document-trail.service.js";
import { replenishmentRows } from "../inventory/replenishment.service.js";
import { ItemService } from "../inventory/item.service.js";
import { WarehouseService } from "../inventory/warehouse.service.js";
import { PurchaseOrderService } from "./purchase-order.service.js";
import { PurchaseRequestService } from "./purchase-request.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Purchase requests: partial approval and remaining quantities — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const warehouses = new WarehouseService(prisma, audit);
  const items = new ItemService(prisma, audit);
  const policies = new ApprovalPolicyService(prisma, audit);
  const requests = new PurchaseRequestService(prisma, audit);
  const orders = new PurchaseOrderService(prisma, new ApprovalService(), audit);

  const companyId = newId();
  const actor = { id: "buyer", companyId };
  const cid = (): string => newId();
  const year = new Date().getUTCFullYear();
  const today = new Date();

  let warehouseId: string;
  let cement: string;
  let pipe: string;
  let supplierId: string;
  let taxCodeId: string;

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `Consumption Test ${companyId}`, defaultCurrency: "SAR" } });
    const fiscalYear = await prisma.fiscalYear.create({
      data: { id: newId(), companyId, name: `FY${year}-${companyId.slice(-6)}`, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) },
    });
    await prisma.fiscalPeriod.create({
      data: { id: newId(), companyId, fiscalYearId: fiscalYear.id, periodNumber: 1, startDate: new Date(Date.UTC(year, 0, 1)), endDate: new Date(Date.UTC(year, 11, 31)) },
    });
    warehouseId = (await warehouses.create({ code: "WH1", name: "Main" }, actor, cid())).id;
    cement = (await items.create({ code: "CEM", name: "Cement", unit: "BAG", reorderPoint: "500" }, actor, cid())).id;
    pipe = (await items.create({ code: "PIP", name: "Pipe", unit: "PC" }, actor, cid())).id;
    supplierId = (await prisma.party.create({ data: { id: newId(), ref: `TEST-CNS-${companyId.slice(-6)}`, companyId, name: "Supplier Co", kind: "COMPANY" } })).id;
    taxCodeId = (await prisma.taxCode.create({ data: { id: newId(), companyId, code: "VAT15", name: "VAT 15%", rate: "15.0000", treatment: "STANDARD" } })).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // A pending request for 100 cement and 50 pipes.
  async function newRequest(): Promise<{ id: string; cementLine: string; pipeLine: string }> {
    const request = await requests.create({ warehouseId, lines: [{ itemId: cement, quantity: "100" }, { itemId: pipe, quantity: "50" }] }, actor, cid());
    const [first, second] = (await requests.get(companyId, request.id)).lines;
    return { id: request.id, cementLine: first!.id, pipeLine: second!.id };
  }

  // The same request with 80 cement approved and the pipes refused.
  async function acceptedRequest(): Promise<{ id: string; cementLine: string; pipeLine: string }> {
    const request = await newRequest();
    await requests.accept(request.id, actor, cid(), [
      { lineId: request.cementLine, approvedQuantity: "80" },
      { lineId: request.pipeLine, approvedQuantity: "0" },
    ]);
    return request;
  }

  const buy = (requestId: string, lineId: string, quantity: string, itemId = cement) =>
    orders.create(
      { supplierId, warehouseId, orderDate: today, purchaseRequestId: requestId, lines: [{ itemId, quantity, unitPrice: "10", taxCodeId, purchaseRequestLineId: lineId }] },
      actor,
      cid(),
    );

  const lineState = async (requestId: string) => {
    const detail = await requests.get(companyId, requestId);
    return { status: detail.status, lines: detail.lines.map((l) => [l.approvedQuantity, l.orderedQuantity, l.remainingQuantity]), orders: detail.orders.map((o) => o.id) };
  };

  it("approves every line in full when no quantities are given", async () => {
    const request = await newRequest();
    await requests.accept(request.id, actor, cid());
    expect((await lineState(request.id)).lines).toEqual([
      ["100.0000", "0.0000", "100.0000"],
      ["50.0000", "0.0000", "50.0000"],
    ]);
  });

  it("refuses an incomplete, excessive, foreign or empty approval and leaves the request waiting", async () => {
    const request = await newRequest();
    const full = { lineId: request.pipeLine, approvedQuantity: "50" };
    const invalid = [
      [{ lineId: request.cementLine, approvedQuantity: "80" }],
      [{ lineId: request.cementLine, approvedQuantity: "100.0001" }, full],
      [{ lineId: request.cementLine, approvedQuantity: "1" }, { lineId: request.cementLine, approvedQuantity: "1" }],
      [{ lineId: newId(), approvedQuantity: "1" }, full],
    ];
    for (const approvals of invalid) {
      await expect(requests.accept(request.id, actor, cid(), approvals)).rejects.toMatchObject({ code: "INVALID_APPROVAL" });
    }
    await expect(
      requests.accept(request.id, actor, cid(), [{ lineId: request.cementLine, approvedQuantity: "0" }, { lineId: request.pipeLine, approvedQuantity: "0" }]),
    ).rejects.toMatchObject({ code: "NOTHING_APPROVED" });
    expect(await lineState(request.id)).toMatchObject({ status: "PENDING", lines: [[null, "0.0000", "0.0000"], [null, "0.0000", "0.0000"]] });
  });

  it("keeps the request open until every approved quantity is on an order", async () => {
    const request = await acceptedRequest();
    const first = await buy(request.id, request.cementLine, "50");
    const half = await requests.get(companyId, request.id);
    expect(half.status).toBe("ACCEPTED");
    expect(half.hasOrderedQuantity).toBe(true);
    expect(half.lines[0]).toMatchObject({ approvedQuantity: "80.0000", orderedQuantity: "50.0000", remainingQuantity: "30.0000" });

    const second = await buy(request.id, request.cementLine, "30");
    expect(await lineState(request.id)).toMatchObject({ status: "PROCESSED", orders: [first.id, second.id] });
    await expect(buy(request.id, request.cementLine, "1")).rejects.toMatchObject({ code: "REQUEST_NOT_ACCEPTED" });
  });

  it("never orders more than approved, a refused line, the wrong item or no request line at all", async () => {
    const request = await acceptedRequest();
    await expect(buy(request.id, request.cementLine, "80.0001")).rejects.toMatchObject({ code: "OVER_APPROVED_QUANTITY" });
    await expect(buy(request.id, request.pipeLine, "1", pipe)).rejects.toMatchObject({ code: "OVER_APPROVED_QUANTITY" });
    await expect(buy(request.id, request.cementLine, "1", pipe)).rejects.toMatchObject({ code: "REQUEST_LINE_MISMATCH" });
    await expect(buy(request.id, newId(), "1")).rejects.toMatchObject({ code: "REQUEST_LINE_MISMATCH" });
    const plain = { supplierId, warehouseId, orderDate: today, lines: [{ itemId: cement, quantity: "1", unitPrice: "10", taxCodeId }] };
    await expect(orders.create({ ...plain, purchaseRequestId: request.id }, actor, cid())).rejects.toMatchObject({ code: "REQUEST_LINE_MISMATCH" });
    await expect(
      orders.create({ ...plain, lines: [{ ...plain.lines[0]!, purchaseRequestLineId: request.cementLine }] }, actor, cid()),
    ).rejects.toMatchObject({ code: "REQUEST_LINE_MISMATCH" });
    // Two order lines on one request line count together.
    await expect(
      orders.create(
        { ...plain, purchaseRequestId: request.id, lines: [1, 2].map(() => ({ itemId: cement, quantity: "41", unitPrice: "10", taxCodeId, purchaseRequestLineId: request.cementLine })) },
        actor,
        cid(),
      ),
    ).rejects.toMatchObject({ code: "OVER_APPROVED_QUANTITY" });
    // Nothing was written by any refused order.
    expect(await lineState(request.id)).toMatchObject({ status: "ACCEPTED", orders: [] });
  });

  it("allows an extra line that is not on the request without counting it", async () => {
    const request = await acceptedRequest();
    await orders.create(
      {
        supplierId, warehouseId, orderDate: today, purchaseRequestId: request.id,
        lines: [
          { itemId: cement, quantity: "10", unitPrice: "10", taxCodeId, purchaseRequestLineId: request.cementLine },
          { itemId: pipe, quantity: "999", unitPrice: "1", taxCodeId },
        ],
      },
      actor,
      cid(),
    );
    expect((await lineState(request.id)).lines).toEqual([
      ["80.0000", "10.0000", "70.0000"],
      ["0.0000", "0.0000", "0.0000"],
    ]);
  });

  it("lets only one of two buyers take the same remaining quantity", async () => {
    const request = await acceptedRequest();
    const results = await Promise.allSettled([buy(request.id, request.cementLine, "50"), buy(request.id, request.cementLine, "50")]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await lineState(request.id)).lines[0]).toEqual(["80.0000", "50.0000", "30.0000"]);
  });

  it("gives the quantity back when an order is cancelled", async () => {
    const request = await acceptedRequest();
    const order = await buy(request.id, request.cementLine, "80");
    expect((await lineState(request.id)).status).toBe("PROCESSED");
    await orders.cancel(order.id, actor, cid());
    expect(await lineState(request.id)).toMatchObject({ status: "ACCEPTED", lines: [["80.0000", "0.0000", "80.0000"], ["0.0000", "0.0000", "0.0000"]], orders: [] });
    await expect(orders.cancel(order.id, actor, cid())).rejects.toMatchObject({ code: "NOT_CANCELLABLE" });
    expect((await lineState(request.id)).lines[0]).toEqual(["80.0000", "0.0000", "80.0000"]);
  });

  it("gives the quantity back when an order is rejected at approval", async () => {
    await policies.set("purchase_order", "10", actor, cid());
    const request = await acceptedRequest();
    const order = await buy(request.id, request.cementLine, "80");
    expect(order.status).toBe("PENDING_APPROVAL");
    await orders.decide(order.id, "REJECTED", actor, cid(), "Too expensive");
    expect(await lineState(request.id)).toMatchObject({ status: "ACCEPTED", lines: [["80.0000", "0.0000", "80.0000"], ["0.0000", "0.0000", "0.0000"]] });
    await policies.set("purchase_order", null, actor, cid());
  });

  it("closes the remainder when a partly ordered request is rejected, and keeps it closed", async () => {
    const request = await acceptedRequest();
    const order = await buy(request.id, request.cementLine, "50");
    await requests.reject(request.id, "Project stopped", actor, cid());
    expect(await lineState(request.id)).toMatchObject({ status: "REJECTED", lines: [["80.0000", "50.0000", "0.0000"], ["0.0000", "0.0000", "0.0000"]], orders: [order.id] });
    expect((await orders.get(companyId, order.id)).status).toBe("APPROVED");
    await expect(buy(request.id, request.cementLine, "1")).rejects.toMatchObject({ code: "REQUEST_NOT_ACCEPTED" });
    await orders.cancel(order.id, actor, cid());
    expect(await lineState(request.id)).toMatchObject({ status: "REJECTED", orders: [] });
  });

  it("suggests replenishment against only what is still to be ordered", async () => {
    const requested = async (): Promise<number> => Number((await replenishmentRows(prisma, companyId, warehouseId, [cement])).data[0]!.requested);
    const incoming = async (): Promise<number> => Number((await replenishmentRows(prisma, companyId, warehouseId, [cement])).data[0]!.incoming);
    const before = { requested: await requested(), incoming: await incoming() };
    const request = await newRequest();
    expect((await requested()) - before.requested).toBe(100);
    await requests.accept(request.id, actor, cid(), [{ lineId: request.cementLine, approvedQuantity: "80" }, { lineId: request.pipeLine, approvedQuantity: "0" }]);
    expect((await requested()) - before.requested).toBe(80);
    await buy(request.id, request.cementLine, "50");
    expect((await requested()) - before.requested).toBe(30);
    expect((await incoming()) - before.incoming).toBe(50);
  });

  it("links a request and all its orders in the document trail, both ways", async () => {
    const request = await acceptedRequest();
    const first = await buy(request.id, request.cementLine, "20");
    const second = await buy(request.id, request.cementLine, "20");
    const trail = new DocumentTrailService(prisma, { can: () => Promise.resolve(true) });
    const down = await trail.trail("purchase_request", request.id, actor);
    expect(down.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([request.id, first.id, second.id]));
    const up = await trail.trail("purchase_order", first.id, actor);
    expect(up.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([first.id, request.id]));
  });

  it("is backed by the database: ordered can never exceed approved, nor approved exceed requested", async () => {
    const request = await acceptedRequest();
    await expect(prisma.purchaseRequestLine.update({ where: { id: request.cementLine }, data: { orderedQuantity: "80.0001" } })).rejects.toThrow();
    await expect(prisma.purchaseRequestLine.update({ where: { id: request.cementLine }, data: { approvedQuantity: "100.0001" } })).rejects.toThrow();
    await expect(prisma.purchaseRequestLine.update({ where: { id: request.cementLine }, data: { orderedQuantity: "-1" } })).rejects.toThrow();
  });
});
