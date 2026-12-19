import { Prisma } from "@erp/db";
import { DOMParser } from "@xmldom/xmldom";

// The few DOM members used here; core compiles without the browser DOM library.
interface XmlElement {
  readonly textContent: string | null;
  getElementsByTagNameNS(namespace: string, localName: string): ArrayLike<XmlElement>;
}

// Pure parsers: file content in, normalised statement out. Formats other than CSV/XLSX are
// built from their published specifications and are NOT yet verified against real Saudi bank
// exports (tasks/50-more-suggestions/BLOCKERS.md).

export type StatementFormat = "CSV" | "OFX" | "MT940" | "CAMT053";

export interface ParsedStatementLine {
  readonly date: string; // YYYY-MM-DD
  readonly amount: string; // signed decimal; positive = money in
  readonly description: string;
  readonly reference: string | null;
}

export interface ParsedStatement {
  readonly lines: readonly ParsedStatementLine[];
  readonly openingBalance: string | null;
  readonly closingBalance: string | null;
}

export class StatementParseError extends Error {
  constructor(
    readonly code: "INVALID_FILE" | "INVALID_DATE" | "INVALID_AMOUNT" | "NO_LINES" | "MAPPING_INCOMPLETE" | "TOO_MANY_LINES",
    readonly row?: number,
  ) {
    super(row === undefined ? code : `${code} at row ${row}`);
    this.name = "StatementParseError";
  }
}

export type DateOrder = "YMD" | "DMY" | "MDY";

export interface CsvColumnMapping {
  readonly date: string;
  readonly dateOrder: DateOrder;
  // Either one signed column, or a debit (money out) and credit (money in) pair.
  readonly amount?: string | undefined;
  readonly moneyIn?: string | undefined;
  readonly moneyOut?: string | undefined;
  readonly description: string;
  readonly reference?: string | undefined;
  readonly balance?: string | undefined;
  readonly decimalSeparator?: "." | "," | undefined;
}

export const MAX_STATEMENT_LINES = 5000;

const arabicDigits = (text: string): string =>
  text.replace(/[٠-٩۰-۹]/g, (d) => String((d.charCodeAt(0) & 0xf))).replace(/٫/g, ".").replace(/٬/g, ",");

function isoDate(year: number, month: number, day: number, row?: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (year < 1990 || year > 2200 || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new StatementParseError("INVALID_DATE", row);
  }
  return date.toISOString().slice(0, 10);
}

export function parseDate(text: string, order: DateOrder, row?: number): string {
  // XLSX date cells arrive as ISO timestamps from the browser worker.
  const iso = /^(\d{4})-(\d{2})-(\d{2})T/.exec(text.trim());
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]), row);
  const parts = arabicDigits(text.trim()).split(/[-/.\s]+/).filter(Boolean);
  if (parts.length < 3 || !parts.slice(0, 3).every((p) => /^\d+$/.test(p))) throw new StatementParseError("INVALID_DATE", row);
  const [a, b, c] = parts.map(Number) as [number, number, number];
  const full = (y: number): number => (y < 100 ? 2000 + y : y);
  if (order === "YMD") return isoDate(full(a), b, c, row);
  if (order === "DMY") return isoDate(full(c), b, a, row);
  return isoDate(full(c), a, b, row);
}

// Accepts "1,234.50", "(12.00)", "-12", "12.00-", "SAR 5". Never goes through a JS float.
export function parseAmount(text: string, decimalSeparator: "." | "," = ".", row?: number): Prisma.Decimal | null {
  let value = arabicDigits(text).replace(/[\s ‎‏]|SAR|SR|ر\.س/gi, "");
  if (value === "" || value === "-") return null;
  let negative = false;
  if (/^\(.*\)$/.test(value)) {
    negative = true;
    value = value.slice(1, -1);
  }
  if (value.endsWith("-")) {
    negative = true;
    value = value.slice(0, -1);
  }
  if (value.startsWith("-")) {
    negative = !negative;
    value = value.slice(1);
  } else if (value.startsWith("+")) value = value.slice(1);
  value = decimalSeparator === "," ? value.replace(/\./g, "").replace(",", ".") : value.replace(/,/g, "");
  if (!/^\d{1,15}(\.\d{0,4})?$|^\.\d{1,4}$/.test(value)) throw new StatementParseError("INVALID_AMOUNT", row);
  const decimal = new Prisma.Decimal(value);
  return negative ? decimal.negated() : decimal;
}

function finish(lines: ParsedStatementLine[], openingBalance: string | null, closingBalance: string | null): ParsedStatement {
  if (!lines.length) throw new StatementParseError("NO_LINES");
  if (lines.length > MAX_STATEMENT_LINES) throw new StatementParseError("TOO_MANY_LINES");
  return { lines, openingBalance, closingBalance };
}

