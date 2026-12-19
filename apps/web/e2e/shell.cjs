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
  const ar = lang === "ar";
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
    const inventory = ".erp-sidebar--desktop a[href='/inventory/goods-receipts']";
    await at(inventory).waitFor();
    const group = page.locator(".erp-sidebar--desktop .erp-sidebar__group[aria-expanded=true]").first();
    const groupTitle = await group.innerText();
    await group.click();
    await at(inventory).waitFor({state:"hidden"});
    await page.locator(".erp-sidebar--desktop .erp-sidebar__group").filter({hasText:groupTitle.trim()}).first().click();
    await at(inventory).waitFor();
    await at(".erp-sidebar--desktop .erp-sidebar__open-page[href='/assistant']").waitFor();
    await click(".mk-grid__toolbar button[aria-haspopup=dialog]");
    await at(".mk-export-options button").waitFor();
    assert((await at(".mk-export-dialog").boundingBox()).width <= 420);
    await picture("export");
    assert.equal(await page.locator(".mk-export-options button").count(), 3);
    await page.keyboard.press("Escape");
    await at(".mk-export-options").waitFor({state:"hidden"});
    await click(".mk-grid__toolbar button.p-button-secondary");
    await at(".mk-grid__columns").waitFor();
    await page.keyboard.press("Escape");
    await at(".mk-grid__columns").waitFor({state:"hidden"});
    assert.equal(await page.locator(".erp-topbar .mk-direction-select").count(), 0);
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
    const filters = page.locator(".ai-mcp-panel__filters button");
    await filters.first().waitFor();
    assert.equal(await filters.count(), 4);
    await filters.nth(1).click();
    assert.equal(await page.locator(".ai-mcp-item").count(), 1);
    await filters.first().click();
    assert.equal(await page.locator(".ai-mcp-item").count(), 3);
    await picture("bell");
    await click(".ai-mcp-panel__close");
    await click(".erp-topbar__avatar-button");
    await at(".erp-profile__action").waitFor();
    assert((await at(".erp-profile__head").innerText()).includes("QA-101"));
    await picture("profile");
    await click(".erp-profile__action");
    const permsSearch = at(".erp-profile-permissions input");
    await permsSearch.waitFor();
    assert((await at(".erp-profile-permissions").boundingBox()).width <= 560);
    const before = await page.locator(".erp-profile__perms li").count();
    assert(before > 2);
    await permsSearch.fill(await at(".erp-profile__perms li span").innerText());
    assert((await page.locator(".erp-profile__perms li").count()) < before);
    await page.keyboard.press("Escape");
    await permsSearch.waitFor({ state: "hidden" });
    await click(".erp-topbar__theme");
    await page.waitForSelector('html[data-theme-mode="dark"]');
    await click(".erp-sidebar__collapse");
    await page.waitForSelector(".erp-sidebar--collapsed");
    await picture("dark");
    await click(".erp-sidebar__collapse");
    await click(".erp-topbar__theme");
    for (const width of [1060, 900, 760, 541, 414, 375, 320]) {
      await page.setViewportSize({ width, height: 820 });
      await page.waitForTimeout(250);
      const overflow = await at(".erp-topbar").evaluate((el) => el.scrollWidth - el.clientWidth);
      assert(overflow <= 1, "navbar overflow at " + width + " by " + overflow);
      if (width === 375) await picture("phone");
    }
    await click(".erp-topbar__menu-toggle");
    await at(".erp-sidebar--mobile-drawer").waitFor();
    await page.locator(".erp-sidebar--mobile-drawer a[href='/inventory/goods-receipts']").click();
    await at(".erp-sidebar--mobile-drawer").waitFor({ state: "hidden" });
    await click(".erp-topbar__avatar-button");
    await page.locator(".erp-profile__action").nth(2).click();
    await page.waitForURL(base + "/settings/interface");
    await at(".mk-directions").waitFor();
    assert.equal(await page.locator(".mk-directions input[type=radio]").count(), 4);
    await click(".mk-direction-card--balance");
    await page.waitForSelector('html[data-design="balance"]');
    await click(".mk-direction-original");
    await page.waitForSelector('html[data-design="original"]');
    await click(".erp-topbar__back");
    await page.waitForURL(base + "/inventory/goods-receipts");
    await click(".erp-page__header button");
    await page.waitForURL(base + "/inventory/goods-receipts/new");
    assert.deepEqual(errors, []);
    console.log(lang, "search, input preservation, bell, permissions, theme, mobile, interface and navigation passed");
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
