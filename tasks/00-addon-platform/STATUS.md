# Add-on platform — status (2026-12-08)

| Task | State | Note |
|---|---|---|
| ADDON-1 ADR and scope | done | ADR 0006 written; scope confirmed by Osama 2026-12-08 |
| ADDON-2 contracts and package rules | partial | Four ports with fakes and suites; commerce, bank and shipping ports come with their epics |
| ADDON-3 licence and entitlements | partial | Done and tested; production public key map is empty, issuing service is WEAK-6 |
| ADDON-4 connections and encryption | done | Vault not shared with the ZATCA key code |
| ADDON-5 HTTP runtime | partial | Circuit breaker state is not reported to connection health; no OAuth refresh helper |
| ADDON-6 webhooks inbox | done | Rate limiter is in memory (per API instance) |
| ADDON-7 polling and sync runs | done | |
| ADDON-8 external links | done | API and badges on invoice, payment and party screens; badges not seen with real data |
| ADDON-9 marketplace and wizard | partial | Account mappings are a link to settings, not an inline picker; no environment step (starts in sandbox) |
| ADDON-10 health and go-live | done | |
| ADDON-11 alerts | partial | Email (Arabic only) and UI state; there is no in-app notification system |
| ADDON-12 data-sharing and permissions | done | Capability permissions come with each capability |
| ADDON-13 fake add-on and tests | partial | Integration tests cover the flow; no scripted browser E2E (checked by hand in AR and EN) |
| ADDON-14 relay design | done | integration-relay-design.md, no code |
| ADDON-15 developer guide | partial | packages/integrations/README.md; Moyasar example is the intended shape, the adapter does not exist |

Update 2026-12-15: the first opt-in sandbox adapter and gateway handler now exist. See packages/integrations/moyasar/README.md for activation and limitations. Earlier entries below are historical.

## Resume point (2026-12-08)

**Next step:** no ADDON task is in progress. Next is review and merge of `claude/addon-platform-f5d549` (no PR yet),
then the first vendor epic, `tasks/01-moyasar`, which also adds the first capability handler.

**Half-done:** nothing uncommitted. Open "partial" rows above are known limits. At deployment, public keys still have
to be pasted into `apps/api/src/config/license-public-keys.ts`.

**Checks (real results, this machine):**

| Check | Result |
|---|---|
| typecheck | pass (exit 0) |
| lint | pass (exit 0) |
| boundaries | no violations (1030 modules) |
| i18n parity | OK |
| apps/api jest (`--runInBand --testTimeout=90000`, Git's `OPENSSL_CONF`) | 48/48 suites; 282 passed, 2 skipped |
| apps/api cost-centers + guard | 6 passed |
| core | 423 passed |
| shared / ai / bots | 72 / 30 / 37 passed |
| license-format / contract / runtime | 6 / 9 / 8 passed |
| compliance-zatca-sa | **1 suite fails to parse** (Jest "unexpected token"); 127 passed, 6 skipped. Package not changed on this branch; not checked on main |

The first parallel run of apps/api failed (18 tests: 5 s timeouts under load, and a wrong local `OPENSSL_CONF`); the
serial run above passes. Browser check by hand in AR and EN: marketplace, connect, keys, go-live checklist.
