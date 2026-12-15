import { Controller, Get, ServiceUnavailableException } from "@nestjs/common";
import { statfs } from "node:fs/promises";
import { Queue } from "bullmq";
import { CurrentUser, type CurrentUserPayload } from "../auth/current-user.decorator.js";
import { RequirePermission } from "../identity/require-permission.decorator.js";
import { deadLetterQueueName } from "../jobs/create-monitored-worker.js";
import { alertsFor, type SystemAlert, type SystemMetrics } from "./system-status.js";

const WATCHED_QUEUES = [
  "notifications",
  "bot-inbound",
  "bot-delivery",
  "outbox-relay",
  "license-checkin",
];
import { Public } from "../auth/public.decorator.js";
import { PrismaService } from "../prisma/prisma.service.js";
import { RedisService } from "../jobs/redis.service.js";

// docs/12-OPS-AND-DEPLOYMENT.md §7: liveness and readiness must be genuinely
// different — readiness checks both the database (M0) and the queue (M3), since
// M3 is the first milestone where the API process depends on Redis being reachable.
@Controller("health")
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get("live")
  live(): { status: "ok" } {
    return { status: "ok" };
  }

  @Public()
  @Get("ready")
  async ready(): Promise<{ status: "ok" }> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
    } catch {
      throw new ServiceUnavailableException("Database not reachable");
    }
    try {
      await this.redis.connection.ping();
    } catch {
      throw new ServiceUnavailableException("Queue (Redis) not reachable");
    }
    return { status: "ok" };
  }

  // The detail behind readiness, for an administrator or a monitor signed in as one.
  @Get("status")
  @RequirePermission("company", "update")
  async status(
    @CurrentUser() actor: CurrentUserPayload,
  ): Promise<SystemMetrics & { alerts: SystemAlert[] }> {
    const ok = (work: Promise<unknown>): Promise<boolean> =>
      work.then(
        () => true,
        () => false,
      );
    const databaseUp = await ok(this.prisma.$queryRaw`SELECT 1`);
    let redisUp = await ok(this.redis.connection.ping());
    const disk = await statfs(process.env.ATTACHMENT_LOCAL_DIR?.trim() || process.cwd()).catch(
      () => null,
    );

    const since = (date: Date | undefined, unitMs: number): number | null =>
      date ? Math.floor((Date.now() - date.getTime()) / unitMs) : null;
    const companyId = actor.companyId;
    const unsent = { companyId, status: { in: ["PENDING", "SUBMITTING", "FAILED_RETRYABLE"] } };
    const [outboxPending, oldestOutbox, zatcaUnsent, oldestZatca] = databaseUp
      ? await Promise.all([
          this.prisma.outboxMessage.count({ where: { companyId, dispatchedAt: null } }),
          this.prisma.outboxMessage.findFirst({
            where: { companyId, dispatchedAt: null },
            select: { createdAt: true },
            orderBy: { createdAt: "asc" },
          }),
          this.prisma.zatcaInvoiceRecord.count({ where: unsent }),
          this.prisma.zatcaInvoiceRecord.findFirst({
            where: unsent,
            select: { createdAt: true },
            orderBy: { createdAt: "asc" },
          }),
        ])
      : [0, null, 0, null];

    let failedJobs = 0;
    if (redisUp) {
      for (const name of WATCHED_QUEUES.flatMap((q) => [q, deadLetterQueueName(q)])) {
        const queue = new Queue(name, { connection: this.redis.connection });
        try {
          const counts = await queue.getJobCounts("failed", "waiting");
          // Anything sitting in a dead-letter queue is a failure nobody has handled.
          failedJobs += name.endsWith("-dlq") ? (counts.waiting ?? 0) : (counts.failed ?? 0);
        } catch {
          redisUp = false;
          break;
        } finally {
          await queue.close();
        }
      }
    }

    const metrics: SystemMetrics = {
      databaseUp,
      redisUp,
      diskUsedPercent:
        disk && disk.blocks > 0 ? Math.round((1 - disk.bavail / disk.blocks) * 100) : null,
      outboxPending,
      outboxOldestMinutes: since(oldestOutbox?.createdAt, 60_000),
      failedJobs,
      zatcaUnsent,
      zatcaOldestUnsentHours: since(oldestZatca?.createdAt, 3_600_000),
    };
    return { ...metrics, alerts: alertsFor(metrics) };
  }
}