export function parseCsvRows(rows: readonly Readonly<Record<string, string>>[], mapping: CsvColumnMapping): ParsedStatement {
  if (!mapping.date || !mapping.description || !(mapping.amount || (mapping.moneyIn && mapping.moneyOut))) {
    throw new StatementParseError("MAPPING_INCOMPLETE");
  }
  const separator = mapping.decimalSeparator ?? ".";
  const lines: ParsedStatementLine[] = [];
  const balances: { date: string; balance: Prisma.Decimal; amount: Prisma.Decimal }[] = [];
  rows.forEach((row, index) => {
    const rowNumber = index + 2;
    const cell = (name: string | undefined): string => (name ? (row[name] ?? "").trim() : "");
    const dateText = cell(mapping.date);
    const amount = mapping.amount
      ? parseAmount(cell(mapping.amount), separator, rowNumber)
      : (() => {
          const moneyIn = parseAmount(cell(mapping.moneyIn), separator, rowNumber);
          const moneyOut = parseAmount(cell(mapping.moneyOut), separator, rowNumber);
          if (!moneyIn && !moneyOut) return null;
          return (moneyIn?.abs() ?? new Prisma.Decimal(0)).minus(moneyOut?.abs() ?? new Prisma.Decimal(0));
        })();
    // Footer and "balance brought forward" rows carry no movement.
    if (!amount || amount.isZero()) return;
    const date = parseDate(dateText, mapping.dateOrder, rowNumber);
    lines.push({ date, amount: amount.toFixed(4), description: cell(mapping.description).slice(0, 500), reference: cell(mapping.reference).slice(0, 100) || null });
    const balance = mapping.balance ? parseAmount(cell(mapping.balance), separator, rowNumber) : null;
    if (balance) balances.push({ date, balance, amount });
  });
  // A running-balance column gives both ends; banks export oldest-first or newest-first.
  let opening: string | null = null;
  let closing: string | null = null;
  if (balances.length && balances.length === lines.length) {
    const newestFirst = balances[0]!.date > balances[balances.length - 1]!.date;
    const ordered = newestFirst ? [...balances].reverse() : balances;
    opening = ordered[0]!.balance.minus(ordered[0]!.amount).toFixed(4);
    closing = ordered[ordered.length - 1]!.balance.toFixed(4);
  }
  return finish(lines, opening, closing);
}

// SWIFT MT940: :60F:/:62F: balances, :61: statement line, :86: information to account owner.
export function parseMt940(content: string): ParsedStatement {
  const fields: { tag: string; value: string }[] = [];
  for (const raw of content.split(/\r?\n/)) {
    const match = /^:(\d{2}[A-Z]?):(.*)$/.exec(raw);
    if (match) fields.push({ tag: match[1]!, value: match[2]! });
    else if (fields.length && raw !== "-" && !raw.startsWith("-}") && !raw.startsWith("{")) fields[fields.length - 1]!.value += `\n${raw}`;
  }
  const mtAmount = (text: string): Prisma.Decimal => new Prisma.Decimal(text.replace(",", ".").replace(/\.$/, ""));
  const balance = (value: string): string => {
    const match = /^([CD])\d{6}[A-Z]{3}([\d,]+)/.exec(value);
    if (!match) throw new StatementParseError("INVALID_AMOUNT");
    const amount = mtAmount(match[2]!);
    return (match[1] === "D" ? amount.negated() : amount).toFixed(4);
  };
  const lines: ParsedStatementLine[] = [];
  let opening: string | null = null;
  let closing: string | null = null;
  fields.forEach((field, index) => {
    if (field.tag === "60F" && opening === null) opening = balance(field.value);
    else if (field.tag === "62F") closing = balance(field.value);
    else if (field.tag === "61") {
      const [first = "", supplementary = ""] = field.value.split("\n");
      const match = /^(\d{2})(\d{2})(\d{2})(?:\d{4})?(RC|RD|C|D)[A-Z]?([\d]+,\d*)[A-Z][A-Z0-9]{3}([^/]*)(?:\/\/(.*))?$/.exec(first.trim());
      if (!match) throw new StatementParseError("INVALID_FILE");
      const [, yy, mm, dd, mark, amountText, customerRef, bankRef] = match;
      // RC reverses a credit (money out); RD reverses a debit (money in).
      const moneyIn = mark === "C" || mark === "RD";
      const amount = mtAmount(amountText!);
      if (amount.isZero()) return;
      const info = fields[index + 1]?.tag === "86" ? fields[index + 1]!.value.replace(/\n/g, " ").trim() : "";
      const reference = customerRef && customerRef !== "NONREF" ? customerRef.trim() : (bankRef?.trim() ?? "");
      lines.push({
        date: isoDate(2000 + Number(yy), Number(mm), Number(dd)),
        amount: (moneyIn ? amount : amount.negated()).toFixed(4),
        description: (info || supplementary.trim() || reference).slice(0, 500),
        reference: reference.slice(0, 100) || null,
      });
    }
  });
  return finish(lines, opening, closing);
}

