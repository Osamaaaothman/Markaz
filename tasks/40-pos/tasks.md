# Epic POS — Point of Sale

Prerequisite: ADR approving POS (Tier 2) and the offline decision (README §3).

---

### POS-1 · ADR and data model: registers, sessions, payments
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP

**User story:** As Osama, I want a reviewed data model for registers and sessions, so that cash control and ZATCA device
identity are correct from day one.

**Scope:** `pos_registers` (branch, warehouse, cash account, card clearing account, EGS unit, receipt settings),
`pos_sessions` (register, cashier, opened/closed at, opening float, expected and counted per method, variance, status),
`pos_session_movements` (cash in/out with reason), link `sales_invoices.pos_session_id`. Tenant-scoped, Decimal money.

**Acceptance criteria:** ADR merged; migration hand-written; only one open session per register (DB constraint).

---

### POS-2 · Open and close a session with cash count
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP · **Depends on:** POS-1

**User story:** As a cashier, I want to open my shift with a float and close it by counting the drawer, so that differences
are recorded and explained.

**Acceptance criteria:**
- Open: float amount (denominations helper). Close: blind count (expected hidden from cashier — setting), variance per
  method, mandatory note above a threshold.
- Closing posts float transfer and variance entries through the posting service (`POS_CASH_OVER_SHORT`, `// REVIEW:`).
- Z report printed and stored as PDF.

---

### POS-3 · Cashier screen (sell)
**Type:** Story · **Priority:** Highest · **Estimate:** 13 SP · **Depends on:** POS-1

**User story:** As a cashier, I want to scan or search items, adjust quantities and take payment in a few taps, so that the
queue moves fast.

**Acceptance criteria:**
- Full-screen layout, touch targets ≥ 44 px, works in AR-RTL and EN-LTR, keyboard shortcuts for desktop tills.
- Barcode wedge input always focused; search by name/code; favourites grid by category.
- Line discount and invoice discount within the cashier's permitted limit; above it → manager PIN (POS-7).
- Totals computed by the shared pricing/tax module (same code as sales invoices — no duplicate tax math).
- Hold/recall orders.
- Submitting creates a simplified tax invoice via `SalesInvoiceService`; failure keeps the cart intact.

**Touches:** `apps/web/src/features/pos/**`, `apps/api/src/pos/**`, `packages/core/src/pos/**`.

---

### POS-4 · Payments: cash, external card, split
**Type:** Story · **Priority:** Highest · **Estimate:** 5 SP · **Depends on:** POS-3

**Acceptance criteria:** cash with change; external card with approval code; split across methods; amounts must equal
the total exactly; each payment recorded through the existing payment service against the register's accounts.

---

### POS-5 · Receipt printing and cash drawer through the print agent
**Type:** Story · **Priority:** High · **Estimate:** 8 SP · **Depends on:** POS-3

**User story:** As a cashier, I want the receipt to print and the drawer to open automatically, so that I do not wait.

**Acceptance criteria:**
- ESC/POS 80 mm and 58 mm; Arabic printed correctly (raster fallback); ZATCA QR from the compliance pack; logo.
- Drawer kick on cash payments; command verified on at least one real printer model (document which).
- Reprint with "COPY" mark; email/WhatsApp receipt option (WhatsApp add-on).
- Browser-print fallback when no agent.

**Touches:** `apps/print-agent/**`, receipt template, register settings.

---

### POS-6 · Returns and exchanges
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** POS-4

**Acceptance criteria:** scan receipt QR or search invoice; select lines and quantities (≤ sold minus already returned);
credit note created through the sales service with the original reference; refund by original method or cash (setting);
exchange = return + new sale in one flow; permission-controlled.

---

### POS-7 · Cashier permissions and manager PIN
**Type:** Story · **Priority:** High · **Estimate:** 3 SP

**Acceptance criteria:** permissions via the permission contract (discount limit, return, void line, open drawer
without sale, price override); manager PIN approval logged in the audit trail with the approver; PIN stored hashed.

---

### POS-8 · X/Z reports and session dashboard
**Type:** Story · **Priority:** High · **Estimate:** 5 SP

**Acceptance criteria:** X report (mid-shift, no close), Z report (close) by method, tax, category, cashier, returns,
discounts; manager page with open sessions, variances, top items; export PDF/Excel; AR/EN.

---

### POS-9 · Catalogue cache and fast lookup
**Type:** Story · **Priority:** Medium · **Estimate:** 5 SP

**Acceptance criteria:** items, barcodes, prices (price lists), taxes, customers cached in IndexedDB; delta refresh;
lookup < 50 ms for 50k items; stale-price protection (server recomputes totals on submit and rejects mismatch with a clear
message).

