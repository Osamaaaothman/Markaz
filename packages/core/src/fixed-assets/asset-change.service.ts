import { Prisma, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAccountingEngine, IAuditLogger, JournalLineInput, TransactionClient } from "../contracts.js";
import { findOpenFiscalPeriod } from "../accounting/fiscal-period.util.js";
import type { AccountMappingService } from "../inventory/account-mapping.service.js";
import { addDays, addMonths, daysInclusive, depreciationWindow } from "./depreciation.js";
import { FixedAssetError, ZERO, isAssetControl, priorAssetPosting, allocateAssetNumber, capitalizationDateOf, day, lockAssets, minorUnitDigits, money, profileOf, rethrowProfileError, type FixedAssetActor } from "./fixed-asset-common.js";

// Everything that changes an asset after it is in the ledger. One rule for all of them: a change takes effect on the first
// day of a month, after everything before it has been depreciated, and only affects what comes after. Posted entries are
// never touched; the schedule restarts from a new basis (what was taken, over what is left).

export interface CapitalAdditionInput {
  readonly effectiveDate: Date;
  readonly amount: string;
  // Where the money came from: bank, cash, a supplier's account.
  readonly sourceAccountId: string;
  readonly remainingLifeMonths?: number | null;
  readonly note?: string | null;
}

export interface EstimateChangeInput {
  readonly effectiveDate: Date;
  readonly remainingLifeMonths?: number | null;
  readonly residualValue?: string | null;
  readonly note?: string | null;
}

export interface ImpairmentInput {
  readonly effectiveDate: Date;
  readonly amount: string;
  readonly note: string;
}

export interface PauseInput {
  readonly effectiveDate: Date;
  readonly note?: string | null;
}

export interface ResumeInput extends PauseInput {
  // EXTEND moves the end of the life by the paused days; SPREAD keeps the end date and charges more per day.
  readonly mode: "EXTEND" | "SPREAD";
}

export interface SplitInput {
  readonly effectiveDate: Date;
  readonly quantity: number;
}

type Asset = Prisma.FixedAssetGetPayload<{ include: { category: true; usage: true } }>;

