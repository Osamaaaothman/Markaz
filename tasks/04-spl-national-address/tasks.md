# Epic SPL — National Address API

Depends on: WTQ-2 (the `AddressDirectoryPort` exists).

---

### SPL-1 · Developer account and discovery spike
**Type:** Spike · **Priority:** Low · **Estimate:** 1 SP · **Labels:** credentials

**How (Osama):** register at https://api.address.gov.sa/signup, subscribe to the Address and Lookups APIs (Starter),
copy the subscription key into `.env` (`SPL_ADDRESS_API_KEY`).
**Deliverable:** fixtures for verify / fixed search / cities / districts; answers: header auth possible? paid tiers? price?

---

### SPL-2 · SPL adapter (AddressDirectoryPort)
**Type:** Story · **Priority:** Low · **Estimate:** 3 SP · **Depends on:** SPL-1

**User story:** As the ERP, I want a second address source behind the same port, so that address search works for
parties without a CR.

**Acceptance criteria:** address contract suite passes; `encode=utf8` always sent; Arabic city/district names correct;
`api_key` masked in logs (test); 403 mapped to `QUOTA_EXCEEDED`.

---

### SPL-3 · Address autocomplete and verification on the party form
**Type:** Story · **Priority:** Low · **Estimate:** 5 SP · **Depends on:** SPL-2

**User story:** As a user entering a customer address, I want to pick city, district and street from official lists and
verify the building number, so that B2B tax invoices carry a valid national address.

**Acceptance criteria**
- Debounced search, cached lookups, works in AR and EN, RTL correct.
- "Verify" stores `address_verified_at` + source; editing any address field clears it.
- Standard invoice form shows a non-blocking warning when the buyer address is unverified.
- Weekly quota usage visible to admins; at quota the UI falls back to manual entry with a clear message.
