import type { PrismaClient } from "@erp/db";
import type { IAuditLogger, IPermissionService } from "../contracts.js";
import { PosError, type PosActor } from "./pos-errors.js";

export interface PinHasher {
  hash(pin: string): Promise<string>;
  verify(hash: string, pin: string): Promise<boolean>;
}

export interface Approval {
  readonly approverId: string;
  readonly pin: string;
}

const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

// A manager standing at the till types a PIN to allow one exception. Every use is audited.
export class PosApprovalService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly permissions: IPermissionService,
    private readonly hasher: PinHasher,
    private readonly audit: IAuditLogger,
  ) {}

  async setPin(pin: string, actor: PosActor, correlationId: string): Promise<void> {
    if (!/^\d{4,8}$/.test(pin)) throw new PosError("INVALID_AMOUNT", "A PIN is 4 to 8 digits");
    const pinHash = await this.hasher.hash(pin);
    await this.prisma.posUserPin.upsert({
      where: { userId: actor.id },
      create: { userId: actor.id, companyId: actor.companyId, pinHash },
      update: { pinHash, failedAttempts: 0, lockedUntil: null },
    });
    await this.audit.log({ actorId: actor.id, action: "pos_pin.set", entityType: "User", entityId: actor.id, correlationId });
  }

  // Who can be asked: people with a PIN who hold pos:approve.
  async approvers(companyId: string): Promise<{ id: string; email: string }[]> {
    const pins = await this.prisma.posUserPin.findMany({ where: { companyId }, select: { userId: true } });
    const users = await this.prisma.user.findMany({
      where: { companyId, isActive: true, id: { in: pins.map((p) => p.userId) } },
      select: { id: true, email: true },
      orderBy: { email: "asc" },
    });
    const allowed = await Promise.all(users.map((u) => this.permissions.can(u.id, "approve", "pos")));
    return users.filter((_, i) => allowed[i]);
  }

  // Returns the approver's id. Someone who already holds pos:approve needs no PIN.
  async approve(reason: string, approval: Approval | undefined, actor: PosActor, correlationId: string): Promise<string> {
    if (await this.permissions.can(actor.id, "approve", "pos")) return actor.id;
    if (!approval) throw new PosError("APPROVAL_REQUIRED", reason);
    const rejected = new PosError("APPROVAL_REJECTED", "The manager PIN was not accepted");
    const row = await this.prisma.posUserPin.findFirst({ where: { userId: approval.approverId, companyId: actor.companyId } });
    const user = await this.prisma.user.findFirst({ where: { id: approval.approverId, companyId: actor.companyId, isActive: true } });
    if (!row || !user || (row.lockedUntil && row.lockedUntil > new Date())) throw rejected;
    const valid = (await this.hasher.verify(row.pinHash, approval.pin)) && (await this.permissions.can(user.id, "approve", "pos"));
    if (!valid) {
      const failed = row.failedAttempts + 1;
      await this.prisma.posUserPin.update({
        where: { userId: row.userId },
        data: failed >= MAX_ATTEMPTS ? { failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } : { failedAttempts: failed },
      });
      await this.audit.log({ actorId: actor.id, action: "pos_approval.rejected", entityType: "User", entityId: user.id, after: { reason }, correlationId });
      throw rejected;
    }
    if (row.failedAttempts) await this.prisma.posUserPin.update({ where: { userId: row.userId }, data: { failedAttempts: 0 } });
    await this.audit.log({ actorId: actor.id, action: "pos_approval.granted", entityType: "User", entityId: user.id, after: { reason, approverId: user.id }, correlationId });
    return user.id;
  }
}
