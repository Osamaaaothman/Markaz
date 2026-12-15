import type { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAuditLogger } from "../contracts.js";

// How a document number reads: <prefix>[-<branch code>]-<year>-<sequence>. The year part is always there because the
// sequence restarts each fiscal year, so without it next year's first number would repeat this year's and could not be
// saved. The sequence itself stays in document_number_series, so gaplessness is untouched.
export const YEAR_STYLES = ["FISCAL", "YYYY", "YY"] as const;
export type YearStyle = (typeof YEAR_STYLES)[number];

// Every document type numbered through allocateDocumentNumber. `table` groups the types whose numbers share one unique
// index, so two of them may never be given the same prefix.
export const NUMBERED_DOCUMENTS = {
  quotation: { prefix: "QUO", table: "quotations" },
  sales_order: { prefix: "SO", table: "sales_orders" },
  goods_delivery_note: { prefix: "DN", table: "goods_delivery_notes" },
  sales_invoice_no: { prefix: "INV", table: "sales_invoices" },
  sales_credit_note_no: { prefix: "CN", table: "sales_invoices" },
  sales_debit_note_no: { prefix: "SDN", table: "sales_invoices" },
  purchase_request: { prefix: "PRQ", table: "purchase_requests" },
  purchase_order: { prefix: "PO", table: "purchase_orders" },
  goods_receipt: { prefix: "GRN", table: "goods_receipts" },
  supplier_invoice_no: { prefix: "SI", table: "supplier_invoices" },
  supplier_debit_note_no: { prefix: "DN", table: "supplier_invoices" },
  stock_issue: { prefix: "SI", table: "stock_issues" },
  payment_receipt_no: { prefix: "RCT", table: "payments" },
  payment_out_no: { prefix: "PAY", table: "payments" },
  cash_expense_no: { prefix: "CEX", table: "cash_expenses" },
  payroll_run_no: { prefix: "PYR", table: "payroll_runs" },
  salary_advance_no: { prefix: "ADV", table: "salary_advances" },
  salary_advance_repayment_no: { prefix: "ARP", table: "salary_advance_repayments" },
  eosb_settlement_no: { prefix: "EOS", table: "eosb_settlements" },
  hr_salary_payment_no: { prefix: "SPY", table: "hr_payments" },
  hr_gosi_payment_no: { prefix: "GPY", table: "hr_payments" },
  hr_eosb_payment_no: { prefix: "EPY", table: "hr_payments" },
  depreciation_run_no: { prefix: "DEP", table: "depreciation_runs" },
  fixed_asset_disposal_no: { prefix: "FAD", table: "fixed_asset_disposals" },
  pos_session_no: { prefix: "PS", table: "pos_sessions" },
} as const;

export type NumberedDocumentType = keyof typeof NUMBERED_DOCUMENTS;

export interface NumberFormat {
  readonly prefix: string;
  readonly branchCode: string | null;
  readonly yearStyle: YearStyle;
  readonly padding: number;
}

export const DEFAULT_PADDING = 6;

export function numberPrefix(format: Pick<NumberFormat, "prefix" | "branchCode" | "yearStyle">, fiscalYear: string): string {
  const digits = /\d{4}/.exec(fiscalYear)?.[0];
  const year = format.yearStyle === "FISCAL" || !digits ? fiscalYear : format.yearStyle === "YY" ? digits.slice(2) : digits;
  return `${[format.prefix, format.branchCode, year].filter(Boolean).join("-")}-`;
}

export class NumberFormatError extends Error {
  constructor(
    readonly code: "UNKNOWN_DOCUMENT_TYPE" | "INVALID_FORMAT" | "PREFIX_IN_USE",
    message: string,
  ) {
    super(message);
    this.name = "NumberFormatError";
  }
}

export interface NumberFormatEntry extends NumberFormat {
  readonly documentType: NumberedDocumentType;
  readonly customised: boolean;
  // What the next document would be numbered in the given fiscal year.
  readonly preview: string;
}

