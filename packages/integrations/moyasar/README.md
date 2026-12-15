# Moyasar hosted invoice sandbox

This opt-in adapter supports a single test merchant per company. No checkout card data enters Markaz. No real charges, receipts, journal entries, refunds, payouts, emails, SMS or customer documents are generated. A verified test payment changes only the sandbox link. Keep these links off customer PDFs, statements and email.

## Enable in an isolated installation

1. Apply 20261209100000_addon_platform and 20261215150000_gateway_links through the normal Prisma deployment process. Keep the API and worker on the same release. The second migration adds a sandbox-only table and an active-link unique index. Neither migration seeds an entitlement or enables a provider.
2. Provision INTEGRATIONS_KEY_ENCRYPTION_KEY (32 random bytes in base64) from the secret store for both processes and back it up separately. Set ADDONS_MOYASAR=sandbox on both. Any other value skips registration.
3. A licence with addon.payments is required. LICENSE_DEV_ADDONS=addon.payments works only outside production. Production verification requires embedding the owner's Ed25519 public key in apps/api/src/config/license-public-keys.ts at build time and setting LICENSE_DEPLOYMENT_ID. Never distribute the private signing key.
4. Use Settings → Add-ons with addon:manage. Accept data sharing and supply a test secret key and a unique random webhook token (at least 16 characters). Test the connection. The sales invoice panel requires addon:read and sales_invoice:read. Creating and cancelling require sales_invoice:create.
5. Start with polling. With ADDONS_PUBLIC_API_URL set to the external HTTPS API base, configure the generated webhook URL in the test dashboard and use the same secret token. Subscribe to payment_paid. Do not share the URL or token. If dashboard verification needs a separate verification code, keep polling enabled and use polling-only mode until onboarding has been confirmed. The verification-code flow has not been exercised.
6. Select a posted SAR invoice with at least SAR 1 outstanding. Create a test link. The expiry defaults to one day. The vendor receives the invoice number, random link reference, outstanding amount, currency and expiry. The worker checks up to 20 open links per poll. Use Sync now on the connection to request an earlier check.

## Recovery

- A key mismatch, missing vault key or invalid licence blocks activation. Check test mode, the tenant and the licensed capability. Never paste keys into a ticket.
- Rejected notifications require a matching secret, test environment and a supported payment event. Check the dashboard URL and enabled events, then run sync. Rotate exposed URLs and tokens.
- A creation timeout or invalid response may leave a hosted invoice. Do not blindly reissue. Look up the bracketed link reference in the merchant dashboard. NEEDS_REVIEW blocks automatic reissue. A stale reservation is moved to review on sync after ten minutes. Escalate ambiguous results for manual reconciliation. Do not edit accounting records.
- A late, mismatched or refunded payment is never booked. Review the vendor invoice, amount, currency and payment ID in the test account. A cancellation must be confirmed by the provider.
- Disable new activity by unsetting ADDONS_MOYASAR on both processes. Cancel outstanding hosted invoices first. Retain the tables and vault key.

## Verification and gaps

Tests use generated fixture identities and injected or mocked HTTP. Real dashboard activation, allowlisted egress, provider URL shape, verification codes and late payments need provider sandbox validation. No live-mode switch is available. A separate release must implement and validate production receipt posting, credit-note refunds, statements, settlement imports, reconciliation and accountant-approved fee/VAT treatment. Do not use production credentials.

Official references reviewed 2026-12-15

- [Create invoice](https://docs.moyasar.com/api/invoices/01-create-invoice)
- [Cancel invoice](https://docs.moyasar.com/api/invoices/06-cancel-invoice)
- [Webhook envelope](https://docs.moyasar.com/api/other/webhooks/webhook-reference)
- [Payment idempotency](https://docs.moyasar.com/api/idempotency)

The creation request uses a description reference because the invoice input schema does not promise metadata propagation or payment-style given_id. Database reservation precedes the non-retried POST. The verified payment must match the scoped vendor invoice ID, reference, currency and amount. If payment metadata lacks the reference, retrieve the invoice and check that the payment belongs to it.
