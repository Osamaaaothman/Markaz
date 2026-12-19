// Install runbook step — docs/14-MILESTONES.md M1/M2: seed the initial admin user,
// default currency, chart of accounts template, and current fiscal year/periods.
// Run once per new deployment: npm run seed --workspace=@erp/db
//
// Never invents a credential (CLAUDE.md §4) — refuses to run without a real admin
// email/password supplied via environment, and refuses obvious placeholder values.
//
// The chart of accounts comes from coa-template.json (the accountant-supplied guide,
// levels 1-4) — docs/05-ACCOUNTING-INTEGRITY-RULES.md §4: "Each tenant starts from a
// seeded template and may customise it. The template is data, not code." A company
// customises it after install. Fiscal year defaults to the Gregorian calendar year
// with 12 monthly periods per docs/01-OPEN-DECISIONS.md assumption C4 — B7 (whether
// 13-period/adjustment periods are ever needed) is still open and does not block this
// default.
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { hash } from "@node-rs/argon2";
import { uuidv7 } from "uuidv7";

// docs/04-DATA-MODEL-RULES.md §3 — see the matching comment in apps/api/src/main.ts.
process.env.TZ = process.env.TZ ?? "UTC";

const prisma = new PrismaClient();

// Human-readable references (ACC-000217, USR-000001, ROL-000001) — kept in step with
// packages/core/src/reference.ts (the one every API service goes through), but duplicated
// here in its own minimal form: packages/db must not depend on @erp/core (core depends on
// db, and a seed script is not worth the layering that pulling in the full numbering
// service would add). One table (document_number_series, document type REF_<PREFIX>,
// fiscal year "ALL") and padding stay identical between the two, so a ref allocated by
// either one slots into the same sequence.
const REF_PREFIXES = { account: "ACC", user: "USR", role: "ROL", party: "PRT" } as const;

async function allocateSeedRef(companyId: string, kind: keyof typeof REF_PREFIXES): Promise<string> {
  const prefix = REF_PREFIXES[kind];
  const documentType = `REF_${prefix}`;
  const fiscalYear = "ALL";

  await prisma.documentNumberSeries.upsert({
    where: { companyId_documentType_fiscalYear: { companyId, documentType, fiscalYear } },
    create: { id: uuidv7(), companyId, documentType, fiscalYear, prefix: `${prefix}-`, padding: 6, lastNumber: 0 },
    update: {},
  });
  const row = await prisma.documentNumberSeries.update({
    where: { companyId_documentType_fiscalYear: { companyId, documentType, fiscalYear } },
    data: { lastNumber: { increment: 1 } },
  });
  return `${row.prefix}${String(row.lastNumber).padStart(row.padding, "0")}`;
}

