import type { ChangePreview } from "@erp/ai";

type Impact = { journal: string; stock: string };
const impacts: Record<string, Impact> = {
  accounting_journalEntry: { journal: "Debit and credit the selected accounts.", stock: "NONE" },
  accounting_reverseJournalEntry: {
    journal: "Exchange debits and credits on the selected entry.",
    stock: "NONE",
  },
  sales_createDeliveryNote: { journal: "NONE", stock: "NONE" },
  sales_createInvoice: {
    journal:
      "Debit receivables and credit revenue and applicable output tax. Recognize stock cost on item lines.",
    stock: "ISSUE_ITEM_LINES",
  },
  sales_createCreditNote: {
    journal: "Reduce receivables, revenue and applicable tax.",
    stock: "RETURN_WHEN_APPLICABLE",
  },
  sales_createDebitNote: {
    journal: "Increase receivables, revenue and applicable tax.",
    stock: "DEPENDS_ON_ORIGINAL_LINE",
  },
  purchasing_receiveOrder: {
    journal: "Debit inventory and credit goods received pending invoice.",
    stock: "RECEIVE",
  },
  purchasing_createSupplierInvoice: {
    journal:
      "Credit payables. Debit goods received pending invoice, the selected expense or asset account and applicable input tax. Apply any agreed price variance.",
    stock: "NONE",
  },
  purchasing_supplierDebitNote: {
    journal:
      "Reduce payables and reverse the original expense or inventory and applicable input tax. Apply the configured purchase-price variance treatment.",
    stock: "ISSUE_RETURNED_GOODS_ONLY",
  },
  inventory_stockIssue: {
    journal: "Charge the selected cost center and relieve inventory at the posted cost.",
    stock: "ISSUE",
  },
  payments_customerReceipt: {
    journal: "Debit the selected cash or bank account and credit the customer balance.",
    stock: "NONE",
  },
  payments_supplierPayment: {
    journal: "Debit the supplier balance and credit the selected cash or bank account.",
    stock: "NONE",
  },
  payments_reverse: {
    journal: "Reverse the original payment allocation and journal.",
    stock: "NONE",
  },
  hr_salaryAdvance: {
    journal: "Debit employee advances receivable and credit the selected cash or bank account.",
    stock: "NONE",
  },
  hr_payrollRun: {
    journal:
      "Accrue salary, employer insurance, insurance payable, net pay and applicable advance deductions.",
    stock: "NONE",
  },
  assets_capitalize: {
    journal: "Debit the category asset account and credit the selected source account.",
    stock: "NONE",
  },
  assets_depreciationRun: {
    journal: "Debit depreciation expense and credit accumulated depreciation.",
    stock: "NONE",
  },
};

export function postingImpact(tool: string, card: ChangePreview) {
  const effect = impacts[tool] ?? { journal: "NONE", stock: "NONE" };
  const fields = (...keys: string[]) =>
    card.fields.filter((f) => keys.includes(f.labelKey)).map((f) => f.value);
  const count = (key: string) => (fields(key).length ? Number(fields(key)[0]) : undefined);
  return {
    ...effect,
    documents: fields("ai.col.document", "ai.col.supplierInvoiceNumber"),
    debit: fields("ai.col.debit"),
    credit: fields("ai.col.credit"),
    amount: fields("ai.col.total", "ai.col.amount", "ai.col.cost", "ai.col.totalDebit")[0] ?? null,
    ...(count("ai.col.employees") !== undefined
      ? { employeeCount: count("ai.col.employees") }
      : {}),
    ...(count("ai.col.assets") !== undefined ? { assetCount: count("ai.col.assets") } : {}),
    ...(tool === "inventory_stockIssue" || tool === "sales_createInvoice"
      ? {
          negativeStockPolicy: {
            allowed: true,
            valuation: "last_known_cost_or_pending_until_receipt",
          },
        }
      : {}),
  };
}
