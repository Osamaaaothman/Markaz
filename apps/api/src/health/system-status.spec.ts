import { alertsFor, type SystemMetrics } from "./system-status.js";

const healthy: SystemMetrics = {
  databaseUp: true,
  redisUp: true,
  diskUsedPercent: 40,
  outboxPending: 0,
  outboxOldestMinutes: null,
  failedJobs: 0,
  recoveredScheduledJobs: 0,
  zatcaUnsent: 0,
  zatcaOldestUnsentHours: null,
};

describe("alertsFor", () => {
  it("is silent on a healthy system", () => {
    expect(alertsFor(healthy)).toEqual([]);
    expect(alertsFor({ ...healthy, recoveredScheduledJobs: 202 })).toEqual([]);
  });

  it("escalates at 24 hours without calling all pending records overdue reports", () => {
    expect(alertsFor({ ...healthy, zatcaOldestUnsentHours: 6 })).toEqual(["ZATCA_UNSENT"]);
    expect(alertsFor({ ...healthy, zatcaOldestUnsentHours: 24 })).toEqual([
      "ZATCA_UNSENT",
      "ZATCA_UNSENT_24H",
    ]);
  });

  it("raises each condition past its threshold", () => {
    expect(
      alertsFor({
        ...healthy,
        redisUp: false,
        diskUsedPercent: 81,
        outboxOldestMinutes: 6,
        failedJobs: 1,
        zatcaOldestUnsentHours: 7,
      }),
    ).toEqual(["QUEUE_DOWN", "DISK_FULL", "OUTBOX_STUCK", "FAILED_JOBS", "ZATCA_UNSENT"]);
  });
});