const PERMISSION_CATALOG = [
  { code: "user:create", description: "Create a new user in this company" },
  { code: "user:read", description: "View users in this company" },
  { code: "role:create", description: "Create a new role" },
  { code: "role:read", description: "View roles in this company" },
  { code: "role:assign", description: "Assign a role to a user" },
  { code: "journal_entry:create", description: "Post a manual journal entry" },
  { code: "journal_entry:read", description: "View journal entries" },
  { code: "journal_entry:reverse", description: "Reverse a posted journal entry" },
  // Admin only: the preset roles grant journal_entry "*", so it is excluded there.
  { code: "journal_entry:override_control", description: "Post a manual entry to a control account, with a recorded reason" },
  { code: "trial_balance:read", description: "View the trial balance" },
  { code: "balance_sheet:read", description: "View the balance sheet" },
  { code: "income_statement:read", description: "View the income statement and cash flow statement" },
  { code: "account:read", description: "View the chart of accounts" },
  { code: "account:create", description: "Add an account to the chart of accounts" },
  { code: "account:update", description: "Edit an account's names, linked party and colour" },
  { code: "account:delete", description: "Delete an account nothing uses" },
  { code: "party:read", description: "View parties (people, companies, employees)" },
  { code: "party:create", description: "Add a party" },
  { code: "party:update", description: "Edit a party" },
  { code: "fiscal_period:read", description: "View fiscal periods" },
  // M4 — inventory
  { code: "warehouse:read", description: "View warehouses" },
  { code: "warehouse:create", description: "Add a warehouse" },
  { code: "warehouse:update", description: "Edit a warehouse" },
  { code: "item:read", description: "View items" },
  { code: "item:create", description: "Add an item" },
  { code: "item:update", description: "Edit an item" },
  { code: "stock:read", description: "View stock levels and the reorder list" },
  { code: "account_mapping:read", description: "View the inventory account mapping" },
  { code: "account_mapping:update", description: "Change the inventory account mapping" },
  { code: "goods_receipt:create", description: "Post a goods receipt" },
  { code: "goods_receipt:read", description: "View goods receipts" },
  { code: "goods_return:create", description: "Return goods to a supplier before the invoice is matched" },
  { code: "goods_return:read", description: "View purchase returns" },
  { code: "stock_issue:create", description: "Post a stock issue" },
  { code: "stock_issue:read", description: "View stock issues" },
  { code: "stock_count:create", description: "Record a stock count" },
  { code: "stock_count:read", description: "View stock counts" },
  { code: "stock_count:post", description: "Post a recorded stock count" },
  { code: "purchase_request:create", description: "Raise a purchase request" },
  { code: "purchase_request:read", description: "View purchase requests" },
  { code: "purchase_request:reject", description: "Reject a purchase request" },
  { code: "purchase_request:review", description: "Review purchase requests: accept one so an order can be made from it" },
  { code: "purchase_order:create", description: "Create a purchase order" },
  { code: "purchase_order:read", description: "View purchase orders" },
  { code: "purchase_order:approve", description: "Approve or reject a purchase order above the approval threshold" },
  { code: "purchase_order:cancel", description: "Cancel a purchase order that has not been received" },
  { code: "approval_policy:read", description: "View approval thresholds" },
  { code: "approval_policy:update", description: "Change approval thresholds" },
  { code: "supplier_invoice:create", description: "Post a supplier invoice" },
  { code: "supplier_invoice:read", description: "View supplier invoices and debit notes" },
  { code: "debit_note:create", description: "Post a debit note against a supplier invoice or a sales invoice" },
  { code: "tax_code:read", description: "View tax codes" },
  { code: "tax_code:create", description: "Create tax codes" },
  { code: "tax_code:update", description: "Edit or deactivate tax codes" },
  { code: "quotation:create", description: "Create a quotation" },
  { code: "quotation:read", description: "View quotations" },
  { code: "quotation:update", description: "Reject or cancel a quotation" },
  { code: "sales_order:create", description: "Create a sales order" },
  { code: "sales_order:read", description: "View sales orders" },
  { code: "sales_order:cancel", description: "Cancel a sales order with nothing invoiced" },
  { code: "sales_delivery_note:create", description: "Record a goods delivery note against a sales order" },
  { code: "sales_delivery_note:read", description: "View goods delivery notes" },
  { code: "bot_connection:read", description: "View chat bot connections, linked accounts and delivery history" },
  { code: "bot_connection:manage", description: "Connect, configure, disable and remove chat bots" },
  { code: "addon:read", description: "View add-ons, their connections and sync health" },
  { code: "addon:manage", description: "Install a licence, connect add-ons, rotate keys and go live" },
  { code: "ai_assistant:use", description: "Use the AI assistant to ask questions (read only)" },
  { code: "ai_assistant:interact", description: "Let the AI assistant propose changes for review" },
  { code: "ai_assistant:auto", description: "Let the AI assistant run low-risk changes without review" },
  { code: "ai_settings:manage", description: "Configure the AI provider, model, key and limits" },
  { code: "sales_invoice:create", description: "Post a sales invoice" },
  { code: "sales_invoice:read", description: "View sales invoices and credit notes" },
  { code: "sales_invoice:void_rejected", description: "Void a sales invoice ZATCA rejected so it can be corrected and issued again" },
  { code: "credit_note:create", description: "Post a credit note against an invoice" },
  { code: "payment:read", description: "View customer receipts and supplier payments" },
  { code: "payment:create", description: "Reverse a payment, or settle on-account money against invoices" },
  { code: "cash_expense:create", description: "Record a small cash outlay straight to an expense account" },
  { code: "cash_expense:read", description: "View recorded cash expenses" },
  { code: "customer_receipt:create", description: "Record a payment received from a customer" },
  { code: "supplier_payment:create", description: "Record a payment made to a supplier" },
  { code: "aging_report:read", description: "View receivables and payables ageing" },
  { code: "party_statement:read", description: "View customer and supplier statements" },
  { code: "attachment:read", description: "View and download attached documents" },
  { code: "attachment:create", description: "Attach a document to a record" },
  { code: "attachment:delete", description: "Remove an attached document" },
  { code: "company:read", description: "View the company settings and logo" },
  { code: "company:update", description: "Change the company logo" },
  { code: "audit_log:read", description: "View the audit log (who changed what, and when)" },
  // M-HR1 — payroll
  { code: "employee:read", description: "View employees" },
  { code: "employee:create", description: "Add an employee" },
  { code: "employee:update", description: "Edit an employee" },
  { code: "allowance_type:create", description: "Add an allowance type (housing, transport, food, ...)" },
  { code: "allowance_type:update", description: "Edit or stop an allowance type, including which bases it counts in" },
  { code: "payroll_run:create", description: "Run payroll for a period" },
  { code: "payroll_run:read", description: "View payroll runs and payslips" },
  { code: "salary_advance:create", description: "Grant a salary advance" },
  { code: "salary_advance:read", description: "View salary advances" },
  { code: "salary_advance:repay", description: "Record an employee repaying a salary advance" },
  { code: "end_of_service:create", description: "Settle an employee's end-of-service gratuity" },
  { code: "hr_payment:create", description: "Pay salaries, social insurance and end-of-service gratuities" },
  { code: "hr_payment:read", description: "View salary, social insurance and gratuity payments" },
  // M7 — ZATCA e-invoicing compliance
  { code: "compliance:read", description: "View the seller profile, EGS units and ZATCA status of invoices" },
  { code: "compliance:manage", description: "Edit the seller profile, add an EGS unit, and run onboarding (CSR, OTP, certificates) — docs/06 §5: a separately audited privilege" },
  // Bank reconciliation (docs/adr/0006-bank-reconciliation.md)
  { code: "bank_reconciliation:read", description: "View bank statements and reconciliation reports" },
  { code: "bank_reconciliation:manage", description: "Import bank statements, match them and post entries from unmatched lines" },
  { code: "credit_control:read", description: "View credit limits, payment terms and customer exposure" },
  { code: "credit_control:manage", description: "Set the credit policy, customer limits and payment terms" },
  { code: "credit_limit:override", description: "Sell past a credit limit or to an overdue customer, with a reason" },
  // Fixed assets (outside official Tier 1 scope, built at the owner's request — docs/Planning/fixed-assets-plan.md)
  { code: "fixed_asset:read", description: "View the fixed asset register, schedules and reports" },
  { code: "fixed_asset:create", description: "Create and edit draft fixed assets" },
  { code: "fixed_asset:update", description: "Edit an asset's non-financial details and transfer it" },
  { code: "fixed_asset:capitalize", description: "Post a fixed asset to the ledger (capitalise or register an opening asset)" },
  { code: "fixed_asset:dispose", description: "Dispose of (scrap or write off) a fixed asset" },
  { code: "fixed_asset_category:read", description: "View fixed asset categories" },
  { code: "fixed_asset_category:manage", description: "Create and edit fixed asset categories" },
  { code: "depreciation_run:read", description: "View depreciation runs" },
  { code: "depreciation_run:post", description: "Post a monthly depreciation run" },
  { code: "depreciation_run:reverse", description: "Reverse the latest depreciation run" },
  // Point of sale (ADR-0006)
  { code: "pos:sell", description: "Use the point of sale: open and close own shift and sell" },
  { code: "pos:return", description: "Take returns at the point of sale" },
  { code: "pos:approve", description: "Approve till exceptions: discount above the limit, drawer opening, price override" },
  { code: "pos:read", description: "View POS sessions, X and Z reports and cashier performance" },
  { code: "pos:manage", description: "Set up registers, POS prices, barcodes, promotions and settings" },
] as const;

