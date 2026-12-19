import { refsIn, type ChangePreview } from "@erp/ai";
import { newId } from "@erp/shared";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

// Only the outline and card associations are stored here. Actual status, warnings and
// links are always rebuilt from the authoritative change rows, even after a crash.
const stepSchema = z.object({
  id: z.string(), tool: z.string(), dependsOn: z.array(z.string()), attemptKeys: z.array(z.string()),
  checks: z.array(z.string()).optional(),
  orderId: z.string().optional(),
  verifiedInvoice: z.object({ id: z.string(), number: z.string() }).optional(),
});
const plansSchema = z.array(z.object({ id: z.string(), goal: z.string(), steps: z.array(stepSchema) }));
type Outline = z.infer<typeof plansSchema>[number];
type Step = Outline["steps"][number];
type Status = "PLANNED" | "BLOCKED" | "PROPOSED" | "EXECUTED" | "REJECTED" | "SKIPPED" | "FAILED";
type Args = Record<string, unknown>;
export interface WorkflowCard {
  itemKey: string;
  tool: string;
  args: unknown;
  status: string;
  preview: unknown;
  errorCode?: string | null;
  result?: unknown;
  link?: unknown;
  editedFields?: string[];
}
export type StepView = Step & {
  status: Status;
  key?: string;
  warningKeys: string[];
  errorCode?: string;
  link?: { label: string; path: string };
  fallbackPath?: string;
};
export type PlanView = Omit<Outline, "steps"> & { steps: StepView[] };

const DELIVERY = "sales_createDeliveryNote";
const INVOICE = "sales_createInvoice";
const CREDIT = "sales_createCreditNote";
const CUSTOMER = "parties_createCustomer";
const QUOTE = "sales_createQuotation";
const CONVERT = "sales_convertQuotation";
const ORDER = "sales_createOrder";
const source: Record<string, [string, string[]]> = {
  [QUOTE]: ["customerId", [CUSTOMER]],
  [ORDER]: ["customerId", [CUSTOMER]],
  [CONVERT]: ["quotation", [QUOTE]],
  [DELIVERY]: ["order", [CONVERT, ORDER]],
  [INVOICE]: ["goodsDeliveryNoteId", [DELIVERY]],
  [CREDIT]: ["invoice", [INVOICE]],
};

export function recoverable(code: string | null | undefined): boolean {
  return Boolean(code && !/^(?:RECOVERY_REQUIRED|TOOL_FAILED|P\d{4})$/.test(code));
}

function data(card?: WorkflowCard): Args {
  return (card?.result as { data?: Args } | undefined)?.data ?? {};
}

function fail(code: string): never {
  throw Object.assign(new Error(code), { code });
}

function outlineStep(tool: string, parent?: Step): Step {
  return { id: newId(), tool, dependsOn: parent ? [parent.id] : [], attemptKeys: [] };
}

function sameSubmission(a: Args, b: Args): boolean {
  // Formatting notes cannot fix a failed submission.
  const fields = (value: Args) => Object.fromEntries(Object.entries(value).filter(([key]) => key !== "notes"));
  return isDeepStrictEqual(fields(a), fields(b));
}

// A short spoken correction can omit unchanged fields. Only transfer values
// from a single explicitly replaced draft and never across parties or sources.
const replacementKeys: Record<string, readonly string[]> = {
  // On an unsaved party the card itself identifies the record. Its name is editable.
  [CUSTOMER]: [],
  parties_createSupplier: [],
  parties_update: ["partyId"],
  [INVOICE]: ["customerId", "goodsDeliveryNoteId"],
  [DELIVERY]: ["order"],
};

export class Workflow {
  readonly plans: Outline[];
  readonly cards = new Map<string, WorkflowCard>();

  constructor(raw: unknown, cards: WorkflowCard[]) {
    // Never replace an unreadable checkpoint with a blank plan.
    this.plans = plansSchema.parse(raw);
    for (const c of [...cards].sort((a, b) => Number(a.itemKey.slice(1)) - Number(b.itemKey.slice(1)))) {
      this.cards.set(c.itemKey, c);
      if (!this.byKey(c.itemKey) && source[c.tool]) this.attach(c, [], true);
    }
  }