---

### POS-10 · Weighted and price-embedded barcodes
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP

**Acceptance criteria:** configurable rules (prefix, item code length, weight/price digits, decimals); parsed into item
+ quantity or price; unit tests for common scale formats.

---

### POS-11 · NearPay card terminal add-on (spike then build)
**Type:** Spike 2 SP + Story 8 SP · **Priority:** Medium · **Labels:** addon, credentials, osama

**How (Osama):** register for NearPay developer/sandbox access; share sandbox credentials via `.env` only.

**Acceptance criteria (story):** `CardTerminalPort` + NearPay adapter; purchase, refund, reversal; result stored with
terminal reference; settlement report import to reconcile clearing account; contract tests with fixtures.

---

### POS-12 · Multi-register and branch setup
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP

**Acceptance criteria:** registers per branch with their own EGS unit (WEAK-3), warehouse and accounts; a cashier can be
restricted to registers; device binding (register chosen once per browser, admin can reset).

---

### POS-13 · End-to-end and hardware test pass
**Type:** Task · **Priority:** High · **Estimate:** 3 SP

**Acceptance criteria:** e2e: open session → 20 sales mixed payments → return → close → Z report → ledger checks
(balanced, cash account equals counted cash minus variance); manual test with a real printer, drawer and scanner in both
languages; ZATCA Simulation reporting of POS invoices.

---

### POS-14 · Offline edge signing (only if decision B)
**Type:** Epic placeholder · **Estimate:** 21+ SP

**Scope:** per-device EGS onboarding in the print agent, local signing with secp256k1 in Node, per-device invoice counter
and previous-hash chain, encrypted local queue, sync and conflict rules, kill switch. Not started without decision B.

---

# Additions from the competitor review (see COMPETITORS.md)

### POS-15 · Promotions
**User story:** As a shop owner, I want time-bound offers to apply themselves at the till, so that cashiers never calculate them.
**Acceptance criteria:** percent/amount off an item or category, buy X get Y, bundle price; date range, weekdays and hours;
computed on the server and recorded on the invoice line as a discount; a manual discount does not stack silently.

### POS-16 · Loyalty points
**User story:** As a shop owner, I want customers to earn and spend points, so that they come back.
**Acceptance criteria:** earn rate and redeem value per company; append-only point ledger per customer; returns claw back
points; accounting treatment of the liability confirmed before redemption posts (DECISION NEEDED).

### POS-17 · Gift cards and store credit
**User story:** As a customer, I want a gift card or store credit, so that I can pay with it later.
**Acceptance criteria:** issue, redeem, balance lookup; liability account through account mapping; never negative;
VAT point and posting confirmed by an accountant before enabling (DECISION NEEDED).

### POS-18 · Held orders and layaway
**User story:** As a cashier, I want to park a cart and recall it on any till, so that the queue keeps moving.
**Acceptance criteria:** held carts stored on the server per register/branch with a name or phone; recall re-prices;
no accounting or stock effect until sold. Deposits (customer advances) are out until accounting confirms them.

### POS-19 · Customer-facing display
**Acceptance criteria:** second window shows lines, totals, change and the receipt QR; AR/EN; no staff data.

### POS-20 · Phone lookup and quick add customer
**Acceptance criteria:** search by phone or name from the till; create with name and phone only; duplicate phone warns.

### POS-21 · Shift and cashier performance reports
**Acceptance criteria:** sales, returns, discounts, average basket, items per basket and variance by cashier and date range.

### POS-22 · Stock at the till: low-stock alert, other branches, transfer request
**Acceptance criteria:** on-hand in the register warehouse on each line; warning below reorder point; stock per warehouse
for any item; create a transfer request without moving stock.

### POS-23 · End-of-day summary email
**Acceptance criteria:** recipients per company; sent after session close through the existing mail job; AR/EN.

### POS-24 · Touch/kiosk mode and keyboard-only mode
**Acceptance criteria:** large-tile mode without app chrome; every sale step reachable by keyboard with a shortcut sheet.

### POS-25 · Digital receipt by QR
**Acceptance criteria:** unguessable token per sale; public page shows only that receipt; rate limited; the ZATCA QR
stays unchanged and separate.

### POS-26 · Returns without a receipt
**Acceptance criteria:** separate permission and manager PIN; credit note without an original reference only if the
compliance pack allows it, otherwise blocked with a clear message.

---

# Restaurant phase (after all retail work; ADR first)

### POS-R1 · Tables and floor plan
### POS-R2 · Item modifiers
### POS-R3 · Kitchen display
