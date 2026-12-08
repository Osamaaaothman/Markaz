# Add-on platform — status (2026-12-08)

| Task | State | Note |
|---|---|---|
| ADDON-1 ADR and scope | partial | ADR 0006 written; Osama's written scope confirmation pending (BLOCKERS.md) |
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

No vendor adapter and no capability handler exists, so in the running app inbound events end as `IGNORED / NO_HANDLER`.
