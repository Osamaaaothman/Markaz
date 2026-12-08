# 00 — Add-on platform (architecture)

Status: **PROPOSED — needs Osama's approval and an ADR (`docs/adr/0006-paid-addons-and-integration-adapters.md`).**
Scope note: external integrations are Tier 3 in `docs/00-PRODUCT-BRIEF.md` §6. Building this platform is a scope
change Osama must confirm in writing (CLAUDE.md §7), like payroll, fixed assets, bots and the AI assistant before it.

This document is the foundation every integration folder (`01-` … `10-`) builds on. No integration may start before
the tasks in this folder marked **Phase 1** are merged.

---

## 1. Goals

1. **Sell integrations as paid add-ons.** Each add-on is switched on per customer deployment by a signed licence
   entitlement. It cannot be switched on by editing the database.
2. **Ship them as clean, swappable adapters.** The ERP talks to a *capability* ("take an online payment"), never to a
   vendor ("call Moyasar"). Adding a second vendor never changes the ERP core, the screens or the accounting.
3. **Sandbox first, production with one switch.** Every add-on works against the vendor's sandbox out of the box.
   Going live means pasting live keys and pressing "Go live", after a checklist passes.
4. **Never break the invariants** (CLAUDE.md §1). Adapters never post journal entries, never number documents and
   never write audit rows. They return facts; ERP application services decide what those facts mean.
5. **Work on-premise.** Many customers run without a public HTTPS address. Webhooks are an optimisation, never a
   requirement: every add-on also has a polling path that gives the same final state.

## 2. Patterns used, and why

| Pattern | Where | Why |
|---|---|---|
| **Ports and adapters (hexagonal)** | Every capability is a TypeScript interface (port). Each vendor is one class implementing it (adapter). | The ERP depends on the port only. Swapping Moyasar for Tap is a configuration change. |
| **Adapter** (GoF) | `MoyasarPaymentGateway implements PaymentGatewayPort` | Converts vendor shapes (halalas, vendor statuses, vendor errors) into ERP shapes (`Money`, `PaymentStatus`, `IntegrationError`). |
| **Anti-corruption layer** | One `*.mapper.ts` per adapter | Vendor field names never leave the adapter package. |
| **Registry / plug-in** | `AddonRegistry` holds one manifest per add-on | The API, the worker and the web app discover add-ons from manifests, not from `if (vendor === …)` branches. |
| **Strategy** | Capability resolver picks the active adapter for a company | Two payment gateways can be installed; the company chooses the default. |
| **Transactional outbox** (already in `packages/core/src/outbox`) | ERP → vendor calls that follow a business change | A message is sent only if the business change committed (e.g. "send the invoice on WhatsApp after it posts"). |
| **Inbox (idempotent receiver)** | Vendor → ERP webhooks | Every event is stored once (unique vendor event id), then processed by a job. Duplicates and retries are harmless. |
| **Circuit breaker + retry with jitter** | Shared HTTP client | A vendor outage never blocks invoice posting or fills the job queue. |
| **Contract tests** | One shared test suite per port, run against every adapter and a fake | Proves two adapters really are interchangeable. |

The repository already proves this shape twice: `packages/compliance/contract` + `packages/compliance/zatca-sa`
(`ICompliancePack`), and `packages/bots/src/contract/channel-adapter.ts` with Telegram and Discord adapters. The
add-on platform generalises the bots design (credential field specs, encrypted secrets, webhook + polling transport)
instead of inventing a third style.

## 3. Package layout