// Roles offered on a fresh install besides Admin, so a company does not start by building them. Each maps a resource to the actions it
// gets ("*" = all of that resource's actions). They are a starting point the company edits, not rules: a preset is created only when
// no role of that name exists, so re-running the seed never undoes a company's own changes (and a permission added in a later
// version does not reach an existing preset role: grant it by hand).
const PRESET_ROLES: Readonly<Record<string, Readonly<Record<string, readonly string[] | "*">>>> = {
  Accountant: {
    journal_entry: ["create", "read", "reverse"], trial_balance: "*", balance_sheet: "*", income_statement: "*", aging_report: "*", party_statement: "*", fiscal_period: "*",
    account: ["read", "create", "update"], account_mapping: "*", tax_code: "*", party: "*", payment: "*", cash_expense: "*", customer_receipt: "*", supplier_payment: "*",
    supplier_invoice: ["read"], sales_invoice: ["read"], purchase_order: ["read"], goods_receipt: ["read"], stock: ["read"], item: ["read"],
    debit_note: "*", credit_note: "*", hr_payment: "*", payroll_run: ["read"], company: ["read"], attachment: "*", compliance: ["read"],
    fixed_asset: "*", fixed_asset_category: "*", depreciation_run: "*", bank_reconciliation: "*", credit_control: "*", credit_limit: "*",
  },
  Purchasing: {
    purchase_request: ["create", "read", "reject", "review"], purchase_order: ["create", "read", "cancel"], goods_receipt: "*", goods_return: "*",
    supplier_invoice: "*", debit_note: "*", party: ["read", "create", "update"], item: "*", warehouse: ["read"], stock: ["read"], attachment: ["read", "create"],
  },
  Warehouse: {
    item: "*", warehouse: "*", stock: "*", goods_receipt: "*", stock_issue: "*", stock_count: "*", sales_delivery_note: "*", attachment: ["read", "create"],
  },
  Sales: {
    credit_control: ["read"],
    quotation: "*", sales_order: "*", sales_delivery_note: "*", sales_invoice: "*", credit_note: "*", debit_note: "*", customer_receipt: "*", party: ["read", "create", "update"], item: ["read"], warehouse: ["read"], stock: ["read"], attachment: ["read", "create"],
  },
  Cashier: { pos: ["sell"] },
  // Only the AI assistant (asking, proposing changes, low-risk auto mode); give it to whoever may use the assistant.
  "AI assistant": { ai_assistant: "*" },
  "Human resources": {
    employee: "*", payroll_run: "*", salary_advance: "*", end_of_service: "*", allowance_type: "*", hr_payment: "*", party: ["read"], attachment: ["read", "create"],
  },
};

