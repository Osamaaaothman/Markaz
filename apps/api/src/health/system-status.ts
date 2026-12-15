// What an operator needs to see before a customer notices (WEAK-5). Pure thresholds, so they are tested without
// infrastructure; nothing here sends an alert — the channel is still an open decision.
export const THRESHOLDS = {
  diskUsedPercent: 80,
  outboxOldestMinutes: 5,
  zatcaOldestUnsentHours: 6,
} as const;

export interface SystemMetrics {
  readonly databaseUp: boolean;
  readonly redisUp: boolean;
  readonly diskUsedPercent: number | null;
  readonly outboxPending: number;
  readonly outboxOldestMinutes: number | null;
  readonly failedJobs: number;
  readonly recoveredScheduledJobs: number;
  readonly zatcaUnsent: number;
  readonly zatcaOldestUnsentHours: number | null;
}

export type SystemAlert =
  | "DATABASE_DOWN"
  | "QUEUE_DOWN"
  | "DISK_FULL"
  | "OUTBOX_STUCK"
  | "FAILED_JOBS"
  | "ZATCA_UNSENT"
  | "ZATCA_UNSENT_24H";

export function alertsFor(metrics: SystemMetrics): SystemAlert[] {
  const checks: readonly [SystemAlert, boolean][] = [
    ["DATABASE_DOWN", !metrics.databaseUp],
    ["QUEUE_DOWN", !metrics.redisUp],
    ["DISK_FULL", (metrics.diskUsedPercent ?? 0) > THRESHOLDS.diskUsedPercent],
    ["OUTBOX_STUCK", (metrics.outboxOldestMinutes ?? 0) > THRESHOLDS.outboxOldestMinutes],
    ["FAILED_JOBS", metrics.failedJobs > 0],
    ["ZATCA_UNSENT", (metrics.zatcaOldestUnsentHours ?? 0) >= THRESHOLDS.zatcaOldestUnsentHours],
    ["ZATCA_UNSENT_24H", (metrics.zatcaOldestUnsentHours ?? 0) >= 24],
  ];
  return checks.filter(([, raised]) => raised).map(([alert]) => alert);
}
