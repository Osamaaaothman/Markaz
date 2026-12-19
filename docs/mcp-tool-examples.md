# Markaz finance tool examples

Each example in the [registered catalog](../apps/api/src/ai/mcp/examples.ts) has executable JSON arguments. The [demo test](../apps/api/test/mcp-examples-demo.cjs) validates those arguments against the registered schema, substitutes identifiers resolved in the demo company and calls each tool through MCP. A client can read the same examples from the `com.markaz/inputExamples` metadata on `tools/list`.

| User intent | First call | Choice that affects the result |
|---|---|---|
| Get a supplier statement | `parties_statement({"party":"TEST-supplier"})` | For a dual-role party use `{"party":"TEST-both","side":"SUPPLIER","from":"2026-11-01","to":"2026-11-30"}` to read that payable balance. |
| Find the latest invoice | `salesInvoices_search({"query":"FIX-","limit":1})` | Supply `sortBy:"createdAt"` for a newly entered backdated invoice. Use `customerId` for the selected customer and reuse the returned cursor with the same filters. |
| Read or print an invoice | `salesInvoices_get({"number":"FIX-21","includePdf":false})` | `includePdf:true` adds a resource attachment. The text sent to the model contains the invoice details. |
| Charge an expense or match a receipt | `purchasing_invoiceableLines({"supplierId":"00000000-0000-4000-8000-000000000101"})` | A received item uses the returned `purchaseOrderLineId` in a `PO_LINE`. A stand-alone expense uses `EXPENSE` and an expense account chosen by the caller. |
| Reduce a payable | `purchasing_supplierDebitNote({"invoice":"SI-EXAMPLE-EXPENSE","lines":[{"description":"Printer servicing","quantity":"1"}]})` | For a goods return select the original item and its warehouse. The catalog example uses `FIX-ITEM`, quantity one, at `FIX-WH`. |
| Increase a receivable | `sales_createDebitNote({"invoice":"FIX-21","lines":[{"description":"Fixture line","quantity":"0.50"}]})` | Providing `unitPrice:"0.25"` chooses the adjustment price. A supplier debit note changes the payable in the opposite direction. |
| Reverse a posting | `journalEntries_search({"number":"000003"})` | Select the immutable ID by source. A shared display number returns `AMBIGUOUS_JOURNAL_NUMBER` before posting. Reuse the same ID on a retry. |
| Place an order | Supply the selected party, lines and warehouse for a stocked purchase. | Persist one `operationKey` for that purchasing or sales intent. After cancellation a new intentional order gets a fresh key, even when every line is identical. |

## Received supplier bill

The assistant first calls `purchasing_invoiceableLines` for the selected supplier and checks the order, receipt quantity and item. In this example the selected row returned `00000000-0000-4000-8000-000000000201`. The subsequent `purchasing_createSupplierInvoice` arguments are

```json
{
  "supplierId": "00000000-0000-4000-8000-000000000101",
  "supplierInvoiceNumber": "V-18",
  "invoiceDate": "2026-11-25",
  "lines": [{
    "kind": "PO_LINE",
    "purchaseOrderLineId": "00000000-0000-4000-8000-000000000201",
    "quantity": "2",
    "unitPrice": "9.00",
    "taxCode": "FIX-TAX"
  }]
}
```

## Journal reversal

For the manual journal selected from the search above, pass the returned `id` unchanged to `accounting_reverseJournalEntry`. Both input fields are required.

```json
{"entry":"00000000-0000-4000-8000-000000000301","reason":"Duplicate accrual"}
```

Use the returned audit reference with `audit_toolTrace` to find the original and reversing entry IDs. The examples use synthetic identifiers. Application data supplies the final IDs and tax and account codes for the company.
