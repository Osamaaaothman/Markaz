import type { PaymentDetail } from "@erp/core";
import { paymentToPdfHtml } from "./payment-export.js";

const payment: PaymentDetail = {
  id: "payment", direction: "PAYMENT", number: "PAY-01", partyId: "supplier",
  counterpartyKind: "SUPPLIER", partyName: "Supplier", partyNameAr: null,
  paymentDate: "2026-01-01", amount: "10000.0000", allocated: "0.0000", unallocated: "10000.0000",
  currency: "SAR", method: "BANK_TRANSFER", reference: null,
  counterAccountId: "ap", counterAccountCode: "2100", counterAccountName: "Payables", counterAccountNameAr: null,
  cashAccountCode: "1100", cashAccountName: "Bank", cashAccountNameAr: null, notes: null,
  bankFee: "10.0000", bankFeeTax: "1.5000", bankFeeTaxRate: "15.0000", bankFeeTaxCodeId: "tax",
  journalEntryId: "je", allocations: [], fromPointOfSale: false, voidedAt: null,
  reversesPaymentId: null, reversedByPaymentId: null,
};

describe("bank payment PDF", () => {
  it.each(["en", "ar"] as const)("prints the fee, tax and bank withdrawal separately in %s", async (language) => {
    const html = await paymentToPdfHtml({ language, companyName: "Co", payment, journal: { number: "JE-01", currency: "SAR", lines: [] } });
    expect(html).toContain("10000.00 SAR");
    expect(html).toContain("10.00 SAR");
    expect(html).toContain("1.50 SAR");
    expect(html).toContain("15%");
    expect(html).toMatch(/<tr class="grand-total"><th>[^<]+<\/th><td class="amount">10011\.50 SAR<\/td>/);
  });
});
