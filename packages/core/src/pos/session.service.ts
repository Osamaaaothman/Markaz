import { Prisma, type PosRegister, type PosSession, type PrismaClient } from "@erp/db";
import { newId } from "@erp/shared";
import type { IAccountingEngine, IAuditLogger, TransactionClient } from "../contracts.js";
import { companyCurrency } from "../accounting/company-currency.util.js";
import { findOpenFiscalPeriod, fiscalYearKeyFor } from "../accounting/fiscal-period.util.js";
import type { AccountMappingService } from "../inventory/account-mapping.service.js";
import { allocateDocumentNumber } from "../reference.js";
import type { Approval, PosApprovalService } from "./approval.service.js";
import { PosError, type PosActor } from "./pos-errors.js";
import { shopTime } from "./pos-pricing.js";
import { buildSessionReport, type SessionReport } from "./reports.js";

export async function shopDate(tx: TransactionClient, companyId: string, at: Date = new Date()): Promise<Date> {
  const company = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { timezone: true } });
  return new Date(`${shopTime(at, company.timezone).date}T00:00:00.000Z`);
}

// Sales hold a shared lock, closing holds an exclusive one: nothing is sold into a closing drawer.
export async function lockOpenSession(
  tx: TransactionClient,
  companyId: string,
  sessionId: string,
  mode: "share" | "update",
): Promise<{ session: PosSession; register: PosRegister }> {
  if (mode === "share") await tx.$queryRaw`SELECT id FROM pos_sessions WHERE id = ${sessionId} AND company_id = ${companyId} FOR SHARE`;
  else await tx.$queryRaw`SELECT id FROM pos_sessions WHERE id = ${sessionId} AND company_id = ${companyId} FOR UPDATE`;
  const session = await tx.posSession.findFirst({ where: { id: sessionId, companyId } });
  if (!session) throw new PosError("NOT_FOUND", "Session not found");
  if (session.status !== "OPEN") throw new PosError("SESSION_NOT_OPEN", "This session is closed");
  const register = await tx.posRegister.findFirstOrThrow({ where: { id: session.registerId, companyId } });
  return { session, register };
}

export interface CloseSessionInput {
  readonly sessionId: string;
  readonly countedCash: string;
  readonly countedCard?: string | undefined;
  readonly note?: string | undefined;
}

export interface CashMovementInput {
  readonly sessionId: string;
  readonly kind: "CASH_IN" | "CASH_OUT" | "DRAWER_OPEN";
  readonly amount?: string | undefined;
  readonly reason: string;
  readonly approval?: Approval | undefined;
}

interface Transfer {
  readonly debit: string;
  readonly credit: string;
  readonly amount: Prisma.Decimal;
  readonly description: string;
  readonly sessionId: string;
  readonly idempotencyKey: string;
}

