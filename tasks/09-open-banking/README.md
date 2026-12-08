# 09 — Bank feeds through open banking (Lean, Tarabut) — research stage

Add-on key: `bank-feeds` · Capability: `BankFeedPort` · Entitlement: `addon.bank-feeds`
Status: **SPIKE ONLY.** Do not build adapters before OB-1 and OB-2 answer the eligibility questions.

## What the customer would get

Bank transactions arriving in the ERP every few hours, without downloading statements, feeding the **bank
reconciliation** module (`50-more-suggestions`, NEXT-2). The reconciliation module itself is built first on **file
import** (CSV/Excel/MT940/CAMT), which works for every bank today. Bank feeds are a later, paid convenience on top.

## What is verified (2026-12-08)

**Tarabut** — Saudi environment URLs: sandbox `https://api.sau.sandbox.tarabutgateway.io`, production
`https://api.sau.tarabutgateway.io`; client-credentials token (example lifetime 900 s; token server URL differs
between two doc pages — verify); consent "intents" → accounts, balances, raw and enriched transactions, refresh,
consents list/revoke; production access requested from the Tarabut portal; changelog states Account Information is
launched in Saudi Arabia. https://docs.tarabut.com/docs/environment-urls.md ·
https://docs.tarabut.com/changelog/release-of-account-information-and-insights-apis-in-ksa.md

**Lean** — OAuth client credentials (`auth.sandbox.leantech.me` / `auth.leantech.me`), customers + Link SDK consent
(permissions accounts/balance/transactions, access window default 24 h, up to 1 year), data refresh webhooks signed with
HMAC-SHA512 (`lean-signature`), retries at 1, 2, 5, 10, 60, 180 minutes, data kept 30 days. The main docs are UAE-centred;
a KSA sandbox host (`sandbox.sa.leantech.me`) appears in one example. https://docs.leantech.me/docs/authentication-1.md ·
https://docs.leantech.me/docs/set-up-webhooks.md

**Not verified (the questions that decide whether this is buildable):**
- Can a software vendor (Osama) use these APIs in Saudi Arabia without its own SAMA licence, as a client of a licensed
  provider? What contract and fees apply?
- Do client credentials belong to the vendor (one set for all customers → needs a central service, because secrets
  cannot be shipped inside customer deployments) or to each customer?
- Which Saudi banks are live, and what are the sandbox test banks/credentials?

## Architectural consequence

If the credentials belong to the vendor, bank feeds **require the Integration Relay** (ADDON-14): the relay holds the
vendor credentials and consent tokens, the customer deployment pulls its own transactions from the relay with a
per-deployment key. That is a bigger operational commitment (uptime, security, PDPL for financial data) than any other
add-on. Hence: research first, decide, then build.
