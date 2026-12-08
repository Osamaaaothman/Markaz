import { Prisma, type PrismaClient } from "@erp/db";
import type { IAuditLogger, TransactionClient } from "../contracts.js";
import { loadOutstanding } from "../payments/outstanding.js";
import { PrismaPermissionService } from "../identity/permission.service.js";
import { SalesError } from "./sales-lines.js";

export const CREDIT_CHECK_MODES = ["OFF", "WARN", "BLOCK"] as const;
export type CreditCheckMode = (typeof CREDIT_CHECK_MODES)[number];

export interface CreditStatus {
  readonly mode: CreditCheckMode;
  readonly limit: string | null;
  readonly paymentTermDays: number | null;
  readonly outstanding: string;
  readonly overdueAmount: string;
  readonly exceeded: boolean;
  readonly overdue: boolean;
}

export interface CreditOverride {
  readonly reason: string;
  readonly status: CreditStatus;
}

const dayMs = 86_400_000;

// Exposure is what the customer still owes on posted invoices plus the document being made; open
// orders not yet invoiced are not counted. REVIEW: accountant to confirm that definition.
export async function creditStatus(
  tx: TransactionClient,
  companyId: string,
  customerId: string,
  documentGross: Prisma.Decimal,
  onDate: Date,
): Promise<CreditStatus> {
  const [company, party] = await Promise.all([
    tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { creditCheckMode: true, creditOverdueDays: true } }),
    tx.party.findFirst({ where: { id: customerId, companyId }, select: { creditLimit: true, paymentTermDays: true } }),
  ]);
  const open = await loadOutstanding(tx, companyId, "SALES", { partyId: customerId });
  const outstanding = open.reduce((sum, i) => sum.add(i.outstanding), new Prisma.Decimal(0));
  const cutoff = company.creditOverdueDays === null ? null : new Date(onDate.getTime() - company.creditOverdueDays * dayMs).toISOString().slice(0, 10);
  const overdueAmount =
    cutoff === null
      ? new Prisma.Decimal(0)
      : open.filter((i) => i.outstanding.greaterThan(0) && (i.dueDate ?? i.invoiceDate) < cutoff).reduce((sum, i) => sum.add(i.outstanding), new Prisma.Decimal(0));
  const limit = party?.creditLimit ?? null;
  return {
    mode: company.creditCheckMode as CreditCheckMode,
    limit: limit?.toFixed(4) ?? null,
    paymentTermDays: party?.paymentTermDays ?? null,
    outstanding: outstanding.toFixed(4),
    overdueAmount: overdueAmount.toFixed(4),
    exceeded: limit !== null && outstanding.add(documentGross).greaterThan(limit),
    overdue: overdueAmount.greaterThan(0),
  };
}

// Called inside the document's transaction, after the customer row is locked, so two documents
// cannot both slip under the same limit. Only BLOCK mode stops anything; WARN is shown by the UI.
export async function enforceCredit(
  prisma: PrismaClient,
  tx: TransactionClient,
  input: {
    readonly companyId: string;
    readonly customerId: string;
    readonly gross: Prisma.Decimal;
    readonly date: Date;
    readonly actorId: string;
    readonly overrideReason?: string | undefined;
  },
): Promise<CreditOverride | null> {
  const status = await creditStatus(tx, input.companyId, input.customerId, input.gross, input.date);
  if (status.mode !== "BLOCK" || (!status.exceeded && !status.overdue)) return null;
  const reason = input.overrideReason?.trim();
  if (!reason) {
    throw status.exceeded
      ? new SalesError("CREDIT_LIMIT_EXCEEDED", "This customer would exceed the credit limit")
      : new SalesError("CUSTOMER_OVERDUE", "This customer has overdue invoices");
  }
  if (!(await new PrismaPermissionService(prisma).can(input.actorId, "override", "credit_limit", input.companyId))) {
    throw new SalesError("CREDIT_OVERRIDE_NOT_ALLOWED", "You may not override the credit check");
  }
  return { reason, status };
}

