# Epic OB — Bank feeds (research first)

Depends on: NEXT-2 (bank reconciliation with file import) for any build task.

---

### OB-1 · Eligibility and commercial spike (Lean and Tarabut)
**Type:** Spike · **Priority:** Low · **Estimate:** 2 SP · **Labels:** research, osama

**User story:** As Osama, I want to know whether I am allowed to offer bank feeds in Saudi Arabia and what it costs, so that
I do not build something I cannot sell.

**How (Osama):** request sandbox access at https://www.portal.tarabut.com and from Lean (https://leantech.me) and ask the
questions listed in README "Not verified".
**Deliverable:** decision note: eligibility, contract, per-connection price, credential ownership, banks live in KSA.

---

### OB-2 · Sandbox proof of concept (only if OB-1 is positive)
**Type:** Spike · **Priority:** Low · **Estimate:** 3 SP · **Depends on:** OB-1

**Deliverable:** script that obtains a token, creates a consent, links a sandbox bank account and lists 30 days of
transactions; fixtures saved; `BankFeedPort` draft reviewed against both vendors.

---

### OB-3 · Bank feed adapter and import into reconciliation (only if OB-1 is positive)
**Type:** Story · **Priority:** Low · **Estimate:** 13 SP · **Depends on:** OB-2, ADDON-14, NEXT-2

**User story:** As an accountant, I want bank transactions to appear in the reconciliation screen automatically, so that I
reconcile daily instead of monthly.

**Acceptance criteria:** transactions land in the same `bank_statement_lines` table that file import fills, deduplicated by
the provider transaction id; consent expiry is shown 7 days ahead with a re-link button; revoking consent stops imports.
