import { isAxiosError } from "axios";

// The stable machine-readable code of the one API error shape (docs/07-API-RULES.md §4).
export function apiErrorCode(error: unknown): string | null {
  if (!isAxiosError(error)) return null;
  const data = error.response?.data as { error?: { code?: unknown } } | undefined;
  return typeof data?.error?.code === "string" ? data.error.code : null;
}
