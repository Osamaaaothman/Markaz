# 04 — SPL National Address API (address search and verification)

Add-on key: `spl-address` · Capability: `AddressDirectoryPort` · Entitlement: `addon.address` (or bundled with Wathq — B2)

## Why, when Wathq already returns an address

Wathq returns the national address **of a commercial registration**. Many buyers are individuals or establishments
whose address you need without a CR (B2C deliveries, simplified invoices with a buyer address, employees). Saudi Post's
own API searches and verifies **any** address. It is the second adapter of `AddressDirectoryPort`, which justifies
the port.

## What the customer gets

- Address fields with **search-as-you-type** (city → district → street) and a "Verify" check on building number /
  postal code / additional number before a B2B invoice is issued.
- A pre-flight warning on standard (B2B) invoices whose buyer address is not verified (it does not block; ZATCA
  validation remains the authority).

## Verified facts (2026-12-08)

- Portal https://api.address.gov.sa — free developer registration (https://api.address.gov.sa/signup).
- Endpoints listed: Free Text Search, Fixed Search, Bulk Search, Verify an Address, Address Geocode, POIs, Address By
  Phone; Lookups: Regions, Cities, Districts. https://api.address.gov.sa/apidocumentation
- **Verify**: `GET https://apina.address.gov.sa/NationalAddress/v3.1/address/address-verify` with `Buildingnumber`,
  `Zipcode`, `Additionalnumber`, `language=A|E`, `format=JSON`, `encode=utf8` (default encoding is windows-1256 —
  always send utf8), `api_key`. Returns `addressfound` true/false only. https://api.address.gov.sa/verifyanaddress
- **Fixed search**: `.../address/address-fixed-params` with `cityid, cityname, districtname, streetname,
  Buildingnumber, Zipcode, Additionalnumber, page`; returns `BuildingNumber, Street, District, City, PostCode,
  AdditionalNumber, RegionName, Latitude, Longitude, CityId, DistrictID`, 10 per page. https://api.address.gov.sa/fixedsearch
- Quotas: Starter = **5 calls/min, 100 calls/week**; Unlimited needs administrator approval. 403 = quota reached,
  401 = bad/expired key.
- Not verified: paid prices, whether the key can be sent as a header instead of the query string, sandbox.

## Design notes

- The API key travels in the **query string** → the runtime's redaction must mask `api_key` in logged URLs.
- With 100 calls/week, the add-on must cache lookups (regions/cities/districts cached for 30 days, searches per text
  for 24 h) and debounce the search box (≥ 3 characters, 400 ms).
- Verification is advisory. A `false` never blocks posting; it shows a warning and is recorded on the party.

## Where it touches the project

`packages/integrations/spl-address/**`; `apps/web/src/features/parties/PartyFormDialog.tsx` (address autocomplete);
sales invoice pre-flight (`scripts/check-invoice-preflight.mjs` area / invoice form) for the B2B warning;
`parties.address_verified_at`, `address_verified_source` columns.
