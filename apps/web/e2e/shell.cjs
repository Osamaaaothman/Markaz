// Run after the production web build with node e2e/shell.cjs.
// An isolated browser loads dist directly. No requests go to an API or external service.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const { join } = require("node:path");
const base = "http://127.0.0.1:5184";
const dist = join(__dirname, "../dist");
const perms = [
  "goods_receipt:read", "goods_receipt:create", "stock:read", "stock_issue:read", "warehouse:read", "item:read",
  "journal_entry:read", "journal_entry:create", "balance_sheet:read", "trial_balance:read", "account:read",
  "employee:read", "sales_invoice:read", "purchase_order:read", "party:read", "ai_assistant:use",
];
const user = {
  id: "fixture", ref: "QA-101", email: "osama@example.invalid", companyId: "preview",
  companyName: "Rawafid Trading", companyNameAr: "شركة روافد للتجارة", companyDefaultCurrency: "SAR",
  roles: [{ name: "Admin", id: "1" }], permissions: perms,
};
const states = ["PROPOSED", "EXECUTED", "FAILED"];
const rows = Array.from({ length: 9 }, (_, i) => ({
  id: String(i + 1), number: "GR-" + (1248 - i), warehouseId: "wh",
  documentDate: "2026-12-" + (19 - i), warehouseName: "Main warehouse", warehouseNameAr: "المستودع الرئيسي",
  partyName: "Al Madar", partyNameAr: "المدار للكهرباء", purchaseOrderNumber: "PO-" + (825 - i),
  lineCount: 2, totalValue: ["12340.00", "5875.00", "2146.50"][i % 3], lines: [],
}));
const list = (data) => ({ data, pageInfo: { hasMore: false, nextCursor: null } });
const endpoints = {
  "users/me": user, "ai/me": { visible: true, configured: true, usage: { input: 0, output: 0, requests: 0 } },
  "setup/status": { steps: [], requiredDone: true }, "goods-receipts": list(rows),
  warehouses: list([{ id: "wh", name: "Main warehouse", nameAr: "المستودع الرئيسي" }]),
  "ai/mcp-activity": states.map((status, i) => ({
    status, id: String(i), key: String(i), tokenName: "Test", conversationId: "sample",
    tool: ["Invoice", "Customer", "Payment"][i], titleKey: null,
    createdAt: new Date(Date.now() - (1 + i) * 60000).toISOString(),
  })),
  search: [],
};
async function check(browser, lang) {
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1366, height: 880 } });
  const errors = [];
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  page.setDefaultTimeout(6500);
  const at = (selector) => page.locator(selector).first();
  const click = (selector) => at(selector).click();
  const picture = async (tag) => {
    if (process.env.SHELL_SCREENSHOTS) {
      await page.evaluate(() => document.fonts.ready.then(() => true));
      await page.screenshot({ path: join(process.env.SHELL_SCREENSHOTS, lang + "-" + tag + ".png"), animations: "disabled" });
    }
  };
  await page.addInitScript((language) => {
    localStorage.setItem("erp-auth", JSON.stringify({ state: { accessToken: "demo", refreshToken: "demo" }, version: 0 }));
    localStorage.setItem("erp-lang", language);
  }, lang);
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.abort();
    const path = url.pathname;
    if (path.startsWith("/api/")) {
      const key = path.slice("/api/v1/".length);
      if (key === "company/logo") return route.fulfill({ status: 404 });
      return route.fulfill({ json: endpoints[key] ?? {} });
    }
    const file = /^\/(assets\/)?[\w.-]+\.\w+$/.test(path) ? path.slice(1) : "index.html";
    return route.fulfill({ path: join(dist, file) });
  });
  try {
    await page.goto(base + "/inventory/goods-receipts");
    await at(".p-datatable-tbody tr").waitFor();
    await at(".ai-mcp-bell__badge").waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await picture("receipts");
    await at(".erp-topbar .mk-direction-select").waitFor();
    await at(".erp-topbar .ai-topbar-btn").waitFor();
    await at(".erp-sidebar--desktop a[href='/inventory/goods-receipts']").waitFor();
    await at(".pi-file-excel").waitFor();
    const search = at(".mk-palette__search input");
    await page.keyboard.press("Control+k");
    await search.waitFor();
    assert(await search.evaluate((el) => document.activeElement === el));
    await page.keyboard.press("Escape");
    await at("#stockSearch").fill("GR-12");
    const canceled = await at("#stockSearch").evaluate((el) => {
      el.addEventListener("keydown", (e) => e.stopPropagation(), { once: true });
      return !el.dispatchEvent(new KeyboardEvent("keydown", { key: "ن", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true }));
    });
    assert(canceled);
    await search.waitFor();
    assert(await search.evaluate((el) => !el.dispatchEvent(new KeyboardEvent("keydown", {
      key: "k", code: "KeyK", ctrlKey: true, repeat: true, bubbles: true, cancelable: true,
    }))));
    assert(await search.isVisible());
    await page.keyboard.press("Escape");
    assert.equal(await at("#stockSearch").inputValue(), "GR-12");
    await at("#stockSearch").fill("");
    await click(".erp-topbar__search");
    await search.waitFor();
    await page.keyboard.press("Escape");
    await click(".ai-mcp-bell");
    await at(".ai-mcp-item").waitFor();
    assert.equal(await page.locator(".ai-mcp-item").count(), 3);
    await picture("bell");
    await page.keyboard.press("Escape");
    await click(".erp-topbar__avatar-button");
    await at(".erp-profile__head").waitFor();
    assert((await at(".erp-profile__head").innerText()).includes("QA-101"));
    await picture("profile");
    await page.keyboard.press("Escape");
    await click(".erp-topbar__theme");
    await page.waitForSelector('html[data-theme-mode="dark"]');
    await picture("dark");
    assert.deepEqual(errors, []);
    console.log(lang, "original navigation, direct export, search, input preservation, bell, profile and theme passed");
  } catch (e) {
    await picture("failure");
    console.error(errors, page.url(), (await at("body").innerText()).slice(-400));
    throw e;
  } finally {
    await context.close();
  }
}
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH });
  try {
    for (const lang of ["ar", "en"]) await check(browser, lang);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
