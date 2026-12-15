# Status

| Task | State | Note |
|---|---|---|
| WEAK-1 control accounts | done | admin override needs accountant approval; fixed-asset sync hook not wired |
| WEAK-2 account mappings | done | proposals need accountant review |
| WEAK-3 ZATCA simulation | blocked | see BLOCKERS.md |
| WEAK-4 backups | partial | encrypted backup + restore drill tested; off-site/PITR blocked |
| WEAK-5 monitoring | partial | /health/status; no alert delivery, metrics or ZATCA reachability |
| WEAK-6 activation service | blocked | see BLOCKERS.md |
| WEAK-7 numbering formats | done | branch code is free text (no branch entity) |
| WEAK-8 master data protection | done | |
| WEAK-9 review register | done | 36 entries, none signed |
| WEAK-10 performance | done | PERF.md; no VAT return report exists to measure |
| WEAK-11 RTL/LTR | done | automated pass; English screenshots not reviewed by eye |
| WEAK-12 cash voucher VAT | done | cash VAT listing only; attachment optional |
| WEAK-13 count mappings | done | |
| WEAK-14 test path drift | done | 89 legacy fixtures ratcheted, not rewritten |
| WEAK-15 invoice email | partial | local capture coverage added, external inbox verification pending |

At the original Claude handoff, before the Dec 15 follow-up, the remaining checks were: full test suite, lint, typecheck, boundaries. zatca-sales-flow timed out earlier
(machine load) and has not been shown green.

Ownership split: this branch owns CONTROL accounts; `claude/fixed-assets-rebuild-699b5b` owns CONTRA accounts and
all fixed-assets files. FA-8 should call `syncControlAccounts` when an asset category is saved.

See [December 15 integration notes](../../docs/releases/dec15-hardening.md) for release gates and operations.
