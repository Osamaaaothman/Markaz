| POS-26 Return without receipt | won't build (2026-12-08) | the original sale must be found || POS-11 NearPay | deferred (2026-12-08) | typed approval codes for now; port and adapter unwired |# POS status (branch `claude/pos-3a6e09`, not pushed)

| Task | State | Note |
|---|---|---|
| POS-1 ADR and data model | done | ADR-0006, migration `20261210090000_pos` |
| POS-2 Open/close session | done | blind close, variance posting |
| POS-3 Cashier screen | done | scan, search, categories, hold, customer, AR/EN |
| POS-4 Payments | done | cash, external card with approval code, split |
| POS-5 Receipt and drawer | partial | print agent + browser fallback; unverified on hardware |
| POS-6 Returns and exchanges | done | exchange is a return followed by a new sale |
| POS-7 Permissions and manager PIN | done | |
| POS-8 X/Z reports, dashboard | done | PDF and CSV |
| POS-9 Catalogue cache | done | IndexedDB with delta refresh; no performance measurement on a large catalogue |
| POS-10 Scale barcodes | done | one rule editable in the UI |
| POS-11 NearPay | blocked | port and adapter written; credentials and package needed |
| POS-12 Multi-register | done | register per device, cashier assignment |
| POS-13 E2E and hardware | partial | integration test of a whole shift; no hardware pass, no browser e2e suite |
| POS-14 Offline signing | not built | decision A (online-only) |
| POS-15 Promotions | done | percent, amount, buy-X-get-Y, quantity price, schedule |
| POS-16 Loyalty | partial | earning only; redemption blocked |
| POS-17 Gift cards | blocked | accounting decision |
| POS-18 Held orders / layaway | partial | held orders done; layaway deposits not built |
| POS-19 Customer display | done | second window on the same computer |
| POS-20 Phone lookup | done | |
| POS-21 Cashier reports | done | |
| POS-22 Stock at the till | done | transfer request is a note, no stock movement |
| POS-23 End-of-day email | done | queued through the outbox; delivery not tested |
| POS-24 Kiosk / keyboard | partial | function keys and full screen; no locked kiosk mode |
| POS-25 Digital receipt | partial | public link page; no printed QR of the link |
| POS-26 Return without receipt | blocked | tax treatment |
| POS-R1..R3 Restaurant | not built | ADR-0007 (proposed) |
| Price lists (NEXT-3) | other branch | till prices through `PosPriceProvider` |
