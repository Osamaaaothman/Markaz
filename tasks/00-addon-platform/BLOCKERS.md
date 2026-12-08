# Add-on platform — decisions needed

No new third-party npm dependency was added (`zod`, already in the repo, is declared by the contract package).

```
DECISION NEEDED — Licence signing key
What:     Where the Ed25519 private key lives, and the public key to compile into the API.
Why:      apps/api/src/config/license-public-keys.ts is empty, so no production licence is accepted.
How:      Decide the custody, generate the pair there, paste only the PUBLIC key (with a key id) into that file.
Options:  A) Secret store of the Activation Service — issues automatically; a server breach can mint licences
          B) Offline on Osama's machine with an encrypted backup — safest; every licence is signed by hand
          Recommendation: A with a restricted secret and a second key id ready for rotation.
Fallback: LICENSE_DEV_PUBLIC_KEY / LICENSE_DEV_ADDONS outside production; tests use ephemeral keys.
Blocking: yes for selling an add-on, no for building.

DECISION NEEDED — Packaging and prices (B2)
What:     Which add-ons are sold alone, which are bundled, yearly or one-time.
Why:      Entitlement keys and licence validity periods follow from it.
How:      Write the list of products and their periods in docs/01-OPEN-DECISIONS.md.
Options:  A) One entitlement per capability (addon.payments, ...) — simple to explain
          B) Bundles — fewer products, less flexible
          Recommendation: A.
Fallback: The platform accepts any entitlement keys.
Blocking: no for building, yes for selling.

DECISION NEEDED — Central URL for marketplace apps (Salla, Zid, open banking)
What:     Whether Osama hosts an Integration Relay, and where.
Why:      A partner app has one webhook/OAuth URL; every customer runs their own deployment.
How:      Read integration-relay-design.md and choose.
Options:  A) One private app per customer — no central service, manual setup each time
          B) Relay on Osama's infrastructure — one listing, but a service to operate
          Recommendation: A for the first customers, B before a public listing.
Fallback: Platform works with polling and per-deployment webhooks.
Blocking: yes for 07-salla / 08-zid / 09-open-banking.

DECISION NEEDED — Written confirmation of scope and licensing model
What:     Confirm integrations are sold as paid add-ons ahead of Tier 3, with an offline signed licence.
Why:      The README listed both as blocking; they were built on the instruction to build ADDON-1..15.
How:      Say yes, or say what to change, before merging the branch.
Options:  A) Confirm (recommended)  B) Hold the branch
          Recommendation: A — the options recommended in the README are the ones built.
Fallback: The branch stays unmerged.
Blocking: yes for merging.
```
