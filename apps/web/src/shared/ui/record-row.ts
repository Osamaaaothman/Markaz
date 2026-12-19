import type { KeyboardEvent, MouseEvent } from "react";
import type { DataTableRowClickEvent } from "primereact/datatable";

const controls = [
  "a", "button", "input", "textarea", "select", "label", "summary", "audio", "video",
  '[contenteditable]:not([contenteditable="false"])', '[role="button"]', '[role="link"]',
  '[role="checkbox"]', '[role="switch"]', '[role="radio"]', '[role="combobox"]', '[role="menuitem"]',
  ".p-checkbox", ".p-radiobutton", ".p-selection-column", ".p-dropdown", ".p-row-toggler",
  ".p-treetable-toggler", ".p-inputswitch", ".p-button", "[data-row-action]",
].join(",");

export function shouldOpenRecord(event: MouseEvent): boolean {
  if (event.defaultPrevented || event.button !== 0 || event.detail > 1 ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  const target = event.target as Element;
  const row = event.currentTarget;
  if (!row.contains(target) || target.closest("tr, [data-record-container]") !== row || target.closest(controls)) return false;
  const selection = row.ownerDocument.getSelection();
  return !selection || selection.isCollapsed || (!row.contains(selection.anchorNode) && !row.contains(selection.focusNode));
}

export function activateRecord(event: KeyboardEvent<HTMLElement>): void {
  if (event.defaultPrevented || event.target !== event.currentTarget ||
      (event.key !== "Enter" && event.key !== " ") ||
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  // Capture before PrimeReact's own selection key handler. Keyboard and pointer then share the
  // same click path even in grids that also have a checkbox column.
  event.preventDefault();
  event.stopPropagation();
  if (!event.repeat) event.currentTarget.click();
}

export const recordRowProps = {
  className: "mk-record-row",
  tabIndex: 0,
  onKeyDownCapture: activateRecord,
};

export function recordRows(open: ((event: DataTableRowClickEvent) => void) | undefined) {
  return open ? {
    pt: { bodyRow: recordRowProps },
    onRowClick: (event: DataTableRowClickEvent) => {
      if (shouldOpenRecord(event.originalEvent)) open(event);
    },
  } : {};
}

// Reuse an explicitly marked detail link on report tables so routing (including router state)
// is identical from the link and the row. Never choose a random action in an actions column.
export function openLinkedRecord(event: MouseEvent): void {
  if (shouldOpenRecord(event)) event.currentTarget.querySelector<HTMLElement>("[data-record-link]")?.click();
}

// Some reports mix real records and calculated totals, or restrict links by permission.
export const linkedRecords = {
  pt: { bodyRow: {
    onKeyDownCapture: activateRecord,
    ref: (row: HTMLTableRowElement | null) => {
      if (!row) return;
      const active = !!row.querySelector("[data-record-link]");
      row.classList.toggle("mk-record-row", active);
      if (active) row.tabIndex = 0;
      else row.removeAttribute("tabindex");
    },
  } },
  onRowClick: ({ originalEvent }: DataTableRowClickEvent) => openLinkedRecord(originalEvent),
};
