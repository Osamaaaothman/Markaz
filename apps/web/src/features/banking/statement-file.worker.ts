import { readSheet } from "read-excel-file/web-worker";
import { csvRows } from "../../shared/ui/imports/import-table";

export interface StatementTable {
  readonly headers: string[];
  readonly rows: Record<string, string>[];
}

const text = (value: unknown): string => {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean" ? String(value) : "";
};

self.onmessage = async (event: MessageEvent<File>) => {
  try {
    const file = event.data;
    if (file.size > 2 * 1024 * 1024) throw new Error("FILE_LIMIT");
    const table: unknown[][] = file.name.toLowerCase().endsWith(".xlsx")
      ? await readSheet(file, 1, { parseNumber: (value) => value })
      : csvRows(await file.text());
    // Banks often print an account summary above the table: the header is the first widest row.
    const filled = table.slice(0, 30).map((row) => row.filter((cell) => text(cell).trim()).length);
    const headerIndex = filled.indexOf(Math.max(...filled));
    const cells = table[headerIndex] ?? [];
    const headers = cells.map((cell, i) => text(cell).trim() || `#${i + 1}`).map((name, i, all) => (all.indexOf(name) === i ? name : `${name} (${i + 1})`));
    const rows = table
      .slice(headerIndex + 1)
      .filter((row) => row.some((cell) => text(cell).trim()))
      .map((row) => Object.fromEntries(headers.map((header, i) => [header, text(row[i]).slice(0, 500)])));
    if (!rows.length || rows.length > 5000 || headers.length > 40) throw new Error("FILE_LIMIT");
    self.postMessage({ table: { headers, rows } satisfies StatementTable });
  } catch (error) {
    self.postMessage({ error: error instanceof Error && error.message === "FILE_LIMIT" ? "FILE_LIMIT" : "INVALID_FILE" });
  }
};
