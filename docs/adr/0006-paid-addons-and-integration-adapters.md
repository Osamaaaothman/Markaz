# ADR 0006 — Paid add-ons built on integration adapters

- Status: accepted (Osama asked for the platform to be built, 2026-12-08)
- Source design: `tasks/00-addon-platform/README.md`
- Scope note: external integrations were Tier 3 (`docs/00-PRODUCT-BRIEF.md` §6). This is a recorded scope change.

## Decision

Third-party integrations are sold as add-ons. The ERP depends on capabilities (ports), never on vendors.

### Packages

| Package | Contents | May import |
|---|---|---|
| `@erp/license-format` | signed licence format: parse, sign, verify | `node:crypto` only |
| `@erp/integrations-contract` | ports, manifest, typed errors, fake adapters and contract suites (`/testing`) | `@erp/shared`, `zod` |
| `@erp/integrations-runtime` | HTTP client on global `fetch`, retry, limiter, breaker, redaction, HMAC | contract, `@erp/shared` |
| `packages/integrations/<vendor>` | one adapter, mapper, manifest, fixtures | contract, runtime, `@erp/shared` |
| `packages/core/src/addons` | entitlements, connections, secret vault, webhook inbox, reconcile, links | contract (never a vendor) |
| `apps/api/src/addons` | HTTP, jobs; `addon-registrations.ts` is the only file that imports vendors | |

`.dependency-cruiser.cjs` enforces these.

### Ports

First versions: payment gateway, messaging, business registry, address directory. Commerce channel, bank feed and
shipping carrier ports are added by the epic that builds the first adapter. An add-on may implement several
capabilities with one credential (Wathq: registry and address).

### Licence format v1

```json
{ "format": "erp-license.v1", "keyId": "2027-a", "payload": "<base64url JSON>", "signature": "<base64url Ed25519>" }
```

The signature covers the ASCII bytes `erp-license.v1.<keyId>.<payload>`, where `<payload>` is the base64url text
itself. Nothing is re-serialised before verification, so no JSON canonicalisation is needed.

Payload:

```json
{
  "schema": 1,
  "licenseId": "uuid",
  "deploymentId": "string, equals LICENSE_DEPLOYMENT_ID of the deployment",
  "customer": "string",
  "issuedAt": "ISO-8601",
  "seats": 5,
  "addons": [{ "key": "addon.payments", "edition": "standard", "validUntil": null, "maintenanceUntil": null }]
}
```

- `addons[].key` is the **entitlement key** of a manifest, not the vendor key.
- The activation service returns the document string as `licenseDocument` in the `/v1/checkin` response. An admin
  can also upload it by hand, so an offline deployment works.
- Public keys are compiled into the API (`apps/api/src/config/license-public-keys.ts`), selected by `keyId`.
  The private key never enters this repository.

### Entitlement states

`ACTIVE` → `WARNING` (30 days before `validUntil`, and during the 30-day grace after it) → `READ_ONLY`.
`NOT_ENTITLED` when the licence is missing, invalid or does not list the key. A revoked deployment (`LOCKED`) is
`READ_ONLY`. Core accounting is never affected.

### Connections and secrets

`integration_connections` keeps sandbox and production secrets separately, each sealed with AES-256-GCM under
`INTEGRATIONS_KEY_ENCRYPTION_KEY`, with the connection id and environment as authenticated data, so a ciphertext
cannot be moved to another row. The API returns only which secrets are set and their last four characters.

### Inbound: webhook inbox and polling

- `POST /v1/hooks/:addonKey/:connectionId/:webhookToken`. The row and an outbox message
  (`addon.webhook.received`) are written in one transaction, so no event depends on Redis being up.
- Events are unique per connection and vendor event id (or body hash). Stored bodies are encrypted.
- A rejected signature is stored under a separate id, so a forged request cannot make a real event look duplicate.
- Every add-on with webhooks **must** also poll. Webhooks and polling produce the same inbound commands and run
  the same handlers. Handlers must be idempotent and must re-read money facts from the vendor.

### Accounting rule

Adapters never post, number or audit. Application services call the existing Core services. New account mappings
need an accountant-reviewed treatment first.

## Differences from the design draft

- Signed bytes are the base64url payload instead of canonical JSON.
- One polling tick job selects due connections, instead of one repeatable job per connection.
- `verifyWebhook`, `parseWebhook` and `poll` sit on a shared inbound interface, not on each port.

## Decisions confirmed by Osama (2026-12-08)

- Integrations are sold as paid add-ons with an offline signed licence.
- The signing private key is a restricted secret in the Activation Service; a second key id is kept for rotation.
- One entitlement per capability. A bundle is a sales construct: a licence carrying several entitlement keys. The
  licence format and the entitlement model are unchanged.
- A private marketplace app per customer first; the relay is built before any public app-store listing.
