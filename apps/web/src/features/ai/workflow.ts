import type { ChangeItem, ChatMessage, PlanStep, WorkflowPlan } from "./ai-api";

// Preserve server step identity across retries. Future steps have no actionable change key.
export interface ReviewStep extends PlanStep {
  card?: ChangeItem;
  attempts: ChangeItem[];
}

export function reviewSteps(changes: ChangeItem[], plan?: WorkflowPlan): ReviewStep[] {
  const byKey = new Map(changes.map((c) => [c.key, c]));
  if (!plan) return changes.map((card) => ({
    id: card.key, key: card.key, tool: card.tool, status: card.status, dependsOn: card.dependsOn,
    warningKeys: card.preview.warningKeys ?? [], card, attempts: [],
    ...(card.errorCode ? { errorCode: card.errorCode } : {}),
  }));
  return plan.steps.map((step) => {
    const card = step.key ? byKey.get(step.key) : undefined;
    const attempts = (step.attemptKeys ?? []).flatMap((key) => {
      const attempt = byKey.get(key);
      return attempt && key !== step.key ? [attempt] : [];
    });
    return { ...step, ...(card ? { card } : {}), attempts };
  });
}

export function splitWorkflows(messages: ChatMessage[], plans: WorkflowPlan[]) {
  const owner = new Map<string, string>();
  const byPlan = new Map<string, ChangeItem[]>();
  const lastMessage = new Map<string, string>();
  for (const plan of plans) {
    for (const step of plan.steps) {
      for (const key of step.attemptKeys ?? []) owner.set(key, plan.id);
      if (step.key) owner.set(step.key, plan.id);
    }
  }
  // Legacy and MCP cards keep their original grouping. A plan and its history appear only once.
  const others = messages.map((msg) => {
    if (!msg.changes.length) return msg;
    return { ...msg, changes: msg.changes.filter((card) => {
      const id = owner.get(card.key);
      if (!id) return true;
      lastMessage.set(id, msg.id);
      if (!byPlan.has(id)) byPlan.set(id, []);
      byPlan.get(id)?.push(card);
      return false;
    }) };
  });
  // Closed plans stay at their last message. Only open work follows new answers.
  const closed = new Map<string, WorkflowPlan[]>();
  const current: WorkflowPlan[] = [];
  for (const plan of plans) {
    const message = lastMessage.get(plan.id);
    if (!message || activePlan(plan)) current.push(plan);
    else closed.set(message, [...(closed.get(message) ?? []), plan]);
  }
  return { others, byPlan, closed, current };
}

export function canCorrect(card: ChangeItem): boolean {
  if (card.status === "PROPOSED") return !card.auto;
  return card.status === "FAILED" && Boolean(card.errorCode) && !/^(RECOVERY_REQUIRED|TOOL_FAILED|P\d{4})$/.test(card.errorCode ?? "");
}

export function rejectedDependents(steps: PlanStep[], keys: string[]): PlanStep[] {
  const rejected = new Set(steps.filter((step) => step.key && keys.includes(step.key)).map((step) => step.id));
  const dependents = new Set<string>();
  for (;;) {
    const before = dependents.size;
    for (const step of steps) {
      if (rejected.has(step.id) || !["PLANNED", "BLOCKED", "PROPOSED"].includes(step.status)) continue;
      if (step.dependsOn.some((id) => rejected.has(id) || dependents.has(id))) dependents.add(step.id);
    }
    if (before === dependents.size) break;
  }
  return steps.filter((s) => dependents.has(s.id));
}

export function decisionVersions(cards: ChangeItem[], decisions: Record<string, string>): Record<string, number> {
  return Object.fromEntries(cards.flatMap((c) =>
    c.revision !== undefined && Object.hasOwn(decisions, c.key) ? [[c.key, c.revision]] : [],
  ));
}

// Plans use stable step ids. Older and MCP cards may instead name an item key which
// is rendered by a different plan. Never resolve that key in another conversation.
export function prerequisiteFor(
  row: ReviewStep,
  steps: ReadonlyMap<string, ReviewStep>,
  cards: ReadonlyMap<string, ChangeItem>,
): string | undefined {
  const unmet = (id: string): boolean => (steps.get(id)?.status ?? cards.get(id)?.status) !== "EXECUTED";
  return row.dependsOn.find(unmet) ?? row.card?.dependsOn.find(unmet);
}

export function documentPath(link: { path: string; label: string }, tool: string): string {
  if (!link.path.startsWith("/parties/")) return link.path;
  const kind = tool === "parties_createSupplier" ? "SUPPLIER" : "CUSTOMER";
  const ref = /^PRT-\d+$/.test(link.label) ? "&q=" + link.label : "";
  return "/parties?kind=" + kind + ref;
}

export function activePlan(plan: WorkflowPlan): boolean {
  return plan.steps.some((step) => !["EXECUTED", "SKIPPED", "REJECTED"].includes(step.status));
}

export function warningField(key: string): string | undefined {
  if (key.includes("SUPPLY_DATE")) return "actualDeliveryDate";
  if (/WAREHOUSE|warehouseRequired|INSUFFICIENT_STOCK/.test(key)) return "warehouseCode";
  if (key.includes("RETURN_CONFIRMATION")) return "returnConfirmed";
  if (key.includes("EGS_UNIT")) return "egsUnitId";
  if (key.includes("VAT_INVALID")) return "vatNumber";
  if (key.includes("CR_INVALID")) return "commercialRegistration";
  if (key.includes("ADDRESS_INVALID")) return "streetName";
  return undefined;
}

// A request is acknowledged only by the server, never by a successful fetch() or EOF.
export interface PendingMessage {
  clientMessageId: string;
  text: string;
  mode: "ask" | "review" | "auto";
  locale: "ar" | "en";
  conversationId?: string;
  page?: { route: string; entityId?: string };
  file?: File;
}

// Only text the user explicitly tried to send is eligible. Do not write drafts,
// attachments, chat history or approval decisions to browser storage.
export function pendingSnapshot(principal: string | null, requests: PendingMessage[], now: number): string | null {
  const pending = requests.filter((r) => !r.file);
  return principal && pending.length ? JSON.stringify({ principal, pending, saved: now }) : null;
}

export function restorePending(principal: string | null, raw: string | null, now: number): PendingMessage[] {
  if (!principal || !raw) return [];
  try {
    const saved = JSON.parse(raw) as { principal: string; pending: PendingMessage[]; saved: number } | null;
    if (!saved || saved.principal !== principal || !Number.isFinite(saved.saved) || saved.saved > now ||
        now - saved.saved >= 24 * 60 * 60 * 1000 || !Array.isArray(saved.pending)) return [];
    return saved.pending.filter((p) => p && !p.file && typeof p.clientMessageId === "string" && p.clientMessageId &&
      typeof p.text === "string" && p.text.length > 0 && p.text.length <= 4000 &&
      (p.conversationId === undefined || typeof p.conversationId === "string") &&
      (p.locale === "ar" || p.locale === "en") && ["ask", "review", "auto"].includes(p.mode));
  } catch {
    return [];
  }
}

export function messageRequest({ file, ...payload }: PendingMessage) {
  if (!file) return { path: "/v1/ai/messages", body: payload };
  const body = new FormData();
  body.append("payload", JSON.stringify(payload));
  body.append("file", file, file.name);
  return { path: "/v1/ai/messages/file", body };
}
