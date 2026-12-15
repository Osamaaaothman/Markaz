# 06 — Taqnyat SMS (and alternative WhatsApp route)

Add-on key: `taqnyat` · Capability: `MessagingPort` · Entitlement: `addon.messaging` (same bundle as WhatsApp)

## Why Taqnyat (and not Unifonic first)

Unifonic was the first idea, but its API pages are **not publicly readable** (the SMS API page renders empty and the
WhatsApp sandbox page needs a login — checked 2026-12-08). Taqnyat publishes complete SMS and WhatsApp docs, is a
Saudi provider with registered sender names, and gives a 1 SAR trial balance. Unifonic stays a possible third adapter
once its documentation is obtained (UNF spike below).

## What the customer gets

- SMS fallback when a customer has no WhatsApp or the WhatsApp send fails (Taqnyat documents an automatic SMS/email
  failover on its WhatsApp API).
- SMS payment reminders and receipt confirmations with the company's registered sender name.
- OTP SMS for the future customer portal.

## Verified facts (https://dev.taqnyat.sa, read 2026-12-08)

- Base `https://api.taqnyat.sa/`, `Authorization: Bearer <token>` (token created in portal → Developer → Application,
  one service per token).
- Send SMS `POST /v1/messages`: `recipients` (array, international format **without** `+`/`00`, max 1000),
  `body`, `sender` (approved sender name, case-sensitive), optional `scheduledDatetime`, `deleteId`. Template send:
  `templateName`, `variables`. Success 201 with `messageId, cost, currency, accepted, rejected`.
  https://dev.taqnyat.sa/en/doc/sms/
- Other: `GET /account/balance`, `GET /v1/messages/senders`, `DELETE /v1/messages/delete`, `GET /system/status`.
- Error codes: 2/3 balance, 13/14/24 sender problems, 15 bad numbers, 22 > 1000 recipients, 101 API disabled,
  102 IP not authorised, 103 country not authorised, 6 maintenance.
- **No sandbox.** Suggested safe test: send a scheduled message and delete it before it goes out. 1 SAR trial.
- Delivery reports: webhook URL + pass phrase configured in the portal; retried up to 3 times; no HMAC signature.
- Sender name: requested through the account manager with company letterhead and CR; approved by operators.
- WhatsApp API at `https://api.taqnyat.sa/wa/v2/` (templates, media, session messages, statuses `queued … read,
  failed, no_opt_in`) — same 24-hour rules as Meta. https://dev.taqnyat.sa/en/doc/whatsapp/

## Design notes

- Phone format differs from Meta (`9665…` vs `+9665…`): conversion is the adapter's job; the domain stores E.164.
- No sandbox → the adapter's sandbox mode **does not call Taqnyat**: it uses the scheduled-then-deleted trick for a
  real connectivity test and otherwise routes to the fake adapter, clearly labelled "Simulated" in the UI.
- Callback authenticity: pass phrase + per-connection URL token + optional IP allow-list.
- SMS costs money per segment: the message log stores `cost` from the response; Arabic SMS segments are shorter
  (UCS-2) — the UI shows the segment count before sending bulk reminders.

## Where it touches the project

Only `packages/integrations/taqnyat/**` and registration, provided the messaging domain (WA-4..6) exists. Channel
routing (WhatsApp first, SMS fallback) is a domain setting in `packages/core/src/messaging/`.
