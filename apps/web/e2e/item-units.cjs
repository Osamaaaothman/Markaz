// Run against the local web server only. API fixtures stay in this browser context.
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const base = "http://127.0.0.1:" + (process.env.MARKAZ_TEST_PORT || 5179);
const output = process.env.ITEM_PREVIEW_OUTPUT;
(async () => {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_CHANNEL,
    headless: true,
  });
  try {
    for (const lang of ["ar", "en"]) {
      const ar = lang === "ar";
      const page = await browser.newPage({ viewport: { width: 1440, height: 1340 }, locale: lang });
      page.setDefaultTimeout(30000);
      const groups = (
        ar
          ? ["مواد الكهرباء", "الأسلاك", "الأسلاك النحاسية"]
          : ["Electrical supplies", "Wires", "Copper wires"]
      ).map((name, i) => ({ name, id: String(i + 1), parentId: i ? String(i) : null }));
      const packs = (ar ? ["حبة", "علبة", "كرتون"] : ["Piece", "Box", "Carton"]).map((name, i) => ({
        name,
        ratio: ["1", "100", "10"][i],
        price: ["1.25", "110", "980"][i],
        barcode: "62000044001" + i,
        unitCode: ["PCE", "BOX", "CTN"][i],
        factor: ["1", "100", "1000"][i],
      }));
      const item = {
        id: "p1",
        code: "CU-25",
        ref: "IT-0001",
        name: "Copper connector 2.5 mm",
        nameAr: "وصلة نحاسية 2.5 مم",
        groupId: "3",
        unit: packs[0].name,
        unitCode: "PCE",
        isActive: true,
        reorderPoint: "100",
        units: packs,
        pictureId: null,
      };
      let saved;
      await page.addInitScript((lang) => {
        localStorage.setItem("erp-lang", lang);
        localStorage.setItem(
          "erp-auth",
          JSON.stringify({
            state: {
              accessToken:
                "test." +
                btoa(JSON.stringify({ sub: "t1", companyId: "c1", exp: 2147483647 })) +
                ".test",
              refreshToken: "test",
            },
            version: 0,
          }),
        );
      }, lang);
      page.on("pageerror", (e) => console.log("Error", e.message));
      await page.route("**/*", (r) => {
        const url = new URL(r.request().url());
        if (url.origin !== base) return r.abort();
        const path = url.pathname;
        if (!path.startsWith("/api/")) return r.continue();
        if (path.endsWith("/item-groups/counts"))
          return r.fulfill({ json: [{ groupId: "3", count: 1 }] });
        if (path.endsWith("tax-codes"))
          return r.fulfill({
            json: [{ id: "vat", rate: "15", code: "VAT15", isActive: true, treatment: "STANDARD" }],
          });
        if (path.endsWith("stock-levels")) return r.fulfill({ json: [] });
        if (path.endsWith("compliance/overview")) return r.fulfill({ json: { egsUnits: [] } });

        if (r.request().method() === "PATCH" || r.request().method() === "POST") {
          saved = r.request().postDataJSON();
          return r.fulfill({ json: item });
        }
        const json = path.endsWith("users/me")
          ? {
              id: "t1",
              companyId: "c1",
              email: "team@example.test",
              companyDefaultCurrency: "SAR",
              name: "Test",
              roles: [],
              companyName: "Test Company",
              companyNameAr: "شركة تجريبية",
              permissions: [
                "item:create",
                "item:update",
                "item:read",
                "warehouse:read",
                "stock_level:read",
                "stock_movement:read",
                "sales_invoice:create",
                "sales_invoice:read",
                "tax_code:read",
                "stock:read",
                "party:read",
              ],
            }
          : path.endsWith("item-groups")
            ? groups
            : path.endsWith("/items")
              ? { data: [item], pageInfo: { hasMore: false, nextCursor: null } }
              : path.includes("license")
                ? { status: "ACTIVE", valid: true }
                : { data: [], pageInfo: { hasMore: false, nextCursor: null } };
        return r.fulfill({ json });
      });
      await page.goto(base + "/inventory/items");
      try {
        for (const group of groups) {
          const card = page.locator(".item-group-card").filter({ hasText: group.name });
          await card.waitFor();
          assert.equal(await page.locator(".item-groups-page table").count(), 0);
          await card.click();
        }
        assert.equal(new URL(page.url()).searchParams.get("group"), "3");
        await page.getByText("CU-25", { exact: true }).first().click();
        await page.locator("#itemUnit").waitFor();
        await page.locator(".item-dialog .p-dialog-header-close").click();
        const t = require("../src/locales/" + lang + "/common.json");
        await page.getByRole("button", { name: t.inventory.items.add, exact: true }).click();
        await page.locator("#itemCode").fill(item.code);
        await page.locator("#itemName").fill(item.name);
        await page.locator("#itemNameAr").fill(item.nameAr);
        await page.locator("#itemUnit").fill(packs[0].name);
        await page.locator("#itemReorderPoint").fill("100");
        await page.locator(".item-fields .p-dropdown").first().click();
        await page
          .locator(".p-dropdown-panel .p-dropdown-item:visible")
          .filter({ hasText: groups[2].name })
          .first()
          .click();
        await page.locator(".item-fields .p-dropdown").nth(1).click();
        await page.locator(".p-dropdown-panel .p-dropdown-item:visible").first().click();
        await page.locator(".item-packs-toggle").click();
        for (const [index, u] of packs.entries()) {
          if (index) await page.getByRole("button", { name: t.packs.add }).click();
          const row = page.locator(".item-pack").nth(index);
          const fields = row.locator("input.p-inputtext");
          if (index) {
            await fields.nth(0).fill(u.name);
            await fields.nth(1).fill(u.ratio);
            await row.locator(".p-dropdown").click();
            await page
              .locator(".p-dropdown-panel .p-dropdown-item:visible")
              .nth(index + 1)
              .click();
          }
          await fields.nth(index ? 2 : 0).fill(u.barcode);
          await fields.nth(index ? 3 : 1).fill(u.price);
        }
        await page.locator("#itemCode").focus();
        await page.locator("#itemCode").blur();
        await page.locator("#itemUnit").waitFor();
        await page.locator(".item-pack").nth(2).waitFor();
        await page.waitForTimeout(650);
        console.log(
          lang,
          await page.locator("output").allTextContents(),
          await page.locator(".item-dialog").boundingBox(),
        );
        if (output)
          await page
            .locator(".item-dialog")
            .screenshot({ path: output + "/items-" + lang + ".png" });
        await page.locator('.item-dialog button[type="submit"]').click();
        await page.waitForTimeout(500);
        if (
          saved?.units?.[2]?.ratio !== "10" ||
          saved?.groupId !== "3" ||
          saved?.units?.[1]?.barcode !== packs[1].barcode
        )
          throw Error("Save failed " + JSON.stringify(saved));
        assert.equal(saved.units[2].unitCode, "CTN");
        assert.equal(saved.units[0].price, "1.25");
        assert.ok(saved.units.every((u) => !("factor" in u)));
        await page.goto(base + "/sales/invoices/new");
        await page.locator(".erp-lines__account").first().click();
        await page.locator(".p-dropdown-panel .p-dropdown-filter").fill(packs[2].barcode);
        await page
          .locator(".p-dropdown-panel .p-dropdown-item")
          .filter({ hasText: item.code })
          .click();
        const price = page.getByPlaceholder(t.purchasing.unitPrice, { exact: true }).first();
        assert.equal(await price.inputValue(), "980");
        await page.locator(".erp-lines .p-dropdown").nth(1).click();
        await page
          .locator(".p-dropdown-panel .p-dropdown-item")
          .filter({ hasText: packs[1].name })
          .click();
        assert.equal(await price.inputValue(), "110");
        console.log(
          lang,
          "Group, conversion, save, barcode lookup and separate unit prices passed",
        );
      } catch (e) {
        console.log((await page.locator("body").innerText()).slice(-650));
        throw e;
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.log(e.message);
  process.exitCode = 1;
});
