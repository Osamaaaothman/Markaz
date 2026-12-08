# Writing a new add-on

Read `docs/adr/0006-paid-addons-and-integration-adapters.md` first. Worked example: Moyasar (`tasks/01-moyasar/`).
**The Moyasar adapter is not built yet**; the code below is the shape it must take. A running reference is the fake
add-on in `contract/src/testing/`. Never write vendor behaviour from memory: use the current official documentation.

| Package | Holds |
|---|---|
| `contract` (`@erp/integrations-contract`) | ports, manifest, errors; `/testing` has fakes and contract suites |
| `runtime` (`@erp/integrations-runtime`) | `HttpClient` (retry, rate limit, circuit breaker, redaction), HMAC, record/replay |

## 1. Pick or extend a port

Moyasar is a `PaymentGatewayPort`. A new port needs two known vendors (CLAUDE.md §7).

## 2. Create `packages/integrations/moyasar`

The root `workspaces` entry already covers the folder. Add `package.json`, `tsconfig.json` (copy from `runtime`) and:

- `src/manifest.ts`: `key: "moyasar"` (stable forever), `entitlementKey: "addon.payments"`, `credentialFields`
  (`kind: "secret"` for keys), `configFields` + `configSchema`, `inbound` (signature kind, polling interval),
  `requiredMappings`, `manualGoLiveChecks`, and
  `mismatchedSecrets: keyPrefixGuard({ secretKey: { SANDBOX: "sk_test_", PRODUCTION: "sk_live_" } })`.
- `src/adapter.ts`: implements the port. `testConnection` is a harmless authenticated read. All HTTP goes through
  `HttpClient` (global `fetch`; no HTTP library). A POST is retried only when you pass an idempotency key.
- `src/mapper.ts`: vendor shapes in, port types out. Money is `Money` from `@erp/shared`, never a float. Vendor
  errors become `IntegrationError` codes; the message must hold no secret and no response body.
- `src/fixtures/`: recordings made with `recordingFetch` against the sandbox, replayed with `replayingFetch`.
  Check that no key or personal data is in a fixture before committing it.
- `src/adapter.spec.ts`: `runPaymentGatewayContract(() => ({ adapter, context, payLink }))`.

Rules the platform relies on:

- Adapters never post journal entries, number documents, check permissions or write audit rows.
- `inbound.webhook.verify` and `parse` do no I/O. Verify over the exact raw bytes, compare in constant time.
- `poll` is mandatory and yields the same `InboundCommand` values as webhooks; most installations may have no
  public URL.

## 3. Translations

Add `catalog.moyasar.{name,description}`, every `fields.*` and every `goLive.manual.*` key the manifest names to
**both** `apps/web/src/locales/{en,ar}/addons.json` (one namespace for all add-ons). Run `npm run i18n:parity`.

## 4. Register

In `apps/api/src/addons/addon-registrations.ts`, the only file allowed to import an adapter package
(`npm run boundaries` enforces it): `registry.register({ manifest, adapter })`.

A command does nothing until its capability has a handler: `handlers.register("PAYMENT_GATEWAY", handler)` in
`buildInboundHandlers`. The handler lives in a Core application service, re-reads the object from the vendor by id,
uses `ExternalLinkService.once` so a repeat creates nothing, and posts only through existing Core services. It
needs Prisma and services, so the first handler also has to give `buildInboundHandlers` those arguments.
Without a handler, events end as `IGNORED / NO_HANDLER`.

## 5. Licence

Add the entitlement key to the Activation Service catalogue. Locally: `LICENSE_DEV_ADDONS=addon.payments`
(refused in production).

## 6. Paperwork

Folder in `tasks/`, a README in the package (setup steps, known gaps), and new account-mapping keys listed in
`docs/01-OPEN-DECISIONS.md` for the accountant.

## Not provided yet

An OAuth refresh lock and a way for an adapter to save rotated tokens. The first OAuth vendor must add them.
