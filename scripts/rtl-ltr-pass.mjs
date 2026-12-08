// Visits every list and form page of a running app in Arabic and English, and records what a reviewer would
// look for first: text direction, untranslated keys, sideways overflow, failed pages. Screenshots and the
// checklist are written to the output folder. Detail pages (with an id) are not covered.
//   RTL_BASE_URL=http://localhost:5173 with RTL_EMAIL and RTL_PASSWORD set, node scripts/rtl-ltr-pass.mjs <outDir>
// Not part of CI: it needs a running app with data. The missing-key check (i18n:keys) is the CI gate.
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const { chromium } = createRequire(resolve("apps/api/package.json"))("playwright");
const { RTL_BASE_URL: base, RTL_EMAIL: user, RTL_PASSWORD: pass } = process.env;
const out = process.argv[2];
if (!base || !user || !pass || !out) throw new Error("RTL_BASE_URL, RTL_EMAIL, RTL_PASSWORD and an output folder are required");
mkdirSync(out, { recursive: true });

const routes = [...readFileSync("apps/web/src/app/AppRoutes.tsx", "utf8").matchAll(/path="(\/[^"]*)"/g)]
  .map((m) => m[1])
  .filter((path) => !path.includes(":") && path !== "/login");
routes.unshift("/");
const namespaces = Object.keys(JSON.parse(readFileSync("apps/web/src/locales/en/common.json", "utf8")));
const rawKey = new RegExp(`\b(?:${namespaces.join("|")})(?:\.[A-Za-z_]+)+\b`, "g");

const browser = await chromium.launch();
const rows = [];
for (const lang of ["ar", "en"]) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: lang });
  const page = await context.newPage();
  await page.addInitScript((value) => localStorage.setItem("erp-lang", value), lang);
  await page.goto(`${base}/login`);
  await page.fill('#email', user);
  await page.fill('input[type="password"]', pass);
  await page.keyboard.press("Enter");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 60_000 });

  let failed = [];
  page.on("response", (response) => {
    if (response.status() >= 500) failed.push(`${response.status()} ${new URL(response.url()).pathname}`);
  });
  for (const route of routes) {
    failed = [];
    // Navigate inside the app so the session is kept.
    await page.evaluate((path) => {
      history.pushState({}, "", path);
      dispatchEvent(new PopStateEvent("popstate"));
    }, route);
    await page.waitForLoadState("networkidle", { timeout: 30_000 }).catch(() => failed.push("network never settled"));
    await page.waitForTimeout(900);
    const read = () =>
      page.evaluate(() => ({
        dir: document.documentElement.dir,
        text: document.body.innerText,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }));
    // A page may still be redirecting (a guard, a default tab); give it one more chance.
    const seen = await read().catch(async () => {
      await page.waitForLoadState("networkidle").catch(() => {});
      await page.waitForTimeout(3000);
      return read();
    });
    const keys = [...new Set(seen.text.match(rawKey) ?? [])];
    const problems = [
      ...(seen.dir === (lang === "ar" ? "rtl" : "ltr") ? [] : [`direction is ${seen.dir}`]),
      ...(keys.length ? [`untranslated: ${keys.join(", ")}`] : []),
      ...(seen.overflow > 2 ? [`page scrolls sideways by ${seen.overflow}px`] : []),
      ...failed,
    ];
    const name = `${lang}${route === "/" ? "-home" : route.replace(/\//g, "-")}.jpg`;
    await page.screenshot({ path: join(out, name), type: "jpeg", quality: 55 });
    rows.push({ route, lang, problems, name });
    console.log(lang, route, problems.join("; ") || "ok");
  }
  await context.close();
}
await browser.close();

writeFileSync(
  join(out, "checklist.md"),
  [
    "# RTL / LTR pass",
    "",
    `Pages: ${routes.length} × 2 languages. Automated checks: direction, untranslated keys, sideways overflow, server errors.`,
    "Mirrored icons and number/date wording need a human look at the screenshots.",
    "",
    "| Page | Language | Result | Screenshot |",
    "|---|---|---|---|",
    ...rows.map((r) => `| \`${r.route}\` | ${r.lang} | ${r.problems.join("; ") || "ok"} | ${r.name} |`),
    "",
  ].join("\n"),
);
