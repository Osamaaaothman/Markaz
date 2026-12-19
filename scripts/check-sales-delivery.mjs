// Start the local web app first. Every API read and write is fulfilled by a local fixture.
import assert from "node:assert/strict";
import { readFile, mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const output = process.env.SALES_PREVIEW_OUTPUT;
if (output) await mkdir(output, { recursive: true });
const base = "http://127.0.0.1:" + (process.env.SALES_PREVIEW_PORT ?? "5179");
const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL });
const paged = (data) => ({ data, pageInfo: { hasMore: false, nextCursor: null } });
try {
  for (const lang of ["ar", "en"]) {
    const unitName = lang === "ar" ? "علبة" : "Box";
    const copy = JSON.parse(await readFile(new URL("../apps/web/src/locales/" + lang + "/common.json", import.meta.url), "utf8"));
    const context = await browser.newContext({
      viewport: { width: 1552, height: 1232 }, reducedMotion: "reduce", serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(45000);
    const errors = [];
    page.on("pageerror", (e) => { errors.push(e.message); console.error(e.message); });
    await page.addInitScript((lang) => {
      localStorage.setItem("erp-auth", JSON.stringify({ state: { accessToken: "x." + btoa(JSON.stringify({ sub: "qa" })) + ".x", refreshToken: "fixture" }, version: 0 }));
      localStorage.setItem("erp-lang", lang);
      localStorage.setItem("erp-pwa-install-dismissed", String(Date.now()));
    }, lang);
    const customer = { id: "buyer", kind: "CUSTOMER", name: "Al Waha Trading", nameAr: "مؤسسة الواحة للتجارة" };
    const item = { id: "item", code: "CU-10", name: "Copper connectors", nameAr: "وصلات نحاسية",
      unit: lang === "ar" ? "حبة" : "Piece", units: [{ name: unitName, factor: "100", ratio: "100", price: "12", unitCode: "BX" }], isActive: true };
    const line = { id: "line", itemId: item.id, quantity: "100.0000", unitName, unitFactor: "100",
      unitPrice: "12.0000", description: item.name, taxCodeId: "vat", deliveredQuantity: "70.0000", invoicedQuantity: "0.0000" };
    const order = { id: "order", number: "SO-2026-0042", status: "OPEN", currency: "SAR", customerId: customer.id,
      customerName: customer.name, customerNameAr: customer.nameAr, lines: [line] };
    const notes = ["40", "30"].map((quantity, i) => ({
      id: "dn" + i, number: "DN-2026-001" + (i + 1), deliveryDate: "2026-12-1" + (i + 6), warehouseId: "warehouse",
      salesOrderId: order.id, lines: [{ salesOrderLineId: line.id, quantity }],
      billingLines: [{ salesOrderLineId: line.id, deliveredQuantity: quantity, invoicedQuantity: "0", remainingQuantity: quantity }],
    }));
    let posted;
    let draft;
    const fixtures = {
      "/v1/users/me": { id: "qa", companyId: "qa", email: "qa@example.test", companyName: "Al Madar", companyNameAr: "المدار", companyDefaultCurrency: "SAR", roles: [],
        permissions: ["sales_invoice:read","sales_invoice:create","sales_order:read","sales_delivery_note:read","party:read","item:read","warehouse:read","stock:read","tax_code:read","document_draft:read","document_draft:write"] },
      "/v1/parties": paged([customer]),
      "/v1/items": paged([item]),
      "/v1/sales-orders": paged([order]),
      "/v1/sales-orders/order": order,
      "/v1/goods-delivery-notes": paged(notes),
      "/v1/goods-delivery-notes/dn0": notes[0],
      "/v1/goods-delivery-notes/dn1": notes[1],
      "/v1/warehouses": paged([{ id: "warehouse", code: "WH", name: "Main", nameAr: "الرئيسي", isActive: true }]),
      "/v1/tax-codes": [{ id: "vat", code: "VAT15", rate: "15", treatment: "STANDARD", isActive: true }],
      "/v1/stock-levels": [{ itemId: "item", warehouseId: "warehouse", quantity: "10000", value: "700", averageUnitCost: "0.07" }],
      "/v1/purchasing/pending-counts": {},
      "/v1/document-drafts": paged([]),
      "/v1/compliance/overview": { egsUnits: [] },
    };
    await page.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== base) return route.abort();
      if (!url.pathname.startsWith("/api/")) return route.continue();
      const path = url.pathname.slice(4);
      if (path.startsWith("/v1/document-drafts/")) {
        if (req.method() === "PUT") {
          const request = req.postDataJSON();
          draft = { ...request, id: path.split("/").at(-1), version: (draft?.version ?? 0) + 1 };
        }
        return route.fulfill({ json: draft ?? {} });
      }
      if (req.method() === "POST" && path === "/v1/sales-invoices") {
        posted = req.postDataJSON();
        return route.fulfill({ json: { id: "invoice", number: "INV-2026-0001" } });
      }
      if (path === "/v1/company/logo") return route.fulfill({ status: 404, json: {} });
      if (req.method() !== "GET" || !(path in fixtures)) {
        console.error("Unexpected API request", req.method(), path);
        errors.push(path);
        return route.fulfill({ status: 404, json: {} });
      }
      return route.fulfill({ json: fixtures[path] });
    });
    await page.goto(base + "/sales/invoices/new?order=order&deliveryNote=dn0");
    const qty = page.getByPlaceholder(copy.purchasing.quantity, { exact: true });
    await qty.first().waitFor();
    assert.equal(await qty.first().inputValue(), "40");
    await page.waitForURL(/draft=/);
    await page.locator(".p-multiselect").first().click();
    await page.locator(".p-multiselect-item").filter({ hasText: notes[1].number }).click();
    await page.keyboard.press("Escape");
    await qty.nth(1).waitFor();
    assert.equal(await qty.nth(1).inputValue(), "30");
    const submit = page.getByRole("button", { name: copy.sales.invoices.submit, exact: true });
    await qty.first().fill("40.0001");
    assert.equal(await submit.isDisabled(), true);
    const saved = page.waitForResponse((response) => {
      const request = response.request();
      if (request.method() !== "PUT" || !response.url().includes("/document-drafts/")) return false;
      const { lines } = request.postDataJSON().payload;
      return lines.length === 2 && lines[0].quantity === "25" && lines[1].quantity === "30";
    });
    await qty.first().fill("25");
    assert.equal(await submit.isEnabled(), true);
    await saved;
    assert.equal(draft.payload.lines.length, 2);
    await page.reload();
    await qty.nth(1).waitFor();
    assert.equal(await qty.first().inputValue(), "25");
    assert.equal(await qty.nth(1).inputValue(), "30");
    await page.waitForLoadState("networkidle");
    if (output) await page.screenshot({ path: output + "/sale-deliveries-" + lang + ".png", fullPage: true });
    await Promise.all([page.waitForResponse((res) => res.url().endsWith("/sales-invoices")), submit.click()]);
    assert.deepEqual(posted.lines.map((l) => [l.goodsDeliveryNoteId, l.salesOrderLineId, l.quantity, l.unitPrice, l.warehouseId]), [
      ["dn0", "line", "25", "12", "warehouse"], ["dn1", "line", "30", "12", "warehouse"],
    ]);
    assert.ok(posted.lines.every((line) => line.unitName === unitName && !("unitFactor" in line)));
    assert.deepEqual(errors, []);
    console.log(lang, "Delivery picker, bounds, saved partial quantities, restore and posted payload passed");
    await context.close();
  }
} finally {
  await browser.close();
}
