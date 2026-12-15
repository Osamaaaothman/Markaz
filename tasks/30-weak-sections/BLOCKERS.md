# Decisions needed

## WEAK-3 ZATCA simulation
What: Fatoora Simulation account and OTP; D-VOID-2; one EGS unit per branch or per device.
Why: onboarding and clearance cannot be exercised or archived without them. The official guideline confirms 24 hours from issuance for simplified invoices and related notes. See the December 15 integration notes.
How: Fatoora portal (Simulation) > onboard new solution > generate OTP, enter it on the ZATCA settings page.
Blocking: yes.

## WEAK-4 backup target
What: where off-site copies go, retention, and whether point-in-time recovery is required.
Options: A) nightly script + off-site object storage (simple, up to 24 h loss). B) managed PITR / WAL archiving (small loss, depends on hosting). Recommendation: B where the host offers it.
Blocking: yes for off-site and PITR only.

## WEAK-5 alerts
What: channel (email or WhatsApp) and whether a metrics exporter dependency is allowed.
Recommendation: email first, polling /health/status, no new dependency.
Blocking: yes for alert delivery.

## WEAK-6 activation service
Decided by Osama (relayed): Ed25519 private key is a restricted secret in the Activation Service, second key id for rotation, licence format from `claude/addon-platform-f5d549`.
What: that branch must be merged before the service is built here.
Blocking: yes.

## WEAK-15 email
What: provider credentials and a test inbox; see docs/QUOTATION-EMAIL.md.
Blocking: yes for the real send only.

## Accountant
Control-account override (WEAK-1), mandatory tax invoice attachment (WEAK-12), and docs/review-register.md.
Blocking: no.
