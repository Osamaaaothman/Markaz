"use strict";
const { randomUUID } = require("node:crypto");

// Exercise remaining catalog writes with synthetic data. Distinguish accepted operations,
// independent reads and rejected operations in the coverage report.
async function exerciseCatalog({ db, companyId, call, parties, date }) {
  const failures = [],
    verified = [];
  const attempt = async (name, args) => {
    const r = await call(name, args);
    if (r.error) failures.push({ tool: name, code: r.error.code ?? "MCP_ERROR" });
    return r;
  };
  const id = randomUUID().slice(0, 8);
  const stock = { itemCode: "FIX-ITEM", quantity: "1" };
  const customer = await attempt("parties_createCustomer", { name: "Catalog customer " + id });
  const supplier = await attempt("parties_createSupplier", { name: "Catalog supplier " + id });
  for (const [tool, party] of [
    ["parties_createCustomer", customer],
    ["parties_createSupplier", supplier],
  ])
    if (party.id && (await call("parties_statement", { party: party.id })).found === true)
      verified.push(tool);
  if (customer.id) {
    await attempt("parties_update", { partyId: customer.id, nameAr: "عميل تجريبي" });
  }
  const code = "CAT-" + id;
  await attempt("inventory_createItem", { code, name: "Catalog item", unit: "PCS" });
  await attempt("inventory_updateItem", { itemCode: code, reorderPoint: "3" });
  await attempt("inventory_updateWarehouse", { warehouseCode: "FIX-WH", name: "Demo warehouse" });
  const group = await db.account.findFirstOrThrow({
    where: { companyId, isActive: true, isPostable: false, type: "EXPENSE" },
    orderBy: { code: "asc" },
  });
  await attempt("accounting_createAccount", {
    parentCode: group.code,
    code: group.code + id,
    name: "Catalog expense",
  });
  await attempt("purchasing_createRequest", { warehouseCode: "FIX-WH", lines: [stock] });
  for (const tool of ["sales_cancelQuotation", "sales_rejectQuotation", "sales_convertQuotation"]) {
    const q = await call("sales_createQuotation", {
      customerId: parties.one.id,
      quotationDate: date,
      notes: tool,
      lines: [{ description: "Service", unitPrice: "2", quantity: "1", taxCode: "FIX-TAX" }],
    });
    if (q.id) {
      await attempt(tool, { quotation: q.id });
      const rows = await call("quotations_search", { query: q.number });
      if (
        rows?.[0]?.status ===
        {
          sales_cancelQuotation: "CANCELLED",
          sales_rejectQuotation: "REJECTED",
          sales_convertQuotation: "CONVERTED",
        }[tool]
      )
        verified.push(tool);
    }
  }
  await attempt("sales_createCreditNote", {
    invoice: "FIX-02",
    date,
    lines: [{ description: "Fixture line", unitPrice: "1", quantity: "1" }],
  });
  const map = await db.accountMapping.findMany({
    where: { companyId },
    include: { account: true },
  });
  const expense = map.find((r) => r.key === "COST_OF_GOODS_SOLD").account,
    payable = map.find((r) => r.key === "ACCOUNTS_PAYABLE").account;
  const cashGroup = map.find((row) => row.key === "CASH_ACCOUNTS_PARENT").account;
  let cash = cashGroup.isPostable
    ? cashGroup
    : await db.account.findFirst({
        where: { companyId, parentId: cashGroup.id, isActive: true, isPostable: true },
        orderBy: { code: "asc" },
      });
  if (!cash) {
    const code = cashGroup.code + "98";
    await attempt("accounting_createAccount", {
      parentCode: cashGroup.code,
      code,
      name: "Demo cash till",
    });
    cash = await db.account.findFirstOrThrow({ where: { companyId, code } });
  }
  for (const [key, a] of Object.entries({
    PROJECT_ISSUE_EXPENSE: expense,
    SALARY_EXPENSE: expense,
    GOSI_EMPLOYER_EXPENSE: expense,
    GOSI_PAYABLE: payable,
    NET_PAY_PAYABLE: payable,
    SALARY_ADVANCES_RECEIVABLE: cash,
  })) {
    await db.accountMapping.upsert({
      where: { companyId_key: { companyId, key } },
      create: { id: randomUUID(), companyId, key, accountId: a.id },
      update: {},
    });
  }
  const args = { amount: "1", cashAccountCode: cash.code, method: "CASH", paymentDate: date };
  const receipt = await attempt("payments_customerReceipt", {
    ...args,
    partyId: parties.one.id,
    reference: "C-" + id,
  });
  await attempt("payments_supplierPayment", {
    ...args,
    partyId: parties.two.id,
    reference: "P-" + id,
  });
  if (receipt.id) await attempt("payments_reverse", { payment: receipt.id });
  await attempt("inventory_stockIssue", {
    warehouseCode: "FIX-WH",
    costCenter: "FIX-CC",
    documentDate: date,
    lines: [stock],
  });
  await attempt("hr_createEmployee", {
    name: "Catalog employee " + id,
    nationalId: "1234567890",
    isSaudi: true,
    bankIban: "SA0380000000608010167519",
    hireDate: date,
    basicSalary: "2000",
  });
  await attempt("hr_payrollRun", {
    periodYear: Number(date.slice(0, 4)),
    periodMonth: Number(date.slice(5, 7)),
    runDate: date,
  });
  return { failures, verified };
}
module.exports = { exerciseCatalog };
