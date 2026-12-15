/** @type {import('jest').Config} */
module.exports = {
  testEnvironment: "node",
  rootDir: "src",
  testRegex: ".*\\.spec\\.ts$",
  // Tests run against workspace sources, not their built dist/ (see packages/core/jest.config.cjs).
  moduleNameMapper: {
    "^@erp/integrations-runtime$": "<rootDir>/../../runtime/src/index.ts",
    "^(\\.{1,2}/.*)\\.js$": "$1",
    "^@erp/shared$": "<rootDir>/../../../shared/src/index.ts",
    "^@erp/integrations-contract$": "<rootDir>/../../contract/src/index.ts",
  },
  transform: { "^.+\\.tsx?$": ["ts-jest", { tsconfig: { module: "commonjs" } }] },
};