```
packages/
  integrations/
    contract/            @erp/integrations-contract   ports, manifest types, errors, value objects. No I/O.
      src/ports/payment-gateway.port.ts
      src/ports/messaging.port.ts
      src/ports/business-registry.port.ts
      src/ports/address-directory.port.ts
      src/ports/commerce-channel.port.ts
      src/ports/bank-feed.port.ts
      src/ports/shipping-carrier.port.ts
      src/manifest.ts      AddonManifest, CredentialFieldSpec, Environment
      src/errors.ts        IntegrationError + codes (AUTH_FAILED, RATE_LIMITED, VENDOR_DOWN, INVALID_REQUEST…)
      src/testing/         contract test suites (exported, run by each adapter package)
    runtime/             @erp/integrations-runtime   HTTP client, signature helpers, clock, redaction. No Prisma.
    moyasar/             @erp/addon-moyasar          adapter + mapper + manifest + recorded fixtures
    tap/                 @erp/addon-tap
    wathq/               @erp/addon-wathq
    spl-address/         @erp/addon-spl-address
    whatsapp-meta/       @erp/addon-whatsapp-meta
    taqnyat/             @erp/addon-taqnyat
    salla/               @erp/addon-salla
    zid/                 @erp/addon-zid
    oto/                 @erp/addon-oto
packages/core/src/addons/  entitlements, connections, secret vault, webhook inbox, external links, sync runs
packages/core/src/<capability>/  application services that USE a port (e.g. online-payments, channel-sales)
apps/api/src/addons/       generic controllers: catalog, connections, public webhook endpoint, health
apps/api/src/addons/<addon>/  only what is truly vendor-specific on the HTTP side (e.g. OAuth callback)
apps/web/src/features/addons/  Marketplace page, connect wizard, connection health, go-live checklist
```

Dependency rules (added to `.dependency-cruiser.cjs`, enforced in CI):

- `packages/integrations/<vendor>` may import only `@erp/integrations-contract`, `@erp/integrations-runtime` and
  `@erp/shared`. **Never** `@erp/core`, `@erp/db`, Prisma, NestJS, or another vendor package.
- `packages/core/**` may import `@erp/integrations-contract` (ports) but never a vendor package.
- Only `apps/api/src/addons/addons.module.ts` imports vendor packages, to register them in the `AddonRegistry`.
- `apps/web` never imports any integration package (it talks to the API only).

## 4. Capability ports (first versions)

Each port is small, written in ERP language, and uses `Money` from `@erp/shared` (never numbers for amounts).

```ts
// payment-gateway.port.ts (abridged)
export interface PaymentGatewayPort {
  readonly capabilities: { hostedPaymentLink: boolean; refunds: boolean; partialRefunds: boolean;
                           authorizeCapture: boolean; settlementReport: boolean; webhookSignature: "hmac" | "shared-token" | "none" };
  testConnection(ctx: AdapterContext): Promise<ConnectionTestResult>;
  createPaymentLink(ctx: AdapterContext, req: CreatePaymentLinkRequest): Promise<PaymentLink>;   // idempotencyKey required
  getPayment(ctx: AdapterContext, externalId: string): Promise<GatewayPayment>;
  findPaymentsForLink(ctx: AdapterContext, linkExternalId: string): Promise<GatewayPayment[]>;   // polling path
  refund(ctx: AdapterContext, req: RefundRequest): Promise<GatewayRefund>;                       // idempotencyKey required
  listSettlements?(ctx: AdapterContext, range: DateRange): Promise<GatewaySettlement[]>;        // fees + VAT per payout
  verifyWebhook(ctx: AdapterContext, raw: RawWebhookRequest): WebhookVerification;              // pure, no I/O
  parseWebhook(raw: RawWebhookRequest): ParsedWebhookEvent;                                      // pure, no I/O
}
```

`AdapterContext` carries: decrypted secrets (in memory only), environment (`SANDBOX | PRODUCTION`), the non-secret
config, a logger that redacts, a clock, the correlation id and an abort signal with a timeout.

Other ports follow the same shape:

| Port | Main operations | First adapters |
|---|---|---|
| `PaymentGatewayPort` | payment link, get payment, refund, settlements, webhook verify/parse | Moyasar, Tap |
| `MessagingPort` | send template, send text, send document, delivery status, inbound message, opt-out | WhatsApp (Meta Cloud API), Taqnyat SMS, Taqnyat WhatsApp |
| `BusinessRegistryPort` | lookup company by CR / unified number, status check | Wathq Commercial Registration |
| `AddressDirectoryPort` | national address by CR, search/verify address | Wathq National Address, SPL National Address API |
| `CommerceChannelPort` | install/OAuth, list orders since, get order, update order status, upsert product, set stock per location, webhooks | Salla, Zid |
| `BankFeedPort` | link account (consent URL), list accounts, list transactions since, refresh | Lean, Tarabut (spike first) |
| `ShippingCarrierPort` | rates, create shipment, label PDF, tracking, cancel | OTO |

## 5. Add-on manifest