  private byKey(key: string) {
    for (const plan of this.plans) {
      const step = plan.steps.find((s) => s.attemptKeys.includes(key));
      if (step) return { plan, step };
    }
    return undefined;
  }

  private current(step: Step) {
    return this.cards.get(step.attemptKeys.at(-1) ?? "");
  }

  private parent(tool: string, args: Args) {
    const binding = source[tool];
    if (!binding) return;
    const [field, allowed] = binding;
    const value = args[field];
    if (typeof value !== "string" || !value) return;
    return [...this.cards.values()].reverse().find((c) => allowed.includes(c.tool) &&
      (refsIn(value).includes(c.itemKey) || (c.status === "EXECUTED" &&
        [data(c)["id"], data(c)["number"], data(c)["ref"]].includes(value))));
  }

  private vacant(tool: string) {
    for (const plan of [...this.plans].reverse()) {
      const step = plan.steps.find((s) => s.tool === tool && !s.attemptKeys.length && !s.verifiedInvoice);
      if (step && !plan.steps.some((s) => !s.verifiedInvoice && ["REJECTED", "SKIPPED"].includes(this.current(s)?.status ?? ""))) return { plan, step };
    }
    return;
  }

  // Deterministic safety net for the observed request, even if the model omits its outline.
  // Text recognition is display-only; it never issues a document or approves a step.
  infer(text: string, available: Set<string>): void {
    if (!/(?:تسليم|توصيل|deliver)/i.test(text) || !/(?:مردود|مرتجع|ارجاع|إرجاع|استرجاع|رجع|return|credit note)/i.test(text)) return;
    if (/(?:لا (?:تعمل|تسوي|تسجل)|بدون|don't|without|do not)/i.test(text)) return;
    if (this.plans.some((p) => p.goal === text.slice(0, 180))) return;
    if ([DELIVERY, INVOICE, CREDIT].every((t) => available.has(t))) this.declare(text.slice(0, 180), [DELIVERY, INVOICE, CREDIT]);
  }

  declare(goal: string, tools: string[]): void {
    // Single linear chain per dependent request. Never reinterpret an old step or its ID.
    if (this.plans.some((p) => p.steps.slice(-tools.length).map((s) => s.tool).join("|") === tools.join("|") &&
        p.steps.some((s) => !this.current(s)) && !p.steps.some((s) => !s.verifiedInvoice && ["REJECTED", "SKIPPED"].includes(this.current(s)?.status ?? "")))) return;
    const existing = this.vacant(tools[0]!);
    if (existing) {
      const previous = existing.plan.steps.slice(existing.plan.steps.indexOf(existing.step));
      if (!previous.every((s, i) => tools[i] === s.tool)) return;
      for (const tool of tools.slice(previous.length)) existing.plan.steps.push(outlineStep(tool, existing.plan.steps.at(-1)));
      return;
    }
    if (this.plans.some((p) => p.steps.some((s) => this.current(s)?.status === "PROPOSED") &&
      tools.every((t) => p.steps.some((s) => s.tool === t)))) return;
    const steps: Step[] = [];
    for (const t of tools) steps.push(outlineStep(t, steps.at(-1)));
    this.plans.push({ id: newId(), goal, steps });
  }

  attach(card: WorkflowCard, replacing: readonly string[] = [], historical = false): void {
    this.cards.set(card.itemKey, card);
    if (this.byKey(card.itemKey)) return;
    const args = card.args as Args;
    const previous = replacing.find((key) => this.cards.get(key)?.tool === card.tool && this.cards.get(key)?.status === "PROPOSED");
    let target = previous ? this.byKey(previous) : undefined;
    // Reopening history must not fill a new outline with an older, unrelated document.
    // A historical association needs a real source ID or an explicit reference.
    if (!target && !historical) target = this.vacant(card.tool);
    const parent = this.parent(card.tool, args);
    let origin = parent && this.byKey(parent.itemKey);
    if (parent && !origin) {
      const step = outlineStep(parent.tool);
      step.attemptKeys.push(parent.itemKey);
      const plan = { id: newId(), goal: "", steps: [step] };
      this.plans.push(plan);
      origin = { plan, step };
    }
    if (!target && origin && !origin.plan.steps.some((s) => s.tool === card.tool)) {
      const step = outlineStep(card.tool, origin.step);
      origin.plan.steps.push(step);
      target = { plan: origin.plan, step };
    }
    if (!target) return;
    if (origin && target.plan !== origin.plan && !target.step.dependsOn.length &&
        origin.step === origin.plan.steps.at(-1) && origin.plan.steps.every((s) => this.current(s)?.status === "EXECUTED")) {
      target.step.dependsOn.push(origin.step.id);
      origin.plan.goal = target.plan.goal || origin.plan.goal;
      origin.plan.steps.push(...target.plan.steps);
      this.plans.splice(this.plans.indexOf(target.plan), 1);
    }
    target.step.attemptKeys.push(card.itemKey);
  }

  // Edits never rewrite the frozen history. Remap live dependents to the new key.
  replace(oldKey: string, card: WorkflowCard) {
    const old = this.cards.get(oldKey);
    if (!old || old.status !== "FAILED" || !recoverable(old.errorCode)) fail("RECOVERY_REQUIRED");
    let target = this.byKey(oldKey);
    if (!target) {
      const step = outlineStep(old.tool);
      step.attemptKeys.push(oldKey);
      const plan = { id: newId(), goal: "", steps: [step] };
      this.plans.push(plan);
      target = { plan, step };
    }
    if (this.current(target.step)?.itemKey !== oldKey) fail("CHANGE_STALE");
    target.step.attemptKeys.push(card.itemKey);
    this.cards.set(card.itemKey, card);
  }

  prepare(tool: string, raw: Args, replacing: readonly string[]): Args {
    const args = { ...raw };
    const predecessors = replacing.map((key) => this.cards.get(key)).filter((c) => c?.tool === tool && c.status === "PROPOSED");
    if (predecessors.length > 1) fail("CHANGE_STALE");
    const previous = predecessors[0];
    const keys = replacementKeys[tool];
    if (previous && keys) {
      const old = previous.args as Args;
      if (keys.some((key) => key in args && key in old && args[key] !== old[key])) fail("CHANGE_STALE");
      for (const [key, value] of Object.entries(old)) if (!(key in args)) args[key] = value;
    }
    const target = previous ? this.byKey(previous.itemKey) : this.vacant(tool);
    if (target) {
      const parent = target.plan.steps.find((s) => target.step.dependsOn.includes(s.id));
      const prior = parent && this.current(parent);
      if (parent?.verifiedInvoice && tool === CREDIT) {
        const verified = parent.verifiedInvoice;
        if (args["invoice"] && args["invoice"] !== verified.id && args["invoice"] !== verified.number) fail("CHANGE_STALE");
        args["invoice"] = verified.id;
      } else if (parent && prior?.status !== "EXECUTED" && (!prior || !refsIn(args).includes(prior.itemKey))) fail("DEPENDENCY_PENDING");
      if (prior?.status === "EXECUTED" && source[tool]?.[1].includes(prior.tool)) {
        const field = source[tool][0];
        if (!args[field]) args[field] = data(prior)["id"];
        if (this.parent(tool, args)?.itemKey !== prior.itemKey) fail("CHANGE_STALE");
        if (tool === INVOICE && !args["customerId"] && data(prior)["customerId"]) args["customerId"] = data(prior)["customerId"];
        if (tool === INVOICE && data(prior)["warehouseCode"]) {
          const selected = data(prior)["warehouseCode"];
          const aliases = [selected, data(prior)["warehouseId"], (prior.args as Args)["warehouseCode"]];
          if (args["warehouseCode"] && !aliases.includes(args["warehouseCode"])) fail("CHANGE_STALE");
          args["warehouseCode"] = selected;
        }
      }
    }
    for (const c of [...this.cards.values()].reverse()) {
      if (c.tool !== tool || c.status === "SKIPPED" || c.status === "REJECTED") continue;
      const old = c.args as Args;
      if (replacing.includes(c.itemKey)) {
        for (const k of c.editedFields ?? []) {
          if (k in args && !isDeepStrictEqual(old[k], args[k])) fail("CHANGE_STALE");
          if (k in old) args[k] = old[k];
        }
        if ((c.preview as ChangePreview)?.warningKeys?.length && sameSubmission(old, args)) fail("DUPLICATE_STEP");
        continue;
      }
      // An explicitly corrected attempt can itself receive another correction.
      // Earlier failures of this same step are history, not a second operation.
      if (previous && target && c.status === "FAILED" && target.step.attemptKeys.includes(c.itemKey)) continue;
      const same = sameSubmission(old, args);
      if (c.status === "PROPOSED" && (tool === CUSTOMER || tool === "parties_createSupplier") &&
          typeof args["name"] === "string" && args["name"] === old["name"]) fail("DUPLICATE_STEP");
      const sameSource = tool === INVOICE && args["goodsDeliveryNoteId"] && old["goodsDeliveryNoteId"] === args["goodsDeliveryNoteId"];
      if (c.status === "FAILED" && (same || sameSource ||
        (tool === INVOICE && !args["goodsDeliveryNoteId"] && args["customerId"] === old["customerId"]))) {
        fail(recoverable(c.errorCode) ? "DUPLICATE_STEP" : "RECOVERY_REQUIRED");
      }
      if (["EXECUTED", "PROPOSED"].includes(c.status) && (same || (sameSource && c.status === "PROPOSED"))) fail("DUPLICATE_STEP");
    }
    return args;
  }

  assertRetry(key: string, args: Args): void {
    const old = this.cards.get(key);
    const step = this.byKey(key)?.step;
    if (!old || !recoverable(old.errorCode) || step?.verifiedInvoice || (step && this.current(step)?.itemKey !== key)) fail("CHANGE_STALE");
    if (sameSubmission(old.args as Args, args)) fail("DUPLICATE_STEP");
  }

  views(): PlanView[] {
    return this.plans.map((plan) => {
      const steps: StepView[] = [];
      for (const step of plan.steps) {
        const card = this.current(step);
        const parents = steps.filter((s) => step.dependsOn.includes(s.id));
        const delivery = parents.find((s) => s.tool === DELIVERY);
        const note = delivery?.key ? this.cards.get(delivery.key) : undefined;
        const forward = step.tool === INVOICE && note ? (note.preview as ChangePreview)?.invoiceWarningKeys : undefined;
        const warningKeys = [...(card ? (card.preview as ChangePreview)?.warningKeys ?? [] : step.checks ?? forward ?? [])];
        let status = (card?.status ?? "PLANNED") as Status;
        if (status === "PROPOSED" || status === "PLANNED") {
          if (parents.some((p) => p.status === "REJECTED" || p.status === "SKIPPED")) status = "SKIPPED";
          else if (warningKeys.length || parents.some((p) => p.status !== "EXECUTED")) status = "BLOCKED";
        }
        const view: StepView = { ...step, status, warningKeys };
        // The saved outline has provisional checks from the preceding delivery.
        // Once the invoice draft exists its own preview is authoritative. Sending
        // both would ask again for dates or warehouses the user already supplied.
        delete view.checks;
        if (step.verifiedInvoice) {
          view.status = "EXECUTED";
          view.warningKeys = [];
          view.link = { label: step.verifiedInvoice.number, path: "/sales/invoices/" + encodeURIComponent(step.verifiedInvoice.id) };
          steps.push(view);
          continue;
        }
        if (card) view.key = card.itemKey;
        if (card?.errorCode) view.errorCode = card.errorCode;
        if (card?.link) view.link = card.link as { label: string; path: string };
        const orderId = step.orderId ?? data(note)["orderId"], noteId = data(note)["id"];
        if (step.tool === INVOICE && typeof orderId === "string" && typeof noteId === "string" && status !== "EXECUTED") {
          view.fallbackPath = "/sales/invoices/new?order=" + encodeURIComponent(orderId) + "&deliveryNote=" + encodeURIComponent(noteId);
        }
        steps.push(view);
      }
      return { ...plan, steps };
    }).filter((p) => p.steps.length > 1 || p.steps.some((s) => s.attemptKeys.length > 1));
  }
}
