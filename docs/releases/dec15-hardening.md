# Hardening release handoff

## Before integration

- Reconcile the CONTROL flag with the fixed-assets branch's CONTRA flag and call syncControlAccounts on category save. Re-run the accounting and asset integration tests together. Keep the accountant review register open.
- Check the combined schema against a fresh database and a restored copy of the prior release. Preserve the existing sales notes and voucher fields. Confirm the erp_app role exists. Review index build time on production-sized tables.
- Make a fresh encrypted backup using scripts/ops/backup.sh. Include the local attachment directory if used. Store passphrase and key backups separately. Verify the checksum manifest against a trusted copy. Restore only a trusted archive on an isolated host with matching roles, an empty database and empty attachment directory. Compare document contents in addition to the drill's totals. See [PostgreSQL restore](https://www.postgresql.org/docs/17/app-pgrestore.html). A logical dump alone cannot provide [point-in-time recovery](https://www.postgresql.org/docs/17/continuous-archiving.html). Retention, off-site copies, WAL archiving and the one-hour recovery target remain unverified.

## Deployment by the integration owner

1. Pause writers, jobs and outbound notifications. Record the prior image versions and backup location. Check migration status using the deployment migration role.
2. Apply the combined release once using npm run migrate:deploy --workspace=@erp/db with deployment-managed credentials. This branch contributes five migrations in timestamp order on 20261209 from 090000 through 130000. They cover control accounts, document numbering, cash expense supplier VAT, original invoice indexes and invoice email attempts. Never use reset or seed on a live database.
3. Verify migration status, regenerate Prisma in the build, roll out matched API, worker and web images, then check /health/live and /health/ready. As an administrator inspect /health/status. Outbox and invoice ages are company scoped. BullMQ failure and dead-letter counts are installation wide and may overlap. A failed probe means its counts cannot be trusted. No notification channel is configured by this change.
4. Check an existing invoice, numbering, cash VAT, control account permissions and the queue before resuming writers. On failure keep writes paused, preserve logs and failed migration state, and roll back images only if schema compatibility was verified. Restore into an isolated target and reconcile post-backup activity before any cutover.

## Delivery and compliance gates

- Use the existing provider configuration and domain verification procedure in [quotation email](../QUOTATION-EMAIL.md). Verify SPF and DKIM for the sender domain, align DMARC, and check a controlled inbox only with separate approval. SMTP acceptance does not prove delivery. For Resend check the document history for a bounce or complaint. For an uncertain attempt reconcile provider logs before resending.
- The PDF is a visual copy. The separate XML is the electronic document. Standard invoices require cleared XML. Simplified invoices are conservatively held until reporting is accepted in this email flow. Confirm buyer agreement to electronic sharing. The [ZATCA detailed guideline, sections 4.2 and pages 32–33](https://zatca.gov.sa/en/E-Invoicing/Introduction/Guidelines/Documents/E-Invoicing_Detailed__Guideline.pdf) specifies reporting within 24 hours of issuance for simplified invoices and associated notes. Check issuance time directly. Alert ages use local record creation and include pending standard invoices. Investigate at six hours and escalate at 24 hours. Inspect rejections separately.
- Before enabling a live EGS, resolve unit allocation and void policy, obtain a Simulation OTP in the portal, run onboarding and the invoice and note matrix, verify cleared or reported XML, QR and chain continuity, exercise retry and rejection recovery and retain redacted evidence. Never transfer simulation credentials to production. No live activation, alert delivery, provider inbox test or licensing service rollout is part of this change.

## Isolated rehearsal

- Applied the full migration history on PostgreSQL 17. Readiness and dead-letter alerting were checked with a separate Redis queue. Restored an encrypted schema backup and a sample attachment on a disconnected second instance. The business tables were empty at backup time. A second restore was rejected before overwriting the attachment.
- Used local sales-flow fixtures with accepted warnings, rendered Arabic and English invoices via SalesInvoicePdfService and captured the provider request in memory. Verified PDF bytes, cleared and reported XML, duplicate suppression, cross-company history denial and a stale delivered response after a bounce. The committed export test exercises Chromium and the transport with fixture XML. No provider network request or external delivery was performed.
- Chromium component checks with local API responses covered 375px Arabic RTL and 1200px English LTR, history recovery, empty history, invalid recipient, acceptance and bounce. This did not exercise a signed-in production browser.