// OFX 1.x is SGML (leaf tags are not closed); 2.x is XML. Reading "value up to the next <" covers both.
export function parseOfx(content: string): ParsedStatement {
  const value = (block: string, tag: string): string => new RegExp(`<${tag}>([^<\\r\\n]*)`, "i").exec(block)?.[1]?.trim() ?? "";
  const unescape = (text: string): string => text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const lines: ParsedStatementLine[] = [];
  for (const chunk of content.split(/<STMTTRN>/i).slice(1)) {
    const block = chunk.split(/<\/STMTTRN>|<\/BANKTRANLIST>/i)[0]!;
    const posted = /^(\d{4})(\d{2})(\d{2})/.exec(value(block, "DTPOSTED"));
    const amount = parseAmount(value(block, "TRNAMT"));
    if (!posted) throw new StatementParseError("INVALID_DATE");
    if (!amount || amount.isZero()) continue;
    const description = [value(block, "NAME"), value(block, "MEMO")].filter(Boolean).map(unescape).join(" ");
    const reference = value(block, "CHECKNUM") || value(block, "REFNUM") || value(block, "FITID");
    lines.push({
      date: isoDate(Number(posted[1]), Number(posted[2]), Number(posted[3])),
      amount: amount.toFixed(4),
      description: description.slice(0, 500),
      reference: reference.slice(0, 100) || null,
    });
  }
  const ledger = /<LEDGERBAL>([\s\S]*?)(<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>)/i.exec(content)?.[1];
  const closing = ledger ? (parseAmount(value(ledger, "BALAMT"))?.toFixed(4) ?? null) : null;
  return finish(lines, null, closing);
}

// ISO 20022 camt.053 (BkToCstmrStmt).
export function parseCamt053(content: string): ParsedStatement {
  // A DTD has no place in a bank statement and is the entity-expansion attack vector.
  if (/<!DOCTYPE|<!ENTITY/i.test(content)) throw new StatementParseError("INVALID_FILE");
  // xmldom 0.8 reports some malformed input only as a warning, so a warning is a failure too.
  const fail = (): never => {
    throw new StatementParseError("INVALID_FILE");
  };
  const document = new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(content, "text/xml") as unknown as {
    readonly documentElement: XmlElement | null;
  };
  const all = (node: XmlElement, name: string): XmlElement[] => Array.from(node.getElementsByTagNameNS("*", name));
  const text = (node: XmlElement | undefined, ...path: string[]): string => {
    let current = node;
    for (const name of path) current = current ? all(current, name)[0] : undefined;
    return current?.textContent?.trim() ?? "";
  };
  const root = document.documentElement;
  if (!root) throw new StatementParseError("INVALID_FILE");
  const signed = (node: XmlElement): Prisma.Decimal => {
    const amount = parseAmount(text(node, "Amt"));
    if (!amount) throw new StatementParseError("INVALID_AMOUNT");
    return text(node, "CdtDbtInd") === "DBIT" ? amount.negated() : amount;
  };
  let opening: string | null = null;
  let closing: string | null = null;
  for (const balance of all(root, "Bal")) {
    const code = text(balance, "Tp", "CdOrPrtry", "Cd");
    if (code === "OPBD" || (code === "PRCD" && opening === null)) opening = signed(balance).toFixed(4);
    if (code === "CLBD") closing = signed(balance).toFixed(4);
  }
  const lines: ParsedStatementLine[] = [];
  for (const entry of all(root, "Ntry")) {
    // Pending entries are not on the booked statement yet.
    const status = text(entry, "Sts", "Cd") || text(entry, "Sts");
    if (status && status !== "BOOK") continue;
    const amount = signed(entry);
    if (amount.isZero()) continue;
    const date = (text(entry, "BookgDt", "Dt") || text(entry, "BookgDt", "DtTm") || text(entry, "ValDt", "Dt")).slice(0, 10);
    const remittance = all(entry, "Ustrd").map((n) => n.textContent?.trim() ?? "").filter(Boolean).join(" ");
    const endToEnd = text(entry, "EndToEndId");
    const reference = endToEnd && endToEnd !== "NOTPROVIDED" ? endToEnd : text(entry, "AcctSvcrRef");
    lines.push({
      date: parseDate(date, "YMD"),
      amount: amount.toFixed(4),
      description: (remittance || text(entry, "AddtlNtryInf") || reference).slice(0, 500),
      reference: reference.slice(0, 100) || null,
    });
  }
  return finish(lines, opening, closing);
}
