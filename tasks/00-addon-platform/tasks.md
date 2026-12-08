# Epic ADDON — Add-on platform

Branch prefix: `feat/addon-platform-*`. Read `README.md` in this folder first.
Estimates are story points (1 SP ≈ half a day of focused work including tests). Priority: Highest > High > Medium > Low.

Phase 1 = ADDON-1 … ADDON-10 (must land before any integration). Phase 2 = ADDON-11 … ADDON-15.

---

### ADDON-1 · ADR and scope approval for paid add-ons
**Type:** Task · **Priority:** Highest · **Estimate:** 1 SP · **Depends on:** — · **Labels:** docs, decision

**User story:** As the product owner, I want the add-on architecture written down and approved, so that every
integration is built the same way for years and nobody re-designs it per vendor.

**Scope**
- Write `docs/adr/0006-paid-addons-and-integration-adapters.md` from `tasks/00-addon-platform/README.md`.
- Record the scope change in `docs/01-OPEN-DECISIONS.md` (section C.5 style) and the four DECISION NEEDED items.

**Acceptance criteria**
- Given the ADR is merged, when a developer opens it, then it names the ports, package rules, entitlement model,
  webhook/polling rule and accounting rule.
- The open-decisions file lists each pending decision with options and a recommendation.

---

### ADDON-2 · Contract package: ports, manifest, errors
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP · **Depends on:** ADDON-1 · **Labels:** platform

**User story:** As a developer, I want one package that defines every integration capability as an interface, so that
the ERP depends on capabilities and never on a vendor.

**Scope**
- New workspace `packages/integrations/contract` (`@erp/integrations-contract`), added to root `workspaces`.
- `AddonManifest`, `CredentialFieldSpec` (re-export or move the bots type, do not duplicate), `Environment`,
  `AdapterContext`, `IntegrationError` with a closed code list, `RawWebhookRequest`, `WebhookVerification`.
- First ports: `PaymentGatewayPort`, `MessagingPort`, `BusinessRegistryPort`, `AddressDirectoryPort`
  (others are added by the epic that needs them).
- Amounts use `Money` from `@erp/shared`; dates are ISO strings; no vendor field names.

**Acceptance criteria**
- The package has no runtime dependency except `@erp/shared` and `zod`.
- `npm run typecheck` and `npm run boundaries` pass.
- Each port file has a header comment explaining the invariants a caller can rely on (idempotency, no ledger effect).

**Touches:** `package.json` (workspaces), `packages/integrations/contract/**`, `packages/bots/src/contract/channel-adapter.ts` (shared type).

---

### ADDON-3 · Signed licence with add-on entitlements
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Depends on:** ADDON-1, decision "licensing model" · **Labels:** licensing, security

**User story:** As Osama, I want each customer deployment to unlock only the add-ons that customer paid for, so that
add-ons are a real product I can sell, and a customer cannot enable one by editing the database.

**Scope**
- Licence document format (JSON, canonicalised) + Ed25519 signature, verified with `node:crypto`.
- Public key embedded in the API build (`apps/api/src/config`), key id to allow rotation.
- Extend `ActivationServiceClient.checkin` to receive and store the latest signed licence (`LicenseState`).
- `IEntitlementService` in `packages/core/src/addons/entitlement.service.ts`: `isEnabled`, `list`, expiry states
  `ACTIVE | WARNING | READ_ONLY` reusing `grace-period.ts`.
- `@RequiresAddon(key)` NestJS guard returning a translated 403 `ADDON_NOT_ENTITLED`.
- Dev/test path: test key pair; `LICENSE_DEV_ADDONS` refused when `NODE_ENV=production`.

**Acceptance criteria**
- Given a licence without `moyasar`, when any Moyasar endpoint is called, then the API returns 403 `ADDON_NOT_ENTITLED`
  and no vendor call is made.
- Given a tampered licence (one byte changed), when the API starts, then all add-ons are disabled and an admin
  notification explains why; core accounting keeps working.
- Given an expired add-on, then its history stays readable and new vendor calls are refused (`ADDON_READ_ONLY`).
- Unit tests cover valid, tampered, wrong key id, expired, grace window.

**Touches:** `packages/core/src/licensing/*`, `packages/core/src/addons/*`, `packages/db/prisma/schema.prisma` (`LicenseState` new columns), `apps/api/src/addons/requires-addon.guard.ts`.

---

### ADDON-4 · Connections table and secret vault
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Depends on:** ADDON-2 · **Labels:** platform, security, db

**User story:** As a company admin, I want to store my vendor keys safely, so that the add-on can work and nobody —
including support staff reading logs — can see them.

**Scope**
- Migration (expand-only): `integration_connections` as in README §7, with CHECK on `environment` and `status`,
  unique `(company_id, addon_key, label)`.
