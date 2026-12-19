import { strFromU8, unzipSync } from "fflate";
import { inventoryReport, inventoryReportPdf, inventoryReportXlsx } from "./inventory-documents-export.js";

const line = {
  lineNumber: 1, itemId: "item", itemCode: "0012", itemName: "=2+2", itemNameAr: "<b>أسلاك</b>",
  quantity: "10.0000", unit: "Box", unitCost: "2.0001", value: "20.0010",
};
const common = {
  id: "one", number: "00001", documentDate: "2026-01-02", warehouseId: "w",
  warehouseName: "Main", warehouseNameAr: "المستودع", lineCount: 2, totalValue: "40.0020",
  lines: [line, { ...line, lineNumber: 2, itemCode: "0013", unit: "Set" }],
};

describe("inventory list exports", () => {
  it("exports all receipt lines, repeats document references and escapes report content", async () => {
    const report = await inventoryReport("goods-receipts", [{
      ...common, partyId: "supplier", partyName: "Test", partyNameAr: "المورد", purchaseOrderId: "order",
      purchaseOrderNumber: "PO-9", reference: null,
    }], "ar", "SAR");
    const html = await inventoryReportPdf(report, "Test");
    expect(html).toContain('dir="rtl"');
    expect(html.match(/PO-9/g)).toHaveLength(2);
    expect(html).toContain("المورد");
    expect(html).toContain("2.0001");
    expect(html).toContain("Box");
    expect(html).toContain("Set");
    expect(html).not.toContain("<b>أسلاك</b>");
    expect(html).not.toContain("stockLists.");
    const xml = strFromU8(unzipSync(inventoryReportXlsx(report))["xl/worksheets/sheet1.xml"]!);
    expect(xml).toContain('rightToLeft="1"');
    expect(xml).toContain("&lt;b&gt;أسلاك&lt;/b&gt;");
  });

  it("produces a real workbook with literal identifiers, safe text and numeric values", async () => {
    const report = await inventoryReport("stock-issues", [{ ...common, costCenterRef: "Project & Co" }], "en", "SAR");
    const zip = unzipSync(inventoryReportXlsx(report));
    expect(strFromU8(zip["xl/workbook.xml"]!)).toContain("Stock issues");
    const xml = strFromU8(zip["xl/worksheets/sheet1.xml"]!);
    expect(xml.match(/<row r=/g)).toHaveLength(3);
    expect(xml).toContain("Project &amp; Co");
    expect(xml).toContain(">0012</t>");
    expect(xml).toContain(">0013</t>");
    expect(xml).toContain(">=2+2</t>");
    expect(xml).not.toContain("<f>");
    expect(xml).toContain("<v>20.0010</v>");
    expect(xml).toContain("<v>10.0000</v>");
  });
});
