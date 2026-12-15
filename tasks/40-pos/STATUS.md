# POS status

## Integration branch — 2026-12-15

Branch `codex/erp-pos-dec15` integrates the December 8 work with main at `320612af`.
The parent release owns deployment. Apply `20261210090000_pos` once before starting the new API.
This unpublished migration includes the required transaction request hash. If a database already
has the earlier draft, reconcile it separately before upgrading. Never reset a shared database.

- Admin receives the five POS permissions. Assign sell, return, approve, read and manage individually
  to other roles as needed. Read and management screens work without sell.
- Configure POS_CASH_OVER_SHORT, a walk-in customer, warehouse, dedicated drawer, safe, optional
  card account, receipt width, tax codes, item sale prices and barcodes. Review the EGS assignment,
  manager PIN, cashier assignments and open fiscal period before enabling a register.
- Keep summary recipients empty for dry runs. Enable receipt devices only on the intended till,
  after verifying the local agent and exact allowed browser origin. Leave the agent blank for browser print.
- Confirm variance and sub-halala accounting with the accountant before activation. See BLOCKERS.md
  for the remaining product decisions and hardware acceptance steps.
- The browser smoke test runs with `node scripts/pos-browser.mjs` from the repository root after
  building @erp/shared. It uses Edge by default and accepts POS_BROWSER=chrome. Ports 5461 and
  5462 are reserved for the fixture and mocked device. All API calls and device jobs are intercepted.
  Set POS_SHOTS to a temporary directory to capture desktop English and mobile Arabic screenshots.

### Verification on this branch

- PostgreSQL 17, database `markaz_dec15_pos`: all 74 migrations applied, no pending migrations on recheck.
  The 19 POS tests passed, including duplicate checkout, changed request rejection, receipt recovery,
  posted payments, stock, partial return, drawer variance, closed shift immutability and trial balance.
  The local run used a longer connection and Jest timeout under host load.
- Edge with simulated API and devices: English desktop and Arabic mobile, catalog and pricing retries,
  hold/recall, offline shortcut, split payment and retry, receipt recovery, print and copy, card refund,
  X report and Z close. Cashier UI and PostgreSQL were exercised separately.
- 103 web tests, 3 simulated print agent tests, API and web TypeScript checks and locale parity passed.
- No actual terminal, hardware, production migration, outbound email or live signing was exercised.

## Original handoff — 2026-12-08

| Task | State | Note |
|---|---|---|
| POS-1 ADR and data model | done | ADR-0006, migration `20261210090000_pos` |
| POS-2 Open/close session | done | blind close, variance posting |
| POS-3 Cashier screen | done | scan, search, categories, hold, customer, AR/EN |
| POS-4 Payments | done | cash, external card with approval code, split |
| POS-5 Receipt and drawer | partial | print agent + browser fallback; unverified on hardware |
| POS-6 Returns and exchanges | done | exchange is a return followed by a new sale |
| POS-7 Permissions and manager PIN | done | |
| POS-8 X/Z reports, dashboard | done | PDF and CSV |
| POS-9 Catalogue cache | done | IndexedDB with delta refresh; no performance measurement on a large catalogue |
| POS-10 Scale barcodes | done | one rule editable in the UI |
| POS-11 NearPay | deferred (2026-12-08) | typed approval codes for now; port and adapter unwired |
| POS-12 Multi-register | done | register per device, cashier assignment |
| POS-13 E2E and hardware | partial | integration test of a whole shift; no hardware pass, no browser e2e suite |
| POS-14 Offline signing | not built | decision A (online-only) |
| POS-15 Promotions | done | percent, amount, buy-X-get-Y, quantity price, schedule |
| POS-16 Loyalty | partial | earning only; redemption blocked |
| POS-17 Gift cards | blocked | accounting decision |
| POS-18 Held orders / layaway | partial | held orders done; layaway deposits not built |
| POS-19 Customer display | done | second window on the same computer |
| POS-20 Phone lookup | done | |
| POS-21 Cashier reports | done | |
| POS-22 Stock at the till | done | transfer request is a note, no stock movement |
| POS-23 End-of-day email | done | queued through the outbox; delivery not tested |
| POS-24 Kiosk / keyboard | partial | function keys and full screen; no locked kiosk mode |
| POS-25 Digital receipt | partial | public link page; no printed QR of the link |
| POS-26 Return without receipt | won't build (2026-12-08) | the original sale must be found |
| POS-R1..R3 Restaurant | not built | ADR-0007 (proposed) |
| Price lists (NEXT-3) | other branch | till prices through `PosPriceProvider` |


### Historical resume point (paused 2026-12-08)

**Next task:** no build step is half-done. Osama's review, then the hardware test (POS-5/POS-13,
`apps/print-agent/README.md`) and the accountant's answers in `BLOCKERS.md` (POS-16 redemption, POS-17,
over/short and rounding). After merge: production migration `20261210090000_pos`.

**Branch not pushed:** the push was refused by the session's permission check.

**Not verified in the browser:** return, close-shift, X report, held orders, customer, offers and settings
dialogs. Customer display window not opened.

**Tests:**

| Check | Result |
|---|---|
| typecheck (all), boundaries, i18n parity | pass |
| lint | first run failed on 3 errors in `pos.integration.spec.ts`; fixed, core lint passes. No second full lint run |
| core | 442 / 442 |
| shared 72, bots 37, ai 30, web 91, db 6, print-agent 3 | all pass |
| api | 44 suites passed first time; 3 failed (local OpenSSL config path, one hook timeout), re-run: 28 passed, 2 skipped |
| compliance zatca-sa | 1 failure first time (DB timeout under load); re-run 139 passed, 6 skipped |
