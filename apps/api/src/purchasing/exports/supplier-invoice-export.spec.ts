import type { SupplierInvoiceDetail } from "@erp/core";
import { supplierInvoiceToPdfHtml } from "./supplier-invoice-export.js";

const invoice: SupplierInvoiceDetail = {
  id: "invoice", documentType: "INVOICE", number: "PI-01", supplierInvoiceNumber: "001",
  supplierId: "supplier", supplierName: "Supplier", supplierNameAr: null, originalInvoiceId: null,
  invoiceDate: "2026-01-01", dueDate: null, currency: "SAR", totalNet: "246.9000", totalTax: "0.0000",
  totalGross: "246.9000", notes: null, purchaseOrderId: "po", purchaseOrderNumber: "PO-01",
  originalInvoiceNumber: null, journalEntryId: "je", payments: [], debitNotes: [], outstanding: "246.9000",
  lines: [{
    id: "line", taxCodeId: "tax", originalLineId: null, returnableQuantity: "2.0000",
    lineNumber: 1, kind: "PO_LINE", fixedAssetId: null, itemCode: "01", itemName: "Wire",
    itemNameAr: null, accountCode: null, accountName: null, accountNameAr: null, description: null,
    unitName: "Carton <1000>", unitFactor: "1000", quantity: "2.0000", unitPrice: "123.4500",
    netAmount: "246.9000", taxCode: "VAT0", taxRate: "0.0000", taxAmount: "0.0000", priceVariance: "0.0000",
  }],
};

describe("supplier invoice PDF", () => {
  it.each(["en", "ar"] as const)("prints the historical purchase unit and price in %s", async (language) => {
    const html = await supplierInvoiceToPdfHtml({ language, companyName: "Co", invoice });
    expect(html).toContain("Carton &lt;1000&gt;");
    expect(html).toContain('<td class="amount">2</td>');
    expect(html).toContain("123.45 SAR");
  });
});
