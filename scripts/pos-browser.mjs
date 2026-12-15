// Run from repository root after building @erp/shared. All device and API traffic is intercepted.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";
import { readFileSync } from "node:fs";

const root = "apps/web";
const origin = "http://127.0.0.1:5461";
const device = "http://127.0.0.1:5462";
const server = await createServer({
  root,
  server: { host: "127.0.0.1", port: 5461, strictPort: true, hmr: false, watch: null },
  plugins: [
    {
      name: "pos-fixture",
      configureServer(vite) {
        vite.middlewares.use(async (req, res, next) => {
          if (req.url !== "/pos-fixture.html") return next();
          res.setHeader("Content-Type", "text/html");
          res.end(
            await vite.transformIndexHtml(
              req.url,
              `<!doctype html><meta charset="utf-8"><div id="root"></div>
      <script type="module">
      import React from "react";
      import {createRoot} from "react-dom/client";
      import {BrowserRouter} from "react-router-dom";
      import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
      import "primereact/resources/primereact.min.css";
      import "primeicons/primeicons.css";
      import "/src/shared/i18n/config";
      import "/src/design/styles";
      import {useDocumentDirection} from "/src/shared/i18n/use-document-direction";
      import {usePrimeTheme} from "/src/shared/theme/use-prime-theme";
      import {PosPage} from "/src/features/pos/PosPage";
      const h=React.createElement,client=new QueryClient();
      function App(){useDocumentDirection();usePrimeTheme();return h(BrowserRouter,null,h(QueryClientProvider,{client},h(PosPage)))}
      createRoot(document.querySelector('#root')).render(h(App));
      </script>`,
            ),
          );
        });
      },
    },
  ],
});
await server.listen();
let browser;
try {
  browser = await chromium.launch({ channel: process.env.POS_BROWSER || "msedge", headless: true });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 800 },
    serviceWorkers: "block",
  });
  page.setDefaultTimeout(30000);
  page.on("console", (msg) => {
    if (msg.type() === "error") console.error(msg.text().slice(0, 300));
  });
  const errors = [],
    sales = [],
    prints = [],
    drawers = [],
    refunds = [];
  let session = null,
    held = [],
    close,
    catalogFail = true,
    failQuote = true;
  const items = [
    ["Dates", "تمر خلاص"],
    ["Arabic coffee", "قهوة عربية"],
    ["Honey", "عسل السدر"],
    ["Water", "مياه معدنية"],
    ["Milk", "حليب طازج"],
    ["Bread", "خبز الحبوب"],
  ].map(([name, nameAr], i) => ({
    id: String(i),
    name,
    nameAr,
    code: "SKU-0" + i,
    barcodes: ["6280" + i],
    price: "10.0000",
    category: null,
    reorderPoint: "2",
    isActive: true,
  }));
  const result = {
    id: "sale",
    invoiceNumber: "INV-1",
    receiptToken: "token",
    payable: "11.50",
    changeDue: "0.00",
  };
  const report = {
    sessionId: "s",
    number: "S1",
    cashier: "Test",
    openingFloat: "100",
    salesCount: 1,
    total: { sales: "11.50", returns: "0" },
    tax: { sales: "1.50" },
    discounts: "0",
    byMethod: [],
    cashIn: "0",
    cashOut: "0",
    cash: { expected: "106.50", counted: null, variance: null },
    card: { expected: "5", counted: null, variance: null },
  };
  await page.addInitScript((url) => {
    localStorage.setItem("erp-lang", "en");
    localStorage.setItem("erp-pos-print-agent", url);
    window.print = () => {
      throw Error("unexpected print fallback");
    };
  }, device);
  page.on("pageerror", (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  await page.route("**/*", async (route) => {
    const r = route.request(),
      url = new URL(r.url()),
      path = url.pathname.replace("/api/v1/pos", "");
    const send = (json) => route.fulfill({ json });
    if (url.origin === device) {
      if (r.method() === "POST") (path === "/print" ? prints : drawers).push(r.postDataJSON());
      return route.fulfill({
        status: 200,
        headers: {
          "Access-Control-Allow-Origin": origin,
          "Access-Control-Allow-Methods": "POST,OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
        },
        body: "{}",
      });
    }
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const data = r.postData() ? r.postDataJSON() : null;
    if (path.startsWith("/sessions/s/transactions/")) return send({ transaction: result });
    switch (path) {
      case "/context":
        return send({
          registers: [{ id: "r", name: "Counter 01", nameAr: "الصندوق ١", hasCard: true, session }],
          can: { read: true, return: true },
          currency: "SAR",
          barcodeRules: [],
          approvers: [],
        });
      case "/sessions":
        session = { mine: true, id: "s", number: "S1" };
        return send(session);
      case "/registers/r/catalog":
        if (catalogFail) {
          catalogFail = false;
          return route.fulfill({ status: 503, json: {} });
        }
        return send({
          items,
          stock: items.map((i, n) => ({ itemId: i.id, quantity: String(n * 5 + 1) })),
          asOf: new Date().toISOString(),
        });
      case "/quote":
        if (failQuote) {
          failQuote = false;
          return route.fulfill({ status: 503, json: {} });
        }
        return send({
          lines: data.lines.map((l) => ({ ...l, discount: "0", gross: "11.50" })),
          net: "10",
          tax: "1.50",
          payable: "11.50",
        });
      case "/held":
        if (data) held = [{ ...data, id: "h" }];
        return send(held);
      case "/held/h/recall":
        return send(held.pop());
      case "/sales":
        sales.push({ key: r.headers()["idempotency-key"], data });
        if (sales.length === 1) return route.abort();
        return send(result);
      case "/sales/lookup":
        return send({
          invoiceId: "inv",
          methods: ["CARD"],
          lines: [{ description: "Dates", id: "line", returnableQuantity: "1" }],
        });
      case "/returns":
        refunds.push(data);
        return send({ ...result, id: "refund", invoiceNumber: "CN-1" });
      case "/sales/sale/receipt":
      case "/sales/refund/receipt":
        return send({
          ...result,
          kind: path.includes("refund") ? "RETURN" : "SALE",
          number: "INV-1",
          issuedAt: new Date().toISOString(),
          company: { name: "Shop", nameAr: "المتجر" },
          register: { width: path.includes("refund") ? 58 : 80 },
          lines: [{ description: "Dates", descriptionAr: "تمر", quantity: "1", total: "11.50" }],
          net: "10",
          tax: "1.50",
          discount: "0",
          payments: data?.tenders ?? [],
          currency: "SAR",
        });
      case "/sessions/s/report":
        return send(report);
      case "/sessions/s/close":
        close = data;
        session = null;
        return send({
          ...report,
          cash: { ...report.cash, counted: data.countedCash, variance: "0" },
          card: { ...report.card, counted: data.countedCard, variance: "0" },
        });
      default:
        errors.push(path);
        return route.abort();
    }
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const click = async (name) => {
    console.log("Click", name);
    await button(name).click();
  };
  const field = (name) => page.getByLabel(name, { exact: true });
  const wait = async (check) => {
    for (let i = 0; i < 100 && !check(); i++) await page.waitForTimeout(100);
    assert.ok(check());
  };
  const ar = JSON.parse(readFileSync(root + "/src/locales/ar/pos.json", "utf8"));
  await page.goto(origin + "/pos-fixture.html", { waitUntil: "commit", timeout: 180000 });
  await page.locator(".pos-start").waitFor({ timeout: 240000 });
  console.log("Till ready");
  await field("Opening cash in the drawer").fill("100");
  await click("Open shift");
  await click("Try again");
  await page.locator(".pos-tile").first().waitFor();
  const shot = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.POS_SHOTS)
      await page.screenshot({ path: process.env.POS_SHOTS + "/" + name + ".png", fullPage: true });
  };
  await shot("en");
  console.log("Catalog ready");
  const scan = page.locator(".pos-search");
  await scan.fill("62800");
  await scan.press("Enter");
  await click("Try again");
  await page.locator(".pos-totals").getByText(/11.50/).waitFor();
  await page.keyboard.press("F6");
  await page.locator(".pos-empty").waitFor();
  await click("Held orders");
  await page.locator(".pos-list button").click();
  await page.locator(".pos-totals").getByText(/11.50/).waitFor();
  await page.locator(".pos-dialog").waitFor({ state: "detached" });
  await page.context().setOffline(true);
  await page.getByText("Offline — selling paused").waitFor();
  await page.keyboard.press("F9");
  assert.equal(await page.locator(".pos-dialog").count(), 0);
  await page.context().setOffline(false);
  await page.getByText("Online", { exact: true }).waitFor();
  await click("Pay (F9)");
  await field("Card amount").fill("12");
  assert.ok(await button("Complete sale").isDisabled());
  await field("Card amount").fill("5");
  await field("Terminal approval code").fill("SIM");
  await click("Complete sale");
  await page.locator(".pos-dialog .pos-error").waitFor();
  await click("Complete sale");
  await click("Print");
  await click("Print a copy");
  await wait(() => prints.length === 2 && drawers.length === 1);
  assert.deepEqual(sales[0], sales[1]);
  assert.ok(sales[0].key);
  assert.deepEqual(
    sales[0].data.tenders.map((t) => t.amount),
    ["6.50", "5.00"],
  );
  await click("Next sale");
  await page.evaluate((key) => sessionStorage.setItem("pos-sale:s", key), sales[0].key);
  await page.reload({ waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByText(/Previously recorded/).waitFor();
  await click("Next sale");
  assert.equal(drawers.length, 1);
  assert.equal(sales.length, 2);
  await click("X report");
  await page.getByText("106.50 SAR").waitFor();
  await page.keyboard.press("Escape");
  await click("العربية");
  await page.locator("html[dir=rtl]").waitFor();
  await page.locator(".pos-tile").first().waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await shot("ar");
  console.log("Sale, recovery, printing and X report passed");
  await click(ar.sell.actions);
  await click(ar.returns.title);
  await page.getByPlaceholder(ar.returns.search).fill("INV-1");
  await click(ar.returns.find);
  await field("Dates").fill("2");
  assert.ok(await button(ar.returns.confirm).isDisabled());
  await field("Dates").fill("1");
  await click(ar.returns.confirm);
  await click(ar.receipt.print);
  await wait(() => prints.length === 3);
  assert.equal(drawers.length, 1);
  assert.equal(refunds[0].refundMethod, "CARD");
  assert.deepEqual(
    prints.map((p) => p.widthBytes),
    [72, 72, 48],
  );
  assert.ok(prints.every((p) => !p.drawer && p.data.length > 100));
  await click(ar.sell.nextSale);
  await click(ar.sell.actions);
  await click(ar.close.title);
  await field(ar.close.countedCash).fill("106.50");
  await field(ar.close.countedCard).fill("5");
  await click(ar.close.confirm);
  await page.getByText(ar.report.zTitle).waitFor();
  await page.getByText(ar.report.cardVariance).waitFor();
  assert.equal(close.language, "ar");
  await page.keyboard.press("Escape");
  await button(ar.open.confirm).waitFor();
  assert.deepEqual(errors, []);
  console.log("POS browser workflow passed");
} finally {
  await browser?.close();
  await server.close();
}
