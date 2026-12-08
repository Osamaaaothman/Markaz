# Epic SMS — Taqnyat SMS adapter

Depends on: WA-2 (MessagingPort) and WA-4 (messaging domain).

---

### SMS-1 · Taqnyat account, token and sender name
**Type:** Task · **Priority:** Medium · **Estimate:** 1 SP · **Labels:** credentials, osama

**How (Osama):** open an account at https://portal.taqnyat.sa → Developer → Application → create a token for SMS →
`.env` `TAQNYAT_SMS_TOKEN`. Request a sender name (letterhead + CR) for the demo company. Note: no sandbox; trial 1 SAR.

---

### SMS-2 · Taqnyat SMS adapter
**Type:** Story · **Priority:** Medium · **Estimate:** 5 SP · **Depends on:** SMS-1

**User story:** As the ERP, I want an SMS implementation of the messaging port, so that customers without WhatsApp still
receive reminders and receipts.

**Acceptance criteria**
- Messaging contract suite passes (SMS ignores document headers and sends a short link instead).
- Number conversion E.164 ↔ Taqnyat format tested; > 1000 recipients chunked.
- Every error code in README mapped; balance errors raise an admin alert once.
- Connectivity test = scheduled message + delete (no SMS delivered, cost 0).

---

### SMS-3 · Channel routing and fallback
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP · **Depends on:** SMS-2

**User story:** As an admin, I want reminders to go by WhatsApp and fall back to SMS if WhatsApp fails, so that every
customer is reached once, not twice.

**Acceptance criteria:** per-company channel order; fallback only on definitive failures (undeliverable, no WhatsApp),
never on "sent but not yet delivered"; one reminder per invoice per day across channels.

---

### SMS-4 · Delivery reports callback
**Type:** Story · **Priority:** Low · **Estimate:** 2 SP · **Depends on:** SMS-2, ADDON-6

**Acceptance criteria:** pass-phrase-checked callback updates the message log status; duplicates ignored.

---

### UNF-1 · Unifonic documentation spike
**Type:** Spike · **Priority:** Low · **Estimate:** 1 SP · **Labels:** research

**User story:** As Osama, I want to know if Unifonic is worth a third adapter, so that customers who already use it are covered.

**Deliverable:** after obtaining access to Unifonic's API reference (login or Postman collection): auth model, send
endpoints, webhook signing, sandbox limits, price comparison with Taqnyat. Decision note only.
