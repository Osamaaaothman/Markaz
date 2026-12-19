// Preload only in the resettable demonstration process. Database time and elapsed timers stay real.
const { mock } = require("node:test");
mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-25T12:00:00.000Z") });
