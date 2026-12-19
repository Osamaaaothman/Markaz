import type { AssistantMode, ErpTool, Locale, ProviderConfig } from "@erp/ai";
import type { BaseMessage } from "@langchain/core/messages";
import { FAQ_VERSION, faqAnswer, findFaq, normalizeQuestion } from "./routing-faq.js";

export interface RoutingInput {
  readonly actor: { readonly id: string; readonly companyId: string };
  readonly conversationId: string;
  readonly locale: Locale;
  readonly mode: AssistantMode;
  readonly provider: Pick<ProviderConfig, "provider" | "model">;
  readonly messages: readonly Pick<BaseMessage, "getType" | "content">[];
  // Only the tools currently permitted to this actor in this mode.
  readonly tools: readonly Pick<ErpTool, "name" | "kind">[];
  readonly hasWorkflow: boolean;
}

export type TurnRoute =
  | { kind: "faq"; model: typeof FAQ_VERSION; answer: string; cache: "hit" | "miss" }
  | { kind: "standard" | "economy"; model: string; answer: null; cache: "bypass" };

// Per process. Only versioned, static translations can enter this map.
// A hit can serve a new chat with the same access scope but never a follow-up.
const MAX_FAQS = 256;
const FAQ_TTL_MS = 10 * 60 * 1000;
const cache = new Map<string, { answer: string; expires: number }>();

function cachedFaq(input: RoutingInput, faq: NonNullable<ReturnType<typeof findFaq>>): TurnRoute {
  const key = JSON.stringify([
    FAQ_VERSION, input.actor.companyId, input.actor.id, input.locale, input.mode,
    input.tools.map((t) => t.name).sort(), faq.locale, faq.topic,
  ]);
  const now = Date.now();
  const entry = cache.get(key);
  cache.delete(key);
  if (entry && now < entry.expires) {
    cache.set(key, entry); // Touch recency without extending the expiry time.
    return { kind: "faq", model: FAQ_VERSION, answer: entry.answer, cache: "hit" };
  }
  const answer = faqAnswer(faq.locale, faq.topic);
  if (cache.size >= MAX_FAQS) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
  cache.set(key, { answer, expires: now + FAQ_TTL_MS });
  return { kind: "faq", model: FAQ_VERSION, answer, cache: "miss" };
}

// An anchored allowlist of single read requests. Their answers still come from
// the normal permission-checked tools on every request, never from the FAQ cache.
function simpleRead(question: string): string | undefined {
  if (/^(?:(?:اعرض|هات|ارني|اظهر|اعطني|وريني)(?: لي)? (?:كل |جميع |قائمة )?|قائمة )(?:العملاء|الموردين)$/u.test(question) ||
      /^(?:please )?(?:list|show(?: me)?) (?:all |the |our )?(?:customers|suppliers)$/u.test(question)) return "parties_search";
  if (/^(?:اعرض اخر فواتير المبيعات|show (?:the )?(?:latest|recent) sales invoices)$/u.test(question)) return "salesInvoices_search";
  if (/^(?:اعرض المستودعات|قائمة المستودعات|list warehouses|show (?:all )?warehouses)$/u.test(question)) return "inventory_warehouses";
  return undefined;
}

type Environment = Readonly<Record<string, string | undefined>>;

// Keep the tenant's endpoint, credential and provider. Only route recognised
// heavier models automatically. Custom deployments can opt in per provider.
function economyModel(config: RoutingInput["provider"], env: Environment): string | undefined {
  const override = env[`AI_ECONOMY_MODEL_${config.provider.toUpperCase().replaceAll("-", "_")}`]?.trim();
  if (override) {
    if (override.toLowerCase() === "none" || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(override) || override.includes("://")) return undefined;
    return override;
  }
  if (config.provider === "google" && /^gemini-(?:2\.5-pro|3(?:\.1)?-(?:pro|flash)(?:-preview)?|(?:pro|flash)-latest)$/.test(config.model)) {
    return "gemini-3.1-flash-lite";
  }
  if (config.provider === "openai" && config.model === "gpt-4o") return "gpt-4o-mini";
  return undefined;
}

export function routeTurn(input: RoutingInput, env: Environment = process.env): TurnRoute {
  const normal: TurnRoute = { kind: "standard", model: input.provider.model, answer: null, cache: "bypass" };
  const [message] = input.messages;
  if (input.mode !== "ask" || input.hasWorkflow || input.messages.length !== 1 ||
      message?.getType() !== "human" || typeof message.content !== "string" || message.content.length > 120) return normal;

  const question = normalizeQuestion(message.content);
  const faq = findFaq(question);
  if (faq) return cachedFaq(input, faq);
  const tool = simpleRead(question);
  if (!tool || !input.tools.some((t) => t.kind === "read" && t.name === tool)) return normal;
  const model = economyModel(input.provider, env);
  if (!model || model === input.provider.model) return normal;
  return { kind: "economy", model, answer: null, cache: "bypass" };
}

// Explicit field selection: telemetry never includes answer text, prompts,
// actor details, tool results, provider keys, endpoint URLs or conversation data.
export function routeTelemetry(
  route: TurnRoute,
  actualModel: string,
  usage: { input: number; output: number },
  elapsedMs: number,
) {
  const label = (model: string): string =>
    /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(model) && !model.includes("://") ? model : "custom";
  return {
    route: route.kind,
    cache: route.cache,
    selectedModel: label(route.model),
    actualModel: label(actualModel),
    fallback: route.model !== actualModel,
    inputTokens: usage.input,
    outputTokens: usage.output,
    elapsedMs: Math.max(0, Math.round(elapsedMs)),
  };
}