const PLACEHOLDER_VALUES = new Set(["changeme", "password", "admin", "test", ""]);

interface AccountTemplateEntry {
  readonly code: string;
  readonly name: string;
  readonly nameAr: string;
  readonly type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE";
  readonly normalBalance: "DEBIT" | "CREDIT";
  readonly isPostable: boolean;
  readonly parentCode?: string;
  // Added to a chart created now, never silently into a chart a company already has (the setup wizard does that).
  readonly freshOnly?: boolean;
}

// The template is data, not code (docs/05-ACCOUNTING-INTEGRITY-RULES.md §4) — it lives
// in coa-template.json, generated from the accountant-supplied guide (levels 1-4 only;
// per-party level-5 accounts are per-company data). Entries are ordered parents-first.
const CHART_OF_ACCOUNTS_TEMPLATE = (
  JSON.parse(readFileSync(new URL("./coa-template.json", import.meta.url), "utf8")) as {
    accounts: readonly AccountTemplateEntry[];
  }
).accounts;

async function seedChartOfAccounts(companyId: string): Promise<void> {
  const codeToId = new Map<string, string>();
  const isFresh = (await prisma.account.count({ where: { companyId } })) === 0;
  // Parents first (the template is ordered that way), then children.
  for (const entry of CHART_OF_ACCOUNTS_TEMPLATE) {
    if (entry.freshOnly && !isFresh) continue;
    const parentId = entry.parentCode ? codeToId.get(entry.parentCode) : undefined;
    if (entry.parentCode && !parentId) {
      throw new Error(`Template account ${entry.code}: parent ${entry.parentCode} not seeded before it`);
    }
    const account = await prisma.account.upsert({
      where: { companyId_code: { companyId, code: entry.code } },
      create: {
        id: uuidv7(),
        ref: await allocateSeedRef(companyId, "account"),
        companyId,
        code: entry.code,
        name: entry.name,
        nameAr: entry.nameAr,
        type: entry.type,
        normalBalance: entry.normalBalance,
        isContra: entry.normalBalance !== (entry.type === "ASSET" || entry.type === "EXPENSE" ? "DEBIT" : "CREDIT"),
        isPostable: entry.isPostable,
        ...(parentId ? { parentId } : {}),
      },
      update: {},
    });
    codeToId.set(entry.code, account.id);
  }
}

async function seedCurrentFiscalYear(companyId: string): Promise<void> {
  const year = new Date().getFullYear();
  const fiscalYear = await prisma.fiscalYear.upsert({
    where: { companyId_name: { companyId, name: `FY${year}` } },
    create: {
      id: uuidv7(),
      companyId,
      name: `FY${year}`,
      startDate: new Date(Date.UTC(year, 0, 1)),
      endDate: new Date(Date.UTC(year, 11, 31)),
    },
    update: {},
  });

  for (let month = 0; month < 12; month++) {
    await prisma.fiscalPeriod.upsert({
      where: { companyId_fiscalYearId_periodNumber: { companyId, fiscalYearId: fiscalYear.id, periodNumber: month + 1 } },
      create: {
        id: uuidv7(),
        companyId,
        fiscalYearId: fiscalYear.id,
        periodNumber: month + 1,
        startDate: new Date(Date.UTC(year, month, 1)),
        endDate: new Date(Date.UTC(year, month + 1, 0)),
      },
      update: {},
    });
  }
}

