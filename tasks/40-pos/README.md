# 40 — Point of Sale (POS)

Scope note: POS is **Tier 2**. This plan needs Osama's approval and an ADR before any code. It reuses the existing sales,
inventory, payments and compliance code — the POS is a fast front end plus cash-session control, not a second sales module.

## 1. What the customer gets

A full-screen, touch-friendly cashier screen at `/pos` (installable PWA) for retail shops: scan or search items, sell in
seconds, take cash / card (NearPay or external terminal) / split payments, print an 80 mm receipt with the ZATCA QR,
open the cash drawer, handle returns, and close the shift with a counted-cash report. Managers see sessions, variances
and X/Z reports.

## 2. Design principles

1. **One sales engine.** Every POS sale is a simplified tax invoice created through `SalesInvoiceService`; returns are
   credit notes linked to the original. The compliance pack signs and reports; the POS contains no ZATCA logic.
2. **Inventory and accounting as usual.** Stock moves and postings happen through existing services. Card payments go
   to a clearing account (gateway/terminal), cash to the register's cash account.
3. **Session control.** `PosRegister` (device/branch/warehouse/cash account/EGS unit) and `PosSession` (opened by a
   cashier with float, closed with counted cash per payment method; variance posted to `POS_CASH_OVER_SHORT` —
   `// REVIEW:` accountant).
4. **Speed.** Item catalogue, prices, taxes and customers cached in the browser (IndexedDB) and refreshed in the
   background; sale submission < 300 ms on LAN.

## 3. The offline question — DECISION NEEDED

```
DECISION NEEDED — POS offline mode
What:     Whether v1 must keep selling when the server is unreachable.
Why:      A simplified invoice must be signed (cryptographic stamp, QR) at issue time; signing needs the EGS private key.
          Browser WebCrypto does not support the secp256k1 curve ZATCA uses, and the key must never sit in a browser.
How:      Answer A or B.
Options:  A) Online-only v1 — the POS talks to the server; on-prem customers run on the shop LAN, so internet outages do
             not stop sales; cloud customers need internet. Simple and safe.
          B) Edge signing — the print agent (Node, already installed on the till PC) holds a per-device EGS key, signs
             invoices offline, queues them and syncs. Node crypto supports secp256k1. Much more work (key provisioning,
             counter/hash chain per device, conflict handling, sync).
          Recommendation: A for v1, design data model so B can be added (per-register EGS unit, invoice counter per EGS).
Fallback: Build A.
Blocking: no (A is the default)
```

## 4. Payments

- **Cash** with change calculation and quick-amount buttons (denominations per currency).
- **Card via NearPay** (Saudi SoftPOS / terminal SDK; has a sandbox) — add-on `nearpay`, `CardTerminalPort` adapter.
  Spike first: confirm Web SDK availability, sandbox credentials and settlement report format.
- **External terminal** (any bank terminal): cashier records the approval code; settled through bank reconciliation.
- **Split payments** and **customer credit** (only for named customers within credit limit — NEXT-5).

## 5. Hardware through the print agent

`apps/print-agent` already exists: add ESC/POS receipt printing (80/58 mm, Arabic shaping — verify the printer's code
page or print as raster image), cash drawer kick (ESC/POS pulse command — verify with the actual printer), customer
display (optional). Barcode scanners work as keyboard wedges (no driver). Weighted barcodes (prefix 2x, item code +
weight/price) parsed by a configurable rule.

## 6. Out of scope for v1

Restaurants (tables, modifiers, kitchen display), loyalty points, gift cards, multi-currency cash, offline mode (unless
decision B). Each listed under Known Gaps.

## 7. Dependencies

Price lists & discounts (NEXT-3), ZATCA go-live readiness incl. EGS per register (WEAK-3), add-on platform (for NearPay
and for selling POS as an add-on), print agent.
