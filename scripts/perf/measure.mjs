// Times the heavy reports against the fixture built by seed.sql. Build @erp/core first.
//   DATABASE_URL=postgresql://erp_app@host:port/perf node scripts/perf/measure.mjs
import { createRequire } from "node:module";
import { resolve } from "node:path";

if (!/\/perf\w*(\?|$)/.test(process.env.DATABASE_URL ?? "")) throw new Error("DATABASE_URL must point at a perf* database");
const require = createRequire(resolve("packages/core/package.json"));
const { PrismaClient } = require("@erp/db");
const core = await import("../../packages/core/dist/index.js");

const url = new URL(process.env.DATABASE_URL);
url.searchParams.set("options", "-c default_transaction_read_only=on");
const prisma = new PrismaClient({ datasourceUrl: url.href });
const company = "perfco";
const from = new Date("2026-01-01");
const to = new Date("2026-12-31");
const mappings = new core.AccountMappingService(prisma, new core.PrismaAuditLogger(prisma));
const trial = new core.TrialBalanceService(prisma);

const reports = {
  "trial balance (all time)": () => trial.compute(company),
  "trial balance (one year)": () => trial.computeForPeriod(company, from, to),
  "general ledger (one account, one year)": () => new core.GeneralLedgerService(prisma).statement(company, "a8", from, to),
  "aged receivables": () => new core.AgingService(prisma, mappings).report(company, "SALES", to),
  "balance sheet": () => new core.BalanceSheetService(prisma).compute(company),
  "income statement (one year)": () => new core.IncomeStatementService(prisma).compute(company, from, to),
};
const budgetMs = 3000;
let over = 0;
for (const [name, run] of Object.entries(reports)) {
  const times = [];
  for (let i = 0; i < 3; i += 1) {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  }
  const worst = Math.max(...times);
  if (worst > budgetMs) over += 1;
  console.log(`${name}: ${times.map((t) => Math.round(t)).join(" / ")} ms ${worst > budgetMs ? "OVER BUDGET" : "ok"}`);
}
await prisma.$disconnect();
process.exit(over ? 1 : 0);
