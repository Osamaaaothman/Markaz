# Epic ZID — Zid channel

Depends on: SAL-5 and SAL-6 merged (channel-sales domain proven with Salla).

---

### ZID-1 · Partner account, development store and discovery spike
**Type:** Spike · **Priority:** Low · **Estimate:** 3 SP · **Labels:** credentials, osama

**How (Osama):** https://partners.zid.sa → Apps → Create Application (private) → API keys (Client ID/Secret) → add the
redirect URL of the dev ERP → install on a development store; use Zid Bridge for a first token.
**Deliverable:** fixtures for order details, product + variants, locations, bulk stock update (array vs object body),
webhook delivery with Basic auth, pagination model of order list; confirm the "Direct Integration (APIs)" requirement.

---

### ZID-2 · Zid adapter with dual-token auth
**Type:** Story · **Priority:** Low · **Estimate:** 8 SP · **Depends on:** ZID-1

**User story:** As a merchant on Zid, I want the same order and stock sync Salla merchants have, so that my platform choice
does not matter.

**Acceptance criteria**
- Channel contract suite (the one Salla passes) passes unchanged.
- Both tokens stored encrypted; scheduled refresh job under lock; reactivation overwrites tokens for the known store.
- `Accept-Language: en` always sent; errors mapped by `message.code`; 401 scope errors never trigger a refresh loop.
- Webhooks created by the adapter on connect, deleted on disconnect.

---

### ZID-3 · Location to warehouse mapping and batched stock push
**Type:** Story · **Priority:** Low · **Estimate:** 5 SP · **Depends on:** ZID-2

**Acceptance criteria:** wizard lists Zid locations and maps each to an ERP warehouse; stock push uses the bulk endpoint
per product; a 2,000-product resync completes without exceeding 60 req/min.

---

### ZID-4 · Reverse orders to credit notes
**Type:** Story · **Priority:** Low · **Estimate:** 5 SP · **Depends on:** ZID-2

**Acceptance criteria:** a Zid reverse order with refund creates the linked credit note (and stock return when items are
received back); totals match Zid's calculated reverse totals or the import fails visibly.

---

### ZID-5 · App market listing readiness (only if decision B — public app)
**Type:** Task · **Priority:** Low · **Estimate:** 3 SP · **Depends on:** ADDON-14

**Acceptance criteria:** checklist from Zid's review page satisfied (activation flow, scopes justification, AR/EN
listing, privacy policy, subscription webhooks), documented in the module README.
