import type { PurchaseOrderDetail } from "@erp/core";
import { purchaseOrderToPdfHtml } from "./purchase-order-export.js";

const order: PurchaseOrderDetail = {
  id: "po1",
  number: "PO-FY2026-000001",
  status: "APPROVED",
  supplierId: "s1",
  supplierName: "Supplier <Ltd> & Co",
  supplierNameAr: "المورد",
  warehouseId: "w1",
  warehouseName: "Main Warehouse",
  warehouseNameAr: "المستودع الرئيسي",
  orderDate: "2026-03-20",
  expectedDate: null,
  currency: "SAR",
  totalAmount: "100.0000",
  totalTax: "15.0000",
  lineCount: 1,
  createdAt: "2026-03-20T10:30:00.000Z",
  notes: null,
  lines: [
    {
      id: "l1",
      itemId: "i1",
      itemCode: "CEM-001",
      itemName: "Cement",
      itemNameAr: "أسمنت",
      unit: "bag",
      quantity: "1.0000",
      unitPrice: "100.0000",
      receivedQuantity: "0.0000",
      invoicedQuantity: "0.0000",
      lineTotal: "100.0000",
      taxCodeId: "vat15",
      taxRate: "15.0000",
      taxAmount: "15.0000",
    },
  ],
};

describe("purchase order PDF html", () => {
  it("prints the net amount, the tax and the net plus tax as the grand total, and the grand total in words", async () => {
    const html = await purchaseOrderToPdfHtml({
      order,
      language: "en",
      companyName: "Buyer & Co",
    });
    expect(html).toContain('<th>Net total</th><td class="amount">100.00 SAR</td>');
    expect(html).toContain('<th>VAT total</th><td class="amount">15.00 SAR</td>');
    expect(html).toContain('<th>Grand total</th><td class="amount">115.00 SAR</td>');
    expect(html).not.toContain("85.00 SAR");
    expect(html).toContain("One hundred and fifteen Saudi riyals only");
    expect(html).toContain("Purchase Order PO-FY2026-000001");
    expect(html).toContain("Supplier &lt;Ltd&gt; &amp; Co");
  });

  it("renders RTL Arabic with the Arabic supplier name", async () => {
    const html = await purchaseOrderToPdfHtml({ order, language: "ar", companyName: "Co" });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("المورد");
    expect(html).toContain("أمر شراء");
    expect(html).toContain("115.00 SAR");
  });
});
