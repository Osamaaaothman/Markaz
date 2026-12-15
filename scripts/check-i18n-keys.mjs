// Fails when the web app asks for a translation key that the locale files do not have
// (docs/08-FRONTEND-I18N-RULES.md). Parity between ar and en is checked by check-i18n-parity.mjs,
// so keys are looked up in en only.
// A key built at run time, t(`area.${x}`), is checked as far as its fixed part: that group must exist.
// A key held in a variable cannot be checked here.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const messages = JSON.parse(readFileSync("apps/web/src/locales/en/common.json", "utf8"));
const lookup = (key) => key.split(".").reduce((node, part) => (node && typeof node === "object" ? node[part] : undefined), messages);
const exists = (key) => lookup(key) !== undefined || ["_one", "_other"].some((suffix) => lookup(key + suffix) !== undefined);

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "apps/web/src"], { encoding: "utf8" })
  .split("\n")
  // redesign-preview is a standalone design lab (redesign.html) with its own message table, not the app.
  .filter((f) => /\.tsx?$/.test(f) && !/\.(spec|test)\./.test(f) && !f.includes("/redesign-preview/") && existsSync(f));

const missing = [];
let checked = 0;
for (const file of files) {
  const source = readFileSync(file, "utf8");
  for (const match of source.matchAll(/(?<![A-Za-z0-9_$.])(?:i18n\.)?t\(\s*(["'`])((?:(?!\1)[^\\\n])*)\1/g)) {
    const [, quote, raw] = match;
    const line = source.slice(0, match.index).split("\n").length;
    // `area.${x}` and "area." + x are both built at run time.
    const template = quote === "`" && raw.includes("${");
    const dynamic = template || raw.endsWith(".");
    const fixed = template ? raw.slice(0, raw.indexOf("${")) : raw;
    const key = dynamic ? fixed.replace(/\.?[^.]*$/, "") : raw;
    if (key === "") continue;
    checked += 1;
    const ok = dynamic ? lookup(key) !== undefined : exists(key) && typeof (lookup(key) ?? "") === "string";
    if (!ok) missing.push(`${file}:${line}  ${raw}`);
  }
}

if (missing.length) {
  console.error(`Missing translation keys (${missing.length}):\n${missing.join("\n")}`);
  process.exit(1);
}
console.log(`i18n keys OK: ${checked} lookups in ${files.length} files`);
