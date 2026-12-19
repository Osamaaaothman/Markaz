import { type BaseMessage, mapChatMessagesToStoredMessages, mapStoredMessagesToChatMessages, type StoredMessage, ToolMessage } from "@langchain/core/messages";
import { DEFAULT_COMPACTION, estimateTokens, type CompactionLimits } from "./graph/compaction.js";

// LangChain's own (de)serialisation, so provider extras survive a round trip through the database
// (Gemini 3 rejects a follow-up turn if the "thought signature" of an earlier tool call is lost).
export function toStored(messages: readonly BaseMessage[]): StoredMessage[] {
  return mapChatMessagesToStoredMessages([...messages]);
}

export function fromStored(stored: readonly unknown[]): BaseMessage[] {
  return mapStoredMessagesToChatMessages(stored as StoredMessage[]);
}

// Apply after shortening old tool results. A failed summary (or a resumed
// request with no compaction pass) must not discard short exchanges just
// because there were 40 internal rows. The newest turn stays intact even
// when it alone exceeds the budget. An explicit number remains a row cap.
export function trimHistory(messages: readonly BaseMessage[], limits: CompactionLimits | number = DEFAULT_COMPACTION): BaseMessage[] {
  if (typeof limits === "number") {
    if (messages.length <= limits) return [...messages];
    let first = messages.length - limits;
    while (first < messages.length && messages[first]?.getType() !== "human") first++;
    return messages.slice(first);
  }
  let remaining = limits.maxTokens;
  let start = messages.length;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!;
    remaining -= estimateTokens([message]);
    if (remaining < 0 && start < messages.length) break;
    // A tool result must travel with its model call. Never start between them.
    if (message.getType() === "human") start = i;
  }
  return messages.slice(start);
}

// Data a tool returned in an EARLIER turn was already used for that turn's answer, yet it would be
// resent in full (up to 12k characters each) on every later call. Keep only its start; the model can
// call the tool again whenever it needs the full data. Results of the current turn are untouched.
export const OLD_RESULT_CHARS = 600;

export function shrinkOldToolResults(messages: readonly BaseMessage[], keep = OLD_RESULT_CHARS): BaseMessage[] {
  let lastHuman = -1;
  messages.forEach((m, i) => { if (m.getType() === "human") lastHuman = i; });
  return messages.map((m, i) => {
    if (i >= lastHuman || !(m instanceof ToolMessage) || typeof m.content !== "string" || m.content.length <= keep) return m;
    return new ToolMessage({
      content: `${m.content.slice(0, keep)}… [earlier result shortened; call the tool again for the full data]`,
      tool_call_id: m.tool_call_id,
      ...(m.name ? { name: m.name } : {}),
      ...(m.id ? { id: m.id } : {}),
    });
  });
}
