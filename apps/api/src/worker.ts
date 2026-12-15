// Worker process — docs/02-ARCHITECTURE-RULES.md §6: "The worker is a separate
// process from the API, even in Compose." Hosts every background job as a BullMQ
// queue + worker pair (docs/12-OPS-AND-DEPLOYMENT.md §5): the license check-in
// (docs/01-OPEN-DECISIONS.md A5), the outbox relay (docs/06-COMPLIANCE-PACK-RULES.md
// §4), and the notifications consumer (apps/api/src/notifications — always
// triggered via the outbox, never enqueued directly). Further business-specific
// consumer jobs (PDF, ZATCA submission) register here as they land in later
// milestones.
import { PrismaClient } from "@erp/db";
import { SystemClock } from "@erp/shared";
import {
  ActivationServiceClient,
  LicenseCheckinService,
  DEFAULT_CHECKIN_INTERVAL_MS,
  DepreciationAutomationService,
  DepreciationRunService,
  PrismaAccountingEngine,
  PrismaAuditLogger,
  ADDON_ALERT_TOPIC,
  ADDON_WEBHOOK_TOPIC,
  PrismaNumberingService,
} from "@erp/core";
import { DEPRECIATION_AUTO_INTERVAL_MS, DEPRECIATION_AUTO_QUEUE, runDepreciationAutomation } from "./fixed-assets/depreciation-auto.job.js";
import { createAddonPlatform } from "./addons/addon-platform.js";
import {
  ADDON_RECONCILE_QUEUE,
  ADDON_RECONCILE_TICK_MS,
  ADDON_RETENTION_QUEUE,
  createAlertProcessor,
  createWebhookProcessor,
  runReconcileTick,
} from "./addons/addon.jobs.js";
import { InvoiceSubmissionService, loadEncryptionKey } from "@erp/compliance-zatca-sa";
import { createRedisConnection } from "./jobs/redis-connection.js";
import { createMonitoredWorker, createQueue } from "./jobs/create-monitored-worker.js";
import { DEFAULT_JOB_OPTIONS, type JobData } from "./jobs/job-conventions.js";
import { confirmOutboxBeforeProcessing, relayOutboxOnce, retryRelayQuery, type OutboxJobData } from "./jobs/outbox-relay.js";
import { workerLogger } from "./jobs/worker-logger.js";
import { createEmailTransportFromEnv } from "./notifications/email-transport.js";
import { createNotificationProcessor, NOTIFICATIONS_QUEUE } from "./notifications/notification.job.js";
import { ZatcaInvoiceMapper } from "./compliance/zatca-invoice-mapper.js";
import {
  createZatcaSubmissionProcessor,
  zatcaSubmissionQueueName,
  type ZatcaSubmissionJobData,
} from "./compliance/zatca-submission.job.js";

// docs/04-DATA-MODEL-RULES.md §3: see the matching comment in main.ts — same
// UTC-consistency fallback for the worker process.
process.env.TZ = process.env.TZ ?? "UTC";

const LICENSE_CHECKIN_QUEUE = "license-checkin";
const OUTBOX_RELAY_QUEUE = "outbox-relay";
const OUTBOX_RELAY_INTERVAL_MS = 10_000;

const prisma = new PrismaClient();

