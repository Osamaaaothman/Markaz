# POS — decisions and items needed from Osama

## DECISION NEEDED — loyalty redemption accounting (POS-16)
What:     How points are valued and posted when earned and when spent.
Why:      Points with a money value are a liability / deferred revenue (IFRS 15); guessing misstates revenue.
How:      Ask your accountant: (1) defer part of revenue when points are earned, or treat redemption as a discount; (2) which liability account; (3) expiry.
Options:  A) Redemption as a discount at the time of use — simple; accountant must accept it.
          B) Deferred revenue per point — correct under IFRS 15; more accounts and rules.
          Recommendation: none until the accountant answers.
Fallback: points are counted and shown; they cannot be spent.
Blocking: yes (redemption only)

## DECISION NEEDED — gift cards and store credit (POS-17)
What:     Accounting and VAT treatment of selling and redeeming a voucher.
Why:      Selling one is a liability, not a sale; VAT timing depends on the voucher type.
How:      Ask your accountant for the liability account, VAT point (sale or redemption), expiry/breakage.
Options:  A) Single liability account, VAT at redemption. B) VAT at sale for single-purpose vouchers.
          Recommendation: none until the accountant answers.
Fallback: not built.
Blocking: yes (POS-17)

## DECISION NEEDED — accountant review of two postings
What:     (1) Shift cash differences post to `POS_CASH_OVER_SHORT`. (2) Invoices keep 4 decimals while the customer pays 2; the sub-halala remainder ends up in the shift difference.
Why:      Marked `// REVIEW:` in the code; not confirmed by an accountant.
How:      Show them ADR-0006.
Options:  A) Accept as is. B) A dedicated rounding account.
          Recommendation: A, amounts are below one riyal per shift in normal use.
Fallback: A.
Blocking: no, but before go-live

## DECISION NEEDED — printer and cash drawer test
What:     Run the print agent against the real printer and drawer.
Why:      ESC/POS cut and drawer commands are UNVERIFIED on hardware.
How:      See `apps/print-agent/README.md`; print one receipt, check Arabic, QR scan, cut, drawer.
Options:  A) Test now. B) Ship with browser printing only.
          Recommendation: A before the first installation.
Fallback: browser print works.
Blocking: no

## Resolved by Osama (2026-12-08)

- **NearPay (POS-11):** option B for now. Standalone terminals with typed approval codes. The port and adapter
  stay unwired; `@nearpaydev/web-sdk` is not added.
- **Returns without a receipt (POS-26):** option A. The original sale must be found. Won't build.
- **Printer and drawer test:** Osama will run it later (still open above).

## Notes to confirm at go-live (not blockers)

- **EGS unit per register:** ZATCA Detailed Technical Guideline v2 §3.5.1/§3.5.4 indicates that with
  server-side stamping, dumb terminals need no CSID of their own. The register's unit is optional.
- **QR timing:** signing runs in the background, so a receipt printed in the first seconds can lack the QR.
  The screen waits about 4 s and says so. Confirm that is acceptable for simplified invoices.
- **QR on the printed digital-receipt link (POS-25):** needs a QR generator in the browser (new package) —
  today the link is shared from the screen.
