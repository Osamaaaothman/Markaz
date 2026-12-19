import { Workflow, type WorkflowCard } from "./workflow.js";

const sale = ["parties_createCustomer", "sales_createQuotation", "sales_convertQuotation", "sales_createDeliveryNote", "sales_createInvoice", "sales_createCreditNote"];
const available = new Set(sale);
const card = (n: number, args: Record<string, unknown>, status = "EXECUTED"): WorkflowCard => ({
  itemKey: "c" + n, tool: sale[n - 1]!, status, args, result: { data: { id: "id" + n, number: "nr" + n } }, preview: {},
});
const earlier = [card(1, {}), card(2, { customerId: "$ref:c1.id" }), card(3, { quotation: "nr2" })];
const request = "سجل تسليم ٥٠ قطعة ومردود عشر قطع";

describe("Durable steps", () => {
  it("places downstream warnings before approval, and counts documents rather than failed attempts", () => {
    const workflow = new Workflow([], earlier);
    workflow.infer(request, available);
    expect(workflow.views().at(-1)?.steps.map((s) => s.tool)).toEqual(sale.slice(3));
    const delivery = { ...card(4, { order: "id3" }, "PROPOSED"), preview: { invoiceWarningKeys: ["address", "date"] } };
    workflow.attach(delivery);
    const plan = workflow.views()[0]!;
    expect(plan.steps.map((s) => s.tool)).toEqual(sale);
    expect(plan.steps[3]!.warningKeys).toEqual([]);
    expect(plan.steps[4]!.warningKeys).toEqual(["address", "date"]);
    expect(plan.steps.filter((s) => s.status === "EXECUTED")).toHaveLength(3);
    const executed = { ...delivery, status: "EXECUTED", result: { data: { id: "id4", warehouseCode: "JED", orderId: "id3" } } };
    const restored = new Workflow(workflow.plans, [...earlier, executed]);
    restored.infer(request, available);
    expect(restored.views().length).toBe(1);
    expect(restored.views()[0]?.id).toBe(plan.id);
    expect(restored.prepare(sale[4]!, {}, [])).toEqual({ warehouseCode: "JED", goodsDeliveryNoteId: "id4" });
    expect(() => restored.prepare(sale[4]!, { warehouseCode: "MAIN" }, [])).toThrow("CHANGE_STALE");
    const failed = { ...card(5, { goodsDeliveryNoteId: "id4", warehouseCode: "JED" }, "FAILED"), errorCode: "MISSING_DATE" };
    restored.attach(failed);
    expect(restored.views()[0]?.steps[4]?.fallbackPath).toContain("deliveryNote=id4");
    expect(() => restored.prepare(sale[4]!, { notes: "2026-10-02" }, [])).toThrow("DUPLICATE_STEP");
    const next = { ...failed, status: "PROPOSED", itemKey: "c7", errorCode: null };
    restored.replace("c5", next);
    const after = new Workflow(restored.plans, [...earlier, executed, failed, next]);
    expect(after.views()[0]?.steps[4]).toMatchObject({ id: plan.steps[4]!.id, key: "c7", attemptKeys: ["c5", "c7"] });
    expect(after.views()[0]?.steps.filter((s) => s.status === "EXECUTED")).toHaveLength(4);
    expect(() => after.replace("c5", next)).toThrow("CHANGE_STALE");
    expect(() => after.prepare(sale[5]!, {}, [])).toThrow("DEPENDENCY_PENDING");
    next.status = "REJECTED";
    expect(after.views()[0]?.steps.at(-1)?.status).toBe("SKIPPED");
  });

  it("never reuses an old invoice to fill a future step after reopening", () => {
    const old = card(5, { customerId: "other" });
    const workflow = new Workflow([], [old]);
    workflow.infer(request, available);
    const opened = new Workflow(workflow.plans, [old]);
    expect(opened.views()[0]?.steps[1]).toMatchObject({ status: "BLOCKED", attemptKeys: [] });
    expect(() => opened.prepare(sale[5]!, { invoice: "id5" }, [])).toThrow("DEPENDENCY_PENDING");
  });

  it("keeps independent jobs separate, respects data boundaries and handles manual completion", () => {
    const workflow = new Workflow([], []);
    workflow.infer("أضف عميلا", available);
    workflow.infer(request, new Set([sale[3]!]));
    expect(workflow.views()).toEqual([]);
    workflow.infer("Deliver without a return", available);
    expect(workflow.views()).toEqual([]);
    workflow.declare(request, sale.slice(3));
    workflow.attach(card(4, {}));
    workflow.plans[0]!.steps[1]!.verifiedInvoice = { id: "manual", number: "INV-001" };
    expect(workflow.prepare(sale[5]!, {}, [])).toEqual({ invoice: "manual" });
    expect(workflow.views()[0]?.steps[1]?.status).toBe("EXECUTED");
    expect(() => workflow.prepare(sale[5]!, { invoice: "wrong" }, [])).toThrow("CHANGE_STALE");
    expect(() => new Workflow({ damaged: true }, [])).toThrow();
  });
});
