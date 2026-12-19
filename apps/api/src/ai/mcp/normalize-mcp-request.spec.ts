import { z } from "zod";
import { normalizeMcpRequest } from "./normalize-mcp-request.js";

const decimal = z.string().regex(/^\d{1,15}(\.\d{1,4})?$/);
const read = z.object({ limit: z.number().int().min(1).max(25), from: z.iso.date() });
const write = z.object({ partyId: z.string(), lines: z.array(z.object({ unitPrice: decimal })) });
const inputs = new Map<string, z.ZodType>([["read", read], ["write", write]]);
function call(name: string, args: unknown, id: string | number = 0) {
  return { jsonrpc: "2.0", method: "tools/call", id, params: { name, arguments: args, _meta: { progressToken: "client" } } };
}

describe("MCP tool arguments before transport validation", () => {
  it("normalizes a permitted read without modifying the original request", () => {
    const original = call("read", { limit: "١٠", from: "2026-12-19," });
    const copy = structuredClone(original);
    const result = normalizeMcpRequest(original, inputs);
    expect(result).toEqual(call("read", { limit: 10, from: "2026-12-19" }));
    expect(original).toEqual(copy);
  });

  it("handles mixed batches in order and leaves protected or non-ERP calls untouched", () => {
    const batch = [
      call("write", { partyId: "$ref:c1.id", lines: [{ unitPrice: "١٬٢٣٤٫٥٠" }] }, "w1"),
      call("forbidden", { limit: "2" }, 2),
      call("markaz_action_status", { id: "c1", waitSeconds: "10" }, 3),
      { jsonrpc: "2.0", method: "tools/list", id: 4 },
      call("read", { from: "2026-12-19،", limit: "25" }, 5),
    ];
    const copy = structuredClone(batch);
    const result = normalizeMcpRequest(batch, inputs);
    expect(result).toEqual([
      call("write", { partyId: "$ref:c1.id", lines: [{ unitPrice: "1234.50" }] }, "w1"),
      batch[1], batch[2], batch[3],
      call("read", { from: "2026-12-19", limit: 25 }, 5),
    ]);
    expect(batch).toEqual(copy);
    expect(normalizeMcpRequest(batch[0], new Map([["read", read]]))).toBe(batch[0]);
  });

  it("ignores non-calls, notifications and malformed payloads without fabricating required values", () => {
    const request = call("read", { limit: "5" });
    for (const body of [
      undefined, null, "input", false, { ...request, id: undefined }, { ...request, jsonrpc: "1.0" },
      { ...request, method: "initialize" }, { ...request, params: null }, call("read", []), call("read", null),
      call("not_registered", { limit: "5" }),
    ]) expect(normalizeMcpRequest(body, inputs)).toBe(body);
    expect(normalizeMcpRequest([null, [request]], inputs)).toEqual([null, [request]]);
  });

  it("leaves unsafe monetary values to fail the SDK schema and does not invoke a tool or refinement", () => {
    const refine = jest.fn(() => true);
    const scoped = new Map([["write", write.refine(refine)]]);
    const original = call("write", { partyId: "0001", lines: [{ unitPrice: 6.75 }, { unitPrice: 0.1 + 0.2 }] });
    const normalized = call("write", { partyId: "0001", lines: [{ unitPrice: "6.75" }, { unitPrice: 0.1 + 0.2 }] });
    expect(normalizeMcpRequest(original, scoped)).toEqual(normalized);
    expect(refine).not.toHaveBeenCalled();
    expect(write.safeParse(normalized.params.arguments).success).toBe(false);
  });
});