- `SecretVault` (AES-256-GCM envelope) reusing the ZATCA envelope code path — extract a shared helper instead of a
  copy. New env `INTEGRATIONS_KEY_ENCRYPTION_KEY` (32 bytes base64), validated at boot only if any add-on is entitled.
- `ConnectionService`: create, update config, rotate secrets, test, disconnect — every change audited (never secrets).
- Key-prefix guard hook on the manifest (`validateSecretsForEnvironment`).

**Acceptance criteria**
- Secrets never appear in an API response, an audit row or a log line (test greps the captured logger output).
- Losing the KEK makes connections fail with `SECRETS_UNREADABLE`, never a crash; documented in `docs/12` backups.
- A sandbox connection given a `sk_live_` key is rejected with `KEY_ENVIRONMENT_MISMATCH`.

**Touches:** `packages/db/prisma/schema.prisma`, new migration, `packages/core/src/addons/connection.service.ts`, `packages/core/src/addons/secret-vault.ts`, `apps/api/src/config/env.validation.ts`, `docs/12-OPS-AND-DEPLOYMENT.md`.

---

### ADDON-5 · Integration runtime: HTTP client, retries, limiter, breaker, redaction
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP · **Depends on:** ADDON-2 · **Labels:** platform

**User story:** As a developer writing an adapter, I want a shared HTTP client that already does timeouts, retries,
rate limits and log redaction, so that every adapter behaves safely and I only write vendor logic.

**Scope**
- `packages/integrations/runtime` on global `fetch`; no new dependency.
- Retry policy (only idempotent or idempotency-keyed calls), full-jitter backoff, `Retry-After` support.
- Token bucket per connection, circuit breaker per connection (state reported back to `ConnectionService`).
- Redacting logger wrapper; HMAC helpers (`hmacSha256Hex`, `timingSafeEqualString`); fixture record/replay helper.

**Acceptance criteria**
- Unit tests prove: a POST without idempotency key is never retried; 429 with `Retry-After: 2` waits ≥ 2 s;
  5 consecutive 503 open the breaker; secrets are masked in every logged request.

---

### ADDON-6 · Webhook inbox and public endpoint
**Type:** Story · **Priority:** Highest · **Estimate:** 8 SP · **Depends on:** ADDON-4, ADDON-5 · **Labels:** platform, security

**User story:** As the system, I want every vendor event stored once and processed safely in the background, so that
retries, duplicates and slow vendors never create a double payment or a lost order.

**Scope**
- Migration: `integration_webhook_events` (insert-only + narrow column update grant), unique
  `(addon_key, connection_id, external_event_id)`; when a vendor has no event id, use SHA-256 of the raw body.
- `POST /v1/hooks/:addonKey/:connectionId/:webhookToken` — raw body capture, 64 KB cap, per-IP rate limit, entitlement
  check, `adapter.verifyWebhook`, insert, enqueue `addon.webhook.received`, 200.
- Meta-style GET verification challenge supported through a manifest hook.
- Processor: `adapter.parseWebhook` → registered domain handler → mark processed / failed with code.
- Retention job: strip payloads after 90 days (PDPL), keep ids and hashes.

**Acceptance criteria**
- The same event delivered 5 times produces exactly one domain effect (integration test on real Postgres).
- An invalid signature returns 401 and is stored with `signature_valid=false`, nothing processed.
- The endpoint answers in < 1 s with the worker stopped (events wait in the queue).

---

### ADDON-7 · Polling reconcile framework and sync runs
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP · **Depends on:** ADDON-6 · **Labels:** platform, on-premise

**User story:** As a customer running the ERP on my own server without a public address, I want the add-on to still
pick up payments and orders, so that I am not forced to expose my server to the internet.

**Scope**
- Repeatable BullMQ job `addon.reconcile` per active connection, interval from manifest/config.
- `integration_sync_runs` table with cursor, counters and error summary.
- Handlers receive the same domain commands as webhooks (shared code path, not a copy).
- Connection setting "Inbound mode: Webhooks + polling / Polling only".

**Acceptance criteria**
- With webhooks disabled, a sandbox payment made on a link is recorded within one polling interval.
- A run that fails halfway resumes from its last cursor without duplicates.

---

### ADDON-8 · External links registry
**Type:** Story · **Priority:** High · **Estimate:** 3 SP · **Depends on:** ADDON-4 · **Labels:** platform, db

**User story:** As an accountant, I want every document created from an outside system to show where it came from, so
that I can trace a Salla order or a Moyasar payment to its invoice and receipt.