async function seedPresetRoles(companyId: string): Promise<void> {
  const permissions = await prisma.permission.findMany();
  for (const [name, grants] of Object.entries(PRESET_ROLES)) {
    const existing = await prisma.role.findUnique({ where: { companyId_name: { companyId, name } } });
    if (existing) continue;
    const role = await prisma.role.create({ data: { id: uuidv7(), ref: await allocateSeedRef(companyId, "role"), companyId, name } });
    for (const permission of permissions) {
      const [resource, action] = permission.code.split(":");
      const allowed = grants[resource ?? ""];
      if (allowed === undefined || (allowed !== "*" && !allowed.includes(action ?? ""))) continue;
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: permission.id } });
    }
  }
}

async function main(): Promise<void> {
  const adminEmail = process.env.SEED_ADMIN_EMAIL;
  const adminPassword = process.env.SEED_ADMIN_PASSWORD;

  if (!adminEmail || !adminPassword) {
    throw new Error(
      "SEED_ADMIN_EMAIL and SEED_ADMIN_PASSWORD must be set — see .env.example. Refusing to invent one.",
    );
  }
  if (PLACEHOLDER_VALUES.has(adminPassword.toLowerCase()) || adminPassword.length < 12) {
    throw new Error("SEED_ADMIN_PASSWORD looks like a placeholder or is too short (min 12 chars).");
  }

  // The company names are optional install settings. When given they are written (on a re-run too); when not, an
  // existing company keeps what it has and a new one is called "Default Company" with no Arabic name.
  const companyName = process.env.SEED_COMPANY_NAME?.trim();
  const companyNameAr = process.env.SEED_COMPANY_NAME_AR?.trim();
  const company = await prisma.company.upsert({
    where: { id: "default-company" },
    create: { id: "default-company", name: companyName || "Default Company", nameAr: companyNameAr || null },
    update: { ...(companyName ? { name: companyName } : {}), ...(companyNameAr ? { nameAr: companyNameAr } : {}) },
  });

  await prisma.currency.upsert({
    where: { code: "SAR" },
    create: { code: "SAR", name: "Saudi Riyal", minorUnitDigits: 2 },
    update: {},
  });

  for (const permission of PERMISSION_CATALOG) {
    await prisma.permission.upsert({
      where: { code: permission.code },
      create: { id: uuidv7(), code: permission.code, description: permission.description },
      update: { description: permission.description },
    });
  }

  const adminRole = await prisma.role.upsert({
    where: { companyId_name: { companyId: company.id, name: "Admin" } },
    create: { id: uuidv7(), ref: await allocateSeedRef(company.id, "role"), companyId: company.id, name: "Admin" },
    update: {},
  });

  const allPermissions = await prisma.permission.findMany();
  for (const permission of allPermissions) {
    await prisma.rolePermission.upsert({
      where: { roleId_permissionId: { roleId: adminRole.id, permissionId: permission.id } },
      create: { roleId: adminRole.id, permissionId: permission.id },
      update: {},
    });
  }

  await seedPresetRoles(company.id);
  await seedChartOfAccounts(company.id);
  for (const [key, code] of [["CASH_ACCOUNTS_PARENT", "11101"], ["BANK_ACCOUNTS_PARENT", "11102"]] as const) {
    const folder = await prisma.account.findFirst({ where: { companyId: company.id, code, type: "ASSET", isPostable: false, isActive: true } });
    if (folder) await prisma.accountMapping.upsert({
      where: { companyId_key: { companyId: company.id, key } },
      create: { id: uuidv7(), companyId: company.id, key, accountId: folder.id },
      update: {},
    });
  }
  await seedCurrentFiscalYear(company.id);

  const existingAdmin = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (existingAdmin) {
    console.log(`Admin user ${adminEmail} already exists — skipping user creation.`);
    console.log(`Seeded company "${company.name}", chart of accounts, and current fiscal year.`);
    return;
  }

  const passwordHash = await hash(adminPassword);
  const admin = await prisma.user.create({
    data: {
      id: uuidv7(),
      ref: await allocateSeedRef(company.id, "user"),
      companyId: company.id,
      email: adminEmail,
      passwordHash,
      roles: { create: [{ roleId: adminRole.id }] },
    },
  });

  console.log(
    `Seeded company "${company.name}", chart of accounts, current fiscal year, and admin user ${admin.email}.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => {
    void prisma.$disconnect();
  });
