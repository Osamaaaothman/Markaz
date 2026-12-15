// Fakes and test doubles implement async ports without awaiting; rejecting must stay asynchronous.
/* eslint-disable @typescript-eslint/require-await */
// The whole add-on journey on a real Postgres: licensed -> connected in sandbox -> webhook and poll ->
// health -> go live -> blocked without the licence. Only the vendor is fake.
import { generateKeyPairSync } from "node:crypto";
import { AddonRegistry, InboundHandlers, PrismaAuditLogger, DEGRADED_AFTER_FAILURES, SIGNATURE_ALERT_THRESHOLD, type AddonError } from "@erp/core";
import { PrismaClient } from "@erp/db";
import { FAKE_ADDON_MANIFEST, FakePaymentGateway, signFakeWebhook } from "@erp/integrations-contract/testing";
import { signLicense, type LicensePayload } from "@erp/license-format";
import { newId, SystemClock } from "@erp/shared";
import { createAlertProcessor, runReconcileTick } from "./addon.jobs.js";
import { createAddonPlatform, type AddonPlatform } from "./addon-platform.js";
import { redactHookUrl } from "./redact-hook-url.js";

const describeIfDatabase = process.env.DATABASE_URL ? describe : describe.skip;

describeIfDatabase("add-on platform", () => {
  const db = new PrismaClient();
  const companyId = newId();
  const otherCompanyId = newId();
  const actor = { id: newId(), companyId };
  const outsider = { id: newId(), companyId: otherCompanyId };
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const secrets = { ["apiKey"]: "fk_test_SANDBOXVALUE1234", webhookSecret: "hook-signing-value-9876" };
  const liveSecrets = { ["apiKey"]: "fk_live_LIVEVALUE5678", webhookSecret: "hook-signing-value-live" };
  const effects: string[] = [];
  const vendor = new FakePaymentGateway();
  let failHandler = false;
  let previousLicense: string | null = null;
  let platform: AddonPlatform;
  let connectionId = "";

  const payload = (addons: LicensePayload["addons"]): LicensePayload => ({
    schema: 1,
    licenseId: newId(),
    deploymentId: "dep-test",
    customer: "QA",
    issuedAt: new Date().toISOString(),
    seats: 3,
    addons,
  });
  const license = (validUntil: string | null = null, key = "addon.payments") =>
    signLicense(payload([{ key, edition: "standard", validUntil, maintenanceUntil: null }]), "dev", privateKey);

  const errorCode = async (work: Promise<unknown>) => work.then(() => "none", (error: AddonError) => error.code);

  const hook = async (body: object, signature?: string) => {
    const row = await db.integrationConnection.findFirstOrThrow({ where: { id: connectionId, companyId } });
    const rawBody = Buffer.from(JSON.stringify(body));
    return platform.inbound.receive("fake-gateway", connectionId, row.webhookToken, {
      headers: { "x-fake-signature": signature ?? signFakeWebhook(secrets.webhookSecret, rawBody) },
      query: {},
      rawBody,
    });
  };

  const events = () => db.integrationWebhookEvent.findMany({ where: { companyId, connectionId }, orderBy: { receivedAt: "asc" } });
  const row = () => db.integrationConnection.findFirstOrThrow({ where: { id: connectionId, companyId } });
  const alerts = async (kind: string) =>
    (await db.outboxMessage.findMany({ where: { companyId, topic: "addon.alert" } })).filter((message) => (message.payload as { kind: string }).kind === kind);

  beforeAll(async () => {
    process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    previousLicense = (await db.licenseState.findUnique({ where: { id: "singleton" } }))?.licenseDocument ?? null;
    await db.company.create({ data: { id: companyId, name: "Addon QA", nameAr: "اختبار الإضافات", defaultCurrency: "SAR" } });
    await db.company.create({ data: { id: otherCompanyId, name: "Other QA", defaultCurrency: "SAR" } });

    const handlers = new InboundHandlers().register("payment-gateway", async ({ connection, links }, command) => {
      if (failHandler) throw new Error("handler broke");
      // What a real handler does: act once per outside object.
      await links.once(
        { companyId: connection.companyId, connectionId: connection.id, externalType: command.externalType, externalId: command.externalId },
        async () => {
          effects.push(command.externalId);
          return { entityType: "payment", entityId: newId() };
        },
      );
    });
    platform = createAddonPlatform(
      db,
      new PrismaAuditLogger(db),
      new SystemClock(),
      {
        NODE_ENV: "test",
        LICENSE_DEPLOYMENT_ID: "dep-test",
        LICENSE_DEV_PUBLIC_KEY: Buffer.from(publicKey.export({ type: "spki", format: "pem" }).toString()).toString("base64"),
        ADDONS_PUBLIC_API_URL: "https://erp.example.test/api",
      },
      new AddonRegistry().register({ manifest: FAKE_ADDON_MANIFEST, adapter: vendor }),
      handlers,
    );
    await db.licenseState.upsert({ where: { id: "singleton" }, create: { id: "singleton" }, update: { licenseDocument: null } });
  });

  afterAll(async () => {
    await db.licenseState.update({ where: { id: "singleton" }, data: { licenseDocument: previousLicense } });
    await db.$disconnect();
  });

  const create = () => platform.connections.create(actor, { addonKey: "fake-gateway", config: {}, secrets, acceptDataSharing: true }, newId());

  it("refuses everything without a licence and makes no vendor call", async () => {
    expect(await errorCode(create())).toBe("ADDON_NOT_ENTITLED");
    expect(vendor.vendor.calls).toEqual([]);
  });

  it("refuses a licence that lists another add-on or was changed", async () => {
    await platform.entitlements.install(license(null, "addon.shipping"));
    expect(await errorCode(create())).toBe("ADDON_NOT_ENTITLED");
    const tampered = license().replace(/"signature":"(.)/, (_m, first: string) => `"signature":"${first === "A" ? "B" : "A"}`);
    expect(await errorCode(platform.entitlements.install(tampered))).toBe("LICENSE_INVALID");
    await db.licenseState.update({ where: { id: "singleton" }, data: { licenseDocument: tampered } });
    expect((await platform.entitlements.summary()).status).toBe("INVALID");
    expect(await platform.entitlements.isEnabled(companyId, "addon.payments")).toBe(false);
  });

  it("connects in sandbox, never exposing or storing a readable secret", async () => {
    await platform.entitlements.install(license());
    expect(await errorCode(platform.connections.create(actor, { addonKey: "fake-gateway", config: {}, secrets: liveSecrets, acceptDataSharing: true }, newId()))).toBe(
      "KEY_ENVIRONMENT_MISMATCH",
    );
    const view = await create();
    connectionId = view.id;
    expect(view).toMatchObject({ environment: "SANDBOX", status: "DRAFT" });
    expect(view.secrets.SANDBOX[0]).toEqual({ key: "apiKey", set: true, hint: "1234" });
    expect(await platform.connections.test(actor, connectionId, "SANDBOX", newId())).toMatchObject({ ok: true });
    expect((await row()).status).toBe("ACTIVE");
    expect(await errorCode(create())).toBe("CONNECTION_EXISTS");

    const stored = await row();
    const everything = JSON.stringify([
      await platform.connections.list(companyId),
      await db.auditLog.findMany({ where: { entityId: connectionId } }),
      await db.outboxMessage.findMany({ where: { companyId } }),
      Buffer.from(stored.sandboxSecretsCiphertext ?? []).toString("latin1"),
    ]);
    expect(everything).not.toContain("SANDBOXVALUE");
    expect(everything).not.toContain(secrets.webhookSecret);
  });

  it("is invisible to another company", async () => {
    expect(await platform.connections.list(otherCompanyId)).toEqual([]);
    expect(await errorCode(platform.connections.test(outsider, connectionId, "SANDBOX", newId()))).toBe("CONNECTION_NOT_FOUND");
    expect(await errorCode(platform.inbound.activity(otherCompanyId, connectionId))).toBe("CONNECTION_NOT_FOUND");
  });

  it("stores a webhook once however often it arrives and has one effect", async () => {
    const body = { id: "evt-1", type: "payment.updated", objectType: "payment", objectId: "pay-1" };
    const results = [];
    for (let i = 0; i < 5; i += 1) results.push(await hook(body));
    expect(results).toEqual(["ACCEPTED", "DUPLICATE", "DUPLICATE", "DUPLICATE", "DUPLICATE"]);
    const queued = await db.outboxMessage.findMany({ where: { companyId, topic: "addon.webhook.received" } });
    expect(queued).toHaveLength(1);
    // Nothing happens in the request itself.
    expect(effects).toEqual([]);

    const eventId = (queued[0]?.payload as { eventId: string }).eventId;
    await platform.inbound.processEvent(companyId, eventId, newId());
    await platform.inbound.processEvent(companyId, eventId, newId());
    expect(effects).toEqual(["pay-1"]);
    expect((await events())[0]).toMatchObject({ status: "PROCESSED", signatureValid: true });
    expect((await row()).webhookVerifiedAt).not.toBeNull();
    // Another company cannot make this event run.
    await expect(platform.inbound.processEvent(otherCompanyId, eventId, newId())).resolves.toBeUndefined();
  });

  it("stores a forged webhook as rejected without poisoning the real one, and alerts once on a flood", async () => {
    const body = { id: "evt-2", type: "payment.updated", objectType: "payment", objectId: "pay-2" };
    expect(await hook(body, "forged")).toBe("REJECTED");
    expect(await hook(body)).toBe("ACCEPTED");
    for (let i = 0; i < SIGNATURE_ALERT_THRESHOLD + 3; i += 1) await hook(body, "forged");
    expect(await alerts("SIGNATURE_FAILURES")).toHaveLength(1);
    expect(await errorCode(platform.inbound.receive("fake-gateway", connectionId, "wrong-token", { headers: {}, query: {}, rawBody: Buffer.from("{}") }))).toBe(
      "CONNECTION_NOT_FOUND",
    );
  });

  it("polls the same facts, resumes after a failure and never repeats an effect", async () => {
    const command = (externalId: string) => ({ type: "payment.updated", externalType: "payment", externalId, occurredAt: null });
    vendor.vendor.scriptPolling([[command("pay-1"), command("pay-3")], [command("pay-4")]]);
    await platform.connections.runSyncNow(actor, connectionId, newId());
    failHandler = true;
    expect(await platform.inbound.reconcile(companyId, connectionId, newId())).toBe("FAILED");
    expect((await row()).pollCursor).toBeNull();
    failHandler = false;
    expect(await platform.inbound.reconcile(companyId, connectionId, newId())).toBe("SUCCEEDED");
    expect((await row()).pollCursor).toBe("2");
    // pay-1 came by webhook already.
    expect(effects).toEqual(["pay-1", "pay-3", "pay-4"]);
    const activity = await platform.inbound.activity(companyId, connectionId);
    expect(activity.runs[0]).toMatchObject({ status: "SUCCEEDED", itemsSeen: 3 });
    expect(activity.events.length).toBeGreaterThan(0);
    expect(JSON.stringify(activity.events)).not.toContain("payload");
  });

  it("runs due connections from the tick, once per interval", async () => {
    await platform.connections.runSyncNow(actor, connectionId, newId());
    await runReconcileTick(platform, newId());
    expect((await row()).nextPollAt?.getTime()).toBeGreaterThan(Date.now());
    expect((await platform.inbound.claimDue()).some((due) => due.connectionId === connectionId)).toBe(false);
  });

  it("turns DEGRADED after repeated failures, alerting once, and recovers", async () => {
    vendor.vendor.failWith("VENDOR_DOWN");
    for (let i = 0; i < DEGRADED_AFTER_FAILURES + 2; i += 1) await platform.inbound.reconcile(companyId, connectionId, newId());
    expect(await row()).toMatchObject({ status: "DEGRADED", lastErrorCode: "VENDOR_DOWN" });
    expect(await alerts("DEGRADED")).toHaveLength(1);
    vendor.vendor.failWith(null);
    await platform.inbound.reconcile(companyId, connectionId, newId());
    expect((await row()).status).toBe("ACTIVE");
    expect(await alerts("RECOVERED")).toHaveLength(1);
  });

  it("emails the people who manage add-ons", async () => {
    const roleId = newId();
    const permission = await db.permission.upsert({ where: { code: "addon:manage" }, create: { id: newId(), code: "addon:manage" }, update: {} });
    await db.role.create({ data: { id: roleId, companyId, ref: "ROL-QA", name: "Addon admin", permissions: { create: { permissionId: permission.id } } } });
    await db.user.create({ data: { ...actor, ref: "USR-QA", email: `${actor.id}@example.test`, passwordHash: "unused", roles: { create: { roleId } } } });
    const sent: { to: string; text: string }[] = [];
    const process_ = createAlertProcessor(db, platform, { send: async (message) => void sent.push(message) });
    await process_({ data: { companyId, correlationId: "t", outboxMessageId: "m", payload: { kind: "DEGRADED", addonKey: "fake-gateway" } } } as never, "");
    expect(sent.map((message) => message.to)).toEqual([`${actor.id}@example.test`]);
    expect(sent[0]?.text).toContain("Demo vendor");
  });

  it("blocks go-live until every check passes, then switches and records who", async () => {
    expect(await errorCode(platform.connections.goLive(actor, connectionId, newId()))).toBe("GO_LIVE_BLOCKED");
    expect(await errorCode(platform.connections.setSecrets(actor, connectionId, "PRODUCTION", secrets, newId()))).toBe("KEY_ENVIRONMENT_MISMATCH");
    await platform.connections.setSecrets(actor, connectionId, "PRODUCTION", liveSecrets, newId());
    await platform.connections.test(actor, connectionId, "PRODUCTION", newId());
    const checks = await platform.connections.confirmManualCheck(actor, connectionId, "vendorAccountActivated", true, newId());
    expect(checks.filter((check) => !check.passed)).toEqual([]);
    expect(await platform.connections.goLive(actor, connectionId, newId())).toMatchObject({ environment: "PRODUCTION", status: "ACTIVE" });
    const audit = await db.auditLog.findFirstOrThrow({ where: { entityId: connectionId, action: "integration_connection.went_live" } });
    expect(JSON.stringify(audit.afterJson)).toContain("vendorAccountActivated");
    expect(await platform.connections.switchToSandbox(actor, connectionId, newId())).toMatchObject({ environment: "SANDBOX" });
  });

  it("warns during grace, then becomes read-only with history still visible", async () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    await platform.entitlements.install(license(daysAgo(5)));
    expect(await platform.entitlements.state("addon.payments")).toBe("WARNING");
    await platform.entitlements.install(license(daysAgo(45)));
    expect(await platform.entitlements.state("addon.payments")).toBe("READ_ONLY");
    const calls = vendor.vendor.calls.length;
    expect(await errorCode(platform.connections.test(actor, connectionId, "SANDBOX", newId()))).toBe("ADDON_READ_ONLY");
    expect(await errorCode(hook({ id: "evt-9", type: "payment.updated", objectType: "payment", objectId: "pay-9" }))).toBe("ADDON_READ_ONLY");
    expect(await platform.inbound.reconcile(companyId, connectionId, newId())).toBe("SKIPPED");
    expect(vendor.vendor.calls.length).toBe(calls);
    expect((await platform.inbound.activity(companyId, connectionId)).runs.length).toBeGreaterThan(0);
  });

  it("fails clearly, without crashing, when the encryption key is lost", async () => {
    await platform.entitlements.install(license());
    process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
    expect((await platform.connections.list(companyId))[0]).toMatchObject({ secretsUnreadable: true });
    expect(await errorCode(platform.connections.test(actor, connectionId, "SANDBOX", newId()))).toBe("SECRETS_UNREADABLE");
    process.env.INTEGRATIONS_KEY_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  });

  it("purges old payloads but keeps the ids", async () => {
    await db.integrationWebhookEvent.create({
      data: {
        id: newId(),
        companyId,
        connectionId,
        addonKey: "fake-gateway",
        environment: "SANDBOX",
        externalEventId: "evt-old",
        signatureValid: true,
        bodySha256: "a".repeat(64),
        payloadCiphertext: new Uint8Array([1, 2, 3]),
        receivedAt: new Date(Date.now() - 91 * 24 * 60 * 60 * 1000),
      },
    });
    // The runtime role may purge a payload but never rewrite or delete an event.
    if (process.env.DATABASE_URL?.includes("erp_app")) {
      await expect(db.integrationWebhookEvent.deleteMany({ where: { companyId } })).rejects.toThrow();
      await expect(db.integrationWebhookEvent.updateMany({ where: { companyId }, data: { bodySha256: "x" } })).rejects.toThrow();
    }
    await platform.inbound.purgeOldPayloads();
    const old = (await events()).find((event) => event.externalEventId === "evt-old");
    expect(old).toMatchObject({ payloadCiphertext: null });
    expect(old?.bodySha256).toHaveLength(64);
  });

  it("keeps the webhook token out of request logs", () => {
    expect(redactHookUrl("/v1/hooks/moyasar/abc/SECRET?x=1")).not.toContain("SECRET");
    expect(redactHookUrl("/v1/hooks/meta/abc/SECRET?verify_token=V")).not.toMatch(/SECRET|=V/);
  });
});
