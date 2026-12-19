// Run against local Vite only. Browser requests never reach a backend.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const path = require("node:path");
const root = "http://127.0.0.1:5179";
const pageOf = (...data) => ({ data, pageInfo: { hasMore: false, nextCursor: null } });
const token = `test.${Buffer.from(JSON.stringify({ sub: "fixture" })).toString("base64url")}.test`;
const permissions = [
  "goods_receipt:read", "stock_issue:read", "party:read", "warehouse:read", "stock:read",
  "item:read", "sales_invoice:read", "party_statement:read",
];
const profile = {
  id: "fixture", ref: "QA", email: "fixtures@example.invalid", companyId: "testing",
  companyName: "Stock QA", companyNameAr: "تجربة المخزون", companyDefaultCurrency: "SAR", roles: [], permissions,
};
const warehouse = { id: "warehouse", name: "Main warehouse", nameAr: "المستودع الرئيسي" };
const party = { id: "01a1c789-9529-76b5-839c-47a486206e8a", name: "Copper Works", nameAr: "مصنع النحاس", kind: "COMPANY" };
const line = {
  itemId: "item", lineNumber: 1, itemCode: "CU-04", itemName: "Copper wire", itemNameAr: "أسلاك نحاسية",
  quantity: "2.0000", unitCost: "100.0000", value: "200.0000",
};
const doc = {
  id: "one", documentDate: "2026-12-19", warehouseId: warehouse.id, warehouseName: warehouse.name, warehouseNameAr: warehouse.nameAr,
  partyId: party.id, partyName: party.name, partyNameAr: party.nameAr, purchaseOrderId: "po", purchaseOrderNumber: "PO-0104",
  reference: null, lineCount: 2, totalValue: "220.0000", costCenterRef: "P-17", currency: "SAR", journalEntryId: null,
};
const invoice = {
  id: "one", number: "INV-0001", invoiceDate: "2026-12-19", documentType: "INVOICE", settlementStatus: "OPEN",
  customerName: party.name, customerNameAr: party.nameAr, currency: "SAR", totalNet: "200.0000", totalTax: "20.0000",
  totalGross: "220.0000", outstandingAmount: "220.0000",
};