**Scope**
- Migration `external_links` (README §10). Service `ExternalLinkService.link/find/requireUnique`.
- Reusable web component `ExternalReferenceChip` (vendor logo-free text badge + external link) for detail pages.

**Acceptance criteria**
- Importing the same external order twice creates one invoice; the second attempt returns the existing link.
- Sales invoice, payment and party detail pages show their external references.

---

### ADDON-9 · Marketplace page, connect wizard, health panel
**Type:** Story · **Priority:** High · **Estimate:** 8 SP · **Depends on:** ADDON-3, ADDON-4, ADDON-6 · **Labels:** web, i18n

**User story:** As a company admin, I want one page that shows every add-on, which ones we own, and lets me connect
one step by step, so that I can set up integrations without calling support.

**Scope**
- Route `/settings/addons`, nav entry under Settings, permission `addon:read`.
- Cards from `GET /v1/addons/catalog` (manifest + entitlement + connection state).
- Wizard driven by `credentialFields` and `configSchema` (rendered generically, like `BotConnectDialog`).
- Health panel: last success/error, last 20 webhook events (no payload), last sync run, "Run sync now".
- AR/EN, RTL, empty/loading/error states (docs/08).

**Acceptance criteria**
- Not-entitled add-ons show "Contact us to activate" and no connect button.
- The wizard never displays a stored secret; replacing it requires typing a new one.
- Screens pass the i18n parity check and a browser check in both directions.

**Touches:** `apps/web/src/features/addons/**`, `apps/web/src/app/AppRoutes.tsx`, `apps/web/src/app/layout/NavConfig.ts`, `apps/web/src/locales/{ar,en}/addons.json`, `apps/api/src/addons/addons.controller.ts`.

---

### ADDON-10 · Go-live checklist and environment switch
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** ADDON-9 · **Labels:** platform, safety

**User story:** As a company admin, I want a checklist that must pass before an add-on goes to production, so that I
never take real customer money with a half-configured integration.

**Scope**
- `GoLiveCheck` evaluation: automatic checks (manifest-defined) + manual confirmations stored with user and time.
- `POST /v1/addons/connections/:id/go-live` — requires `addon:manage`, all checks green, re-test with live keys.
- Switching back to sandbox is allowed and audited; links created in production stay valid.

**Acceptance criteria**
- The Go live button is disabled with the failing checks listed; the API refuses the same call with `GO_LIVE_BLOCKED`.
- The audit log shows who went live, when, and which checks were confirmed manually.

---

### ADDON-11 · Fake adapters and contract test suites
**Type:** Task · **Priority:** High · **Estimate:** 3 SP · **Depends on:** ADDON-2 · **Labels:** testing

**User story:** As a developer, I want a fake adapter and a shared test suite for each port, so that I can test ERP
flows without the internet and prove every real adapter behaves the same way.

**Acceptance criteria**
- `FakePaymentGateway`, `FakeMessaging`, `FakeBusinessRegistry`, `FakeAddressDirectory` with scripted outcomes.
- `runPaymentGatewayContract(factory)` etc. exported from `@erp/integrations-contract/testing`.

---

### ADDON-12 · Dependency rules for integration packages
**Type:** Task · **Priority:** High · **Estimate:** 1 SP · **Depends on:** ADDON-2 · **Labels:** ci

**Acceptance criteria**
- `.dependency-cruiser.cjs` rules from README §3; CI fails if a vendor package imports `@erp/core`/`@erp/db` or if
  `packages/core` imports a vendor package.

---

### ADDON-13 · Notifications and alerts for add-on health
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP · **Depends on:** ADDON-5, ADDON-6 · **Labels:** ops

**User story:** As an admin, I want to be told once when an integration stops working, so that I fix it before customers
notice, without being spammed.

**Acceptance criteria**
- `DEGRADED` transition sends one in-app + email notification (existing notification job), recovery sends one more.
- Webhook signature failures above a threshold per hour raise a security notification.

---

### ADDON-14 · Integration Relay (central service) — design spike
**Type:** Spike · **Priority:** Medium · **Estimate:** 3 SP · **Depends on:** decision "central URL" · **Labels:** architecture

**User story:** As Osama, I want to know what it costs to run one public Salla/Zid app for all customers, so that I can
decide when to list the ERP in their app stores.

**Deliverable:** a design note: relay responsibilities (OAuth callback, webhook fan-out by store id, token custody
or not), security model, hosting, failure behaviour, and a cost/effort estimate. No code.

---

### ADDON-15 · Developer guide "Writing a new add-on"
**Type:** Task · **Priority:** Medium · **Estimate:** 1 SP · **Depends on:** ADDON-2..10 · **Labels:** docs

**Acceptance criteria**
- `packages/integrations/README.md` walks through README §16 with the Moyasar adapter as the worked example.
