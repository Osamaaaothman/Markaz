import { alertsFor, type SystemMetrics } from "./system-status.js";

const healthy: SystemMetrics = { databaseUp: true, redisUp: true, diskUsedPercent: 40, outboxPending: 0, outboxOldestMinutes: null, failedJobs: 0, zatcaUnsent: 0, zatcaOldestUnsentHours: null };

describe("alertsFor", () => {
  it("is silent on a healthy system", () => {
    expect(alertsFor(healthy)).toEqual([]);
  });

  it("raises each condition past its threshold", () => {
    expect(alertsFor({ ...healthy, redisUp: false, diskUsedPercent: 81, outboxOldestMinutes: 6, failedJobs: 1, zatcaOldestUnsentHours: 7 })).toEqual([
      "QUEUE_DOWN",
      "DISK_FULL",
      "OUTBOX_STUCK",
      "FAILED_JOBS",
      "ZATCA_UNSENT",
    ]);
  });
});