```ts
export interface AddonManifest {
  readonly key: "moyasar" | "tap" | "wathq" | …;          // stable forever, used in licences and URLs
  readonly version: string;                               // adapter semver
  readonly capability: CapabilityKey;                     // which port it implements
  readonly entitlementKey: string;                        // what the licence must contain, e.g. "addon.payments"
  readonly vendor: { name: string; docsUrl: string; sandboxDocsUrl: string; statusPageUrl?: string };
  readonly environments: ReadonlyArray<"SANDBOX" | "PRODUCTION">;
  readonly credentialFields: ReadonlyArray<CredentialFieldSpec>;     // same type as bots (label keys only)
  readonly configSchema: ZodSchema;                                  // non-secret settings
  readonly webhook: { supported: boolean; signature: "hmac" | "shared-token" | "basic" | "none"; pathSuffix?: string };
  readonly polling: { supported: true; defaultIntervalSeconds: number };   // mandatory
  readonly requiredMappings: ReadonlyArray<AccountMappingKey>;        // e.g. PAYMENT_GATEWAY_CLEARING
  readonly permissions: ReadonlyArray<PermissionCode>;                 // seeded on install
  readonly goLiveChecklist: ReadonlyArray<GoLiveCheck>;                // automatic + manual checks
  readonly i18nNamespace: string;                                      // "addon-moyasar"
}
```

The manifest is the single source the catalog page, the connect wizard, the permission seed and the go-live checklist
read. Adding a field label means adding a translation key, never English text in the manifest (docs/08).

## 6. Entitlements (the "paid" part)

Customer deployments are isolated (ADR 0002), so entitlements travel inside the licence:

