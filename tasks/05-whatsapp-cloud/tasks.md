# Epic WA — WhatsApp Business (Meta Cloud API)

Depends on: ADDON Phase 1. Branch prefix `feat/addon-whatsapp-*`.

---

### WA-1 · Meta developer app and test number
**Type:** Task · **Priority:** High · **Estimate:** 1 SP · **Labels:** credentials, osama

**How (Osama):** https://developers.facebook.com → Create app → use case "Connect with customers through WhatsApp" →
API Setup page: note **phone number id**, **WABA id**, add your own phone as a test recipient, generate a token. For a
token that does not expire: Business Settings → System users → add → assign the app and the WABA → generate token with
`whatsapp_business_messaging`, `whatsapp_business_management`, `business_management`. Put in `.env`
(`WA_TEST_TOKEN`, `WA_PHONE_NUMBER_ID`, `WA_WABA_ID`, `WA_APP_SECRET`).
**Acceptance criteria:** the `hello_world` template reaches Osama's phone from a curl call.

---

### WA-2 · Messaging port and WhatsApp adapter
**Type:** Story · **Priority:** High · **Estimate:** 8 SP · **Depends on:** WA-1, ADDON-2, ADDON-5

**User story:** As the ERP, I want one messaging interface with a WhatsApp implementation, so that SMS or another
provider can be added later without touching business code.

**Scope**
- `MessagingPort`: `sendTemplate`, `sendText` (window only), `sendDocument` (window only), `uploadMedia`,
  `listTemplates`, `createTemplate`, `getMessagingLimit`, `verifyWebhook`, `parseWebhook` (statuses, inbound, template status).
- Adapter pins a Graph API version in config (upgrade is a deliberate task, not automatic).
- Error mapping table for the codes in README; `131047` → `WINDOW_CLOSED` so the caller falls back to a template.

**Acceptance criteria:** contract suite on fixtures; `X-Hub-Signature-256` verified with the app secret over the raw body
(golden test); GET challenge answered only with the correct verify token.

---

### WA-3 · Templates: create, track approval, render
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** WA-2

**User story:** As an admin, I want the standard invoice templates created in my WhatsApp account with one click, so that
I do not have to learn Meta's template tool.

**Acceptance criteria:** the five templates in README are created in AR and EN with example values; `message_templates`
tracks status from webhooks; a template not APPROVED cannot be selected for sending; PAUSED/DISABLED raises an admin alert.

---

### WA-4 · Send an invoice, quotation or statement on WhatsApp
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** WA-3, MOY-4 (optional link)

**User story:** As a salesperson, I want to send the invoice PDF to the customer's WhatsApp from the invoice page, so that
customers receive and pay invoices faster.

**Scope:** button on invoice/quotation/statement pages; checks opt-in and phone; outbox topic
`addon.messaging.send-document`; signed expiring PDF URL; message log row with status timeline (sent → delivered → read
/ failed reason).

**Acceptance criteria:** a customer without opt-in cannot be messaged (`NO_CONSENT`); sending twice by double-click sends
once (idempotency by document + template + day); failure reasons appear translated on the document page.

---

### WA-5 · Payment reminders schedule
**Type:** Story · **Priority:** Medium · **Estimate:** 5 SP · **Depends on:** WA-4

**User story:** As a credit controller, I want reminders sent automatically before and after due dates, so that I collect
faster without calling every customer.

**Acceptance criteria:** company schedule (e.g. −3, +7, +30 days); per-party opt-out; never more than one reminder per
invoice per day; respects the Meta messaging limit (queue spreads the load); preview list "reminders to be sent tomorrow".

---

### WA-6 · Inbound messages and opt-out
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP · **Depends on:** WA-2

**User story:** As a salesperson, I want to see customer replies on the customer page, so that no reply is lost.

**Acceptance criteria:** inbound messages matched to a party by phone; unmatched go to an "unknown sender" list; opt-out
keywords clear consent and send no further messages; media is not downloaded in v1 (link only).

---

### WA-7 · Consent capture and migration of existing phone numbers
**Type:** Story · **Priority:** Medium · **Estimate:** 2 SP · **Depends on:** WA-4

**User story:** As a compliance-minded admin, I want proof of consent for every WhatsApp recipient, so that the company
respects PDPL and Meta policy.

**Acceptance criteria:** opt-in checkbox with source on party form; bulk import requires an evidence note; phone numbers
normalised to E.164 with a report of numbers that could not be normalised.