export class PosSessionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly engine: IAccountingEngine,
    private readonly mappings: AccountMappingService,
    private readonly approvals: PosApprovalService,
    private readonly audit: IAuditLogger,
  ) {}

  // The open session of a register, if any.
  current(companyId: string, registerId: string): Promise<PosSession | null> {
    return this.prisma.posSession.findFirst({ where: { companyId, registerId, status: "OPEN" } });
  }

  async open(registerId: string, openingFloat: string, actor: PosActor, correlationId: string): Promise<PosSession> {
    const float = money(openingFloat);
    let session: PosSession;
    try {
      session = await this.prisma.$transaction(async (tx) => {
        const register = await tx.posRegister.findFirst({ where: { id: registerId, companyId: actor.companyId, isActive: true } });
        if (!register) throw new PosError("NOT_FOUND", "Register not found");
        if (register.cashierIds.length > 0 && !register.cashierIds.includes(actor.id))
          throw new PosError("NOT_YOUR_REGISTER", "You are not a cashier of this register");
        if (await tx.posSession.findFirst({ where: { registerId, companyId: actor.companyId, status: "OPEN" } }))
          throw new PosError("SESSION_ALREADY_OPEN", "This register already has an open session");
        const today = await shopDate(tx, actor.companyId);
        const fiscalYear = await fiscalYearKeyFor(tx, actor.companyId, today);
        const id = newId();
        const number = await allocateDocumentNumber(tx, actor.companyId, "pos_session_no", "PS", fiscalYear);
        const created = await tx.posSession.create({
          data: { id, companyId: actor.companyId, registerId, number, cashierId: actor.id, openingFloat: float },
        });
        if (float.greaterThan(0))
          await this.transfer(tx, actor, correlationId, today, {
            debit: register.drawerAccountId,
            credit: register.safeAccountId,
            amount: float,
            description: "POS opening float",
            sessionId: id,
            idempotencyKey: `pos-open:${id}`,
          });
        return created;
      });
    } catch (error) {
      // Two tills opening the same register at once: the partial unique index decides.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
        throw new PosError("SESSION_ALREADY_OPEN", "This register already has an open session");
      throw error;
    }
    await this.audit.log({ actorId: actor.id, action: "pos_session.opened", entityType: "PosSession", entityId: session.id, after: { registerId, openingFloat: float.toFixed(4) }, correlationId });
    return session;
  }

  async move(input: CashMovementInput, actor: PosActor, correlationId: string): Promise<{ id: string }> {
    const reason = input.reason.trim();
    if (!reason) throw new PosError("NOTE_REQUIRED", "A reason is required");
    const amount = input.kind === "DRAWER_OPEN" ? new Prisma.Decimal(0) : money(input.amount ?? "0");
    if (input.kind !== "DRAWER_OPEN" && amount.isZero()) throw new PosError("INVALID_AMOUNT", "Enter an amount");
    const approverId = await this.approvals.approve(`drawer ${input.kind.toLowerCase()}`, input.approval, actor, correlationId);
    const result = await this.prisma.$transaction(async (tx) => {
      const { session, register } = await lockOpenSession(tx, actor.companyId, input.sessionId, "share");
      const id = newId();
      let journalEntryId: string | null = null;
      if (amount.greaterThan(0)) {
        const into = input.kind === "CASH_IN";
        journalEntryId = await this.transfer(tx, actor, correlationId, await shopDate(tx, actor.companyId), {
          debit: into ? register.drawerAccountId : register.safeAccountId,
          credit: into ? register.safeAccountId : register.drawerAccountId,
          amount,
          description: into ? "POS cash in" : "POS cash out",
          sessionId: session.id,
          idempotencyKey: `pos-move:${id}`,
        });
      }
      await tx.posSessionMovement.create({
        data: { id, companyId: actor.companyId, sessionId: session.id, kind: input.kind, amount, reason, journalEntryId, actorId: actor.id, approverId },
      });
      return { id };
    });
    await this.audit.log({ actorId: actor.id, action: `pos_session.${input.kind.toLowerCase()}`, entityType: "PosSession", entityId: input.sessionId, after: { amount: amount.toFixed(4), reason, approverId }, correlationId });
    return result;
  }

  // X report while open, the stored Z report once closed.
  report(companyId: string, sessionId: string): Promise<SessionReport> {
    return buildSessionReport(this.prisma, companyId, sessionId);
  }

  async close(input: CloseSessionInput, actor: PosActor, correlationId: string): Promise<SessionReport> {
    const countedCash = money(input.countedCash);
    const countedCard = input.countedCard === undefined ? null : money(input.countedCard);
    const note = input.note?.trim() || null;
    // A manager may close someone else's abandoned shift.
    const owner = await this.prisma.posSession.findFirst({ where: { id: input.sessionId, companyId: actor.companyId }, select: { cashierId: true } });
    if (owner && owner.cashierId !== actor.id) await this.approvals.approve("close another cashier's session", undefined, actor, correlationId);

    const report = await this.prisma.$transaction(async (tx) => {
      const { session, register } = await lockOpenSession(tx, actor.companyId, input.sessionId, "update");
      const before = await buildSessionReport(tx, actor.companyId, session.id);
      const expectedCash = new Prisma.Decimal(before.cash.expected);
      const expectedCard = new Prisma.Decimal(before.card.expected);
      const variance = countedCash.minus(expectedCash);
      const cardVariance = countedCard?.minus(expectedCard) ?? new Prisma.Decimal(0);
      const material = (v: Prisma.Decimal): boolean => v.abs().toDecimalPlaces(2).greaterThan(register.varianceNoteThreshold);
      if (!note && (material(variance) || material(cardVariance)))
        throw new PosError("NOTE_REQUIRED", "The count differs from the expected amount: explain why");
      const today = await shopDate(tx, actor.companyId);
      if (!variance.isZero()) {
        // REVIEW: accountant — cash over/short treatment (ADR-0006 §4).
        const overShort = await this.mappings.resolve(tx, actor.companyId, "POS_CASH_OVER_SHORT");
        const short = variance.isNegative();
        await this.transfer(tx, actor, correlationId, today, {
          debit: short ? overShort : register.drawerAccountId,
          credit: short ? register.drawerAccountId : overShort,
          amount: variance.abs(),
          description: "POS cash over/short",
          sessionId: session.id,
          idempotencyKey: `pos-variance:${session.id}`,
        });
      }
      if (countedCash.greaterThan(0))
        await this.transfer(tx, actor, correlationId, today, {
          debit: register.safeAccountId,
          credit: register.drawerAccountId,
          amount: countedCash,
          description: "POS closing cash to safe",
          sessionId: session.id,
          idempotencyKey: `pos-close:${session.id}`,
        });

      const closedAt = new Date();
      const zReport: SessionReport = {
        ...before,
        status: "CLOSED",
        closedAt: closedAt.toISOString(),
        note,
        cash: { expected: expectedCash.toFixed(4), counted: countedCash.toFixed(4), variance: variance.toFixed(4) },
        card: { expected: expectedCard.toFixed(4), counted: countedCard?.toFixed(4) ?? null, variance: countedCard ? cardVariance.toFixed(4) : null },
      };
      await tx.posSession.update({
        where: { id: session.id },
        data: { status: "CLOSED", closedAt, closedBy: actor.id, expectedCash, countedCash, expectedCard, countedCard, closeNote: note, zReport: zReport as unknown as Prisma.InputJsonValue },
      });
      return zReport;
    });
    await this.audit.log({ actorId: actor.id, action: "pos_session.closed", entityType: "PosSession", entityId: input.sessionId, after: { cash: report.cash, card: report.card, note }, correlationId });
    return report;
  }

  private async transfer(tx: TransactionClient, actor: PosActor, correlationId: string, date: Date, move: Transfer): Promise<string> {
    const period = await findOpenFiscalPeriod(tx, actor.companyId, date);
    if (!period) throw new PosError("NO_OPEN_PERIOD", "No open fiscal period covers today");
    const posting = await this.engine.postEntry(
      {
        companyId: actor.companyId,
        fiscalPeriodId: period.id,
        entryDate: date,
        postingDate: date,
        currency: await companyCurrency(tx, actor.companyId),
        lines: [
          { accountId: move.debit, debit: move.amount.toFixed(4), description: move.description },
          { accountId: move.credit, credit: move.amount.toFixed(4), description: move.description },
        ],
        sourceModule: "pos",
        sourceDocumentType: "pos_session",
        sourceDocumentId: move.sessionId,
        actorId: actor.id,
        correlationId,
        idempotencyKey: move.idempotencyKey,
      },
      tx,
    );
    return posting.journalEntryId;
  }
}

function money(value: string): Prisma.Decimal {
  const amount = new Prisma.Decimal(value);
  if (!amount.isFinite() || amount.isNegative() || amount.decimalPlaces() > 4) throw new PosError("INVALID_AMOUNT", "Enter a valid amount");
  return amount;
}
