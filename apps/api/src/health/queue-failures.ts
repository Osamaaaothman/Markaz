import { Queue } from "bullmq";
import type IORedis from "ioredis";
import { deadLetterQueueName, type DeadLetterPayload } from "../jobs/create-monitored-worker.js";
import type { JobData } from "../jobs/job-conventions.js";

// Bound each status probe. Uninspected or missing records stay in the alert count.
const LIMIT = 500;

function scheduled(name: string, id: string | undefined, data: JobData | undefined): boolean {
  const prefix = `repeat:${name}:`;
  return (
    typeof id === "string" &&
    id.startsWith(prefix) &&
    /^\d+$/.test(id.slice(prefix.length)) &&
    data?.correlationId === `${name}:scheduled` &&
    Object.keys(data).length === 1
  );
}

function connectionFailure(reason: string): boolean {
  return (
    typeof reason === "string" &&
    /Authentication failed against database server|Server has closed the connection\.|\bP(?:1000|1001|1017)\b/.test(
      reason,
    )
  );
}

// A subsequent successful poll supersedes only an earlier database connectivity
// failure of that same scheduler. This says nothing about licence activation or
// downstream document acceptance. The original jobs and dead letters are untouched.
export async function queueFailures(
  connection: IORedis,
  name: string,
  outboxDrained: boolean,
  prefix = "bull",
): Promise<{ failedJobs: number; recoveredScheduledJobs: number }> {
  const opts = { connection, prefix, skipMetasUpdate: true };
  const queue = new Queue<JobData>(name, opts);
  const dlq = new Queue<DeadLetterPayload>(deadLetterQueueName(name), opts);
  try {
    const [failures, letters] = await Promise.all([queue.getFailedCount(), dlq.getWaitingCount()]);
    if (!failures && !letters) return { failedJobs: 0, recoveredScheduledJobs: 0 };

    const canRecover = name === "license-checkin" || (name === "outbox-relay" && outboxDrained);
    const [failed, waiting, [latest]] = await Promise.all([
      queue.getFailed(0, LIMIT - 1),
      dlq.getWaiting(0, LIMIT - 1),
      canRecover ? queue.getCompleted(0, 0) : [],
    ]);
    const lastSuccess =
      latest && scheduled(name, latest.id, latest.data) ? (latest.finishedOn ?? 0) : 0;
    let unknown = Math.max(0, failures - failed.length) + Math.max(0, letters - waiting.length);
    const byId = new Map<string, boolean>();
    function record(id: string | undefined, data: JobData | undefined, reason: string, at: number) {
      if (typeof id !== "string" || !id) {
        unknown++;
        return;
      }
      // A failed job and its dead letter reference the same attempt. Conflicting
      // evidence must leave the alert raised, regardless of inspection order.
      const recovered =
        at > 0 && at < lastSuccess && scheduled(name, id, data) && connectionFailure(reason);
      byId.set(id, recovered && byId.get(id) !== false);
    }
    for (const job of failed) record(job.id, job.data, job.failedReason, job.finishedOn ?? 0);
    for (const { data: letter } of waiting) {
      if (letter?.originalQueue !== name) {
        unknown++;
        continue;
      }
      record(letter.jobId, letter.data, letter.failedReason, Date.parse(letter.failedAt));
    }
    const recoveredScheduledJobs = [...byId.values()].filter(Boolean).length;
    return { failedJobs: unknown + byId.size - recoveredScheduledJobs, recoveredScheduledJobs };
  } finally {
    await Promise.all([queue.close(), dlq.close()]);
  }
}
