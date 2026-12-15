// docs/10-TESTING-RULES.md section 9: tests must reach master data the way a customer does.
//   - e2e and QA scripts never touch the database at all.
//   - integration specs that already create master data with Prisma are listed in test-path-baseline.json; the count may only
//     go down. Run with --update after removing some.
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const root = join(import.meta.dirname, "..");
const baselinePath = join(import.meta.dirname, "test-path-baseline.json");

function walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return [];
  }
  return entries.flatMap((name) => {
    if (name === "node_modules" || name === "dist") return [];
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

const rel = (path) => relative(root, path).split(sep).join("/");
const files = ["apps", "packages", "scripts"].flatMap((d) => walk(join(root, d))).map(rel).filter((f) => /\.(ts|tsx|js|cjs|mjs)$/.test(f));

const isE2e = (f) => f.startsWith("apps/web/e2e/") || f.startsWith("scripts/") || /\.e2e(-spec)?\./.test(f);
const MASTER = /\b(?:prisma|db)\.(account|accountMapping|party|item|warehouse|taxCode|costCenter|fixedAssetCategory|employee)\.(create|createMany|upsert)\b/g;
const ANY_DB = /new PrismaClient\b|\b(?:INSERT INTO|DELETE FROM)\b|\bUPDATE\s+\w+\s+SET\b|\b(?:prisma|db)\.\w+\.(create|createMany|upsert|update|delete)\b/;

const errors = [];
const counts = {};
for (const file of files) {
  if (file === "scripts/check-test-paths.mjs") continue;
  const text = readFileSync(join(root, file), "utf8");
  if (isE2e(file)) {
    // The performance harness benchmarks core reads with a read-only Postgres connection.
    // Permit that exact constructor only. All direct writes remain forbidden.
    const source = file === "scripts/perf/measure.mjs" && text.includes("-c default_transaction_read_only=on")
      ? text.replace("new PrismaClient({ datasourceUrl: url.href })", "")
      : text;
    if (ANY_DB.test(source)) errors.push(`${file}: an e2e or QA script writes to the database directly; use the API`);
  } else if (/\.spec\.ts$/.test(file)) {
    const found = text.match(MASTER)?.length ?? 0;
    if (found > 0) counts[file] = found;
  }
}

if (process.argv.includes("--update")) {
  writeFileSync(baselinePath, `${JSON.stringify(counts, Object.keys(counts).sort(), 2)}\n`);
  console.log(`test-path baseline written: ${Object.keys(counts).length} files`);
  process.exit(0);
}

const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
for (const [file, count] of Object.entries(counts)) {
  const allowed = baseline[file] ?? 0;
  if (count > allowed) errors.push(`${file}: ${count} direct master-data creates, baseline allows ${allowed}; create them through the service`);
}

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
const total = Object.values(counts).reduce((a, b) => a + b, 0);
console.log(`test paths OK: ${total} legacy direct creates in ${Object.keys(counts).length} specs (may only go down)`);
