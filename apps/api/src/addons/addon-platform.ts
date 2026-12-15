// Wires the add-on services the same way for the API and the worker process.
import {
  ConnectionService,
  EntitlementService,
  ExternalLinkService,
  InboundService,
  SecretVault,
  type AddonRegistry,
  type IAuditLogger,
  type InboundHandlers,
} from "@erp/core";
import type { PrismaClient } from "@erp/db";
import { redact } from "@erp/integrations-runtime";
import type { Clock } from "@erp/shared";
import { licensePublicKeys } from "../config/license-public-keys.js";
import { workerLogger } from "../jobs/worker-logger.js";
import { GatewayLinks } from "./gateway-links.js";
import { buildAddonRegistry, buildInboundHandlers } from "./addon-registrations.js";

export interface AddonPlatform {
  readonly gatewayLinks: GatewayLinks;
  readonly registry: AddonRegistry;
  readonly entitlements: EntitlementService;
  readonly connections: ConnectionService;
  readonly links: ExternalLinkService;
  readonly inbound: InboundService;
  readonly publicApiUrl: string | null;
}

export function createAddonPlatform(
  prisma: PrismaClient,
  audit: IAuditLogger,
  clock: Clock,
  env: NodeJS.ProcessEnv = process.env,
  registry: AddonRegistry = buildAddonRegistry(env),
  handlers?: InboundHandlers,
): AddonPlatform {
  const production = env.NODE_ENV === "production";
  const entitlements = new EntitlementService(
    prisma,
    {
      publicKeys: licensePublicKeys(env),
      deploymentId: env.LICENSE_DEPLOYMENT_ID || null,
      devAddons: production ? null : env.LICENSE_DEV_ADDONS || null,
    },
    clock,
  );
  const publicApiUrl = env.ADDONS_PUBLIC_API_URL || null;
  const logger = {
    info: (data: Record<string, unknown>, message: string) => workerLogger.info(redact(data) as object, message),
    warn: (data: Record<string, unknown>, message: string) => workerLogger.warn(redact(data) as object, message),
  };
  const vault = new SecretVault();
  const connections = new ConnectionService(prisma, audit, registry, vault, entitlements, clock, { publicApiUrl, logger });
  const links = new ExternalLinkService(prisma, clock);
  const gatewayLinks = new GatewayLinks(prisma, clock, registry, connections);
  const inbound = new InboundService(prisma, registry, vault, entitlements, connections, links, handlers ?? buildInboundHandlers(gatewayLinks), clock);
  return { gatewayLinks, registry, entitlements, connections, links, inbound, publicApiUrl };
}
