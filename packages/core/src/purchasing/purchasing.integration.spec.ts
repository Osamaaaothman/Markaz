import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { PrismaAuditLogger } from "../audit/audit-logger.js";
import { PrismaAccountingEngine } from "../accounting/accounting-engine.service.js";
import { PrismaNumberingService } from "../accounting/numbering.service.js";
import { TrialBalanceService } from "../accounting/trial-balance.service.js";
import { ApprovalPolicyService } from "../approvals/approval-policy.service.js";
import { ApprovalService } from "../approvals/approval.service.js";
import { AccountMappingService } from "../inventory/account-mapping.service.js";
import { GoodsReceiptService } from "../inventory/goods-receipt.service.js";
import { ItemService } from "../inventory/item.service.js";
import { StockLevelService } from "../inventory/stock-level.service.js";
import { WarehouseService } from "../inventory/warehouse.service.js";
import { PurchaseOrderError, PurchaseOrderService } from "./purchase-order.service.js";
import { PurchaseReceiptError, PurchaseReceiptService } from "./purchase-receipt.service.js";
import { PurchaseRequestError, PurchaseRequestService } from "./purchase-request.service.js";
import { PurchasingQueueService } from "./purchasing-queue.service.js";
import { DocumentTrailService } from "../documents/document-trail.service.js";

