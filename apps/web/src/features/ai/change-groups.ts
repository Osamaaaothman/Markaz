import type { ChangeItem, ChatMessage } from "./ai-api";

interface Group {
  messageId: string;
  keys: string[];
  pending: boolean;
}

// Show a review once, on its latest proposal. External MCP calls arrive as
// assistant messages without a user turn, so adjacency alone cannot join them.
export function groupChanges(messages: ChatMessage[]): Map<string, ChangeItem[]> {
  const groups = new Map<string, ChangeItem[]>();
  const owner = new Map<string, Group>();
  let afterPrompt = false;
  let previous: Group | undefined;

  for (const message of messages) {
    if (message.role !== "assistant") {
      afterPrompt = message.role === "user";
      previous = undefined;
      continue;
    }
    if (!message.changes.length) continue;

    const linked = new Set<Group>();
    for (const change of message.changes) {
      for (const key of change.dependsOn) {
        const parent = owner.get(key);
        if (parent) linked.add(parent);
      }
    }
    // An explicit link to an older request takes precedence over adjacency.
    if (!linked.size && afterPrompt && previous && !previous.pending) linked.add(previous);

    // Reuse one group and move any other parents into it when a step needs both.
    const group: Group = linked.values().next().value ?? { messageId: message.id, keys: [], pending: false };
    for (const parent of linked) {
      groups.delete(parent.messageId);
      if (parent === group) continue;
      group.pending ||= parent.pending;
      group.keys.push(...parent.keys);
      for (const key of parent.keys) owner.set(key, group);
    }
    for (const change of message.changes) {
      group.keys.push(change.key);
      group.pending ||= change.status === "PROPOSED";
      owner.set(change.key, group);
    }
    group.messageId = message.id;
    groups.set(message.id, []);
    previous = group;
  }

  // Keep the original chronology even if several parents were linked out of order.
  for (const message of messages) {
    for (const change of message.changes) {
      const group = owner.get(change.key);
      if (group) groups.get(group.messageId)?.push(change);
    }
  }
  return groups;
}
