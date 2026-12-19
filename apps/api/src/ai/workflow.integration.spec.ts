import { defineWriteTool, ScriptedChatModel, type ScriptedReply } from "@erp/ai";
import { PrismaAuditLogger } from "@erp/core";
import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { z } from "zod";
import { scopedPrisma } from "../prisma/scoped-transaction.js";
import { AiChatService, type ChatEvent } from "./ai-chat.service.js";
import { AiSettingsService } from "./ai-settings.service.js";

process.env["AI_FALLBACK_MODELS"] = "none";
(process.env.DATABASE_URL ? describe : describe.skip)("Chat recovery and archive on PostgreSQL", () => {
  const db = scopedPrisma(new PrismaClient());
  const companyId = newId();
  const owner = { id: newId(), companyId };
  const other = { id: newId(), companyId };
  const audit = new PrismaAuditLogger(db);
  const settings = new AiSettingsService(db, audit, { AI_PROVIDER: "google", AI_MODEL: "scripted", GEMINI_API_KEY: "unused" });
  let calls = 0;
  const tools = ["parties_createCustomer", "sales_createQuotation"].map((name) => defineWriteTool({
    name, description: "test", permission: { resource: "party", action: "create" }, risk: "low",
    input: z.object({ name: z.string(), vatNumber: z.string().optional(), phone: z.string().optional() }),
    preview: (_ctx, a) => Promise.resolve({ titleKey: "test", fields: [{ labelKey: "name", value: a.name }], entity: "party" }),
    execute: (_ctx, a) => {
      calls++;
      if (a.name === "bad") throw Object.assign(new Error("invalid"), { code: "INVALID_NAME" });
      return Promise.resolve({ data: { id: newId(), name: a.name } });
    },
  }));
  const service = (script: ScriptedReply[] | null) => new AiChatService(db, { can: () => Promise.resolve(true) }, audit, settings, tools, () => {
    if (!script) throw Object.assign(new Error("Busy"), { status: 503 });
    return Promise.resolve(new ScriptedChatModel(script));
  });
  const create = (name: string): ScriptedReply[] => [
    { toolCalls: [{ name: "plan_workflow", args: { steps: tools.map((t) => t.name), goal: "First and second" } }] },
    { toolCalls: [{ name: tools[0]!.name, args: { name } }] }, { text: "Created successfully." },
  ];
  const input = () => ({ text: "Start both", mode: "review", locale: "en", clientMessageId: newId() } as const);
  const noop = () => undefined;
  const conversation = (events: ChatEvent[]) => events.find((e) => e.type === "conversation")!.id;
  beforeAll(async () => {
    await db.company.create({ data: { id: companyId, name: "Workflow QA", defaultCurrency: "SAR" } });
    await db.user.create({ data: { ...owner, ref: newId(), email: owner.id + "@example.test", passwordHash: "unused" } });
  });
  afterAll(async () => { await db.$disconnect(); });

  it("deduplicates a lost acknowledgement, reopens from archive with the same edits, and fences stale tabs", async () => {
    const chat = service(create("first"));
    const events: ChatEvent[] = [];
    const message = input();
    await chat.send(owner, message, (e) => events.push(e));
    const id = conversation(events);
    expect(events.findIndex((e) => e.type === "plans")).toBeLessThan(events.findIndex((e) => e.type === "proposed"));
    expect(events).not.toContainEqual({ type: "token", text: "Created successfully." });
    const replay: ChatEvent[] = [];
    await service(null).send(owner, message, (e) => replay.push(e));
    expect(conversation(replay)).toBe(id);
    await expect(chat.send(owner, { ...message, text: "Different" }, noop)).rejects.toThrow("CHANGE_STALE");
    await expect(chat.send(owner, { ...message, file: { name: "x.pdf", bytes: new Uint8Array([1]) } }, noop)).rejects.toThrow("CHANGE_STALE");
    await chat.reviseItem(owner, id, "c1", { name: "first", phone: "123" }, "en", 0);
    const snapshots = await db.aiMessage.findMany({ where: { conversationId: id, visible: false, role: "notice" } });
    expect(snapshots[0]?.payload).toMatchObject({ item: "c1", revision: 0, args: { name: "first" } });
    await expect(chat.reviseItem(owner, id, "c1", { name: "stale" }, "en", 0)).rejects.toThrow("CHANGE_STALE");
    await expect(chat.decide(owner, { conversationId: id, locale: "en", decisions: { c1: "approve" }, versions: { c1: 0 } }, noop)).rejects.toThrow("CHANGE_STALE");
    await chat.remove(owner, id);
    expect(await chat.list(owner)).toHaveLength(0);
    expect((await chat.list(owner, true)).map((c) => c.id)).toEqual([id]);
    expect(await chat.list(other, true)).toHaveLength(0);
    await expect(chat.update(other, id, { archived: false })).rejects.toThrow("CONVERSATION_NOT_FOUND");
    await chat.update(owner, id, { archived: false });
    const restored = await service(null).get(owner, id);
    expect(restored.messages.filter((m) => m.role === "user")).toHaveLength(1);
    expect(restored.messages.flatMap((m) => m.changes)).toMatchObject([{ revision: 1, status: "PROPOSED", args: { phone: "123" } }]);
    expect(restored.plans[0]!.steps.map((s) => s.status)).toEqual(["PROPOSED", "BLOCKED"]);
  });

  it("continues an approved step after provider failure and lease expiry with no duplicate effect", async () => {
    const events: ChatEvent[] = [];
    const before = calls;
    await service(create("restart")).send(owner, input(), (e) => events.push(e));
    const id = conversation(events);
    await service(null).decide(owner, { conversationId: id, locale: "en", decisions: { c1: "approve" } }, noop);
    const state = await service(null).get(owner, id);
    expect(state.resumable).toBe(true);
    expect(state.plans[0]?.steps[0]?.status).toBe("EXECUTED");
    await db.aiConversation.update({ where: { id }, data: { turnOwner: "old-worker", turnUntil: new Date(Date.now() + 60_000) } });
    await expect(service(null).resume(owner, id, "en", noop)).rejects.toThrow("TURN_RUNNING");
    await db.aiConversation.update({ where: { id }, data: { turnUntil: new Date(0) } });
    const next = service([{ toolCalls: [
      { name: tools[0]!.name, args: { name: "restart" } },
      { name: tools[1]!.name, args: { name: "next" } },
    ] }, { text: "Review step two." }]);
    await next.resume(owner, id, "en", noop);
    const recovered = await next.get(owner, id);
    expect(recovered.plans[0]?.steps.map((s) => s.status)).toEqual(["EXECUTED", "PROPOSED"]);
    expect(recovered.messages.flatMap((m) => m.changes)).toHaveLength(2);
    expect(recovered.resumable).toBe(false);
    await expect(next.resume(owner, id, "en", noop)).rejects.toThrow("CHANGE_STALE");
    expect(calls - before).toBe(1);
  });

  it("freezes a failure, reopens only the edited step, and refuses repeats of the same error", async () => {
    const events: ChatEvent[] = [];
    const chat = service(create("bad"));
    await chat.send(owner, input(), (e) => events.push(e));
    const id = conversation(events);
    await service([{ text: "Fix the name" }]).decide(owner, { conversationId: id, decisions: { c1: "approve" }, locale: "en" }, noop);
    await expect(chat.reviseItem(owner, id, "c1", { name: "bad" }, "en")).rejects.toThrow("DUPLICATE_STEP");
    const corrected = await chat.reviseItem(owner, id, "c1", { name: "fixed" }, "en");
    expect(corrected.key).toBe("c2");
    await expect(chat.reviseItem(owner, id, "c1", { name: "fixed" }, "en")).rejects.toThrow("CHANGE_STALE");
    await chat.recheck(owner, id, "en");
    expect((await chat.get(owner, id)).plans[0]?.steps[0]).toMatchObject({ key: "c2", status: "PROPOSED", attemptKeys: ["c1", "c2"] });
    expect((await chat.get(owner, id)).messages.flatMap((m) => m.changes).map((c) => c.status)).toEqual(["FAILED", "PROPOSED"]);
  });

  it("continues a declared sequence when the provider stalls after a successful approval", async () => {
    const events: ChatEvent[] = [];
    await service(create("ready")).send(owner, input(), (e) => events.push(e));
    const id = conversation(events);
    const next = service([
      { text: "Would you like me to continue?" },
      { toolCalls: [{ name: tools[1]!.name, args: { name: "next" } }] },
      { text: "Review the quote." },
    ]);
    await next.decide(owner, { conversationId: id, locale: "en", decisions: { c1: "approve" } }, (e) => events.push(e));
    expect(events).not.toContainEqual({ type: "token", text: "Would you like me to continue?" });
    expect((await next.get(owner, id)).plans[0]!.steps[1]!.status).toBe("PROPOSED");
  });

  it("retains downstream draft edits when a spoken correction replaces the parent", async () => {
    const events: ChatEvent[] = [];
    const first = service([{ toolCalls: [
      { name: tools[0]!.name, args: { name: "first", phone: "987" } },
      { name: tools[1]!.name, args: { name: "$ref:c1.name" } },
    ] }, { text: "Review" }]);
    await first.send(owner, input(), (e) => events.push(e));
    const id = conversation(events);
    await first.reviseItem(owner, id, "c2", { name: "$ref:c1.name", phone: "123" }, "en");
    const replacement = service([{ toolCalls: [
      { name: "withdraw_proposal", args: { id: "c1" } },
      { name: tools[0]!.name, args: { name: "corrected" } },
    ] }, { text: "Review again" }]);
    await replacement.send(owner, { ...input(), conversationId: id, text: "Correct the name" }, noop);
    expect((await replacement.itemForm(owner, id, "c2")).args).toMatchObject({ name: "$ref:c3.name", phone: "123" });
    expect((await replacement.itemForm(owner, id, "c3")).args).toMatchObject({ name: "corrected", phone: "987" });
    await expect(replacement.decideOne(owner, { conversationId: id, key: "c2", decision: "approve", locale: "en" })).rejects.toThrow("DEPENDENCY_PENDING");
  });

  it("keeps a phone correction on one pending customer without a second provider call", async () => {
    const chat = service([{ toolCalls: [{ name: tools[0]!.name, args: { name: "Example", phone: "0500000001" } }] }, { text: "Review" }]);
    const events: ChatEvent[] = [];
    await chat.send(owner, { ...input(), text: "أضف عميلا اسمه Example جواله 0500000001" }, e => events.push(e));
    const id = conversation(events);
    await service(null).send(owner, { ...input(), conversationId: id, text: "صحح رقم الجوال فقط في الطلب السابق إلى 0500000002 وأبقِ باقي البيانات كما هي." }, noop);
    const pending = await db.aiChangeItem.findMany({ where: { conversationId: id, status: "PROPOSED" } });
    expect(pending).toHaveLength(1);
    expect(pending[0]?.args).toEqual({ name: "Example", phone: "0500000002" });
    expect(await db.aiChangeItem.count({ where: { conversationId: id, status: "EXECUTED" } })).toBe(0);
  });

  it("stops an ambiguous spoken CR before a VAT card appears", async () => {
    const chat = service([{ toolCalls: [{ name: tools[0]!.name, args: { name: "QA", vatNumber: "300000000000003" } }] }, { text: "تأكد من الرقم" }]);
    const events: ChatEvent[] = [];
    await chat.send(owner, { ...input(), text: "رقم السجل التجاري ٣٠٠٠٠٠٠٠٠٠٠٠٠٠٣", locale: "ar" }, (e) => events.push(e));
    expect(events.find((e) => e.type === "proposed")).toBeUndefined();
    expect(events.find(e => e.type === "token")?.text).toMatch(/السجل التجاري.*الرقم الضريبي؟/);
    expect(events).toContainEqual(expect.objectContaining({ type: "done", usage: { input: 0, output: 0 } }));
  });
});