// Real PostgreSQL (docs/10-TESTING-RULES.md §1); skipped without DATABASE_URL.
const describeIfDb = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDb("Purchasing (M5, requests and orders) — real database", () => {
  const prisma = new PrismaClient();
  const audit = new PrismaAuditLogger(prisma);
  const numbering = new PrismaNumberingService();
  const engine = new PrismaAccountingEngine(prisma, numbering);
  const trialBalance = new TrialBalanceService(prisma);
  const mappings = new AccountMappingService(prisma, audit);
  const warehouses = new WarehouseService(prisma, audit);
  const items = new ItemService(prisma, audit);
  const goodsReceipts = new GoodsReceiptService(prisma, engine, mappings, audit);
  const approvals = new ApprovalService();
  const policies = new ApprovalPolicyService(prisma, audit);
  const requests = new PurchaseRequestService(prisma, audit);
  const orders = new PurchaseOrderService(prisma, approvals, audit);
  const receiving = new PurchaseReceiptService(prisma, goodsReceipts, audit);
  const stockLevels = new StockLevelService(prisma);

  const companyId = newId();
  const actor = { id: "buyer", companyId };
  const cid = (): string => newId();

  const year = new Date().getUTCFullYear();
  const today = new Date();

  let inventoryAccountId: string;
  let grniAccountId: string;
  let warehouseId: string;
  let itemA: string;
  let itemB: string;
  let supplierId: string;
  let taxCodeId: string;

  async function balanceOf(accountId: string): Promise<number> {
    const row = (await trialBalance.compute(companyId)).lines.find((l) => l.accountId === accountId);
    return row ? Number(row.debitTotal) - Number(row.creditTotal) : 0;
  }

  beforeAll(async () => {
    await prisma.company.create({ data: { id: companyId, name: `Purchasing Test ${companyId}`, defaultCurrency: "SAR" } });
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

    const make = async (code: string, name: string, type: string, normalBalance: string): Promise<string> =>
      (
        await prisma.account.create({
          data: { id: newId(), ref: `TEST-${code}-${companyId.slice(0, 6)}`, companyId, code, name, type, normalBalance },
        })
      ).id;
    inventoryAccountId = await make("1040", "Inventory", "ASSET", "DEBIT");
    grniAccountId = await make("2010", "GRNI", "LIABILITY", "CREDIT");
    await mappings.set("INVENTORY", inventoryAccountId, actor, cid());
    await mappings.set("GRNI", grniAccountId, actor, cid());

    warehouseId = (await warehouses.create({ code: "WH1", name: "Main" }, actor, cid())).id;
    itemA = (await items.create({ code: "CEM", name: "Cement", unit: "BAG" }, actor, cid())).id;
    itemB = (await items.create({ code: "SND", name: "Sand", unit: "M3" }, actor, cid())).id;
    supplierId = (
      await prisma.party.create({ data: { id: newId(), ref: `TEST-PRT-${companyId.slice(0, 6)}`, companyId, name: "Supplier Co", kind: "COMPANY" } })
    ).id;
    taxCodeId = (
      await prisma.taxCode.create({
        data: { id: newId(), companyId, code: "VAT15", name: "VAT 15%", rate: "15.0000", treatment: "STANDARD" },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });



  it("numbers requests gaplessly and turns a request into an order", async () => {
    const request = await requests.create({ warehouseId, lines: [{ itemId: itemA, quantity: "100" }] }, actor, cid());
    expect(request.number).toMatch(/^PRQ-.*-000001$/);
    expect(request.status).toBe("PENDING");

    const second = await requests.create({ warehouseId, lines: [{ itemId: itemB, quantity: "5" }] }, actor, cid());
    expect(second.number).toMatch(/-000002$/);

    // An order is made only from a request accepted at review.
    await expect(
      orders.create({ supplierId, warehouseId, orderDate: today, purchaseRequestId: request.id, lines: [{ itemId: itemA, quantity: "100", unitPrice: "12.5", taxCodeId }] }, actor, cid()),
    ).rejects.toMatchObject({ code: "REQUEST_NOT_ACCEPTED" });
    expect((await requests.accept(request.id, actor, cid())).status).toBe("ACCEPTED");

    const purchaseRequestLineId = (await requests.get(companyId, request.id)).lines[0]!.id;
    const order = await orders.create(
      { supplierId, warehouseId, orderDate: today, purchaseRequestId: request.id, lines: [{ itemId: itemA, quantity: "100", unitPrice: "12.5", taxCodeId, purchaseRequestLineId }] },
      actor,
      cid(),
    );
    expect(order.number).toMatch(/^PO-.*-000001$/);
    expect(order.status).toBe("APPROVED"); // no policy yet

    expect((await requests.get(companyId, request.id)).status).toBe("PROCESSED");
    await expect(
      orders.create({ supplierId, warehouseId, orderDate: today, purchaseRequestId: request.id, lines: [{ itemId: itemA, quantity: "1", unitPrice: "1", taxCodeId }] }, actor, cid()),
    ).rejects.toMatchObject({ code: "REQUEST_NOT_ACCEPTED" });

    await requests.reject(second.id, "Not needed", actor, cid());
    await expect(requests.reject(second.id, "again", actor, cid())).rejects.toBeInstanceOf(PurchaseRequestError);
  });

  it("reviews a request: accept records who and when, a decided request cannot be accepted again, and an accepted one can still be rejected", async () => {
    const request = await requests.create({ warehouseId, lines: [{ itemId: itemA, quantity: "3" }] }, actor, cid());
    const reviewer = { id: "reviewer", companyId };
    const accepted = await requests.accept(request.id, reviewer, cid());
    expect(accepted.status).toBe("ACCEPTED");
    expect(accepted.acceptedAt).not.toBeNull();
    expect((await prisma.purchaseRequest.findUniqueOrThrow({ where: { id: request.id } })).acceptedBy).toBe("reviewer");

    await expect(requests.accept(request.id, reviewer, cid())).rejects.toMatchObject({ code: "NOT_PENDING" });
    expect((await requests.reject(request.id, "Changed our mind", reviewer, cid())).status).toBe("REJECTED");
    await expect(requests.accept(request.id, reviewer, cid())).rejects.toMatchObject({ code: "NOT_PENDING" });
    await expect(requests.accept(newId(), reviewer, cid())).rejects.toMatchObject({ code: "REQUEST_NOT_FOUND" });
    await expect(requests.accept(request.id, { id: "x", companyId: newId() }, cid())).rejects.toMatchObject({ code: "REQUEST_NOT_FOUND" });
  });

  it("lets only one of two reviewers accept the same request at once", async () => {
    const request = await requests.create({ warehouseId, lines: [{ itemId: itemA, quantity: "2" }] }, actor, cid());
    const results = await Promise.allSettled([requests.accept(request.id, actor, cid()), requests.accept(request.id, actor, cid())]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.auditLog.count({ where: { entityId: request.id, action: "purchase_request.accepted" } })).toBe(1);
  });

  it("counts what waits on people, and only the parts the caller asks for", async () => {
    const queue = new PurchasingQueueService(prisma);
    const everything = await queue.counts(companyId, { review: true, orders: true, approvals: true });
    const pending = await prisma.purchaseRequest.count({ where: { companyId, status: "PENDING" } });
    const accepted = await prisma.purchaseRequest.count({ where: { companyId, status: "ACCEPTED" } });
    expect(everything.requestsToReview).toBe(pending);
    expect(everything.requestsAccepted).toBe(accepted);
    expect(typeof everything.ordersAwaitingApproval).toBe("number");
    expect(await queue.counts(companyId, { review: false, orders: false, approvals: false })).toEqual({});
    expect(Object.keys(await queue.counts(companyId, { review: true, orders: false, approvals: false }))).toEqual(["requestsToReview"]);
    expect(await queue.counts(newId(), { review: true, orders: true, approvals: true })).toEqual({ requestsToReview: 0, requestsAccepted: 0, ordersAwaitingApproval: 0 });
  });

  it("refuses a request or an order without a usable warehouse", async () => {
    const otherCompany = newId();
    await prisma.company.create({ data: { id: otherCompany, name: `Other ${otherCompany}`, defaultCurrency: "SAR" } });
    const foreignWarehouse = (await warehouses.create({ code: "WX", name: "Foreign" }, { id: "x", companyId: otherCompany }, cid())).id;

    await expect(requests.create({ warehouseId: newId(), lines: [{ itemId: itemA, quantity: "1" }] }, actor, cid())).rejects.toMatchObject({ code: "WAREHOUSE_NOT_FOUND" });
    await expect(requests.create({ warehouseId: foreignWarehouse, lines: [{ itemId: itemA, quantity: "1" }] }, actor, cid())).rejects.toMatchObject({ code: "WAREHOUSE_NOT_FOUND" });
    await expect(
      orders.create({ supplierId, warehouseId: foreignWarehouse, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "1", taxCodeId }] }, actor, cid()),
    ).rejects.toMatchObject({ code: "WAREHOUSE_NOT_FOUND" });

    const request = await requests.create({ warehouseId, lines: [{ itemId: itemA, quantity: "1" }] }, actor, cid());
    expect(request.warehouseId).toBe(warehouseId);
    expect(request.warehouseName).toBe("Main");
    const order = await orders.create({ supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "1", taxCodeId }] }, actor, cid());
    expect((await orders.get(companyId, order.id)).warehouseName).toBe("Main");
  });

  it("receives in parts at the order price, never beyond the quantity ordered, and ties out to the ledger", async () => {
    const order = await orders.create(
      { supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemB, quantity: "10", unitPrice: "40", taxCodeId }, { itemId: itemA, quantity: "4", unitPrice: "25", taxCodeId }] },
      actor,
      cid(),
    );
    const detail = await orders.get(companyId, order.id);
    const sand = detail.lines.find((l) => l.itemId === itemB)!;
    const cement = detail.lines.find((l) => l.itemId === itemA)!;

    const inventoryBefore = await balanceOf(inventoryAccountId);
    const grniBefore = await balanceOf(grniAccountId);

    const first = await receiving.receive(
      order.id,
      { warehouseId, documentDate: today, lines: [{ purchaseOrderLineId: sand.id, quantity: "6" }] },
      actor,
      cid(),
      newId(),
    );
    expect(first.orderStatus).toBe("PARTIALLY_RECEIVED");
    expect(await balanceOf(inventoryAccountId)).toBeCloseTo(inventoryBefore + 240, 4);
    expect(await balanceOf(grniAccountId)).toBeCloseTo(grniBefore - 240, 4);

    await expect(
      receiving.receive(order.id, { warehouseId, documentDate: today, lines: [{ purchaseOrderLineId: sand.id, quantity: "5" }] }, actor, cid(), newId()),
    ).rejects.toMatchObject({ code: "OVER_RECEIPT" });
    // The rejected attempt left nothing behind.
    expect((await orders.get(companyId, order.id)).lines.find((l) => l.itemId === itemB)?.receivedQuantity).toBe("6.0000");

    const last = await receiving.receive(
      order.id,
      {
        warehouseId,
        documentDate: today,
        lines: [
          { purchaseOrderLineId: sand.id, quantity: "4" },
          { purchaseOrderLineId: cement.id, quantity: "4" },
        ],
      },
      actor,
      cid(),
      newId(),
    );
    expect(last.orderStatus).toBe("RECEIVED");

    // Stock sub-ledger equals the Inventory control account (docs/05 §7).
    const stockValue = (await stockLevels.list(companyId, {})).reduce((sum, r) => sum + Number(r.value), 0);
    expect(await balanceOf(inventoryAccountId)).toBeCloseTo(stockValue, 4);

    await expect(
      receiving.receive(order.id, { warehouseId, documentDate: today, lines: [{ purchaseOrderLineId: cement.id, quantity: "1" }] }, actor, cid(), newId()),
    ).rejects.toMatchObject({ code: "ORDER_NOT_RECEIVABLE" });
    await expect(orders.cancel(order.id, actor, cid())).rejects.toMatchObject({ code: "NOT_CANCELLABLE" });
  });

  it("holds an order above the approval threshold until it is approved, and blocks receiving meanwhile", async () => {
    await policies.set("purchase_order", "1000", actor, cid());

    const small = await orders.create({ supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "1000", taxCodeId }] }, actor, cid());
    expect(small.status).toBe("APPROVED"); // exactly at the threshold is not above it

    const big = await orders.create({ supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "1000.0001", taxCodeId }] }, actor, cid());
    expect(big.status).toBe("PENDING_APPROVAL");

    const line = (await orders.get(companyId, big.id)).lines[0]!;
    await expect(
      receiving.receive(big.id, { warehouseId, documentDate: today, lines: [{ purchaseOrderLineId: line.id, quantity: "1" }] }, actor, cid(), newId()),
    ).rejects.toBeInstanceOf(PurchaseReceiptError);

    expect((await orders.decide(big.id, "APPROVED", actor, cid())).status).toBe("APPROVED");
    await expect(orders.decide(big.id, "REJECTED", actor, cid())).rejects.toMatchObject({ code: "NOT_PENDING_APPROVAL" });

    const received = await receiving.receive(
      big.id,
      { warehouseId, documentDate: today, lines: [{ purchaseOrderLineId: line.id, quantity: "1" }] },
      actor,
      cid(),
      newId(),
    );
    expect(received.orderStatus).toBe("RECEIVED");

    await policies.set("purchase_order", null, actor, cid());
  });

  it("cancels an order nothing was received against, and rejects one that is pending approval", async () => {
    await policies.set("purchase_order", "10", actor, cid());
    const pending = await orders.create({ supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "50", taxCodeId }] }, actor, cid());
    expect(pending.status).toBe("PENDING_APPROVAL");
    expect((await orders.cancel(pending.id, actor, cid())).status).toBe("CANCELLED");
    await expect(orders.decide(pending.id, "APPROVED", actor, cid())).rejects.toBeInstanceOf(PurchaseOrderError);
    await policies.set("purchase_order", null, actor, cid());
  });

  it("does not let one company see or receive against another company's order", async () => {
    const order = await orders.create({ supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "5", taxCodeId }] }, actor, cid());
    const stranger = { id: "stranger", companyId: newId() };
    await expect(orders.get(stranger.companyId, order.id)).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await expect(
      receiving.receive(order.id, { warehouseId, documentDate: today, lines: [{ purchaseOrderLineId: newId(), quantity: "1" }] }, stranger, cid(), newId()),
    ).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
  });

  it("retries purchase order creation with one submission key only once", async () => {
    const key = newId();
    const input = { supplierId, warehouseId, orderDate: today, lines: [{ itemId: itemA, quantity: "1", unitPrice: "10", taxCodeId }] };
    const results = await Promise.all([1, 2].map(() => orders.create(input, actor, cid(), key)));
    expect(results[0]!.id).toBe(results[1]!.id);
    expect(await prisma.purchaseOrder.count({ where: { companyId, submissionKey: key } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: results[0]!.id, action: "purchase_order.created" } })).toBe(1);
  });

  it("replays a concurrently submitted purchase request without duplicate audit events", async () => {
    const key = newId();
    const input = { warehouseId, lines: [{ itemId: itemA, quantity: "3" }] };
    const copies = await Promise.all([1, 2].map(() => requests.create(input, actor, cid(), key)));
    expect(copies[0]!.id).toBe(copies[1]!.id);
    expect(await prisma.auditLog.count({ where: { entityId: copies[0]!.id, action: "purchase_request.created" } })).toBe(1);
  });

  it("tracks a purchase receipt back to its order and accounting entry without exposing forbidden nodes", async () => {
    const receipt = await prisma.goodsReceipt.findFirstOrThrow({ where: { companyId, purchaseOrderId: { not: null } } });
    const service = new DocumentTrailService(prisma, { can: () => Promise.resolve(true) });
    const graph = await service.trail("goods_receipt", receipt.id, actor);
    expect(graph.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([receipt.id, receipt.purchaseOrderId, receipt.journalEntryId]));
    const restricted = new DocumentTrailService(prisma, { can: (_user, _action, resource) => Promise.resolve(resource === "goods_receipt") });
    const limited = await restricted.trail("goods_receipt", receipt.id, actor);
    expect(limited.nodes.map((node) => node.id)).toEqual([receipt.id]);
    expect(limited.edges).toHaveLength(0);
  });
});
