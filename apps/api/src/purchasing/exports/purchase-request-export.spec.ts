import type { PurchaseRequestDetail } from "@erp/core";
import { purchaseRequestToPdfHtml } from "./purchase-request-export.js";

type RequestLine = PurchaseRequestDetail["lines"][number];

function line(overrides: Partial<RequestLine> = {}): RequestLine {
  return {
    id: "l1",
    itemId: "i1",
    itemCode: "CEM-001",
    itemName: "Cement",
    itemNameAr: "أسمنت",
    unit: "bag",
    quantity: "10.0000",
    approvedQuantity: null,
    orderedQuantity: "0.0000",
    remainingQuantity: "0.0000",
    notes: null,
    ...overrides,
  };
}

function request(overrides: Partial<PurchaseRequestDetail> = {}): PurchaseRequestDetail {
  return {
    id: "r1",
    number: "PR-FY2026-000001",
    status: "PENDING",
    notes: null,
    rejectionReason: null,
    lineCount: 1,
    orders: [],
    hasOrderedQuantity: false,
    acceptedAt: null,
    warehouseId: "w1",
    warehouseName: "Main Warehouse",
    warehouseNameAr: "المستودع الرئيسي",
    createdAt: "2026-03-20T10:30:00.000Z",
    lines: [line()],
    ...overrides,
  };
}

describe("purchase request PDF html", () => {
  it("hides the approved quantity column when every line is unapproved", async () => {
    const html = await purchaseRequestToPdfHtml({
      request: request(),
      language: "en",
      companyName: "Buyer & Co",
    });
    expect(html).toContain("Purchase Request PR-FY2026-000001");
    expect(html).not.toContain("Approved qty");
    expect(html).not.toContain("2026-03-20T10:30:00.000Z");
    expect(html).toContain("2026-03-20");
  });

  it("shows the approved column when a line has an approved quantity, with a dash for a missing one", async () => {
    const html = await purchaseRequestToPdfHtml({
      request: request({
        lines: [line({ approvedQuantity: "5.0000" }), line({ id: "l2", itemCode: "CEM-002" })],
      }),
      language: "en",
      companyName: "Buyer & Co",
    });
    expect(html).toContain("Approved qty");
    expect(html).toContain('<td class="amount">5</td>');
    expect(html).toContain('<td class="amount">—</td>');
  });

  it("prints quantities without trailing zeros through text trimming only, including zero", async () => {
    const html = await purchaseRequestToPdfHtml({
      request: request({
        lines: [
          line({ quantity: "0.0000" }),
          line({ id: "l2", quantity: "100.0000" }),
          line({ id: "l3", quantity: "0.0500" }),
          line({ id: "l4", quantity: "100" }),
        ],
      }),
      language: "en",
      companyName: "Co",
    });
    expect(html).toContain('<td class="amount">0</td>');
    expect(html).toContain('<td class="amount">100</td>');
    expect(html).toContain('<td class="amount">0.05</td>');
    expect(html).not.toContain("0.0000");
    expect(html).not.toContain("0.0500");
  });

  it("escapes every user-supplied value and labels the rejection reason", async () => {
    const html = await purchaseRequestToPdfHtml({
      request: request({
        notes: 'Needed <b>urgently</b> & "soon"',
        rejectionReason: "Budget <cut> & review 'Q2'",
        lines: [line({ itemName: 'Cement <Ltd> & "Co"', notes: "<script>alert(1)</script>" })],
      }),
      language: "en",
      companyName: "Buyer & Co",
    });
    expect(html).toContain("Cement &lt;Ltd&gt; &amp; &quot;Co&quot;");
    expect(html).not.toContain("<Ltd>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain("Needed &lt;b&gt;urgently&lt;/b&gt; &amp; &quot;soon&quot;");
    expect(html).toContain("Rejection reason:");
    expect(html).toContain("Budget &lt;cut&gt; &amp; review &#39;Q2&#39;");
  });

  it("renders RTL Arabic with the Arabic item and warehouse names", async () => {
    const html = await purchaseRequestToPdfHtml({
      request: request({ lines: [line({ itemNameAr: "أسمنت بورتلاندي" })] }),
      language: "ar",
      companyName: "Co",
    });
    expect(html).toContain('dir="rtl"');
    expect(html).toContain("طلب شراء");
    expect(html).toContain("المستودع الرئيسي");
    expect(html).toContain("أسمنت بورتلاندي");
    expect(html).toContain("قيد الانتظار");
  });
});
