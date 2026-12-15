# Add-on platform — decisions

No new third-party npm dependency was added (`zod`, already in the repo, is declared by the contract package).
All four decisions were **resolved by Osama on 2026-12-08**.

| Decision | Resolution (2026-12-08) |
|---|---|
| Licence signing key | Option A: the Ed25519 private key is a restricted secret in the Activation Service (issuing is WEAK-6). A second key id is kept ready for rotation. The private key is never committed. |
| Packaging | Both: one entitlement per capability (`addon.payments`, `addon.messaging`, `addon.ecommerce`, ...), and bundles that are a licence carrying several keys. No code or licence format change. Prices are not set here. |
| Central URL / relay | Option A: a private app per customer first. Build the relay before any public app-store listing. |
| Scope and licensing model | Confirmed: integrations are paid add-ons with an offline signed licence. |

## Still to do at deployment (not a decision)

Generate the key pair in the Activation Service and paste only the **public** keys (active and rotation ids) into
`apps/api/src/config/license-public-keys.ts`. Until then no production licence is accepted.
