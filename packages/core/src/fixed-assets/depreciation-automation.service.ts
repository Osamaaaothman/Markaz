import type { PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAuditLogger } from "../contracts.js";
import type { DepreciationRunService } from "./depreciation-run.service.js";
import { FixedAssetError, type FixedAssetActor } from "./fixed-asset-common.js";

export type DepreciationJobOutcome = "POSTED" | "SKIPPED_LOCKED" | "STOPPED_REVERSED" | "FAILED";

export interface DepreciationSettings {
  readonly autoEnabled: boolean;
  readonly dayOfMonth: number;
  readonly notifyEmail: string | null;
  readonly notifyLanguage: "ar" | "en";
}

export interface DepreciationJobEvent {
  readonly periodYear: number;
  readonly periodMonth: number;
  readonly outcome: DepreciationJobOutcome;
  readonly errorCode: string | null;
}

export interface DepreciationJobLogEntry extends DepreciationJobEvent {
  readonly id: string;
  readonly runId: string | null;
  readonly createdAt: string;
}

const DEFAULTS: DepreciationSettings = { autoEnabled: false, dayOfMonth: 1, notifyEmail: null, notifyLanguage: "ar" };
const SYSTEM_ACTOR_ID = "system:depreciation";

// Posts every month that is due, through the same DepreciationRunService the manual button uses. Running it twice is
// harmless: a month already posted is refused inside the run's own company lock and by a unique index.
export class DepreciationAutomationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly runs: DepreciationRunService,
    private readonly audit: IAuditLogger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async settings(companyId: string): Promise<DepreciationSettings> {
    const row = await this.prisma.depreciationSetting.findUnique({ where: { companyId } });
    if (!row) return DEFAULTS;
    return { autoEnabled: row.autoEnabled, dayOfMonth: row.dayOfMonth, notifyEmail: row.notifyEmail, notifyLanguage: row.notifyLanguage as "ar" | "en" };
  }

  async saveSettings(input: DepreciationSettings, actor: FixedAssetActor, correlationId: string): Promise<DepreciationSettings> {
    const before = await this.settings(actor.companyId);
    const data = { autoEnabled: input.autoEnabled, dayOfMonth: input.dayOfMonth, notifyEmail: input.notifyEmail?.trim() || null, notifyLanguage: input.notifyLanguage, updatedBy: actor.id };
    await this.prisma.depreciationSetting.upsert({ where: { companyId: actor.companyId }, create: { companyId: actor.companyId, ...data }, update: data });
    const after = await this.settings(actor.companyId);
    await this.audit.log({ actorId: actor.id, action: "depreciation_setting.updated", entityType: "DepreciationSetting", entityId: actor.companyId, before: { ...before }, after: { ...after }, correlationId });
    return after;
  }

  async log(companyId: string): Promise<DepreciationJobLogEntry[]> {
    const rows = await this.prisma.depreciationJobLog.findMany({ where: { companyId }, orderBy: { createdAt: "desc" }, take: 24 });
    return rows.map((r) => ({ id: r.id, periodYear: r.periodYear, periodMonth: r.periodMonth, outcome: r.outcome as DepreciationJobOutcome, errorCode: r.errorCode, runId: r.runId, createdAt: r.createdAt.toISOString() }));
  }

  async enabledCompanies(): Promise<string[]> {
    const rows = await this.prisma.depreciationSetting.findMany({ where: { autoEnabled: true }, select: { companyId: true } });
    return rows.map((r) => r.companyId);
  }

  // Returns only what is new since the last tick, so the caller notifies once per month and outcome.
  async runDue(companyId: string, correlationId: string): Promise<DepreciationJobEvent[]> {
    const settings = await this.settings(companyId);
    const today = this.now();
    if (!settings.autoEnabled || today.getUTCDate() < settings.dayOfMonth) return [];

    const actor = { id: SYSTEM_ACTOR_ID, companyId };
    const events: DepreciationJobEvent[] = [];
    const last = today.getUTCFullYear() * 12 + today.getUTCMonth() - 1; // the last completed month
    for (let index = await this.firstDueMonth(companyId); index !== null && index <= last; index++) {
      const periodYear = Math.floor(index / 12);
      const periodMonth = (index % 12) + 1;
      // A month the accountant reversed is theirs to redo: the job must not put it straight back.
      const reversed = await this.prisma.depreciationRun.findFirst({ where: { companyId, periodYear, periodMonth, status: "REVERSED" } });
      if (reversed) {
        await this.record(events, companyId, { periodYear, periodMonth, outcome: "STOPPED_REVERSED", errorCode: null }, null);
        break;
      }
      try {
        const run = await this.runs.post({ periodYear, periodMonth }, actor, correlationId, newId());
        await this.record(events, companyId, { periodYear, periodMonth, outcome: "POSTED", errorCode: null }, run.id);
      } catch (error) {
        if (!(error instanceof FixedAssetError)) throw error;
        if (error.code === "NOTHING_TO_DEPRECIATE" || error.code === "RUN_EXISTS") continue;
        // A locked month is caught up by the next open one.
        if (error.code === "NO_OPEN_PERIOD") {
          await this.record(events, companyId, { periodYear, periodMonth, outcome: "SKIPPED_LOCKED", errorCode: error.code }, null);
          continue;
        }
        await this.record(events, companyId, { periodYear, periodMonth, outcome: "FAILED", errorCode: error.code }, null);
        break;
      }
    }
    return events;
  }

  // Month index (year * 12 + month - 1) after the latest posted run, or of the oldest asset still depreciating.
  private async firstDueMonth(companyId: string): Promise<number | null> {
    const latest = await this.prisma.depreciationRun.findFirst({ where: { companyId, status: "POSTED" }, orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }] });
    if (latest) return latest.periodYear * 12 + latest.periodMonth;
    const oldest = await this.prisma.fixedAsset.findFirst({
      where: { companyId, status: "ACTIVE", category: { isDepreciable: true }, capitalizationJournalEntryId: { not: null } },
      orderBy: { inServiceDate: "asc" },
      select: { inServiceDate: true, depreciatedThrough: true },
    });
    if (!oldest) return null;
    // An opening asset is already depreciated up to its take-on date; do not walk back to when it was bought.
    const from = oldest.depreciatedThrough ? new Date(oldest.depreciatedThrough.getTime() + 86_400_000) : oldest.inServiceDate;
    return from.getUTCFullYear() * 12 + from.getUTCMonth();
  }

  private async record(events: DepreciationJobEvent[], companyId: string, event: DepreciationJobEvent, runId: string | null): Promise<void> {
    const created = await this.prisma.depreciationJobLog.createMany({ data: [{ id: newId(), companyId, ...event, runId }], skipDuplicates: true });
    if (created.count > 0) events.push(event);
  }
}
