# ADR-0007: Restaurant mode for the point of sale

Status: Proposed — not to be built until the retail POS is accepted by Osama.

## Context
Restaurants need tables, item modifiers and a kitchen screen on top of the retail till (ADR-0006).

## Decision (proposed)
- An open table is a **server-side order**, not an invoice. Nothing posts until payment, which goes through
  the same checkout as retail, so ledger, stock and tax behaviour do not change.
- Modifiers are priced options on a cart line; the invoice line carries the combined price and description.
- The kitchen display reads order tickets and marks them ready; it never changes money.
- Recipes (ingredient stock consumption) are out of scope: that is manufacturing, not this phase.

## Open questions
- Service charge and tips: accounting and VAT treatment needs the accountant.
- Splitting one table's bill into several invoices.
- Whether the first restaurant customer needs kitchen printers instead of a screen.
