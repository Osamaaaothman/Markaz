// National addresses. Read-only and advisory: a failed verification never blocks posting.
// A directory offers the operations its vendor has, declared in `features`; calling another throws
// IntegrationError("UNSUPPORTED") (Wathq looks up by registration, SPL searches and verifies).
import type { AddonAdapter, AdapterContext } from "../adapter.js";

export interface NationalAddress {
  readonly buildingNumber: string;
  readonly street: string;
  readonly district: string;
  readonly city: string;
  readonly postalCode: string;
  readonly additionalNumber: string;
  readonly region: string | null;
}

export interface AddressDirectoryPort extends AddonAdapter {
  readonly features: { readonly byRegistration: boolean; readonly search: boolean; readonly verify: boolean };
  findByRegistration(ctx: AdapterContext, number: string, language: "ar" | "en"): Promise<readonly NationalAddress[]>;
  search(ctx: AdapterContext, text: string, language: "ar" | "en"): Promise<readonly NationalAddress[]>;
  verify(ctx: AdapterContext, address: Pick<NationalAddress, "buildingNumber" | "postalCode" | "additionalNumber">): Promise<boolean>;
}