async function check(browser, language) {
  const ar = language === "ar";
  const context = await browser.newContext({ viewport: { width: 1480, height: 900 }, serviceWorkers: "block" });
  await context.addInitScript(({ token, language }) => {
    localStorage.setItem("erp-auth", JSON.stringify({ state: { accessToken: token, refreshToken: "test" }, version: 0 }));
    localStorage.setItem("erp-lang", language);
  }, { token, language });
  const page = await context.newPage();
  page.setDefaultTimeout(25000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== root) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const endpoint = url.pathname.replace("/api/v1/", "");
    let body = {};
    if (endpoint === "users/me") body = profile;
    else if (endpoint === "setup/status") body = { steps: [], requiredDone: true };
    else if (endpoint === "parties") body = pageOf(party);
    else if (endpoint === "warehouses") body = pageOf(warehouse);
    else if (endpoint === "items") body = pageOf({ id: line.itemId, code: line.itemCode, name: line.itemName, nameAr: line.itemNameAr });
    else if (endpoint === "stock-movements") body = pageOf({
      ...doc, ...line, date: "2026-12-19", movementType: "RECEIPT", sourceDocumentType: "goods_receipt", entryNumber: "GR-25",
    });
    else if (endpoint.endsWith("/export")) return route.fulfill({ status: 200, contentType: "application/octet-stream", body: "fixture" });
    else if (/^(goods-receipts|stock-issues)/.test(endpoint)) {
      const result = {
        ...doc, number: endpoint.startsWith("goods") ? "GR-0025" : "SI-0041",
        lines: [
          { ...line, unit: ar ? "كرتون" : "Carton" },
          { ...line, unit: ar ? "علبة" : "Box", lineNumber: 2, itemCode: "CU-02", itemName: "Wire connectors",
            itemNameAr: "وصلات الأسلاك", unitCost: "10.0000", value: "20.0000" },
        ],
      };
      body = endpoint.endsWith("/one") ? result : pageOf(result);
    } else if (endpoint === "sales-invoices") body = pageOf(invoice);
    else if (endpoint === "sales-invoices/one") body = null;
    else if (endpoint === "reports/party-statement") body = {
      side: "SALES", partyId: party.id, partyName: party.name, partyNameAr: party.nameAr, openingBalance: "0",
      totalCharges: "220", totalSettlements: "0", closingBalance: "220",
      lines: [{ documentId: invoice.id, kind: "INVOICE", number: invoice.number, date: invoice.invoiceDate, charge: "220", settlement: "0", balance: "220" }],
    };
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
  });
  const row = page.locator("tr.mk-record-row").first();
  const exportButton = page.getByRole("button", { name: ar ? "تصدير" : "Export", exact: true });
  const exportDialog = page.getByRole("dialog", { name: ar ? "خيارات التصدير" : "Export options" });
  try {
    for (const kind of ["goods-receipts", "stock-issues"]) {
      const list = root + "/inventory/" + kind;
      await page.goto(list);
      await row.waitFor();
      assert.equal(await row.getAttribute("tabindex"), "0");
      const searched = page.waitForRequest((req) => req.url().includes(kind + "?") && req.url().includes("search=CU-04"));
      await page.fill("#stockSearch", "CU-04");
      await searched;
      await row.locator("button.p-row-toggler").click();
      await page.locator(".stock-lines").waitFor();
      assert.equal(await page.locator(".stock-lines tbody tr").count(), 2);
      assert.match(await page.locator(".stock-lines").innerText(), /CU-02/);
      assert.equal(page.url(), list);
      assert.equal(await page.locator("html").getAttribute("dir"), ar ? "rtl" : "ltr");
      await page.evaluate(() => document.fonts.ready);
      if (process.env.STOCK_ARTIFACTS) await page.screenshot({ path: path.join(process.env.STOCK_ARTIFACTS, kind + "-" + language + ".png") });
      await exportButton.click();
      await exportDialog.waitFor();
      assert.equal(await exportDialog.locator(".mk-export-options > button").count(), 3);
      await exportDialog.getByRole("button", { name: /PDF/ }).waitFor();
      await exportDialog.getByRole("button", { name: ar ? "طباعة" : "Print" }).waitFor();
      const exportCall = page.waitForRequest((req) => req.url().includes(kind + "/export"));
      await exportDialog.getByRole("button", { name: /Excel/ }).click();
      const params = new URL((await exportCall).url()).searchParams;
      assert.equal(params.get("format"), "xlsx");
      assert.equal(params.get("lang"), language);
      assert.equal(params.get("search"), "CU-04");
      await exportDialog.waitFor({ state: "hidden" });
      await row.locator("button.p-row-toggler").click();
      await page.locator(".stock-lines").waitFor({ state: "hidden" });
      await row.locator(".pi-copy").first().click();
      assert.equal(page.url(), list);
      if (kind === "stock-issues") await row.locator("td").nth(3).click();
      else await row.press(ar ? "Enter" : "Space");
      await page.waitForURL(list + "/one");
    }
    await page.goto(root + "/inventory/movements");
    const supplier = page.waitForRequest((req) => req.url().includes("stock-movements?") && req.url().includes("supplierId=" + party.id));
    await page.locator(".p-dropdown").filter({ has: page.locator("#mvSupplier") }).click();
    await page.locator(".p-dropdown-panel:visible").getByRole("option").first().click();
    await supplier;
    const both = page.waitForRequest((req) => req.url().includes("stock-movements?") && req.url().includes("customerId=" + party.id) && req.url().includes("supplierId=" + party.id));
    await page.locator(".p-dropdown").filter({ has: page.locator("#mvCustomer") }).click();
    await page.locator(".p-dropdown-panel:visible").getByRole("option").first().click();
    await both;
    await exportButton.click();
    await exportDialog.locator("#mvExportScope").waitFor({ state: "attached" });
    const filtered = page.waitForRequest((req) => req.url().includes("stock-movements/export"));
    await exportDialog.getByRole("button", { name: /CSV/ }).click();
    const movementParams = new URL((await filtered).url()).searchParams;
    assert.equal(movementParams.get("format"), "csv");
    assert.equal(movementParams.get("supplierId"), party.id);
    assert.equal(movementParams.get("customerId"), party.id);
    await exportDialog.waitFor({ state: "hidden" });
    await page.goto(root + "/sales/invoices");
    await row.locator(".p-checkbox").click();
    assert.equal(page.url(), root + "/sales/invoices");
    assert.equal(await row.locator('input[type="checkbox"]').isChecked(), true);
    await exportButton.click();
    await exportDialog.waitFor();
    assert.equal(await exportDialog.locator(".mk-export-options > button").count(), 1);
    const selectedDownload = page.waitForEvent("download");
    await exportDialog.getByRole("button", { name: /CSV/ }).click();
    assert.equal((await selectedDownload).suggestedFilename(), "sales-invoices.csv");
    await exportDialog.waitFor({ state: "hidden" });
    await page.goto(root + "/accounting/party-statement?partyId=" + party.id);
    await row.waitFor();
    await row.locator("td").first().click();
    await page.waitForURL(root + "/sales/invoices/one");
    assert.deepEqual(errors, []);
    console.log(language + ": expansion, filters, export, row click, keyboard, copy, checkbox, linked report passed");
  } catch (error) {
    console.error(page.url(), errors, (await page.locator("body").innerText()).slice(-850));
    throw error;
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const language of ["ar", "en"]) await check(browser, language);
  } finally {
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