async function startWorker(): Promise<void> {
  // A broken deployment credential must fail startup before consuming queued
  // work. Probe both scheduled reads with the runtime role, never a migrator.
  await retryRelayQuery(() => prisma.outboxMessage.findFirst({ select: { id: true } }));
  await retryRelayQuery(() => prisma.user.findFirst({ select: { id: true } }));
  const connection = createRedisConnection();

  const activationClient = new ActivationServiceClient({
    serviceUrl: process.env.ACTIVATION_SERVICE_URL,
    masterKey: process.env.LICENSE_MASTER_KEY,
  });
  const addons = createAddonPlatform(prisma, new PrismaAuditLogger(prisma), new SystemClock());
  const checkin = new LicenseCheckinService(
    prisma,
    activationClient,
    new SystemClock(),
    undefined,
    (document) => addons.entitlements.verify(document).ok,
  );

  const licenseCheckinQueue = createQueue<JobData>(LICENSE_CHECKIN_QUEUE, connection);
  const { worker: licenseCheckinWorker, close: closeLicenseCheckinWorker } =
    createMonitoredWorker<JobData>(LICENSE_CHECKIN_QUEUE, connection, async (job) => {
      workerLogger.info({ queue: LICENSE_CHECKIN_QUEUE, correlationId: job.data.correlationId }, "job.started");
      await checkin.runCheckin();
    });

  const outboxRelayQueue = createQueue<JobData>(OUTBOX_RELAY_QUEUE, connection);
  const { worker: outboxRelayWorker, close: closeOutboxRelayWorker } = createMonitoredWorker<JobData>(
    OUTBOX_RELAY_QUEUE,
    connection,
    async (job) => {
      const dispatched = await relayOutboxOnce(prisma, connection);
      if (dispatched > 0) {
        workerLogger.info(
          { queue: OUTBOX_RELAY_QUEUE, correlationId: job.data.correlationId, dispatched },
          "job.outbox_relayed",
        );
      }
    },
  );

  const audit = new PrismaAuditLogger(prisma);
  const depreciationRuns = new DepreciationRunService(prisma, new PrismaAccountingEngine(prisma, new PrismaNumberingService()), audit);
  const depreciationAutomation = new DepreciationAutomationService(prisma, depreciationRuns, audit);
  const depreciationQueue = createQueue<JobData>(DEPRECIATION_AUTO_QUEUE, connection);
  const { close: closeDepreciationWorker } = createMonitoredWorker<JobData>(DEPRECIATION_AUTO_QUEUE, connection, async (job) => {
    await runDepreciationAutomation(prisma, depreciationAutomation, job.data.correlationId);
  });

  const emailTransport = createEmailTransportFromEnv(process.env, workerLogger);
  const { close: closeNotificationsWorker } = createMonitoredWorker<OutboxJobData>(
    NOTIFICATIONS_QUEUE,
    connection,
    confirmOutboxBeforeProcessing(prisma, createNotificationProcessor(emailTransport)),
  );

  // ── Add-on platform (docs/adr/0006) ─────────────────────────────────────────────
  const addonReconcileQueue = createQueue<JobData>(ADDON_RECONCILE_QUEUE, connection);
  const addonRetentionQueue = createQueue<JobData>(ADDON_RETENTION_QUEUE, connection);
  const addonWorkers = [
    createMonitoredWorker<OutboxJobData>(ADDON_WEBHOOK_TOPIC, connection, confirmOutboxBeforeProcessing(prisma, createWebhookProcessor(addons))),
    createMonitoredWorker<OutboxJobData>(ADDON_ALERT_TOPIC, connection, confirmOutboxBeforeProcessing(prisma, createAlertProcessor(prisma, addons, emailTransport))),
    createMonitoredWorker<JobData>(ADDON_RECONCILE_QUEUE, connection, async (job) => {
      await runReconcileTick(addons, job.data.correlationId);
    }),
    createMonitoredWorker<JobData>(ADDON_RETENTION_QUEUE, connection, async () => {
      await addons.inbound.purgeOldPayloads();
    }),
  ];

  // ── ZATCA submission (docs/06-COMPLIANCE-PACK-RULES.md §4) ──────────────────────
  // One worker per active EGS unit on that unit's own queue, each with concurrency 1. This is the
  // serialization InvoiceSubmissionService relies on: its chain row lock is only held while it
  // reserves the next ICV/previous hash, never across the ZATCA HTTP call.
  //
  // The mapper needs the envelope-encryption key. A deployment with no ZATCA key configured must
  // still boot every other worker (docs/12-OPS-AND-DEPLOYMENT.md §5 — a missing optional
  // integration is a warning, not a dead process), so a KeyEncryptionError here only skips ZATCA.
  const closeZatcaWorkers = new Map<string, () => Promise<void>>();
  let registration: Promise<void> | undefined;

  async function registerZatcaSubmissionWorkers(): Promise<void> {
    let encryptionKey: Buffer;
    try {
      encryptionKey = loadEncryptionKey();
    } catch (error) {
      workerLogger.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "zatca.workers_skipped_no_encryption_key",
      );
      return;
    }

    const submissionService = new InvoiceSubmissionService(prisma);
    const mapper = new ZatcaInvoiceMapper(prisma, encryptionKey);
    const units = await prisma.egsUnit.findMany({ where: { isActive: true, status: "ACTIVE" }, select: { id: true, environment: true } });
    const activeIds = new Set(units.map((unit) => unit.id));
    for (const [id, close] of closeZatcaWorkers) {
      if (!activeIds.has(id)) { await close(); closeZatcaWorkers.delete(id); }
    }
    for (const unit of units) {
      if (closeZatcaWorkers.has(unit.id)) continue;
      const queueName = zatcaSubmissionQueueName(unit.id);
      const queue = createQueue<ZatcaSubmissionJobData>(queueName, connection);
      try { await queue.setGlobalConcurrency(1); } finally { await queue.close(); }
      const { close } = createMonitoredWorker<ZatcaSubmissionJobData>(
        queueName,
        connection,
        confirmOutboxBeforeProcessing(prisma, createZatcaSubmissionProcessor(submissionService, mapper)),
        { concurrency: 1 },
      );
      closeZatcaWorkers.set(unit.id, close);
      workerLogger.info({ queue: queueName, environment: unit.environment }, "zatca.worker_registered");
    }
  }

  // BullMQ v6 Job Schedulers (docs.bullmq.io/guide/job-schedulers) — the current,
  // non-deprecated replacement for the old `repeat` job option. `upsertJobScheduler`
  // is idempotent on the scheduler id, so calling this on every worker restart never
  // creates a duplicate schedule.
  async function scheduleRepeatableJobs(): Promise<void> {
    await licenseCheckinQueue.upsertJobScheduler(
      "license-checkin",
      { every: DEFAULT_CHECKIN_INTERVAL_MS },
      { name: "run", data: { correlationId: "license-checkin:scheduled" }, opts: DEFAULT_JOB_OPTIONS },
    );
    // The relay retries interrupted database reads and acknowledgements locally.
    // An unfinished row is picked up again by the next scheduled poll.
    await outboxRelayQueue.upsertJobScheduler(
      "outbox-relay",
      { every: OUTBOX_RELAY_INTERVAL_MS },
      { name: "run", data: { correlationId: "outbox-relay:scheduled" }, opts: { ...DEFAULT_JOB_OPTIONS, attempts: 1 } },
    );
    await addonReconcileQueue.upsertJobScheduler(
      "addon-reconcile",
      { every: ADDON_RECONCILE_TICK_MS },
      { name: "run", data: { correlationId: "addon-reconcile:scheduled" }, opts: { ...DEFAULT_JOB_OPTIONS, attempts: 1 } },
    );
    await addonRetentionQueue.upsertJobScheduler(
      "addon-retention",
      { every: 24 * 60 * 60 * 1000 },
      { name: "run", data: { correlationId: "addon-retention:scheduled" }, opts: DEFAULT_JOB_OPTIONS },
    );
    // Ticks a few times a day; each company's own day-of-month setting decides whether anything is due.
    await depreciationQueue.upsertJobScheduler(
      "depreciation-auto",
      { every: DEPRECIATION_AUTO_INTERVAL_MS },
      { name: "run", data: { correlationId: "depreciation-auto:scheduled" }, opts: DEFAULT_JOB_OPTIONS },
    );
  }

  await scheduleRepeatableJobs();
  workerLogger.info("worker started");
  function refreshZatcaWorkers(): void {
    if (registration) return;
    registration = registerZatcaSubmissionWorkers().catch((error: unknown) => {
    // The rest of the worker's queues are already running; a ZATCA lookup failure must not take
    // them down, so it is logged rather than left as an unhandled rejection.
    workerLogger.error(
      { err: error instanceof Error ? error.message : String(error) },
      "zatca.worker_registration_failed",
    );
    }).finally(() => { registration = undefined; });
  }
  refreshZatcaWorkers();
  // Newly onboarded units start processing without requiring an operator to restart the worker.
  const zatcaRefreshTimer = setInterval(refreshZatcaWorkers, 30_000);

  async function shutdown(): Promise<void> {
    clearInterval(zatcaRefreshTimer);
    await registration;
    workerLogger.info("worker shutting down");
    await closeLicenseCheckinWorker();
    await closeOutboxRelayWorker();
    await closeNotificationsWorker();
    await closeDepreciationWorker();
    await depreciationQueue.close();
    await Promise.all([...closeZatcaWorkers.values()].map((close) => close()));
    await Promise.all(addonWorkers.map((addonWorker) => addonWorker.close()));
    await addonReconcileQueue.close();
    await addonRetentionQueue.close();
    await licenseCheckinQueue.close();
    await outboxRelayQueue.close();
    await connection.quit();
    await prisma.$disconnect();
  }

  process.on("SIGTERM", () => void shutdown().then(() => process.exit(0)));
  process.on("SIGINT", () => void shutdown().then(() => process.exit(0)));

  void licenseCheckinWorker;
  void outboxRelayWorker;
}

void startWorker().catch((error: unknown) => {
  const detail = error as { code?: string; errorCode?: string };
  const code = detail?.code ?? detail?.errorCode;
  workerLogger.error({ code: code ?? "STARTUP_FAILED" }, "worker.start_failed");
  process.exit(1);
});
