// Only gate known input errors. The server rechecks changing document states at
// execution, and notes about attachments or printed totals can be advisory.
const invalidInput = new Set([
  "ai.error.INVALID_ARGUMENTS",
  "ai.warn.unbalanced",
  "ai.warn.parentNotGroup",
  "ai.warn.duplicateInvoice",
  "ai.warn.priceVariance",
  "ai.warn.qtyExceedsReceived",
]);

const lookupFailures = new Set([
  "ai.warn.accountNotFound",
  "ai.warn.categoryNotFound",
  "ai.warn.customerNotFound",
  "ai.warn.documentNotFound",
  "ai.warn.parentNotFound",
  "ai.warn.partyNotFound",
  "ai.warn.supplierNotFound",
  "ai.warn.linesInvalid",
]);

export function blockingWarnings(
  preview: { warningKeys?: readonly string[] | undefined },
  dependsOn: readonly string[],
): string[] {
  const keys = new Set(preview.warningKeys);
  const invalidAccount = keys.has("ai.error.ACCOUNT_NOT_POSTABLE") || keys.has("ai.error.ACCOUNT_INACTIVE");
  return [...keys].filter((key) => {
    if (invalidInput.has(key)) return true;
    // A preview may have looked up a literal $ref before the parent was saved.
    // A missing choice is still actionable even when another field is linked.
    if (key === "ai.warn.warehouseRequired") return dependsOn.length === 0 || !keys.has("ai.error.WAREHOUSE_NOT_FOUND");
    if (dependsOn.length === 0) return lookupFailures.has(key);
    if (key === "ai.warn.accountNotFound") return invalidAccount;
    if (key === "ai.warn.linesInvalid") return invalidAccount || keys.has("ai.error.TAX_CODE_REQUIRED") || keys.has("ai.error.DESCRIPTION_REQUIRED");
    return false;
  });
}
