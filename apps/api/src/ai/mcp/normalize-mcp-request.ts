import { normalizeToolArgs } from "@erp/ai";
import type { z } from "zod";

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// The SDK validates arguments before entering a registered callback. Only
// normalize the inputs of ERP tools registered for this request's identity.
// The SDK still owns protocol validation and dispatch of every batch entry.
export function normalizeMcpRequest(body: unknown, inputs: ReadonlyMap<string, z.ZodType>): unknown {
  function normalizeCall(call: unknown): unknown {
    if (!isRecord(call) || call["jsonrpc"] !== "2.0" || call["method"] !== "tools/call") return call;
    if (typeof call["id"] !== "string" && !Number.isSafeInteger(call["id"])) return call;
    const params = call["params"];
    if (!isRecord(params) || typeof params["name"] !== "string" || !isRecord(params["arguments"])) return call;
    const schema = inputs.get(params["name"]);
    if (!schema) return call;
    const args = normalizeToolArgs(schema, params["arguments"]);
    return { ...call, params: { ...params, arguments: args } };
  }
  return Array.isArray(body) ? body.map(normalizeCall) : normalizeCall(body);
}
