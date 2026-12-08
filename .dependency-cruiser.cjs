// Enforces the module boundary rules in docs/02-ARCHITECTURE-RULES.md §1.
// Run: pnpm boundaries

/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-cross-module-internals",
      comment:
        "Modules talk through Core or a published index.ts, never another module's internals.",
      severity: "error",
      from: { path: "^packages/modules/([^/]+)/" },
      to: {
        path: "^packages/modules/([^/]+)/(?!index\\.ts$).+",
        pathNot: "^packages/modules/$1/",
      },
    },
    {
      name: "no-core-depends-on-modules",
      comment: "Core must not know its consumers exist.",
      severity: "error",
      from: { path: "^packages/core/" },
      to: { path: "^packages/modules/" },
    },
    {
      name: "no-module-depends-on-zatca-directly",
      comment: "Modules depend on the compliance contract only, never a country pack.",
      severity: "error",
      from: { path: "^packages/modules/" },
      to: { path: "^packages/compliance/zatca-sa/" },
    },
    {
      name: "no-web-into-backend-internals",
      comment: "Frontend talks HTTP + generated types only.",
      severity: "error",
      from: { path: "^apps/web/" },
      to: { path: "^(apps/api|packages/core|packages/modules|packages/db)/" },
    },
    {
      name: "no-vendor-adapter-reaches-into-the-erp",
      comment: "A vendor package sees only the contract, the runtime and shared (docs/adr/0006).",
      severity: "error",
      from: { path: "^packages/integrations/(?!contract/|runtime/)([^/]+)/" },
      to: {
        path: "^(apps/|packages/)|node_modules/(@nestjs|@prisma|\.prisma)/",
        pathNot: "^packages/(integrations/(contract|runtime|$1)|shared)/",
      },
    },
    {
      name: "no-core-depends-on-a-vendor",
      comment: "Core knows the ports, never an adapter.",
      severity: "error",
      from: { path: "^packages/core/" },
      to: { path: "^packages/integrations/(?!contract/)" },
    },
    {
      name: "only-registrations-import-vendors",
      comment: "apps/api/src/addons/addon-registrations.ts is the single place vendors are named.",
      severity: "error",
      from: { path: "^apps/", pathNot: "^apps/api/src/addons/addon-registrations\.ts$|\.(spec|esm-test)\.ts$" },
      to: { path: "^packages/integrations/(?!contract/|runtime/)|^packages/integrations/contract/(src|dist)/testing/" },
    },
    {
      name: "no-web-imports-integrations",
      comment: "The web app talks to the API only.",
      severity: "error",
      from: { path: "^apps/web/" },
      to: { path: "^packages/(integrations|license-format)/" },
    },
    {
      name: "no-circular",
      comment: "Circular dependencies make module boundaries meaningless.",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.base.json" },
    enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "require"] },
    // package.json scans src/ folders only. Imports resolving into another package's dist/ must stay
    // visible to the rules, so dist is not followed rather than excluded.
    doNotFollow: { path: "(^|/)(node_modules|dist)/" },
  },
};
