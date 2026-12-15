// Fixed assets end to end through the real API only: no account, category or mapping is created behind its back.
// Needs a freshly seeded database and a running API:
//   E2E_API_URL=http://127.0.0.1:3000 E2E_EMAIL=... E2E_PASSWORD=... node scripts/e2e-fixed-assets.mjs
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = process.env.E2E_API_URL ?? "http://127.0.0.1:3000";
const email = process.env.E2E_EMAIL;
const password = process.env.E2E_PASSWORD;
assert.ok(email && password, "E2E_EMAIL and E2E_PASSWORD are required");

let token = "";
async function api(method, path, body, { expect = [200, 201, 204] } = {}) {
  const headers = { "Content-Type": "application/json", "Idempotency-Key": randomUUID(), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const res = await fetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await res.text();
  const data = text && res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text;
  assert.ok(expect.includes(res.status), `${method} ${path} -> ${res.status} ${text.slice(0, 400)}`);
  return data;
}

let steps = 0;
const step = (name) => console.log(`${String(++steps).padStart(2, "0")} ${name}`);

token = (await api("POST", "/v1/auth/login", { email, password })).accessToken;

const now = new Date();
const year = now.getUTCFullYear();
const month = Math.max(1, now.getUTCMonth() - 1);
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const acquired = iso(year, month, 1);

step("a fresh company is not ready, and the setup creates only what is missing");
const before = await api("GET", "/v1/fixed-asset-setup/readiness");
assert.equal(before.ready, false);
const plan = await api("GET", "/v1/fixed-asset-setup");
const classes = plan.classes.filter((c) => !c.categoryExists).map((c) => ({ key: c.key }));
const first = await api("POST", "/v1/fixed-asset-setup", { classes });
assert.equal(first.categories, classes.length);
assert.deepEqual(await api("POST", "/v1/fixed-asset-setup", { classes }), { accounts: 0, categories: 0, mappings: 0 });
assert.equal((await api("GET", "/v1/fixed-asset-setup/readiness")).ready, true);

step("a child of the accumulated depreciation folder is a credit account, and toggling is allowed while unused");
const chart = await api("GET", "/v1/chart-of-accounts");
const folder = (code) => chart.find((a) => a.code === code);
const contra = await api("POST", "/v1/accounts", { code: "1210299", name: "Accumulated Depreciation - Test", type: "ASSET", isPostable: true, parentId: folder("12102").id });
assert.equal(contra.normalBalance, "CREDIT");
assert.equal((await api("PATCH", `/v1/accounts/${contra.id}`, { isContra: false })).normalBalance, "DEBIT");
assert.equal((await api("PATCH", `/v1/accounts/${contra.id}`, { isContra: true })).normalBalance, "CREDIT");
const dropdown = await api("GET", "/v1/accounts");
assert.ok(dropdown.some((a) => a.id === contra.id && a.normalBalance === "CREDIT"));

step("a category can be created by hand from the dropdown accounts");
const costAccount = await api("POST", "/v1/accounts", { code: "1210199", name: "Test equipment", type: "ASSET", isPostable: true, parentId: folder("12101").id });
const expenseAccount = await api("POST", "/v1/accounts", { code: "6110999", name: "Test depreciation", type: "EXPENSE", isPostable: true, parentId: folder("61109").id });
const category = await api("POST", "/v1/fixed-asset-categories", {
  code: "TEST", name: "Test equipment", numberPrefix: "TST", isDepreciable: true, defaultUsefulLifeMonths: 36,
  assetAccountId: costAccount.id, accumulatedDepreciationAccountId: contra.id, depreciationExpenseAccountId: expenseAccount.id,
});

step("register and capitalise an asset");
const cash = await api("POST", "/v1/accounts", { code: "1110199", name: "Test cash", type: "ASSET", isPostable: true, parentId: folder("11101").id });
const draft = await api("POST", "/v1/fixed-assets", { name: "Laptop", categoryId: category.id, acquisitionDate: acquired, inServiceDate: acquired, acquisitionCost: "3600.00" });
await api("POST", `/v1/fixed-assets/${draft.id}/capitalize`, { sourceAccountId: cash.id });

step("post the month's depreciation");
const preview = await api("GET", `/v1/depreciation-runs/preview?periodYear=${year}&periodMonth=${month}`);
assert.equal(preview.lines.length, 1);
const run = await api("POST", "/v1/depreciation-runs", { periodYear: year, periodMonth: month });
assert.equal(run.totalAmount, preview.totalAmount);

step("a posted account can no longer change its contra setting");
const refused = await api("PATCH", `/v1/accounts/${contra.id}`, { isContra: false }, { expect: [409] });
assert.equal(refused.error.code, "ACCOUNT_HAS_POSTINGS");

step("accumulated depreciation reduces total assets on the balance sheet, and it still balances");
const sheet = await api("GET", "/v1/balance-sheet");
assert.equal(sheet.isBalanced, true);
assert.ok(sheet.assets.lines.find((l) => l.accountId === contra.id).balance.startsWith("-"));

step("the register agrees with the ledger");
assert.equal((await api("GET", "/v1/fixed-assets/reports/reconciliation")).isReconciled, true);

step("register an asset with an opening balance");
const vehicles = (await api("GET", "/v1/fixed-asset-categories")).find((c) => c.code === "VEHICLES");
await api("POST", "/v1/fixed-assets/opening", {
  name: "Old truck", categoryId: vehicles.id, acquisitionDate: iso(year - 1, 1, 1), inServiceDate: iso(year - 1, 1, 1),
  acquisitionCost: "60000.00", openingAccumulatedDepreciation: "12000.00", openingAsOfDate: acquired,
});

step("dispose of the asset");
const disposalDate = iso(year, month, 28);
const runEnd = run.runDate;
const when = disposalDate < runEnd ? runEnd : disposalDate;
const disposalPreview = await api("GET", `/v1/fixed-assets/${draft.id}/disposal-preview?disposalDate=${when}`);
assert.ok(disposalPreview.lines.every((l) => l.accountId !== ""));
await api("POST", `/v1/fixed-assets/${draft.id}/dispose`, { disposalDate: when, disposalType: "SCRAP", reason: "end to end check" });
assert.equal((await api("GET", `/v1/fixed-assets/${draft.id}`)).status, "DISPOSED");
assert.equal((await api("GET", "/v1/balance-sheet")).isBalanced, true);
assert.equal((await api("GET", "/v1/fixed-assets/reports/reconciliation")).isReconciled, true);

step("sell an asset through a sales invoice, and the books still agree");
const sold = await api("POST", "/v1/fixed-assets", { name: "Printer", categoryId: category.id, acquisitionDate: when, inServiceDate: when, acquisitionCost: "1200.00" });
await api("POST", `/v1/fixed-assets/${sold.id}/capitalize`, { sourceAccountId: cash.id });
const salesAccounts = [
  ["ACCOUNTS_RECEIVABLE", { code: "1110999", name: "E2E receivable", type: "ASSET", parentId: folder("11109").id }],
  ["VAT_OUTPUT", { code: "2111099", name: "E2E output VAT", type: "LIABILITY", parentId: folder("21110").id }],
];
// Sales setup the fixed-asset wizard does not own: the user maps these two on the account mapping screen.
await api("POST", `/v1/fixed-assets/${sold.id}/sell`, { customerId: "x", saleDate: when, price: "1.00", taxCodeId: "x" }, { expect: [400, 404, 422] });
for (const [key, account] of salesAccounts) {
  const created = await api("POST", "/v1/accounts", { ...account, isPostable: true });
  await api("PUT", `/v1/account-mappings/${key}`, { accountId: created.id });
}
const customer = await api("POST", "/v1/parties", { name: "E2E buyer", kind: "CUSTOMER" });
let taxCodes = await api("GET", "/v1/tax-codes");
if (taxCodes.length === 0) taxCodes = [await api("POST", "/v1/tax-codes", { code: "VAT15", name: "VAT 15%", rate: "15", treatment: "STANDARD" })];
await api("POST", `/v1/fixed-assets/${sold.id}/sell`, { customerId: customer.id, saleDate: when, price: "1300.00", taxCodeId: taxCodes[0].id });
const soldDetail = await api("GET", `/v1/fixed-assets/${sold.id}`);
assert.equal(soldDetail.disposal.disposalType, "SALE");
assert.ok(soldDetail.disposal.salesInvoiceId);
assert.equal((await api("GET", "/v1/balance-sheet")).isBalanced, true);
assert.equal((await api("GET", "/v1/fixed-assets/reports/reconciliation")).isReconciled, true);

console.log(`fixed-assets end to end: ${steps} steps passed`);
