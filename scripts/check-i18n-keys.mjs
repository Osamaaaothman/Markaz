// Check web translation calls against the namespace actually used by i18next. The parity check
// independently validates Arabic and English for every namespace and server-rendered document.
// Variable keys can only be checked up to their last complete, statically known segment.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import ts from "typescript";

const localeDir = "apps/web/src/locales/en";
const messages = new Map(
  readdirSync(localeDir).filter((name) => name.endsWith(".json")).map((name) => [
    name.slice(0, -5),
    JSON.parse(readFileSync(`${localeDir}/${name}`, "utf8")),
  ]),
);
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "apps/web/src"], { encoding: "utf8" })
  .split("\n")
  // redesign-preview is a standalone design lab (redesign.html) with its own message table, not the app.
  .filter((f) => /\.tsx?$/.test(f) && !/\.(spec|test)\./.test(f) && !f.includes("/redesign-preview/") && existsSync(f));

const missing = [];
let checked = 0;
const literal = (node) => node && ts.isStringLiteralLike(node) ? node.text : undefined;
const namespace = (node) => literal(node && ts.isArrayLiteralExpression(node) ? node.elements[0] : node);

function checkKey(file, source, argument, ns, computed = false) {
  if (!argument) return;
  if (ts.isConditionalExpression(argument)) {
    checkKey(file, source, argument.whenTrue, ns, computed);
    checkKey(file, source, argument.whenFalse, ns, computed);
    return;
  }
  if (ts.isArrayLiteralExpression(argument)) {
    for (const item of argument.elements) checkKey(file, source, item, ns);
    return;
  }
  if (ts.isBinaryExpression(argument) && argument.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    checkKey(file, source, argument.left, ns, true);
    return;
  }
  const template = ts.isTemplateExpression(argument);
  const raw = template ? argument.head.text : literal(argument);
  if (raw === undefined) return;
  const colon = raw.indexOf(":");
  const name = colon < 0 ? ns : raw.slice(0, colon);
  const value = raw.slice(colon + 1);
  const dynamic = computed || template || value.endsWith(".");
  const key = dynamic ? value.replace(/\.?[^.]*$/, "") : value;
  if (!key) return;
  const lookup = (path) => path.split(".").reduce((node, part) =>
    node && typeof node === "object" && Object.hasOwn(node, part) ? node[part] : undefined, messages.get(name));
  checked += 1;
  const ok = dynamic ? lookup(key) !== undefined : ["", "_one", "_other"].some((suffix) => typeof lookup(key + suffix) === "string");
  if (!ok) {
    const { line } = source.getLineAndCharacterOfPosition(argument.getStart(source));
    missing.push(`${file}:${line + 1}  ${name}:${argument.getText(source)}`);
  }
}

for (const file of files) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest);
  const feature = file.match(/\/features\/([^/]+)\//)?.[1];

  // Each component can bind its own translator. A feature helper such as receipt-print receives
  // a fixed, feature-scoped TFunction instead of calling useTranslation itself.
  function visit(node, bindings) {
    if (ts.isFunctionLike(node)) {
      bindings = new Map(bindings);
      for (const parameter of node.parameters) {
        const type = parameter.type;
        if (type && ts.isTypeReferenceNode(type) && type.typeName.getText(source) === "TFunction") {
          const typed = type.typeArguments?.[0];
          const ns = typed && ts.isLiteralTypeNode(typed) ? literal(typed.literal) : undefined;
          bindings.set(parameter.name.getText(source), ns ?? (messages.has(feature) ? feature : "common"));
        }
      }
    }
    if (ts.isBlock(node)) bindings = new Map(bindings);
    if (ts.isVariableDeclaration(node) && node.initializer && ts.isCallExpression(node.initializer)) {
      const call = node.initializer;
      if (ts.isObjectBindingPattern(node.name) && call.expression.getText(source) === "useTranslation") {
        for (const field of node.name.elements) {
          if ((field.propertyName ?? field.name).getText(source) === "t") {
            bindings.set(field.name.getText(source), namespace(call.arguments[0]) ?? "common");
          }
        }
      } else if (ts.isIdentifier(node.name) && call.expression.getText(source) === "i18n.getFixedT") {
        bindings.set(node.name.text, namespace(call.arguments[1]) ?? "common");
      }
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(source);
      const ns = callee === "i18n.t" ? "common" : bindings.get(callee);
      if (ns) {
        const options = node.arguments[1];
        const override = options && ts.isObjectLiteralExpression(options)
          ? options.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(source) === "ns")
          : undefined;
        checkKey(file, source, node.arguments[0], namespace(override?.initializer) ?? ns);
      }
    }
    ts.forEachChild(node, (child) => visit(child, bindings));
  }
  visit(source, new Map([["t", "common"]]));
}

// UsersPage builds these keys from permission codes. A missing translation otherwise shows raw API codes.
const seed = "packages/db/prisma/seed.ts";
const permissionKeys = new Set();
for (const [, resource, action] of readFileSync(seed, "utf8").matchAll(/\bcode:\s*["']([a-z_]+):([a-z_]+)["']/g)) {
  permissionKeys.add(`resources.${resource}`);
  permissionKeys.add(`actions.${action}`);
}
for (const key of permissionKeys) {
  const [group, code] = key.split(".");
  checked += 1;
  if (typeof messages.get("common")?.settings?.usersRoles?.[group]?.[code] !== "string") {
    missing.push(`${seed}  common:settings.usersRoles.${key}`);
  }
}

if (missing.length) {
  console.error(`Missing translation keys (${missing.length}):\n${missing.join("\n")}`);
  process.exit(1);
}
console.log(`i18n keys OK: ${checked} lookups in ${files.length} files across ${messages.size} namespaces`);
