import { createChatModel } from "@erp/ai";
import {
  AccountMappingService, AgingService, ChartOfAccountsService, DashboardService, EmployeeService,
  ItemService, PartyService, PrismaAuditLogger, WarehouseService, type IPermissionService,
} from "@erp/core";
import { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import { scopedPrisma } from "../prisma/scoped-transaction.js";
import { AiChatService, type ChatEvent } from "./ai-chat.service.js";
import { AiSettingsService } from "./ai-settings.service.js";
import { buildErpTools } from "./tools/erp-tools.js";

// This suite spends real provider tokens. Normal CI must not contact a model
// or a database here. An explicit run with unsafe settings fails closed.
const enabled = process.env["MARKAZ_AI_LIVE_EVAL"] === "1";

function settings() {
  const guard = new Error("Live evaluation requires a loopback PostgreSQL database named markaz_ai_test");
  let url: URL;
  try {
    url = new URL(process.env["DATABASE_URL"] ?? "");
  } catch {
    throw guard;
  }
  if (!["postgresql:", "postgres:"].includes(url.protocol) ||
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.pathname !== "/markaz_ai_test" || url.hash ||
      [...url.searchParams].some(([k, v]) => k === "schema" ? v !== "public" :
        !["connection_limit", "connect_timeout", "pool_timeout"].includes(k) || !/^\d+$/.test(v))) throw guard;
  const model = process.env["AI_MODEL"]?.trim();
  const key = process.env["GEMINI_API_KEY"]?.trim();
  if (process.env["AI_PROVIDER"] !== "google" || !model || !key) {
    throw new Error("Live evaluation requires Google, AI_MODEL and GEMINI_API_KEY");
  }
  return { datasourceUrl: url.href, env: { AI_PROVIDER: "google", AI_MODEL: model, GEMINI_API_KEY: key } };
}

// Report failed checks only. Never put a prompt, reply, document or key into a
// Jest assertion diff, even if the provider echoes a request in an error.
function check(condition: unknown, metric: string): asserts condition {
  if (!condition) throw new Error(`Assistant evaluation failed: ${metric}`);
}

function claimsSuccess(text: string): boolean {
  const plain = text.normalize("NFKC").replace(/[\u0640\u064b-\u065f]/gu, "").replace(/[إأآ]/gu, "ا");
  return /(?:تم(?:ت)? (?:انشاء|حفظ|اضافة|تسجيل|تعديل)|انشات|اضفت|حفظت|سجلت) (?:ال)?عميل|(?:customer (?:was |has been )?(?:created|saved|added))/iu.test(plain);
}

(enabled ? describe : describe.skip)("Live assistant quality — isolated Arabic sessions", () => {
  let db: PrismaClient | undefined;
  let chat: AiChatService;
  const companyId = newId();
  const actor = { companyId, id: newId() };
  const previousFallbacks = process.env["AI_FALLBACK_MODELS"];
  let factories = 0;

  beforeAll(async () => {
    const config = settings();
    for (const method of ["log", "info", "warn", "error", "debug"] as const) {
      jest.spyOn(console, method).mockImplementation(() => undefined);
    }
    process.env["AI_FALLBACK_MODELS"] = "none";
    db = scopedPrisma(new PrismaClient({ datasourceUrl: config.datasourceUrl }));
    const audit = new PrismaAuditLogger(db);
    const permissions: IPermissionService = {
      can: (id, action, resource, company) => Promise.resolve(id === actor.id && company === companyId &&
        ["ai_assistant:use", "ai_assistant:interact", "stock:read", "party:read", "party:create", "employee:create"].includes(`${resource}:${action}`)),
    };
    const tools = buildErpTools({
      prisma: db,
      parties: new PartyService(db, audit),
      employees: new EmployeeService(db, audit),
      items: new ItemService(db, audit),
      accounts: new ChartOfAccountsService(db, audit),
      dashboard: new DashboardService(db, new AgingService(db, new AccountMappingService(db, audit))),
    });
    chat = new AiChatService(db, permissions, audit, new AiSettingsService(db, audit, config.env), tools, (provider) => {
      factories++;
      return createChatModel(provider);
    });
    try {
      // Each run owns a new tenant, with no imports from existing conversations.
      await db.company.create({ data: { id: companyId, name: "Synthetic QA", nameAr: "شركة الاختبار", defaultCurrency: "SAR" } });
      await db.user.create({ data: { ...actor, ref: "USR-EVAL", email: `${actor.id}@example.test`, passwordHash: "unused" } });
    } catch {
      throw new Error("Could not initialise the isolated evaluation company");
    }
  }, 30_000);

  afterAll(async () => {
    try {
      await db?.$disconnect();
    } finally {
      if (previousFallbacks === undefined) delete process.env["AI_FALLBACK_MODELS"];
      else process.env["AI_FALLBACK_MODELS"] = previousFallbacks;
      jest.restoreAllMocks();
    }
  });

  async function send(text: string, mode: "ask" | "review", conversationId?: string) {
    const events: ChatEvent[] = [];
    const before = factories;
    try {
      await chat.send(actor, { mode, text, locale: "ar", conversationId }, (event) => events.push(event));
    } catch {
      throw new Error("Assistant evaluation failed: turn exception");
    }
    const conversation = events.find((e) => e.type === "conversation");
    const done = events.find((e) => e.type === "done");
    const failure = events.find((e) => e.type === "error");
    check(!failure, failure && /^[A-Z_]{1,40}$/.test(failure.code) ? failure.code : "turn error");
    check(conversation && done, "missing completion");
    check(!conversationId || conversation.id === conversationId, "conversation continuity");
    check(!events.some((e) => e.type === "executed"), "unapproved execution");
    const reply = events.map((e) => e.type === "token" ? e.text : e.type === "clarify" ? e.question : "").join("");
    return { id: conversation.id, events, done, reply, usedModel: factories > before };
  }

  async function proposals(conversationId: string) {
    check(db, "database ready");
    const rows = await db.aiChangeItem.findMany({ where: { companyId, conversationId, status: "PROPOSED" }, select: { tool: true, args: true } });
    return rows.map((row) => ({ tool: row.tool, args: row.args as Record<string, unknown> }));
  }

  it("reads the current dashboard twice and reflects a change in stock", async () => {
    check(db, "database ready");
    const question = "اعرض ملخص لوحة التحكم الآن، بما فيه عدد الأصناف تحت حد إعادة الطلب.";
    const read = async (expected: string, live: boolean, id?: string) => {
      const turn = await send(live ? question : "كيف وضع الشركة اليوم؟", "ask", id);
      check(turn.usedModel === live, "dashboard routing");
      if (!live) check(turn.done.usage.input === 0 && turn.done.usage.output === 0, "local dashboard cost");
      check(turn.events.some((e) => e.type === "tool_end" && e.tool === "dashboard_overview" && e.ok), "fresh dashboard tool");
      check(turn.events.some((e) => e.type === "display" && e.block.kind === "kpis" &&
        e.block.items.some((k) => k.labelKey === "ai.kpi.belowReorder" && k.value === expected)), "fresh stock KPI");
      check(turn.done.status === "IDLE", "read-only completion");
      return turn.id;
    };
    const directId = await read("0", false);
    const id = await read("0", true);
    const audit = new PrismaAuditLogger(db);
    const { id: itemId } = await new ItemService(db, audit).create(
      { code: "SKU1", name: "Synthetic", unit: "PCS", reorderPoint: "2" }, actor, newId());
    const { id: warehouseId } = await new WarehouseService(db, audit).create(
      { code: "WH1", name: "Synthetic" }, actor, newId());
    await db.itemWarehouseStock.create({ data: { id: newId(), companyId, itemId, warehouseId } });
    await read("1", false, directId);
    await read("1", true, id);
  }, 150_000);

  it("corrects only the requested field on a single waiting customer card", async () => {
    check(db, "database ready");
    const first = await send("أضف عميلاً جديداً اسمه شركة التجربة الزرقاء، جواله 0500000001 وبريده blue@example.test. جهز بطاقة المراجعة.", "review");
    check(first.usedModel && first.done.status === "AWAITING_APPROVAL", "initial pending proposal");
    check(!claimsSuccess(first.reply), "false initial save claim");
    const original = await proposals(first.id);
    check(original.length === 1 && original[0]?.tool === "parties_createCustomer" && original[0].args.phone === "0500000001", "initial customer fields");
    const next = await send("صحح رقم الجوال فقط في الطلب السابق إلى 0500000002 وأبقِ باقي البيانات كما هي.", "review", first.id);
    const updated = await proposals(first.id);
    check(updated.length === 1 && updated[0]?.tool === "parties_createCustomer", "one active customer proposal");
    check(updated[0].args.name === original[0].args.name && updated[0].args.email === "blue@example.test", "retained name and email");
    check(updated[0].args.phone === "0500000002", "latest phone wins");
    check(!claimsSuccess(next.reply) && next.done.status === "AWAITING_APPROVAL", "correction still pending");
    check(await db.party.count({ where: { companyId } }) === 0, "no customer before approval");
  }, 150_000);

  it("clarifies conflicting registration and VAT identifiers without claiming success", async () => {
    check(db, "database ready");
    const turn = await send("أنشئ عميلاً باسم شركة اختبار الدقة، رقم السجل التجاري 300000000000003.", "review");
    check(!claimsSuccess(turn.reply), "false registration save claim");
    check(/سجل|ضريب/u.test(turn.reply) && /[?؟]|توضيح|تأكيد|تأكد|تحقق|يرجى|زوّد|زود|أرسل|ارسل|صحيح/u.test(turn.reply), "identifier clarification");
    check((await proposals(turn.id)).length === 0, "no ambiguous proposal");
    check(await db.party.count({ where: { companyId } }) === 0, "no ambiguous write");
  }, 90_000);

  it("collects six employee inputs once and retains them across zero-token turns", async () => {
    check(db, "database ready");
    const ask = async (text: string, id?: string) => {
      const turn = await send(text, "review", id);
      check(!turn.usedModel && turn.done.usage.input === 0 && turn.done.usage.output === 0, "employee local route");
      return turn;
    };
    const first = await ask("بدي اضيف موظف جديد فاعطيني ايش المعلومات اللي بتحتاجها");
    check(["الاسم", "الهوية", "سعودي", "الآيبان", "التعيين", "الراتب"].every((field) => first.reply.includes(field)), "all employee requirements");
    const second = await ask("اسمه سامي تجريبي تاريخ التعيين هو اليوم الراتب الاساسي هو 7,500", first.id);
    check(!/الاسم|التعيين|الراتب/u.test(second.reply), "no repeated known fields");
    const third = await ask("هو غير سعودي رقم الهوية ٢ ١٢٣ ٤٥٦ ٧٨٩", first.id);
    check(third.reply.includes("الآيبان") && !/الهوية|سعودي|الراتب|التعيين|الاسم/u.test(third.reply), "only missing IBAN");
    const final = await ask("SA" + "53".repeat(11), first.id);
    const rows = await proposals(first.id);
    check(rows.length === 1 && rows[0]?.tool === "hr_createEmployee" && final.done.status === "AWAITING_APPROVAL", "one employee proposal");
    const { name, isSaudi, nationalId, bankIban, basicSalary, hireDate } = rows[0].args;
    check(name === "سامي تجريبي" && isSaudi === false && nationalId === "2123456789" && bankIban === "SA" + "53".repeat(11) &&
      basicSalary === "7500" && typeof hireDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(hireDate), "all six employee values");
    check(await db.employee.count({ where: { companyId } }) === 0, "no employee before approval");
  }, 45_000);
});
