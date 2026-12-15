// Fakes and test doubles implement async ports without awaiting; rejecting must stay asynchronous.
/* eslint-disable @typescript-eslint/require-await */
// Scripted behaviour shared by the fake adapters. The fake "vendor" signs webhooks with HMAC-SHA256
// over the raw body (header x-fake-signature) using the connection's webhookSecret.
import { createHmac, timingSafeEqual } from "node:crypto";
import type { ConnectionTestResult, InboundCapability, InboundCommand, PollPage } from "../adapter.js";
import { IntegrationError, type IntegrationErrorCode } from "../errors.js";

export const FAKE_VALID_API_KEY_PREFIX = { SANDBOX: "fk_test_", PRODUCTION: "fk_live_" } as const;

export class FakeVendor {
  private failure: IntegrationErrorCode | null = null;
  private pages: PollPage[] = [];
  readonly calls: string[] = [];

  failWith(code: IntegrationErrorCode | null): void {
    this.failure = code;
  }

  // Each poll returns the page after the given cursor ("1", "2", ...).
  scriptPolling(pages: readonly (readonly InboundCommand[])[]): void {
    this.pages = pages.map((commands, index) => ({ commands, nextCursor: String(index + 1), hasMore: index < pages.length - 1 }));
  }

  record(call: string): void {
    this.calls.push(call);
    if (this.failure !== null) throw new IntegrationError(this.failure, `fake ${call} failed`);
  }

  async testConnection(secrets: Readonly<Record<string, string>>): Promise<ConnectionTestResult> {
    this.calls.push("testConnection");
    if (this.failure !== null) return { ok: false, code: this.failure };
    return secrets.apiKey?.startsWith("fk_") ? { ok: true, accountLabel: "Fake account" } : { ok: false, code: "AUTH_FAILED" };
  }

  pollPage(cursor: string | null): PollPage {
    this.record("poll");
    return this.pages[Number(cursor ?? "0")] ?? { commands: [], nextCursor: cursor, hasMore: false };
  }
}

export function signFakeWebhook(secret: string, body: string | Buffer): string {
  return createHmac("sha256", secret).update(body).digest("hex");
}

export function fakeInbound(vendor: FakeVendor): InboundCapability {
  return {
    webhook: {
      verify(ctx, request) {
        const secret = ctx.secrets.webhookSecret;
        const given = request.headers["x-fake-signature"];
        if (!secret || !given) return { ok: false, reason: "BAD_SIGNATURE" };
        const expected = Buffer.from(signFakeWebhook(secret, request.rawBody));
        const actual = Buffer.from(given);
        return expected.length === actual.length && timingSafeEqual(expected, actual) ? { ok: true } : { ok: false, reason: "BAD_SIGNATURE" };
      },
      parse(request) {
        const body = JSON.parse(request.rawBody.toString("utf8")) as { id?: string; type?: string; objectType?: string; objectId?: string };
        if (typeof body.type !== "string" || typeof body.objectType !== "string" || typeof body.objectId !== "string") {
          throw new IntegrationError("INVALID_REQUEST", "fake webhook body is incomplete");
        }
        return {
          externalEventId: body.id ?? null,
          eventType: body.type,
          commands: [{ type: body.type, externalType: body.objectType, externalId: body.objectId, occurredAt: null }],
        };
      },
      challenge(ctx, query) {
        return query["verify_token"] === ctx.secrets.webhookSecret ? (query.challenge ?? null) : null;
      },
    },
    poll: async (_ctx, cursor) => vendor.pollPage(cursor),
  };
}
