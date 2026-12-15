# Epic SHIP — OTO shipping

Depends on: ADDON Phase 1. Lower priority than payments, Wathq, WhatsApp and e-commerce.

---

### SHIP-1 · OTO demo account and discovery spike
**Type:** Spike · **Priority:** Low · **Estimate:** 2 SP · **Labels:** credentials, osama

**How (Osama):** request the free API demo account from https://tryoto.com/api-integration → dashboard Settings → API
Integrations → copy the refresh token into `.env` (`OTO_REFRESH_TOKEN`).
**Deliverable:** fixtures (token, createOrder, delivery fee, createShipment, label, tracking, webhook event), webhook
security model, plan requirements; `ShippingCarrierPort` draft.

---

### SHIP-2 · OTO adapter
**Type:** Story · **Priority:** Low · **Estimate:** 8 SP · **Depends on:** SHIP-1

**User story:** As the ERP, I want a shipping adapter that books shipments and returns labels and tracking in our own
model, so that a direct carrier can be added later.

**Acceptance criteria:** access token cached and refreshed under a lock; contract suite on fixtures; sandbox smoke
creates a shipment and fetches its label.

---

### SHIP-3 · Ship from a delivery note
**Type:** Story · **Priority:** Low · **Estimate:** 8 SP · **Depends on:** SHIP-2

**User story:** As a warehouse clerk, I want to book a courier and print the label from the delivery note, so that I stop
copying addresses into the courier website.

**Acceptance criteria:** rates shown (carrier, price, ETA); booking stores AWB + tracking; label printed via print agent or
PDF; address validation errors shown per field; cancel shipment supported while allowed.

---

### SHIP-4 · Tracking updates and customer notification
**Type:** Story · **Priority:** Low · **Estimate:** 3 SP · **Depends on:** SHIP-3

**Acceptance criteria:** webhook/polling updates status timeline; "delivered" can complete the delivery note (setting);
optional WhatsApp/SMS tracking message through the messaging port.
