# ADDON-14 · Integration Relay — design note (no code)

**Status:** proposal; nothing is built. Needed only for vendors that allow one webhook/OAuth URL per partner app
(Salla, Zid public apps, open banking). Each vendor's exact rules must be re-checked in their current documentation.

## Responsibilities

1. Receive the vendor's webhook, verify the vendor signature (the relay holds the partner app secret).
2. Map store id → deployment, store the raw event, forward it, retry until acknowledged.
3. Receive the OAuth callback and hand the authorization result to the right deployment.

Not its job: parsing business content, accounting, keeping a copy of customer data after delivery.

## Token custody

- **A (recommended): the relay does not keep store tokens.** It exchanges the code and passes the tokens to the
  deployment encrypted to that deployment's public key. A relay breach exposes no store.
- B: the relay keeps tokens and proxies API calls. One breach exposes every customer. Rejected.

Check first whether the vendor needs the partner secret to refresh tokens. If so, the relay needs a refresh
endpoint (pass-through, nothing stored).

## Delivery: pull, not push

Deployments poll `GET /v1/relay/events?after=` over outbound HTTPS and acknowledge. This works behind NAT and needs
no public URL. The mandatory vendor polling already covers a relay outage.

## Security

- Deployment authentication: an Ed25519 key pair per deployment, registered at activation; requests are signed.
- Store id → deployment is bound only through the OAuth flow started by that deployment (signed, single-use,
  expiring `state`). Never from a value typed by a user.
- The relay signs each forwarded event; the deployment verifies it before the inbox.
- Cross-customer delivery is the worst failure: it is the isolation test the relay must have.
- Payloads encrypted at rest, deleted on acknowledgement or after 7 days. Personal data passes through Osama's
  infrastructure, so the data-sharing text and PDPL position must be reviewed before launch.

## Failure behaviour

| Failure | Result |
|---|---|
| Relay down | Vendor retries; deployments catch up through vendor polling |
| Deployment offline | Events wait; after 7 days they are dropped and polling reconciles |
| Bad signature | Rejected, counted, alert on a spike |

## Effort and cost (rough, unverified)

2–3 weeks to build with tests, plus operations forever (monitoring, key rotation, on-call). Running cost is one
small service and database: assume roughly USD 20–60 per month; get a real quote before deciding.

## Recommendation

One private app per customer for the first customers (no relay). Build the relay before a public app-store listing.