const CODE = /^[A-Z0-9]{1,10}$/;

export class NumberFormatService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  async list(companyId: string, fiscalYear: string): Promise<NumberFormatEntry[]> {
    const [formats, series] = await Promise.all([
      this.prisma.documentNumberFormat.findMany({ where: { companyId } }),
      this.prisma.documentNumberSeries.findMany({ where: { companyId, fiscalYear } }),
    ]);
    const stored = new Map(formats.map((f) => [f.documentType, f]));
    const last = new Map(series.map((s) => [s.documentType, s.lastNumber]));
    return (Object.keys(NUMBERED_DOCUMENTS) as NumberedDocumentType[]).map((documentType) => {
      const row = stored.get(documentType);
      const format: NumberFormat = row
        ? { prefix: row.prefix, branchCode: row.branchCode, yearStyle: row.yearStyle as YearStyle, padding: row.padding }
        : { prefix: NUMBERED_DOCUMENTS[documentType].prefix, branchCode: null, yearStyle: "FISCAL", padding: DEFAULT_PADDING };
      const preview = `${numberPrefix(format, fiscalYear)}${String((last.get(documentType) ?? 0) + 1).padStart(format.padding, "0")}`;
      return { documentType, ...format, customised: row !== undefined, preview };
    });
  }

  // Applies to the next number only; numbers already given never change.
  async set(documentType: string, input: NumberFormat, actor: { readonly id: string; readonly companyId: string }, correlationId: string): Promise<void> {
    if (!Object.hasOwn(NUMBERED_DOCUMENTS, documentType)) throw new NumberFormatError("UNKNOWN_DOCUMENT_TYPE", "Unknown document type");
    const type = documentType as NumberedDocumentType;
    const prefix = input.prefix.trim().toUpperCase();
    const branchCode = input.branchCode?.trim().toUpperCase() || null;
    if (!CODE.test(prefix) || (branchCode !== null && !CODE.test(branchCode)) || !YEAR_STYLES.includes(input.yearStyle) || !Number.isInteger(input.padding) || input.padding < 3 || input.padding > 10) {
      throw new NumberFormatError("INVALID_FORMAT", "Prefix and branch code are 1-10 letters or digits; the sequence is 3-10 digits");
    }
    const stored = await this.prisma.documentNumberFormat.findMany({ where: { companyId: actor.companyId } });
    const head = (p: string, b: string | null): string => (b ? `${p}-${b}` : p);
    const clash = (Object.keys(NUMBERED_DOCUMENTS) as NumberedDocumentType[]).some((other) => {
      if (other === type || NUMBERED_DOCUMENTS[other].table !== NUMBERED_DOCUMENTS[type].table) return false;
      const row = stored.find((f) => f.documentType === other);
      return head(prefix, branchCode) === head(NUMBERED_DOCUMENTS[other].prefix, null) || (row !== undefined && head(prefix, branchCode) === head(row.prefix, row.branchCode));
    });
    if (clash) throw new NumberFormatError("PREFIX_IN_USE", "Another document of the same kind already uses this prefix");

    const data = { prefix, branchCode, yearStyle: input.yearStyle, padding: input.padding, updatedBy: actor.id };
    const before = stored.find((f) => f.documentType === type);
    await this.prisma.documentNumberFormat.upsert({
      where: { companyId_documentType: { companyId: actor.companyId, documentType: type } },
      create: { id: newId(), companyId: actor.companyId, documentType: type, ...data },
      update: data,
    });
    await this.audit.log({
      actorId: actor.id,
      action: "number_format.set",
      entityType: "DocumentNumberFormat",
      entityId: `${actor.companyId}:${type}`,
      ...(before ? { before: { prefix: before.prefix, branchCode: before.branchCode, yearStyle: before.yearStyle, padding: before.padding } } : {}),
      after: { prefix, branchCode, yearStyle: input.yearStyle, padding: input.padding },
      correlationId,
    });
  }
}
