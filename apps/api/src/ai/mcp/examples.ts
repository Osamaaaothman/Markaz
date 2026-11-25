// Portable catalog metadata. Client adapters may translate these into provider-native examples.
export const toolExamples: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
  parties_statement: [
    { party: "00000000-0000-4000-8000-000000000101" },
    { party: "TEST-both", side: "SUPPLIER", from: "2026-11-01", to: "2026-11-30" },
  ],
  salesInvoices_search: [
    { from: "2026-11-25", to: "2026-11-25" },
    { query: "Shared name", sortBy: "createdAt", limit: 1 },
    { query: "Shared name", sortBy: "createdAt", limit: 1, cursor: "cursor-from-previous-page" },
  ],
  salesInvoices_get: [
    { number: "FIX-21", includePdf: false },
    { number: "FIX-21", includePdf: true },
  ],
  purchasing_createSupplierInvoice: [
    {
      supplierId: "00000000-0000-4000-8000-000000000101",
      supplierInvoiceNumber: "V-17",
      invoiceDate: "2026-11-25",
      lines: [
        {
          kind: "EXPENSE",
          accountCode: "6101",
          description: "Printer servicing",
          quantity: "1",
          unitPrice: "70.00",
          taxCode: "FIX-TAX",
        },
      ],
    },
    {
      supplierId: "00000000-0000-4000-8000-000000000101",
      supplierInvoiceNumber: "V-18",
      invoiceDate: "2026-11-25",
      lines: [
        {
          kind: "PO_LINE",
          purchaseOrderLineId: "00000000-0000-4000-8000-000000000201",
          quantity: "2",
          unitPrice: "9.00",
          taxCode: "FIX-TAX",
        },
      ],
    },
  ],
  purchasing_invoiceableLines: [{ supplierId: "00000000-0000-4000-8000-000000000101" }],
  journalEntries_search: [{ number: "000003" }, { id: "00000000-0000-4000-8000-000000000301" }],
  accounting_reverseJournalEntry: [
    { entry: "00000000-0000-4000-8000-000000000301", reason: "Duplicate accrual" },
  ],
  purchasing_createOrder: [
    {
      supplierId: "00000000-0000-4000-8000-000000000101",
      warehouseCode: "FIX-WH",
      lines: [{ itemCode: "FIX-ITEM", quantity: "4", unitPrice: "9.00", taxCode: "FIX-TAX" }],
    },
    {
      operationKey: "restock-nov-25",
      supplierId: "00000000-0000-4000-8000-000000000101",
      warehouseCode: "FIX-WH",
      lines: [{ itemCode: "FIX-ITEM", quantity: "4", unitPrice: "9.00", taxCode: "FIX-TAX" }],
    },
  ],
  sales_createOrder: [
    {
      customerId: "00000000-0000-4000-8000-000000000102",
      lines: [{description: "Consulting", quantity: "1", unitPrice: "70.00", taxCode: "FIX-TAX"}],
    },
    {
      customerId: "00000000-0000-4000-8000-000000000102",
      operationKey: "customer-request-2026-17",
      lines: [{description: "Consulting", quantity: "1", unitPrice: "70.00", taxCode: "FIX-TAX"}],
    },
  ],
  sales_createDebitNote: [
    { invoice: "FIX-21", lines: [{ description: "Fixture line", quantity: "0.50" }] },
    {
      invoice: "FIX-21",
      lines: [{ description: "Fixture line", quantity: "1", unitPrice: "0.25" }],
    },
  ],
  purchasing_supplierDebitNote: [
    { invoice: "SI-EXAMPLE-EXPENSE", lines: [{ description: "Printer servicing", quantity: "1" }] },
    {
      invoice: "SI-FY2026-000001",
      lines: [{ itemCode: "FIX-ITEM", quantity: "1", warehouseCode: "FIX-WH" }],
    },
  ],
};
export function examplesMeta(name: string) {
  const examples = toolExamples[name];
  return examples ? { _meta: { "com.markaz/inputExamples": examples } } : {};
}
