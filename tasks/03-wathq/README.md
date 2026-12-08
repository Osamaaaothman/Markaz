# 03 — Wathq (official company data: commercial registration + national address)

Add-on key: `wathq` · Capabilities: `BusinessRegistryPort` + `AddressDirectoryPort` · Entitlement: `addon.wathq`

## What the customer gets

- **Type a CR / unified number → the customer or supplier card fills itself** from the Ministry of Commerce: legal
  name (AR/EN), status, entity type, capital, issue date, headquarters city, e-commerce flag, branches.
- **National address filled from the CR** (Wathq SPL National Address endpoint) — building number, street, district,
  city, postal code, additional number. These are exactly the buyer-address fields a ZATCA **standard (B2B)** invoice
  needs, which today users type by hand and get wrong.
- **Status watch**: a monthly job re-checks the status of active customers/suppliers (the `/status` call is listed at
  0.00 SAR) and warns when a CR is suspended, struck off or expired — before you sell on credit to a closed company.
- **Onboarding**: the company's own seller profile (Settings → Company, ZATCA seller data) can be filled the same way.

## Verified facts (read 2026-12-08 in the browser from https://wathq.sa)

- Services listed: Commercial Registration (new legislation), Company Contract, Ministry of Investment (foreign
  investors), National Address (Saudi Post | SPL), Power of Attorney, Real Estate Deeds, Drug Information.
  https://wathq.sa/apis
- Commercial Registration API **v6.14.0**, OpenAPI 2.0, base `https://api.wathq.sa/commercial-registration`,
  auth = API key in header **`apiKey`**. Endpoints: `GET /fullinfo/{id}`, `/info/{id}`, `/branches/{id}`, `/status/{id}`,
  `/capital/{id}`, `/managers/{id}`, `/owners/{id}`, `/crNationalNumber/{id}`, `/beneficiary/{id}`; optional query
  `language=ar|en`. `{id}` is the **CR national number** (the 700… unified number); the old CR number works only for
  struck-off records. Response headers `THIQAH-API-ApiMsgRef`, `THIQAH-API-ClientMsgRef` (store them for support).
  https://wathq.sa/apis/commercial-registration-new-legislation (spec downloadable from the page)
- `fullInfo` top-level fields include: `crNationalNumber, crNumber, versionNo, name, nameLangId, crCapital,
  companyDuration, isMain, issueDateGregorian, issueDateHijri, mainCrNationalNumber, inLiquidationProcess,
  hasEcommerce, headquarterCityId, headquarterCityName, isLicenseBased, entityType, status` (+ nested objects).
- National Address via Wathq: base `https://api.wathq.sa/spl/national/address`, `GET /info/{crNumber}`.
- Plans: **Trial — free, 30 days, 30 queries, all services, 5 req/s**; Prepaid from 5,000 SAR; Enterprise on request.
  Prices per successful query (prepaid): full CR 12.00, basic CR 5.00, status 0.00, branches 5.00, related 5.00 SAR.
  https://wathq.sa/pricing
- The site footer advertises a "Sandbox"; its exact base URL was not visible without an account **(verify in WTQ-1)**.

## Commercial model — who pays Wathq?

Wathq bills per query against **an account and API key**. Two options:

```
DECISION NEEDED — Wathq account ownership
Options:  A) Bring your own key: each customer subscribes to Wathq and pastes its key (no money flows through Osama)
          B) Osama holds one prepaid account and resells queries (needs a central proxy to protect the key,
             usage metering and invoicing; the key can never be shipped inside customer deployments)
          Recommendation: A for v1 — simple, legal, no key distribution. B only with the Integration Relay (ADDON-14).
Blocking: yes for WTQ-3
```

## Cost control (important — every call costs money)

- Default lookup uses **basic info (5 SAR)**; "full data" (12 SAR) only when the user clicks "More details".
- Results cached in `registry_snapshots` (per company, per CR, per endpoint) for a configurable period (default 30
  days); a second lookup of the same CR within the period costs nothing.
- Status watch uses only `/status` (0.00 SAR at the time of reading — **re-check price before enabling by default**).
- Per-company monthly budget cap (number of paid queries); the UI shows queries used this month.

## Where it touches the project

| Area | File | Change |
|---|---|---|
| Ports | `business-registry.port.ts`, `address-directory.port.ts` | new (ADDON-2) |
| Adapter | `packages/integrations/wathq/**` | new |
| Domain | `packages/core/src/parties/party.service.ts` | new "apply registry data" use case (fields user confirms) |
| Schema | `parties`: `cr_national_number`, `cr_status`, `cr_checked_at`, `entity_type`; new `registry_snapshots` | migration |
| ZATCA | `apps/api/src/compliance/zatca-invoice-mapper.ts` | reads the (now verified) buyer address — no logic change |
| Company | `packages/core/src/setup/company-settings.service.ts`, `apps/web/src/features/settings/CompanyDetails.tsx` | "Fill from Wathq" |
| Web | `apps/web/src/features/parties/PartyFormDialog.tsx` | CR field + lookup button + diff preview |
| Jobs | `registry.status-watch` monthly | new |

## Rules

- **Never overwrite silently.** The lookup shows a side-by-side "current vs Wathq" preview; the user ticks which
  fields to apply. Applied changes are audited with the Wathq message reference.
- Snapshot keeps the raw response (personal data: owners/managers are **not** fetched by default — PDPL; only on an
  explicit click with `party:read_sensitive` permission).
- Lookups are interactive (5 s timeout), never inside a DB transaction.
