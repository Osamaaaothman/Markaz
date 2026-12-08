// Official company data. Read-only. Invariants a caller can rely on:
// - lookups may cost money per call: callers cache results and ask for FULL only on request;
// - null means the registry has no such number; failures throw IntegrationError.
import type { AddonAdapter, AdapterContext } from "../adapter.js";

export interface RegisteredBusiness {
  readonly nationalNumber: string;
  readonly registrationNumber: string | null;
  readonly name: string;
  readonly status: "ACTIVE" | "SUSPENDED" | "CANCELLED" | "UNKNOWN";
  readonly entityType: string | null;
  readonly issuedOn: string | null; // YYYY-MM-DD
  readonly city: string | null;
}

export interface BusinessRegistryPort extends AddonAdapter {
  lookupBusiness(ctx: AdapterContext, number: string, options: { readonly language: "ar" | "en"; readonly detail: "BASIC" | "FULL" }): Promise<RegisteredBusiness | null>;
  checkStatus(ctx: AdapterContext, number: string): Promise<RegisteredBusiness["status"] | null>;
}
