# Epic WTQ — Wathq company data

Depends on: ADDON Phase 1. Branch prefix `feat/addon-wathq-*`.

---

### WTQ-1 · Wathq trial account, sandbox URL and OpenAPI files
**Type:** Task · **Priority:** High · **Estimate:** 1 SP · **Depends on:** — · **Labels:** credentials, osama

**User story:** As the developer, I need a Wathq trial key and the official OpenAPI files, so that the adapter is generated
from the real contract.

**How (Osama):** https://wathq.sa/register → choose the free Trial package (30 queries / 30 days) → copy the API key
into `.env` (`WATHQ_API_KEY`). On each service page (Commercial Registration, National Address) use "Download OpenAPI
file" and save under `docs/vendor/wathq/` (official files, kept for reference).
**Acceptance criteria:** one `GET /status/{id}` call succeeds; the sandbox base URL (if different) is written in README.

---

### WTQ-2 · Wathq adapter (BusinessRegistryPort + AddressDirectoryPort)
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** WTQ-1, ADDON-2, ADDON-5

**User story:** As the ERP, I want a Wathq adapter that returns company and address data in our own model, so that the
party screen never depends on Wathq field names.

**Scope**
- Types generated or hand-written from the downloaded OpenAPI (no runtime dependency on a generator).
- `lookupCompany(crNationalNumber, depth: BASIC|FULL)`, `checkStatus`, `listBranches`, `nationalAddressByCr`.
- Map to `RegistryCompany { legalNameAr, legalNameEn, status (ACTIVE|SUSPENDED|STRUCK_OFF|EXPIRED|UNKNOWN), entityType,
  capital: Money|null, issueDate, hqCity, hasEcommerce, isMain, mainCrNationalNumber }` and `NationalAddress`.
- Store `THIQAH-API-ApiMsgRef` on every result. Errors: 404 → `NOT_FOUND`, 401/403 → `AUTH_FAILED`, 429 → `RATE_LIMITED`.

**Acceptance criteria:** contract suite on recorded fixtures; Arabic names round-trip without mojibake; status mapping
covers every enum value in the spec (unknown → `UNKNOWN`, never a crash).

---

### WTQ-3 · Fill a customer or supplier from the CR
**Type:** Story · **Priority:** High · **Estimate:** 5 SP · **Depends on:** WTQ-2, decision "account ownership"

**User story:** As a salesperson creating a customer, I want to type the CR number and get the official name and address,
so that invoices carry correct legal data and I stop retyping.

**Scope**
- Migration: party columns + `registry_snapshots`.
- `POST /v1/parties/registry-lookup` (permission `party:create|update`, add-on guard) → preview diff.
- `PartyFormDialog`: CR field (10-digit validation, starts with 7 for national number), "Fetch" button, diff table with
  per-field checkboxes, "Apply".
- Cache: same CR within cache period → snapshot, no paid call; UI shows "from cache, fetched on …".

**Acceptance criteria**
- Given a valid CR, the preview shows legal name AR/EN, status and national address; applying fills the party and
  writes one audit row with the Wathq message reference.
- Given a struck-off CR, the form shows a red warning and still allows saving (business decision stays with the user).
- A second lookup of the same CR within 30 days makes no external call (test with fake adapter call counter).

---

### WTQ-4 · CR status watch and alerts
**Type:** Story · **Priority:** Medium · **Estimate:** 3 SP · **Depends on:** WTQ-3

**User story:** As a credit controller, I want to be warned when a customer's CR is no longer active, so that I stop
selling on credit to it.

**Acceptance criteria:** monthly job checks parties with a CR and recent activity; status change → notification + badge on
party and on new sales documents for that party; job respects the monthly budget cap.

---

### WTQ-5 · Usage meter and budget cap
**Type:** Story · **Priority:** Medium · **Estimate:** 2 SP · **Depends on:** WTQ-3

**User story:** As an admin paying for Wathq queries, I want to see and cap usage, so that a mistake never costs thousands.

**Acceptance criteria:** counter per month per endpoint with estimated cost (prices from config, not hard-coded);
cap reached → lookups refused with `BUDGET_EXCEEDED` (cache still works).

---

### WTQ-6 · Company seller profile from Wathq
**Type:** Story · **Priority:** Low · **Estimate:** 2 SP · **Depends on:** WTQ-3

**User story:** As an admin onboarding ZATCA, I want our own seller profile filled from our CR, so that the e-invoice
seller data is correct from day one.

**Acceptance criteria:** same preview/apply flow on `CompanyDetails`; ZATCA seller address fields filled; audited.