1. The Activation Service (Osama's infrastructure, M8) issues a **licence document**: deployment id, customer, seats,
   and `addons: [{ key, edition, validUntil | null, maintenanceUntil }]`, signed with **Ed25519** (`node:crypto`, no
   new dependency).
2. Each deployment embeds the Activation Service **public key**. It verifies the signature locally on every start and
   on every check-in. No network is needed to verify, so an on-premise customer keeps working offline.
3. `IEntitlementService.isEnabled(companyId, addonKey)` is the only gate. It is called by:
   - a NestJS guard `@RequiresAddon("moyasar")` on every add-on endpoint (server-side, never UI-only, M8 gate);
   - the job processors before calling a vendor;
   - the catalog endpoint, so the web app can show "Purchased / Not purchased".
4. Expiry follows the existing grace-period logic (`packages/core/src/licensing/grace-period.ts`): soft warning first;
   on expiry the add-on becomes **read-only** (history, reports and stored payment links stay visible; no new vendor
   calls). Accounting data is never hidden or locked (A5 recommendation).
5. Development: a `LICENSE_DEV_ADDONS=*` flag accepted **only** when `NODE_ENV !== "production"` and the licence is a
   development licence. Tests use a test key pair.

Pricing and bundles are **decision B2** — not decided here.

## 7. Connections and secrets

Table `integration_connections` (one per company per add-on; a second row only if the manifest allows several, e.g.
two Salla stores):

| Column | Notes |
|---|---|
| `id`, `company_id`, `addon_key`, `label` | |
| `environment` | `SANDBOX` or `PRODUCTION`. The adapter derives base URLs from it. Never a free-text URL from the user. |
| `status` | `DRAFT → TESTED → ACTIVE → DEGRADED → SUSPENDED → DISCONNECTED` |
| `config` jsonb | Non-secret settings, validated by the manifest's zod schema. |
| `secrets_ciphertext` bytea | AES-256-GCM envelope, same scheme as `EgsCredential` (section S of open decisions), with its own key `INTEGRATIONS_KEY_ENCRYPTION_KEY`. Never logged, never returned by the API (CLAUDE.md invariant 7, same bar as ZATCA keys). |
| `webhook_token` | Random per connection; part of the public webhook URL so a URL leak can be rotated. |
| `last_success_at`, `last_error_at`, `last_error_code`, `consecutive_failures` | Health. |
| `went_live_at`, `went_live_by` | Set only by the go-live action. |
| `version` | Optimistic locking. |

Key-prefix guard: adapters whose vendor encodes the environment in the key (`sk_test_` / `sk_live_` for Moyasar and
Tap) refuse a connection whose key does not match its environment. This makes "live keys in sandbox mode" and the
opposite impossible.

## 8. Inbound: webhook inbox + polling

```
Vendor ──POST /v1/hooks/:addonKey/:connectionId/:webhookToken──▶ API (no session auth, rate limited, 64 KB cap)
   1. load connection, check entitlement, read RAW body
   2. adapter.verifyWebhook(raw)  ── fails ──▶ 401, row stored with signature_valid=false (for diagnosis)
   3. INSERT integration_webhook_events (unique: addon_key + connection_id + external_event_id)
      duplicate → 200 immediately
   4. enqueue job "addon.webhook.received" → 200 within 1 s
Worker: parse → map to a domain command → application service (own transaction, idempotent) → mark processed
```

- `integration_webhook_events` is insert-only for the application role except `processed_at`, `status`, `error_code`
  (a narrow `UPDATE` grant on those columns, same approach as other insert-only tables).
- Payloads are kept 90 days then pruned of personal data (PDPL), keeping ids and hashes.
- **Polling reconcile job** per connection (`addon.reconcile`, interval from the manifest): asks the vendor for the
  state of every open item (unpaid links, open orders since the last cursor) and feeds the same domain commands. A
  deployment with no public URL simply has webhooks off and polling on. The Marketplace shows which mode is active.
- Never trust a webhook body for money: the processor always re-reads the object from the vendor API (Moyasar and
  Tap both recommend it) before acting.

## 9. Outbound: commands to vendors

- A business action that must cause a vendor call writes an **outbox message** in the same transaction
  (`writeOutboxMessage`), topic e.g. `addon.messaging.send-invoice`. The relay puts it on BullMQ; the processor calls
  the adapter. Rollback of the invoice → no message.
- Interactive calls the user waits for (test connection, Wathq lookup, rate quote) call the adapter directly with a
  short timeout (5 s) and never inside a database transaction.
- Every mutating vendor call carries an idempotency key derived from the ERP record (`moyasar given_id = uuidv5(link
  id)`, Tap `reference.idempotent`), so a retried job never charges, refunds or sends twice.

## 10. Linking ERP records to vendor records

Table `external_links` (`company_id, addon_key, connection_id, entity_type, entity_id, external_type, external_id,
external_url, status, last_synced_at`), unique on `(connection_id, external_type, external_id)` and on
`(connection_id, entity_type, entity_id, external_type)`. It answers "which Salla order made this invoice" and makes
every import idempotent. Sync history goes in `integration_sync_runs` (started, finished, items seen/created/failed,
cursor), so support can see what happened without reading logs.

## 11. Accounting rules for add-ons

- Adapters never touch the ledger. Application services call existing Core services (`PaymentService.create`,
  `SalesInvoiceService`, `StockIssueService`) which already call `IAccountingEngine`. No new posting path is created
  without an accountant-reviewed treatment.
- New account-mapping keys are added only when a real treatment needs them, each marked `// REVIEW:` and listed in
  `docs/01-OPEN-DECISIONS.md`:
  `PAYMENT_GATEWAY_CLEARING` (asset, money collected by the gateway not yet in the bank),
  `PAYMENT_GATEWAY_FEES` (expense), `SALES_CHANNEL_CLEARING` (asset, marketplace collections),
  `SHIPPING_EXPENSE` (expense).
- An add-on whose required mappings are missing shows a blocking item in its go-live checklist, never a 500 at the
  end of a user action (the lesson from the fixed-assets failure, see `20-fixed-assets`).

## 12. HTTP runtime (`@erp/integrations-runtime`)

- Node 22 global `fetch` (undici) — **no new HTTP dependency**.
- Per-call timeout (default 10 s), retry only on idempotent requests or requests with an idempotency key, exponential
  backoff with full jitter, honour `Retry-After` (Salla, Zid, Meta all send it).
- Token-bucket limiter per connection sized from the manifest (Salla 120–720/min by plan, Zid 60/min per store).
- Circuit breaker per connection: after N consecutive vendor failures the connection becomes `DEGRADED`, jobs back off,
  an admin notification is sent once.
- Redaction: `Authorization`, `apiKey`, `X-Manager-Token`, card data, tokens, phone numbers are masked in Pino logs.
- Recording mode for tests: request/response pairs saved as JSON fixtures (secrets stripped) and replayed by unit tests.
- OAuth token refresh helper with a **per-connection advisory lock** — Salla and Zid rotate refresh tokens and revoke
  everything if one is used twice.

## 13. Web app

- **Settings → Add-ons (Marketplace)**: one card per manifest: name, capability, state (Not purchased / Purchased, not
  connected / Sandbox / Live / Degraded), vendor docs link. Not purchased → "Contact us to activate" (no in-app
  payment in v1).
- **Connect wizard**: environment → credential fields (from the manifest) → "Test connection" → required account
  mappings (inline picker) → webhook URL with copy button (or "polling only") → summary.
- **Go-live checklist**: automatic checks (keys match PRODUCTION, test call succeeded in production, mappings set,
  webhook verified or polling on, a sandbox end-to-end run happened) + manual ticks (vendor account activated). The
  "Go live" button is enabled only when all pass; the action is audited.
- **Health panel**: last success/error, recent webhook events, last sync run, "Run sync now".
- Every string through i18next in both locales, RTL verified (docs/08).

## 14. Security

- Secrets: encrypted at rest, decrypted per call, never in API responses (the API returns `hasSecret: true` and the
  last 4 characters only), never in audit `before/after` (audit records "secret rotated").
- Public webhook endpoint: per-connection token in the path + vendor signature; constant-time comparison; body size
  limit; rate limit per IP; rejects when the add-on is not entitled.
- SSRF: base URLs come from the adapter code, never from user input. Media URLs sent to vendors are the ERP's own
  signed, expiring document URLs.
- Permissions per add-on: `addon:read`, `addon:manage` (connect, rotate, go live), plus capability permissions such as
  `payment_link:create`, `channel_order:import`, `message:send`.
- Data sharing acknowledgement before connecting (same as bots D-BOT-7 and the AI assistant).

## 15. Testing strategy

| Layer | What | Where |
|---|---|---|
| Unit | mappers, signature verification with vendor-documented examples, amount conversion | each adapter package |
| Contract | the shared port suite against the adapter (recorded fixtures) and against `Fake*Adapter` | `@erp/integrations-contract/testing` |
| Integration | real Postgres: webhook inbox idempotency, outbox → job → adapter fake → ledger effect | `apps/api` |
| Sandbox smoke | real vendor sandbox, gated by `RUN_SANDBOX_TESTS=1` and secrets in CI only | each adapter, nightly |
| E2E browser | connect wizard + one happy path per add-on, AR and EN | `scripts/check-addons.mjs` |

## 16. Adding a new add-on (checklist)

1. Pick or extend a port (a new port needs two known vendors, CLAUDE.md §7).
2. Create `packages/integrations/<vendor>` with adapter, mapper, manifest, fixtures, contract test run.
3. Translation namespace `addon-<vendor>` in `apps/web/src/locales/{ar,en}`.
4. Register in `apps/api/src/addons/addons.module.ts`.
5. Add the entitlement key to the Activation Service catalogue.
6. Write the folder in `tasks/` (overview, API reference, tasks) and the module README.

## 17. Decisions needed

```
DECISION NEEDED — Integrations scope
What:     Approve building integrations as paid add-ons now, ahead of the Tier 3 slot.
Options:  A) Approve platform + Moyasar + Wathq first   B) Defer all integrations until M10
          Recommendation: A — small, high-value, both have usable sandboxes/trials.
Blocking: yes (for everything in tasks/00–10)

DECISION NEEDED — Add-on licensing model
What:     Signed licence document with add-on entitlements, verified offline (Ed25519).
Options:  A) Signed licence document (recommended)  B) Plain flag in the check-in response
          Recommendation: A — works offline, cannot be faked by editing the database.
Blocking: yes for ADDON-3

DECISION NEEDED — Packaging and prices (B2)
What:     Which add-ons are sold alone, which are bundled, yearly or one-time.
Blocking: no for building, yes for selling.

DECISION NEEDED — Marketplace apps that need one central URL (Salla, Zid public apps, open banking)
What:     A partner app has ONE webhook/OAuth URL; our customers each run their own deployment.
Options:  A) One private app per customer deployment (no central service, manual setup per customer)
          B) A small "Integration Relay" on Osama's infrastructure that forwards events to each deployment
          Recommendation: A for the first customers, B before a public listing.
Blocking: yes for 07-salla / 08-zid / 09-open-banking
```
