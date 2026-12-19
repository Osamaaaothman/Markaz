import { AIMessage, HumanMessage, ToolMessage } from "@langchain/core/messages";
import { fromStored, toStored, trimHistory, shrinkOldToolResults } from "./history.js";
import { compactionCut, estimateTokens, summarizeForCompaction } from "./graph/compaction.js";
import { ScriptedChatModel } from "./testing/scripted-model.js";

describe("shrinkOldToolResults", () => {
  it("shortens earlier turns' tool data and leaves the current turn whole", () => {
    const big = "x".repeat(5000);
    const out = shrinkOldToolResults([
      new HumanMessage("first"),
      new AIMessage({ content: "", tool_calls: [{ id: "a", name: "t", args: {} }] }),
      new ToolMessage({ content: big, tool_call_id: "a", name: "t" }),
      new AIMessage("answer"),
      new HumanMessage("second"),
      new AIMessage({ content: "", tool_calls: [{ id: "b", name: "t", args: {} }] }),
      new ToolMessage({ content: big, tool_call_id: "b", name: "t" }),
    ]);
    const old = out[2] as ToolMessage;
    expect((old.content as string).length).toBeLessThan(800);
    expect(old.tool_call_id).toBe("a");
    expect((old.content as string)).toContain("call the tool again");
    expect(((out[6] as ToolMessage).content as string)).toHaveLength(5000);
  });
});

function exchange(n: number, result = "found") {
  const id = "call_" + n;
  return [
    new HumanMessage("question " + n),
    new AIMessage({ content: "", tool_calls: [{ id, name: "lookup", args: { query: "s" } }] }),
    new ToolMessage({ content: result, tool_call_id: id, name: "lookup" }),
    new AIMessage("answer " + n),
  ];
}

describe("history after a summary attempt", () => {
  const exchanges = (n: number) => Array.from({ length: n }, (_, i) => exchange(i + 1)).flat();

  it("triggers compaction before a short 40-row history would lose the original question", () => {
    const history = fromStored(toStored(exchanges(10)));
    expect(compactionCut(history.slice(0, 39))).toBeNull();
    const cut = compactionCut(history);
    if (!cut) throw new Error("Expected a safe summary cut");
    expect(history[cut]?.getType()).toBe("human");
    expect(history.slice(0, cut).at(-1)?.content).toBe("answer 4");
    expect(history.slice(cut)[0]?.content).toBe("question 5");
  });

  it("retains the original question on a provider failure instead of silently trimming it", async () => {
    const history = exchanges(12);
    const cut = compactionCut(history);
    if (!cut) throw new Error("Expected a safe summary cut");
    const provider = new ScriptedChatModel([]);
    jest.spyOn(provider, "invoke").mockRejectedValueOnce(new Error("busy"));
    const onUsage = jest.fn();
    await expect(summarizeForCompaction(provider, null, history.slice(0, cut), undefined, onUsage)).rejects.toThrow("busy");
    expect(onUsage).not.toHaveBeenCalled();
    const next = [...history, new HumanMessage("continue")];
    const retained = trimHistory(shrinkOldToolResults(next));
    expect(retained).toHaveLength(49);
    expect(retained[0]?.content).toBe("question 1");
    expect(retained.at(-1)?.content).toBe("continue");
  });

  it("accounts for provider usage even when blank output cannot advance the summary cursor", async () => {
    const provider = new ScriptedChatModel([{ text: "  " }]);
    const charges: Array<{ input: number; output: number }> = [];
    const summary = await summarizeForCompaction(provider, "older facts", exchange(1), undefined, async (usage) => {
      await Promise.resolve();
      charges.push(usage);
    });
    expect(summary).toBe("");
    expect(charges).toEqual([{ input: 10, output: 5 }]);
  });

  it("drops complete oldest turns under actual budget pressure, never orphaning tool results", () => {
    const current = new HumanMessage("continue");
    const last = [...exchange(2), current];
    const history = [...exchange(1, "x".repeat(10_000)), ...last];
    const limits = { maxTokens: estimateTokens(last), keepRecentTokens: 20 };
    expect(trimHistory(history, limits)).toEqual(last);
    expect(trimHistory(history, { ...limits, maxTokens: limits.maxTokens - 1 })).toEqual([current]);
    expect(trimHistory(history, 7)).toEqual(last);
    expect(trimHistory(history, 4)).toEqual([current]);
  });

  it("keeps one oversized current turn intact even when it contains more than 40 tool messages", () => {
    const turn = [new HumanMessage("only question"), ...exchanges(14).filter((m) => m.getType() !== "human")];
    const limits = { maxTokens: 10, keepRecentTokens: 5 };
    expect(compactionCut(turn, limits)).toBeNull();
    expect(trimHistory(turn, limits)).toEqual(turn);
    expect(trimHistory([], limits)).toEqual([]);
  });

  it("does not charge base64 as text and discard the receipt a follow-up refers to", () => {
    const file = new HumanMessage({ content: [
      { type: "text", text: "read my receipt" },
      { type: "image", source_type: "base64", mime_type: "image/png", data: "x".repeat(160_000) },
    ] });
    const messages = [file, new AIMessage("which line?"), new HumanMessage("the second")];
    expect(trimHistory(messages)).toEqual(messages);
    expect(estimateTokens(messages)).toBeLessThan(1000);
  });
});
