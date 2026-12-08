# POS — decisions and items needed from Osama

## DECISION NEEDED — NearPay sandbox account and SDK package
What:     Sandbox credentials and approval to add `@nearpaydev/web-sdk`.
Why:      The terminal result format is not published; it must be read from a real sandbox. The package is a new dependency.
How:      Register with NearPay (nearpay.io), ask for sandbox access and a test terminal / pairing code, then confirm the package.
Options:  A) Integrate NearPay — card sales confirm themselves; needs account, package, certification effort.
          B) Keep standalone terminals and typed approval codes — works today; typing errors possible.
          Recommendation: B for the first customers, A once one asks for it.
Fallback: `CardTerminalPort` and a NearPay adapter exist (`apps/web/src/features/pos/card-terminal.ts`), not wired to the screen.
Blocking: no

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

## DECISION NEEDED — returns without a receipt (POS-26)
What:     Whether to allow them, and against what tax document.
Why:      Every credit note in the sales engine must point to an original invoice (ZATCA requires the reference).
How:      Confirm with your tax advisor what a shop may issue when the receipt is lost.
Options:  A) Require finding the original sale (by receipt number or QR) — already works.
          B) Add a no-receipt flow with manager approval — needs a confirmed tax treatment.
          Recommendation: A.
Fallback: A.
Blocking: yes (POS-26)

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

## Notes to confirm at go-live (not blockers)

- **EGS unit per register:** ZATCA Detailed Technical Guideline v2 §3.5.1/§3.5.4 indicates that with
  server-side stamping, dumb terminals need no CSID of their own. The register's unit is optional.
- **QR timing:** signing runs in the background, so a receipt printed in the first seconds can lack the QR.
  The screen waits about 4 s and says so. Confirm that is acceptable for simplified invoices.
- **QR on the printed digital-receipt link (POS-25):** needs a QR generator in the browser (new package) —
  today the link is shared from the screen.
