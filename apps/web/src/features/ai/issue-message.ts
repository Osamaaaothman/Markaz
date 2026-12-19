import type { TFunction } from "i18next";
import { complianceIssueErrorKey } from "../compliance/issue-error-key";

// Previews carry translation keys. Failed outcomes and tool calls carry the same reasons as codes.
export function issueMessage(t: TFunction, reason: string, fallback = "ai.error.TOOL_FAILED"): string {
  const code = reason.replace(/^ai\.error\./, "");
  const key = complianceIssueErrorKey(code)
    ?? (reason.includes(".") ? reason : /^[a-z]/.test(reason) ? "ai.warn." + reason : "ai.error." + reason);
  return t(key, { defaultValue: t(fallback) });
}
