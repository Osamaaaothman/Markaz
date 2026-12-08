# 30 — Weak sections: hardening plan

These are areas that exist but are not yet strong enough to sell to a paying business with confidence. They come from
reading the code, `docs/01-OPEN-DECISIONS.md`, `docs/14-MILESTONES.md`, and the fixed-assets post-mortem (the same
pattern — "tests bypass the real path" and "optional mapping fails at the last step" — likely exists elsewhere).

| Area | Weakness | Risk if unfixed | Tasks |
|---|---|---|---|
| Ledger integrity | Subledger-owned accounts (AR, AP, inventory, VAT, assets) accept manual journals | GL and subledgers drift; wrong statements | WEAK-1 |
| Onboarding | Mappings and settings fail at first use, one error at a time | New customer gives up in week one | WEAK-2, WEAK-13 |
| ZATCA go-live | Simulation not run with a real taxpayer account; B2C 24 h reporting not monitored; void decision pending | Penalties; invoices rejected | WEAK-3 |
| Backups | RPO 1 h target not proven; restore never rehearsed; encryption key backup not documented | Permanent data loss | WEAK-4 |
| Operations | No metrics or alerting (B11) | Outages found by customers | WEAK-5 |
| Licensing | Activation service (M8) not finished | Cannot sell add-ons or enforce licences | WEAK-6 |
| Master data | Parties, items, warehouses, tax codes can be deleted/stopped while referenced | Broken documents and reports | WEAK-8 |
| Numbering | Prefixes/sequence formats not configurable per branch/year | Customers' paper trail looks wrong | WEAK-7 |
| Accounting review | Many `// REVIEW:` markers never signed off by an accountant | Confidently wrong software | WEAK-9 |
| Performance | No large-tenant fixture; reports untested at 100k+ lines | Slow reports at the first big customer | WEAK-10 |
| i18n / RTL | Spot-checked, not systematically clicked through | Embarrassing demo | WEAK-11 |
| Cash expenses | Vendor VAT number/name not captured on cash vouchers | Input VAT claim unsupported | WEAK-12 |
| Test realism | Fixtures create data directly with Prisma | Same class of bug as fixed assets | WEAK-14 |
| Delivery | Invoice email delivery not verified end-to-end | Customers do not receive invoices | WEAK-15 |

Approach: the first five are **release blockers** for any paying customer and come before new features.