export class FixedAssetChangeService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly engine: IAccountingEngine,
    private readonly accountMappings: AccountMappingService,
    private readonly audit: IAuditLogger,
  ) {}

  // Dr the category's asset account / Cr the source. REVIEW: an improvement is added to the same asset and depreciated over
  // its remaining life (or a new one given here), not componentised.
  async addCost(id: string, input: CapitalAdditionInput, actor: FixedAssetActor, correlationId: string, idempotencyKey: string): Promise<void> {
    const amount = this.positive(input.amount);
    await this.change(id, input.effectiveDate, actor, correlationId, "fixed_asset.cost_added", async (tx, asset) => {
      const category = asset.category;
      const source = await tx.account.findFirst({ where: { id: input.sourceAccountId, companyId: actor.companyId, isPostable: true, isActive: true } });
      if (!source || await isAssetControl(tx, actor.companyId, source.id) || [category.assetAccountId, category.accumulatedDepreciationAccountId, category.depreciationExpenseAccountId].includes(source.id)) {
        throw new FixedAssetError("SOURCE_ACCOUNT_INVALID", "Choose an active postable account other than this category's own accounts");
      }
      const label = `Capital addition to ${asset.number} -- ${asset.name}`;
      const journalEntryId = await this.post(tx, asset, input.effectiveDate, actor, correlationId, idempotencyKey, "fixed_asset_addition", [
        { accountId: category.assetAccountId, debit: money(amount), description: label, ...(asset.costCenterId ? { costCenterId: asset.costCenterId } : {}) },
        { accountId: source.id, credit: money(amount), description: label },
      ]);
      await this.rebase(tx, asset, input.effectiveDate, actor, { acquisitionCost: asset.acquisitionCost.plus(amount), ...this.newEnd(input.effectiveDate, input.remainingLifeMonths) });
      await this.event(tx, asset, "ADDITION", input.effectiveDate, actor, { costDelta: amount, journalEntryId, note: input.note });
      return { amount: money(amount), journalEntryId };
    }, { idempotencyKey });
  }

  async changeEstimate(id: string, input: EstimateChangeInput, actor: FixedAssetActor, correlationId: string): Promise<void> {
    await this.change(id, input.effectiveDate, actor, correlationId, "fixed_asset.estimate_changed", async (tx, asset) => {
      const residual = input.residualValue != null ? new Prisma.Decimal(input.residualValue) : asset.residualValue;
      if (residual.lessThan(0) || residual.greaterThan(asset.acquisitionCost.minus(asset.accumulatedDepreciation))) {
        throw new FixedAssetError("RESIDUAL_EXCEEDS_COST", "The residual value cannot exceed the book value");
      }
      if (!input.remainingLifeMonths && residual.equals(asset.residualValue)) throw new FixedAssetError("NOTHING_CHANGED", "The change changes nothing");
      await this.rebase(tx, asset, input.effectiveDate, actor, { residualValue: residual, ...this.newEnd(input.effectiveDate, input.remainingLifeMonths) });
      await this.event(tx, asset, "ESTIMATE", input.effectiveDate, actor, { note: input.note });
      return { remainingLifeMonths: input.remainingLifeMonths ?? null, residualValue: money(residual) };
    });
  }

  // Dr impairment loss / Cr accumulated depreciation. REVIEW: cost model only; reversal of an impairment and the revaluation
  // model are not offered until the accountant decides (tasks/20-fixed-assets/BLOCKERS.md).
  async impair(id: string, input: ImpairmentInput, actor: FixedAssetActor, correlationId: string, idempotencyKey: string): Promise<void> {
    const amount = this.positive(input.amount);
    await this.change(id, input.effectiveDate, actor, correlationId, "fixed_asset.impaired", async (tx, asset) => {
      const accumulatedId = asset.category.accumulatedDepreciationAccountId;
      if (!accumulatedId) throw new FixedAssetError("ACCUMULATED_ACCOUNT_INVALID", "This category has no accumulated depreciation account");
      if (amount.greaterThan(asset.acquisitionCost.minus(asset.accumulatedDepreciation).minus(asset.residualValue))) {
        throw new FixedAssetError("AMOUNT_INVALID", "The impairment cannot take the book value below the residual value");
      }
      const loss = await this.accountMappings.resolve(tx, actor.companyId, "FIXED_ASSET_IMPAIRMENT_LOSS");
      const label = `Impairment of ${asset.number} -- ${asset.name}`;
      const journalEntryId = await this.post(tx, asset, input.effectiveDate, actor, correlationId, idempotencyKey, "fixed_asset_impairment", [
        { accountId: loss, debit: money(amount), description: label, ...(asset.costCenterId ? { costCenterId: asset.costCenterId } : {}) },
        { accountId: accumulatedId, credit: money(amount), description: label },
      ]);
      const accumulated = asset.accumulatedDepreciation.plus(amount);
      await this.rebase(tx, { ...asset, accumulatedDepreciation: accumulated }, input.effectiveDate, actor, { accumulatedDepreciation: accumulated });
      await this.event(tx, asset, "IMPAIRMENT", input.effectiveDate, actor, { accumulatedDelta: amount, journalEntryId, note: input.note });
      return { amount: money(amount), journalEntryId };
    }, { idempotencyKey });
  }

  async pause(id: string, input: PauseInput, actor: FixedAssetActor, correlationId: string): Promise<void> {
    await this.change(id, input.effectiveDate, actor, correlationId, "fixed_asset.paused", async (tx, asset) => {
      await tx.fixedAsset.update({ where: { id }, data: { pausedFrom: input.effectiveDate, updatedBy: actor.id, version: { increment: 1 } } });
      await this.event(tx, asset, "PAUSE", input.effectiveDate, actor, { note: input.note });
      return { from: day(input.effectiveDate) };
    });
  }

  // REVIEW: the screen proposes EXTEND (the paused months are added to the life); the accountant confirms the default.
  async resume(id: string, input: ResumeInput, actor: FixedAssetActor, correlationId: string): Promise<void> {
    await this.change(
      id,
      input.effectiveDate,
      actor,
      correlationId,
      "fixed_asset.resumed",
      async (tx, asset) => {
        const from = asset.pausedFrom!;
        if (input.effectiveDate < from) throw new FixedAssetError("NOTHING_CHANGED", "Resume cannot be before the pause");
        const window = await this.window(tx, asset);
        const pausedDays = daysInclusive(from, addDays(input.effectiveDate, -1));
        const end = input.mode === "EXTEND" ? addDays(window.lastDay, pausedDays) : window.lastDay;
        await this.rebase(tx, asset, input.effectiveDate, actor, { endDateOverride: end, pausedFrom: null });
        await this.event(tx, asset, "RESUME", input.effectiveDate, actor, { note: input.note ?? input.mode });
        return { mode: input.mode, pausedDays };
      },
      { paused: true },
    );
  }

  // Separates `quantity` units into their own asset. Both halves add back to the original to the last minor unit; the ledger
  // does not move because both stay in the same accounts. A partial disposal is a split followed by a disposal.
  async split(id: string, input: SplitInput, actor: FixedAssetActor, correlationId: string): Promise<{ readonly newAssetId: string; readonly number: string }> {
    let created = { newAssetId: "", number: "" };
    await this.change(id, input.effectiveDate, actor, correlationId, "fixed_asset.split", async (tx, asset) => {
      if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity >= asset.quantity) {
        throw new FixedAssetError("SPLIT_QUANTITY_INVALID", "Split between one unit and one less than the asset holds");
      }
      const digits = await minorUnitDigits(tx, asset.currency);
      const share = (value: Prisma.Decimal) => value.times(input.quantity).div(asset.quantity).toDecimalPlaces(digits, Prisma.Decimal.ROUND_DOWN);
      const cost = share(asset.acquisitionCost);
      const accumulated = share(asset.accumulatedDepreciation);
      const residual = share(asset.residualValue);
      const window = asset.category.isDepreciable ? await this.window(tx, asset) : null;
      if (!cost.gt(0) || cost.lt(accumulated.plus(residual)) ||
          asset.acquisitionCost.minus(cost).lt(asset.accumulatedDepreciation.minus(accumulated).plus(asset.residualValue.minus(residual)))) {
        throw new FixedAssetError("SPLIT_QUANTITY_INVALID", "The rounded allocation leaves an invalid carrying value");
      }
      if (asset.usage.some((u) => u.usageDate >= input.effectiveDate)) {
        throw new FixedAssetError("DISPOSAL_BEFORE_DEPRECIATED", "Usage is already recorded on or after the split");
      }
      // Past usage stays on the parent. Allocate only the unused capacity.
      const used = asset.usage.reduce((total, row) => total.plus(row.units), ZERO);
      const expected = asset.expectedUnits
        ? asset.expectedUnits.minus(used).times(input.quantity).div(asset.quantity).toDecimalPlaces(4, Prisma.Decimal.ROUND_DOWN)
        : null;
      if (expected && !expected.gt(0)) throw new FixedAssetError("SPLIT_QUANTITY_INVALID", "No production capacity remains to allocate");
      const newId_ = newId();
      const number = await allocateAssetNumber(tx, actor.companyId, asset.categoryId, asset.category.numberPrefix);
      const basis = addDays(input.effectiveDate, -1);
      await tx.fixedAsset.create({
        data: {
          id: newId_,
          companyId: actor.companyId,
          number,
          name: asset.name,
          nameAr: asset.nameAr,
          description: asset.description,
          categoryId: asset.categoryId,
          status: asset.status,
          acquisitionDate: asset.acquisitionDate,
          inServiceDate: asset.inServiceDate,
          acquisitionCost: cost,
          residualValue: residual,
          usefulLifeMonths: asset.usefulLifeMonths,
          depreciationMethod: asset.depreciationMethod,
          decliningRatePercent: asset.decliningRatePercent,
          switchToStraightLine: asset.switchToStraightLine,
          expectedUnits: expected,
          quantity: input.quantity,
          openingAccumulatedDepreciation: accumulated,
          accumulatedDepreciation: accumulated,
          depreciatedThrough: asset.depreciatedThrough,
          basisAccumulated: accumulated,
          basisAsOfDate: basis,
          endDateOverride: window && asset.depreciationMethod !== "UNITS_OF_PRODUCTION" ? window.lastDay : null,
          pausedFrom: asset.pausedFrom,
          registerFrom: input.effectiveDate,
          currency: asset.currency,
          supplierPartyId: asset.supplierPartyId,
          custodianEmployeeId: asset.custodianEmployeeId,
          costCenterId: asset.costCenterId,
          location: asset.location,
          sourceType: "SPLIT",
          capitalizationJournalEntryId: asset.capitalizationJournalEntryId,
          capitalizedAt: new Date(),
          createdBy: actor.id,
          updatedBy: actor.id,
        },
      });
      const remainingAccumulated = asset.accumulatedDepreciation.minus(accumulated);
      await this.rebase(tx, { ...asset, accumulatedDepreciation: remainingAccumulated }, input.effectiveDate, actor, {
        acquisitionCost: asset.acquisitionCost.minus(cost),
        residualValue: asset.residualValue.minus(residual),
        accumulatedDepreciation: remainingAccumulated,
        quantity: asset.quantity - input.quantity,
        ...(expected ? { expectedUnits: asset.expectedUnits!.minus(expected) } : {}),
        ...(window && asset.depreciationMethod !== "UNITS_OF_PRODUCTION" ? { endDateOverride: window.lastDay } : {}),
      });
      await this.event(tx, asset, "SPLIT_OUT", input.effectiveDate, actor, { costDelta: cost.negated(), accumulatedDelta: accumulated.negated(), note: number });
      await this.event(tx, { ...asset, id: newId_ }, "SPLIT_IN", input.effectiveDate, actor, { note: asset.number });
      created = { newAssetId: newId_, number };
      return { ...created, quantity: input.quantity, cost: money(cost) };
    }, { allowFully: true });
    return created;
  }

  async recordUsage(id: string, usageDate: Date, units: string, actor: FixedAssetActor, correlationId: string): Promise<void> {
    const value = this.positive(units);
    await this.prisma.$transaction(async (tx) => {
      await lockAssets(tx, actor.companyId, [id]);
      const asset = await tx.fixedAsset.findFirst({ where: { id, companyId: actor.companyId } });
      if (!asset) throw new FixedAssetError("ASSET_NOT_FOUND", "Asset not found");
      if (asset.status !== "ACTIVE") throw new FixedAssetError("ASSET_NOT_IN_SERVICE", "Usage requires an active asset");
      if (asset.pausedFrom) throw new FixedAssetError("ASSET_PAUSED", "Resume the asset first");
      if (usageDate < asset.inServiceDate || usageDate < capitalizationDateOf(asset)) throw new FixedAssetError("DISPOSAL_BEFORE_ACQUISITION", "Usage predates service");
      if (asset.depreciationMethod !== "UNITS_OF_PRODUCTION") throw new FixedAssetError("NOT_UNITS_METHOD", "This asset is not depreciated by units");
      if (asset.depreciatedThrough && usageDate <= asset.depreciatedThrough) {
        throw new FixedAssetError("DISPOSAL_BEFORE_DEPRECIATED", "Usage cannot be recorded in a month already depreciated");
      }
      await tx.fixedAssetUsage.upsert({
        where: { assetId_usageDate: { assetId: id, usageDate } },
        create: { id: newId(), companyId: actor.companyId, assetId: id, usageDate, units: value, actorId: actor.id },
        update: { units: value, actorId: actor.id },
      });
    });
    await this.audit.log({ actorId: actor.id, action: "fixed_asset.usage_recorded", entityType: "FixedAsset", entityId: id, after: { usageDate: day(usageDate), units: money(value) }, correlationId });
  }

  // ── helpers ────────────────────────────────────────────────────────────────

  private positive(value: string): Prisma.Decimal {
    const amount = new Prisma.Decimal(value);
    if (!amount.greaterThan(0)) throw new FixedAssetError("AMOUNT_INVALID", "The amount must be above zero");
    return amount;
  }

  private async change(
    id: string,
    effectiveDate: Date,
    actor: FixedAssetActor,
    correlationId: string,
    action: string,
    work: (tx: TransactionClient, asset: Asset) => Promise<Record<string, unknown>>,
    options: { readonly idempotencyKey?: string; readonly paused?: boolean; readonly allowFully?: boolean } = {},
  ): Promise<void> {
    const after = await this.prisma.$transaction(
      async (tx) => {
        // The same lock as the monthly run: a change and a run never interleave.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`depreciation:${actor.companyId}`}))`;
        await lockAssets(tx, actor.companyId, [id]);
        const asset = await tx.fixedAsset.findFirst({ where: { id, companyId: actor.companyId }, include: { category: true, usage: true } });
        if (!asset) throw new FixedAssetError("ASSET_NOT_FOUND", "Asset not found");
        if (options.idempotencyKey) {
          const prior = await priorAssetPosting(tx, actor.companyId, options.idempotencyKey);
          if (prior) {
            const expected = action === "fixed_asset.cost_added" ? "fixed_asset_addition" : "fixed_asset_impairment";
            if (prior.sourceDocumentType !== expected || prior.sourceDocumentId !== id)
              throw new FixedAssetError("NOTHING_CHANGED", "Posting key already used by a different document");
            return null;
          }
        }
        if (effectiveDate < capitalizationDateOf(asset)) throw new FixedAssetError("DISPOSAL_BEFORE_ACQUISITION", "Change predates registration");
        const inService = asset.status === "ACTIVE" || asset.status === "FULLY_DEPRECIATED";
        if (!inService) throw new FixedAssetError("ASSET_NOT_IN_SERVICE", "Only an asset in the ledger and not disposed of can be changed");
        if (options.paused && !asset.pausedFrom) throw new FixedAssetError("ASSET_NOT_PAUSED", "The asset is not paused");
        if (!options.paused && asset.pausedFrom && !options.allowFully) throw new FixedAssetError("ASSET_PAUSED", "Resume the asset first");
        if (effectiveDate.getUTCDate() !== 1) throw new FixedAssetError("EFFECTIVE_NOT_MONTH_START", "A change takes effect on the first day of a month");
        const before = addDays(effectiveDate, -1);
        if (asset.depreciatedThrough && asset.depreciatedThrough > before) {
          throw new FixedAssetError("DISPOSAL_BEFORE_DEPRECIATED", "Depreciation has already been posted past this date");
        }
        // Whatever fell before the effective date must already be in the books under the old terms.
        if (asset.depreciationMethod === "UNITS_OF_PRODUCTION" && asset.usage.some((u) =>
          u.usageDate < effectiveDate && (!asset.depreciatedThrough || u.usageDate > asset.depreciatedThrough)
        )) throw new FixedAssetError("NOT_DEPRECIATED_TO_DATE", "Post all prior usage before changing the depreciation basis");
        const waits = asset.category.isDepreciable && asset.status === "ACTIVE" && !asset.pausedFrom && asset.depreciationMethod !== "UNITS_OF_PRODUCTION";
        if (waits && asset.inServiceDate <= before && (!asset.depreciatedThrough || asset.depreciatedThrough < before)) {
          throw new FixedAssetError("NOT_DEPRECIATED_TO_DATE", "Post depreciation up to the month before the effective date first");
        }
        const later = await tx.fixedAssetEvent.findFirst({ where: { companyId: actor.companyId, assetId: id, effectiveDate: { gt: effectiveDate } } });
        if (later) throw new FixedAssetError("DISPOSAL_BEFORE_DEPRECIATED", "A later change already exists");
        return work(tx, asset);
      },
      { timeout: 60_000 },
    );
    if (!after) return;
    await this.audit.log({ actorId: actor.id, action, entityType: "FixedAsset", entityId: id, after: { ...after, effectiveDate: day(effectiveDate) }, correlationId });
  }

  private async window(tx: TransactionClient, asset: Asset) {
    try {
      const window = depreciationWindow(profileOf(asset, true, await minorUnitDigits(tx, asset.currency)));
      return window!;
    } catch (error) {
      rethrowProfileError(error);
    }
  }

  private newEnd(effectiveDate: Date, months: number | null | undefined): { endDateOverride?: Date } {
    return months ? { endDateOverride: addDays(addMonths(effectiveDate, months), -1) } : {};
  }

  // Restarts the schedule at the effective date from what has been taken so far.
  private async rebase(tx: TransactionClient, asset: Asset, effectiveDate: Date, actor: FixedAssetActor, data: Prisma.FixedAssetUncheckedUpdateInput): Promise<void> {
    const updated = await tx.fixedAsset.update({
      where: { id: asset.id },
      data: { ...data, basisAccumulated: asset.accumulatedDepreciation, basisAsOfDate: addDays(effectiveDate, -1), updatedBy: actor.id, version: { increment: 1 } },
      include: { category: true },
    });
    if (!updated.category.isDepreciable) return;
    // An addition can bring a fully depreciated asset back to life; an impairment can finish one.
    const status = updated.accumulatedDepreciation.greaterThanOrEqualTo(updated.acquisitionCost.minus(updated.residualValue)) ? "FULLY_DEPRECIATED" : "ACTIVE";
    if (status === updated.status) return;
    const extend = status === "ACTIVE" && !data.endDateOverride;
    if (extend) {
      const window = await this.window(tx, asset);
      if (window.lastDay < effectiveDate) throw new FixedAssetError("LIFE_REQUIRED", "The life has ended: give the remaining life in months");
    }
    await tx.fixedAsset.update({ where: { id: asset.id }, data: { status } });
  }

  private async event(
    tx: TransactionClient,
    asset: { readonly id: string; readonly companyId: string },
    eventType: string,
    effectiveDate: Date,
    actor: FixedAssetActor,
    extra: { readonly costDelta?: Prisma.Decimal; readonly accumulatedDelta?: Prisma.Decimal; readonly journalEntryId?: string; readonly note?: string | null | undefined },
  ): Promise<void> {
    await tx.fixedAssetEvent.create({
      data: { id: newId(), companyId: asset.companyId, assetId: asset.id, eventType, effectiveDate, costDelta: extra.costDelta ?? ZERO, accumulatedDelta: extra.accumulatedDelta ?? ZERO, journalEntryId: extra.journalEntryId ?? null, note: extra.note?.trim() || null, actorId: actor.id },
    });
  }

  private async post(tx: TransactionClient, asset: Asset, date: Date, actor: FixedAssetActor, correlationId: string, idempotencyKey: string, sourceDocumentType: string, lines: JournalLineInput[]): Promise<string> {
    const period = await findOpenFiscalPeriod(tx, actor.companyId, date);
    if (!period) throw new FixedAssetError("NO_OPEN_PERIOD", "No open fiscal period covers the effective date");
    const posting = await this.engine.postEntry(
      { companyId: actor.companyId, fiscalPeriodId: period.id, entryDate: date, postingDate: date, currency: asset.currency, lines, sourceModule: "fixed-assets", sourceDocumentType, sourceDocumentId: asset.id, actorId: actor.id, correlationId, idempotencyKey },
      tx,
    );
    return posting.journalEntryId;
  }
}
