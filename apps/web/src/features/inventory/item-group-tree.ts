import type { ItemGroup, ItemGroupCount } from "./use-items";

// Each server bucket counts only direct assignments. Accumulate child totals
// once, bottom up, regardless of the order in which the API returned groups.
export function itemGroupTree(groups: readonly ItemGroup[], counts: readonly ItemGroupCount[]) {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const children = new Map<string | null, ItemGroup[]>();
  const direct = new Map(counts.map((row) => [row.groupId, row.count]));
  const totals = new Map(direct);
  for (const group of groups) {
    const parent = group.parentId && byId.has(group.parentId) ? group.parentId : null;
    const siblings = children.get(parent) ?? [];
    siblings.push(group);
    children.set(parent, siblings);
  }
  const ordered = [...(children.get(null) ?? [])];
  for (const group of ordered) {
    for (const child of children.get(group.id) ?? []) ordered.push(child);
  }
  for (const group of ordered.reverse()) {
    if (group.parentId) {
      totals.set(group.parentId, (totals.get(group.parentId) ?? 0) + (totals.get(group.id) ?? 0));
    }
  }
  function trail(id: string | null): ItemGroup[] {
    const path: ItemGroup[] = [];
    let group = id ? byId.get(id) : undefined;
    while (group && path.length < groups.length) {
      path.push(group);
      group = group.parentId ? byId.get(group.parentId) : undefined;
    }
    return path.reverse();
  }
  return { byId, children, direct, totals, trail };
}
