# 05 — WhatsApp Business (Meta Cloud API) add-on

Add-on key: `whatsapp-meta` · Capability: `MessagingPort` · Entitlement: `addon.messaging`

## What the customer gets

- **Send invoice / quotation / statement on WhatsApp** from the document page: the customer receives an approved
  template message with the PDF and (if the payments add-on is on) the payment link.
- **Automatic payment reminders** (due soon, overdue 7/30 days) — opt-in per customer, company-level schedule.
- **Receipt confirmation** after an online payment is recorded.
- **Inbound replies** land in a simple inbox on the party page (read-only in v1), so a reply is never lost.
- Later: OTP for the customer portal (authentication template), delivery notifications.

It complements the existing bots (`packages/bots`, Telegram/Discord for **staff**). This add-on talks to **customers**.
The bots plan already named WhatsApp as the next adapter (D-BOT-2); this folder is that work, built on the add-on
platform's `MessagingPort`, not inside the staff bot hub.

## Verified rules that shape the design (Meta docs, read 2026-12-08)

- Setup: Meta app with the WhatsApp use case + WhatsApp Business account + phone number id. A **test number** is
  provided in the app dashboard for development. https://developers.facebook.com/docs/whatsapp/cloud-api/get-started
- Tokens: the temporary token expires quickly; production uses a **System User permanent token** with
  `whatsapp_business_messaging`, `whatsapp_business_management`, `business_management`.
- Send: `POST https://graph.facebook.com/<version>/<PHONE_NUMBER_ID>/messages` with `messaging_product: "whatsapp"`,
  `to` in `+966…` format, `type` and the typed object. A 200 means accepted, not delivered — delivery comes by webhook.
  https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
- **24-hour customer-service window**: free-form messages (text, a PDF document) only within 24 h after the customer's
  last message. Outside it → **approved templates only** (error 131047 otherwise). Invoices are therefore sent as
  **UTILITY templates with a document header**.
- Templates: categories AUTHENTICATION, MARKETING, UTILITY; created via `POST /<WABA_ID>/message_templates`; review
  can take up to 24 h; status changes arrive as `message_template_status_update` webhooks; a document-header template
  needs a sample uploaded through the Resumable Upload API.
  https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
- Messaging limits: a new business portfolio can message **250 unique users / 24 h** outside the window; 2,000 after
  business verification; then 10k/100k/unlimited. Check with `GET /<PHONE_NUMBER_ID>?fields=whatsapp_business_manager_messaging_limit`.
  https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
- Webhooks: GET verification with `hub.mode`, `hub.verify_token`, `hub.challenge`; POSTs signed with
  `X-Hub-Signature-256: sha256=HMAC_SHA256(app secret, raw body)`; HTTPS with a valid certificate; retries up to 36 h;
  batches up to 1000 — dedupe. https://developers.facebook.com/docs/graph-api/webhooks/getting-started
- Pricing: **per delivered message** since 1 Jul 2025; Saudi Arabia is its own market with an SAR rate card; from
  1 Oct 2026 utility messages inside an open service window are billed and service messages are free up to 1,000 per
  number per month. https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
- Error codes worth mapping: 131047 (window closed), 131026 (undeliverable), 131050 (opted out of marketing),
  130429 / 80007 / 4 (rate limits), 132001 (template missing/not approved), 132015/132016 (template paused/disabled),
  190 (token expired). https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes

## Template set shipped with the add-on (each in AR and EN, category UTILITY)

| Template name | Header | Body variables | Button |
|---|---|---|---|
| `erp_invoice_issued` | document (PDF) | customer name, invoice no., amount, due date | URL: payment link (optional) |
| `erp_quotation_sent` | document | customer name, quotation no., valid until | — |
| `erp_statement` | document | customer name, period, balance | — |
| `erp_payment_reminder` | none | customer name, invoice no., amount due, days overdue | URL: payment link |
| `erp_payment_received` | none | customer name, amount, receipt no. | — |

The add-on can **create these templates in the customer's WABA** from the connect wizard (one click) and tracks their
approval status. Template text lives in translation files and is reviewed once by Osama (marketing-free wording keeps
them in UTILITY).

## Consent and PDPL

- A customer receives WhatsApp messages only if `parties.whatsapp_opt_in_at` is set (recorded with source: form,
  customer reply, import with evidence). Opt-out keywords on inbound messages ("STOP", "إيقاف") clear it.
- Phone numbers stored in E.164 (`+9665…`). The document link sent to Meta is a signed, expiring ERP URL (10-minute
  Meta cache window) — the PDF is never public permanently.

## Where it touches the project

| Area | File | Change |
|---|---|---|
| Port | `messaging.port.ts` | new (ADDON-2) |
| Adapter | `packages/integrations/whatsapp-meta/**` | new |
| Domain | `packages/core/src/messaging/` (new): `outbound-message.service.ts`, `reminder-schedule.service.ts`, `inbound-message.service.ts` | new |
| Documents | `apps/api/src/sales/exports/*`, quotation export, statement export | PDF bytes for a signed URL |
| Notifications | `apps/api/src/notifications/notification.job.ts` | reuse retry conventions |
| Schema | `parties.whatsapp_opt_in_at`, `messages` (insert-only log: channel, template, to, status, external id, cost), `message_templates` | migration |
| Web | sales invoice / quotation / statement pages: "Send on WhatsApp"; party page: messages tab; settings: reminder schedule | new |
| Bots | `packages/bots` | **no change** (different audience) |

```
DECISION NEEDED — Who owns the WhatsApp Business account
Options:  A) Each customer connects its own Meta business + number + token (recommended; Meta bills the customer)
          B) Osama becomes a Meta Tech Provider and onboards customers via Embedded Signup (better UX, more compliance)
Recommendation: A for v1; B later if many customers struggle with Meta setup.
```
