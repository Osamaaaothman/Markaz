type Key = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey" | "isComposing">;

// The Arabic 101 layout sends ن for the physical K key. Some keyboards omit code.
export function isSearchShortcut(event: Key): boolean {
  return (event.ctrlKey || event.metaKey) &&
    !event.altKey && !event.shiftKey && !event.isComposing &&
    (event.code === "KeyK" || event.key.toLowerCase() === "k" || event.key === "ن");
}