export async function auditCreditOverride(
  audit: IAuditLogger,
  override: CreditOverride | null,
  entity: { readonly type: string; readonly id: string },
  actorId: string,
  correlationId: string,
): Promise<void> {
  if (!override) return;
  await audit.log({
    actorId,
    action: "credit_limit.overridden",
    entityType: entity.type,
    entityId: entity.id,
    after: { reason: override.reason, ...override.status },
    correlationId,
  });
}

// Due date from the party's payment terms; undefined when the party has none.
export async function dueDateFromTerms(tx: TransactionClient, companyId: string, partyId: string, documentDate: Date): Promise<Date | undefined> {
  const party = await tx.party.findFirst({ where: { id: partyId, companyId }, select: { paymentTermDays: true } });
  return party?.paymentTermDays == null ? undefined : new Date(documentDate.getTime() + party.paymentTermDays * dayMs);
}

export class CreditControlService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly audit: IAuditLogger,
  ) {}

  async overview(companyId: string) {
    const [company, parties] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { creditCheckMode: true, creditOverdueDays: true } }),
      this.prisma.party.findMany({
        where: { companyId, OR: [{ creditLimit: { not: null } }, { paymentTermDays: { not: null } }] },
        select: { id: true, name: true, nameAr: true, creditLimit: true, paymentTermDays: true },
        orderBy: { name: "asc" },
        take: 500,
      }),
    ]);
    const open = await loadOutstanding(this.prisma, companyId, "SALES");
    const owed = new Map<string, Prisma.Decimal>();
    for (const invoice of open) owed.set(invoice.partyId, (owed.get(invoice.partyId) ?? new Prisma.Decimal(0)).add(invoice.outstanding));
    return {
      mode: company.creditCheckMode as CreditCheckMode,
      overdueDays: company.creditOverdueDays,
      parties: parties.map((p) => ({
        id: p.id,
        name: p.name,
        nameAr: p.nameAr,
        creditLimit: p.creditLimit?.toFixed(4) ?? null,
        paymentTermDays: p.paymentTermDays,
        outstanding: (owed.get(p.id) ?? new Prisma.Decimal(0)).toFixed(4),
      })),
    };
  }

  status(companyId: string, customerId: string, amount: string): Promise<CreditStatus> {
    return creditStatus(this.prisma, companyId, customerId, new Prisma.Decimal(amount), new Date());
  }

  async setPolicy(input: { mode: CreditCheckMode; overdueDays: number | null }, actor: { id: string; companyId: string }, correlationId: string): Promise<void> {
    const before = await this.prisma.company.findUniqueOrThrow({ where: { id: actor.companyId }, select: { creditCheckMode: true, creditOverdueDays: true } });
    await this.prisma.company.update({ where: { id: actor.companyId }, data: { creditCheckMode: input.mode, creditOverdueDays: input.overdueDays, updatedBy: actor.id } });
    await this.audit.log({ actorId: actor.id, action: "credit_policy.updated", entityType: "Company", entityId: actor.companyId, before, after: { ...input }, correlationId });
  }

  async setPartyTerms(partyId: string, input: { creditLimit: string | null; paymentTermDays: number | null }, actor: { id: string; companyId: string }, correlationId: string): Promise<void> {
    const party = await this.prisma.party.findFirst({ where: { id: partyId, companyId: actor.companyId }, select: { creditLimit: true, paymentTermDays: true } });
    if (!party) throw new SalesError("CUSTOMER_NOT_FOUND", "The party was not found");
    await this.prisma.party.update({
      where: { id: partyId },
      data: { creditLimit: input.creditLimit, paymentTermDays: input.paymentTermDays, updatedBy: actor.id },
    });
    await this.audit.log({
      actorId: actor.id,
      action: "party.credit_terms_updated",
      entityType: "Party",
      entityId: partyId,
      before: { creditLimit: party.creditLimit?.toFixed(4) ?? null, paymentTermDays: party.paymentTermDays },
      after: { ...input },
      correlationId,
    });
  }
}
