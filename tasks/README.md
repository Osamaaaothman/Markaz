# Task plans — index

Planning documents only; nothing here is implemented. Written 2026-12-08. Every plan needs Osama's approval, and Tier 2/3
plans need an ADR per `CLAUDE.md` §7 before code.

## Conventions

- One folder per plan: `README.md` (context, design, verified facts with source links) + `tasks.md` (Jira-style tasks).
- Task format: key · title, type, priority, estimate (story points, 1 SP ≈ half a day), dependencies, labels, user story,
  scope, Given/When/Then acceptance criteria, files touched.
- `// REVIEW:` = accounting judgement the accountant must sign off. `DECISION NEEDED` = blocked on Osama.
- Vendor facts were checked against the vendors' public docs on 2026-12-08; anything that could not be verified is marked
  as a spike. Docs are summarised with links, not copied.

## Plans

| # | Folder | Plan | Tasks |
|---|---|---|---|
| 1 | `00-addon-platform` | Paid add-on platform (ports & adapters, licence entitlements, vault, webhooks, marketplace) | 15 |
| 2 | `01-moyasar` | Moyasar payment links, auto-recorded payments, refunds, settlement | 10 |
| 3 | `02-tap-payments` | Tap Payments as second gateway, BNPL spike | 5 |
| 4 | `03-wathq` | Wathq commercial registration lookup and CR watch | 6 |
| 5 | `04-spl-national-address` | SPL national address verification | 3 |
| 6 | `05-whatsapp-cloud` | WhatsApp Cloud API: invoices, reminders, opt-out | 7 |
| 7 | `06-taqnyat-sms` | Taqnyat SMS + fallback routing (+ Unifonic spike) | 5 |
| 8 | `07-salla` | Salla store sync (orders → invoices, stock push) | 9 |
| 9 | `08-zid` | Zid store sync | 5 |
| 10 | `09-open-banking` | Bank feeds via Lean/Tarabut — research first | 3 |
| 11 | `10-oto-shipping` | OTO shipping from delivery notes | 4 |
| 12 | `20-fixed-assets` | Fixed assets root-cause fix + full rebuild | 23 |
| 13 | `30-weak-sections` | Hardening weak sections | 15 |
| 14 | `40-pos` | Point of sale | 14 |
| 15 | `50-more-suggestions` | New sections and improvements | 16 |
| | | **Total** | **140** |

## Suggested order

1. `20-fixed-assets` Phase 1 (bug fix) and `30-weak-sections` WEAK-1..5 (release blockers).
2. `00-addon-platform` Phase 1 + WEAK-6 (licensing) → first add-ons: Moyasar, Wathq, WhatsApp.
3. NEXT-1 (VAT return), NEXT-2 (bank reconciliation), NEXT-4 (credit limits).
4. POS (after approval and the offline decision), Salla/Zid, the rest.

## Open decisions raised by these plans

Add-on pricing/packaging and relay hosting (00), POS offline mode (40), D-VOID-2 and EGS per register (30, WEAK-3),
bank feed eligibility (09), exchange-rate provider (NEXT-11), AI OCR provider (NEXT-9), contractor retention (NEXT-7),
Tier 2 approval for fixed-asset Phase 3–4, POS, and NEXT items marked Tier 2.
