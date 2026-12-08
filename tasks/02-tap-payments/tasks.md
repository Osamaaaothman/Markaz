# Epic TAP — Tap Payments adapter

Depends on: MOY-3..5 merged (the port and online-payments domain exist and are proven with one adapter).

---

### TAP-1 · Tap sandbox account and discovery spike
**Type:** Spike · **Priority:** Medium · **Estimate:** 2 SP · **Depends on:** — · **Labels:** credentials

**User story:** As the developer, I want Tap test keys and recorded sandbox fixtures, so that the adapter is built on
real responses.

**How (Osama):** sign up at https://tap.company → dashboard https://os.tap.company → Accounts → Operators → MERCHANT →
copy test secret key and merchant id into local `.env` (`TAP_TEST_SECRET_KEY`, `TAP_MERCHANT_ID`).
**Deliverable:** fixtures for invoice create/paid, charge retrieve, refund, payouts list; answers to: `due`/`expiry`
units, refund `reason` enum, whether a dashboard-level webhook exists.

---

### TAP-2 · Tap adapter (PaymentGatewayPort)
**Type:** Story · **Priority:** Medium · **Estimate:** 8 SP · **Depends on:** TAP-1

**User story:** As a company that already uses Tap, I want to collect invoice payments through Tap, so that I do not need
a second payment provider.

**Scope:** `packages/integrations/tap` — adapter, mapper (decimal amounts with currency decimals from `Money`),
manifest, both error body shapes, `hashstring` verification, `post.url` injected on every create/refund.

**Acceptance criteria**
- The same payment-gateway contract suite that Moyasar passes, passes for Tap — with **zero** changes outside the
  package (reviewer checks the diff).
- A wrong `hashstring` is rejected; the documented example string reproduces the documented hash.
- Sandbox smoke: link → pay (test card `4508750015741019`, expiry 01/39) → PAID → partial refund.

---

### TAP-3 · Choose default gateway per company
**Type:** Story · **Priority:** Medium · **Estimate:** 2 SP · **Depends on:** TAP-2

**User story:** As an admin with both gateways connected, I want to pick which one new payment links use, so that I
control fees and customer experience.

**Acceptance criteria:** company setting `defaultPaymentGatewayConnectionId`; the link dialog allows overriding it;
existing links keep their gateway.

---

### TAP-4 · BNPL (Tabby / Tamara) through Tap — spike
**Type:** Spike · **Priority:** Low · **Estimate:** 2 SP · **Depends on:** TAP-2

**User story:** As a retailer, I want to know whether customers can pay invoices in instalments through Tap, so that I can
offer it in the POS and on payment links.

**Deliverable:** note on availability for B2B invoices vs B2C, settlement timing, refund behaviour, accounting impact
(the merchant is paid in full by the BNPL provider → no change to AR) — confirmed in sandbox.

---

### TAP-5 · Tap payout reconciliation
**Type:** Story · **Priority:** Low · **Estimate:** 5 SP · **Depends on:** TAP-2, MOY-8

**User story:** As an accountant, I want Tap payouts and their fees imported like Moyasar settlements, so that both
gateways reconcile the same way.

**Acceptance criteria:** payouts list + ZIP parsed into the same `gateway_settlements` model; same posting rules as MOY-8.
