import { randomUUID } from "node:crypto";
import { Queue, QueueEvents, Worker } from "bullmq";
import { createRedisConnection } from "../jobs/redis-connection.js";
import { deadLetterQueueName, type DeadLetterPayload } from "../jobs/create-monitored-worker.js";
import type { JobData } from "../jobs/job-conventions.js";
import { queueFailures } from "./queue-failures.js";

const describeIfRedis = process.env.REDIS_URL ? describe : describe.skip;
const authError = "Authentication failed against database server";

describeIfRedis("scheduled failure history on Redis", () => {
  it.each(["outbox-relay", "license-checkin", "notifications"])(
    "counts a failed job and dead letter once and keeps unresolved failures on %s",
    async (name) => {
      const connection = createRedisConnection();
      const prefix = `test-health-${randomUUID()}`;
      const opts = { connection, prefix };
      const queue = new Queue<JobData>(name, opts);
      const dlq = new Queue<DeadLetterPayload>(deadLetterQueueName(name), opts);
      const events = new QueueEvents(name, opts);
      const data = { correlationId: `${name}:scheduled` };
      const id = (n: number) => `repeat:${name}:${n}`;
      const worker = new Worker<JobData>(
        name,
        (job) => {
          if (job.id === id(1)) throw new Error(authError);
          return Promise.resolve();
        },
        opts,
      );
      try {
        await events.waitUntilReady();
        const failed = await queue.add("run", data, { jobId: id(1) });
        await expect(failed.waitUntilFinished(events, 5000)).rejects.toThrow(authError);
        const letter: DeadLetterPayload = {
          originalQueue: name,
          jobId: failed.id,
          data,
          failedAt: new Date(Date.now() - 100).toISOString(),
          attemptsMade: 1,
          failedReason: authError,
        };
        await dlq.add("run", letter);
        const probe = (drained = true) => queueFailures(connection, name, drained, prefix);
        expect(await probe()).toEqual({ failedJobs: 1, recoveredScheduledJobs: 0 });

        // A manual job, even a successful one, is not a scheduled recovery.
        const manual = await queue.add("run", data, { jobId: "manual" });
        await manual.waitUntilFinished(events, 5000);
        expect((await probe()).failedJobs).toBe(1);
        const ok = await queue.add("run", data, { jobId: id(2) });
        await ok.waitUntilFinished(events, 5000);
        const recoverable = name !== "notifications";
        expect(await probe()).toEqual({
          failedJobs: recoverable ? 0 : 1,
          recoveredScheduledJobs: recoverable ? 1 : 0,
        });
        if (name === "outbox-relay") expect((await probe(false)).failedJobs).toBe(1);

        // A retained dead letter remains classifiable after original job expiry.
        await failed.remove();
        await dlq.add("run", {
          ...letter,
          jobId: id(3),
          failedReason: "Server has closed the connection.",
        });
        await dlq.add("run", { ...letter, jobId: id(4), failedReason: "unknown failure" });
        await dlq.add("run", { ...letter, jobId: "manual" });
        await dlq.add("run", {
          ...letter,
          jobId: id(5),
          failedAt: new Date(Date.now() + 100).toISOString(),
        });
        await dlq.add("run", { ...letter, jobId: undefined });
        await dlq.add("run", { ...letter, jobId: id(6), data: { ...data, companyId: "fixture" } });
        expect(await probe()).toEqual({
          failedJobs: recoverable ? 5 : 7,
          recoveredScheduledJobs: recoverable ? 2 : 0,
        });
        expect(await dlq.getWaitingCount()).toBe(7);
      } finally {
        await Promise.all([worker.close(), events.close()]);
        await Promise.all([queue.obliterate(), dlq.obliterate()]);
        await Promise.all([queue.close(), dlq.close()]);
        await connection.quit();
      }
    },
    25000,
  );
});
