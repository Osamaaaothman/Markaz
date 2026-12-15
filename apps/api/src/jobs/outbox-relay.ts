import { setTimeout as delay } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import type { PrismaClient } from "@erp/db";
import type { Processor } from "bullmq";
import type IORedis from "ioredis";
import { createQueue } from "./create-monitored-worker.js";
import type { JobData } from "./job-conventions.js";
import { workerLogger } from "./worker-logger.js";

export interface OutboxJobData extends JobData {
  companyId: string;
  outboxMessageId: string;
  payload: unknown;
}

const RELAY_BATCH_SIZE = 100;

// Only used around a read or a conditional dispatch acknowledgement. Never retry a
// business operation, an external call or an entire partially dispatched batch here.
export async function retryRelayQuery<T>(query: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await query();
    } catch (err) {
      const error = err as { code?: string; errorCode?: string };
      const code = error?.code ?? error?.errorCode;
      if (code === "P1000") {
        workerLogger.error({ code }, "outbox.database_authentication_failed");
        throw err;
      }
      if (!code || !["P1001", "P1002", "P1017", "P2024"].includes(code) || attempt >= 3) throw err;
      workerLogger.warn({ code, attempt: attempt + 1 }, "outbox.database_reconnecting");
      await delay(400 * 2 ** attempt + Math.floor(Math.random() * 150));
    }
  }
}

function queueId(id: string): string {
  return `outbox-${id}`;
}

async function acknowledge(
  prisma: PrismaClient,
  topic: string,
  data: OutboxJobData,
): Promise<number> {
  const { outboxMessageId: id, companyId, correlationId } = data;
  const result = await retryRelayQuery(() =>
    prisma.outboxMessage.updateMany({
      where: { id, companyId, topic, correlationId, dispatchedAt: null },
      data: { dispatchedAt: new Date() },
    }),
  );
  return result.count;
}

// If the publisher dies after Redis accepts the job, the consumer can also commit
// the receipt before doing any work. The receipt survives BullMQ history eviction.
// Direct resubmissions and old, already dispatched jobs have no outbox-prefixed ID.
export function confirmOutboxBeforeProcessing<T extends JobData>(
  prisma: PrismaClient,
  processJob: Processor<T>,
): Processor<T> {
  return async (job, token, signal) => {
    if (job.id?.startsWith("outbox-")) {
      const data = job.data as JobData & Partial<OutboxJobData>;
      if (
        !data.companyId ||
        !data.correlationId ||
        !data.outboxMessageId ||
        job.id !== queueId(data.outboxMessageId)
      ) {
        throw new Error("Invalid outbox job identity");
      }
      const { companyId, correlationId, outboxMessageId, payload } = data;
      const row = await retryRelayQuery(() =>
        prisma.outboxMessage.findFirst({
          where: { id: outboxMessageId, companyId, topic: job.queueName, correlationId },
          select: { dispatchedAt: true, payload: true },
        }),
      );
      if (!row || !isDeepStrictEqual(row.payload, data.payload))
        throw new Error("Outbox job does not match its source");
      if (!row.dispatchedAt)
        await acknowledge(prisma, job.queueName, {
          companyId,
          correlationId,
          outboxMessageId,
          payload,
        });
    }
    await processJob(job, token, signal);
  };
}

// The installation-wide poll only forwards committed messages. A pending row
// stays visible until BullMQ has accepted that exact message. Concurrent polls
// and retries after an uncertain acknowledgement converge on a single job ID.
// No database transaction or row lock spans a Redis round trip.
export async function relayOutboxOnce(prisma: PrismaClient, connection: IORedis): Promise<number> {
  const rows = await retryRelayQuery(() =>
    prisma.outboxMessage.findMany({
      where: { dispatchedAt: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: RELAY_BATCH_SIZE,
    }),
  );
  let dispatched = 0;
  let firstError: Error | undefined;
  for (const row of rows) {
    try {
      const queue = createQueue<OutboxJobData>(row.topic, connection);
      try {
        const data: OutboxJobData = {
          companyId: row.companyId,
          correlationId: row.correlationId,
          outboxMessageId: row.id,
          payload: row.payload,
        };
        const jobId = queueId(row.id);
        // A different worker may have finished while this batch waited on Redis.
        await queue.waitUntilReady();
        const pending = await retryRelayQuery(() =>
          prisma.outboxMessage.findFirst({
            where: { id: row.id, companyId: row.companyId, dispatchedAt: null },
            select: { id: true },
          }),
        );
        if (!pending) continue;
        await queue.add(row.topic, data, { jobId });
        // BullMQ returns the submitted data even for an existing ID. Check the
        // stored job so a collision can never acknowledge a different message.
        const accepted = await queue.getJob(jobId);
        if (!accepted || accepted.name !== row.topic || !isDeepStrictEqual(accepted.data, data)) {
          throw new Error("Outbox queue receipt mismatch");
        }
        dispatched += await acknowledge(prisma, row.topic, data);
      } finally {
        await queue.close();
      }
    } catch (err) {
      // One invalid message must not strand unrelated rows later in the batch.
      firstError ??= err instanceof Error ? err : new Error("Outbox dispatch failed");
    }
  }
  if (firstError) throw firstError;
  return dispatched;
}
