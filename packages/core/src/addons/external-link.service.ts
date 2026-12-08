// Which outside object an ERP record came from, and the guard that makes every import happen once.
import type { ExternalLink, PrismaClient } from "@erp/db";
import { newId, type Clock } from "@erp/shared";
import { AddonError } from "./addon-error.js";

export interface LinkTarget {
  readonly companyId: string;
  readonly connectionId: string;
  readonly externalType: string;
  readonly externalId: string;
}

export interface LinkedEntity {
  readonly entityType: string;
  readonly entityId: string;
  readonly externalUrl?: string;
  readonly status?: string;
}

export class ExternalLinkService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly clock: Clock,
  ) {}

  find(target: LinkTarget): Promise<ExternalLink | null> {
    const { companyId, connectionId, externalType, externalId } = target;
    return this.prisma.externalLink.findFirst({ where: { companyId, connectionId, externalType, externalId } });
  }

  forEntity(companyId: string, entityType: string, entityId: string): Promise<ExternalLink[]> {
    return this.prisma.externalLink.findMany({ where: { companyId, entityType, entityId }, orderBy: { createdAt: "asc" } });
  }

  // Records the link, or returns the one already there for this outside object.
  async link(target: LinkTarget, entity: LinkedEntity): Promise<{ link: ExternalLink; created: boolean }> {
    const connection = await this.prisma.integrationConnection.findFirst({
      where: { id: target.connectionId, companyId: target.companyId },
      select: { addonKey: true, environment: true },
    });
    if (!connection) throw new AddonError("CONNECTION_NOT_FOUND", "connection not found");
    const { count } = await this.prisma.externalLink.createMany({
      data: [{ id: newId(), ...target, ...entity, addonKey: connection.addonKey, environment: connection.environment, lastSyncedAt: this.clock.now() }],
      skipDuplicates: true,
    });
    const link = await this.find(target);
    // Nothing for this outside object means the ERP record is already tied to a different one.
    if (!link) throw new AddonError("LINK_CONFLICT", "the record is already linked to another outside object");
    return { link, created: count === 1 };
  }

  // Runs `create` at most once per outside object, even when a webhook and a poll arrive together.
  // The lock cannot survive a crash between `create` and the link, so `create` must also pass an
  // idempotency key derived from the outside id to the service it calls.
  async once(target: LinkTarget, create: () => Promise<LinkedEntity>): Promise<{ link: ExternalLink; created: boolean }> {
    const lockKey = `external:${target.connectionId}:${target.externalType}:${target.externalId}`;
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
        const existing = await this.find(target);
        if (existing) return { link: existing, created: false };
        return this.link(target, await create());
      },
      { timeout: 30_000, maxWait: 30_000 },
    );
  }
}
