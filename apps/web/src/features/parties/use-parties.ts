import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

export const PARTY_KINDS = ["SUPPLIER", "CUSTOMER", "CUSTOMER_SUPPLIER", "COMPANY", "PERSON", "EMPLOYEE", "OTHER"] as const;
export type PartyKind = (typeof PARTY_KINDS)[number];

export interface PartySummary {
  readonly id: string;
  readonly ref: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly kind: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly vatNumber: string | null;
  readonly commercialRegistration: string | null;
  readonly streetName: string | null;
  readonly additionalStreetName: string | null;
  readonly buildingNumber: string | null;
  readonly additionalNumber: string | null;
  readonly district: string | null;
  readonly city: string | null;
  readonly postalCode: string | null;
  readonly countryCode: string | null;
  readonly isActive: boolean;
}

interface PartyListPage {
  readonly data: readonly PartySummary[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

export interface PartyFilter {
  readonly q: string;
  readonly kind: PartyKind | null;
  readonly recordId?: string;
  readonly includeInactive: boolean;
}

export interface CreatePartyPayload {
  readonly name: string;
  readonly nameAr?: string;
  readonly kind: PartyKind;
  readonly phone?: string;
  readonly email?: string;
  readonly vatNumber?: string;
  readonly commercialRegistration?: string;
  readonly streetName?: string;
  readonly additionalStreetName?: string;
  readonly buildingNumber?: string;
  readonly additionalNumber?: string;
  readonly district?: string;
  readonly city?: string;
  readonly postalCode?: string;
  readonly countryCode?: string;
}

// null clears an optional detail; a field left out is kept.
export interface UpdatePartyPayload {
  readonly name?: string;
  readonly nameAr?: string | null;
  readonly kind?: PartyKind;
  readonly phone?: string | null;
  readonly email?: string | null;
  readonly vatNumber?: string | null;
  readonly commercialRegistration?: string | null;
  readonly streetName?: string | null;
  readonly additionalStreetName?: string | null;
  readonly buildingNumber?: string | null;
  readonly additionalNumber?: string | null;
  readonly district?: string | null;
  readonly city?: string | null;
  readonly postalCode?: string | null;
  readonly countryCode?: string | null;
  readonly isActive?: boolean;
}

function listParams(filter: PartyFilter, cursor?: string): Record<string, string> {
  const q = filter.q.trim();
  return {
    limit: "50",
    ...(q ? { q } : {}),
    ...(filter.kind ? { kind: filter.kind } : {}),
    ...(filter.recordId ? { recordId: filter.recordId } : {}),
    ...(filter.includeInactive ? { includeInactive: "true" } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

// The Parties screen: server-side search and filter, "load more" by cursor (docs/07 §6).
export function useParties(filter: PartyFilter) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["parties", "list", filter],
    queryFn: async ({ pageParam }) =>
      (
        await apiClient.get<PartyListPage>("/v1/parties", {
          params: listParams(filter, pageParam),
        })
      ).data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 30_000,
    enabled: can("party:read"),
  });
}

// Filter before pagination so employee rows cannot crowd out customer/supplier matches.
export function usePartySearch(q: string, excludeEmployees = false, kind?: PartyKind) {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["parties", "search", q.trim(), excludeEmployees, kind],
    queryFn: async () =>
      (
        await apiClient.get<PartyListPage>("/v1/parties", {
          params: {
            ...listParams({ q, kind: kind ?? null, includeInactive: false }),
            ...(excludeEmployees ? { excludeEmployees: "true" } : {}),
          },
        })
      ).data.data,
    staleTime: 30_000,
    enabled: can("party:read"),
  });
}

export interface CreatePartyResult extends PartySummary {
  readonly accountCode: string | null;
  readonly accountCodes?: readonly string[];
}

export function useCreateParty() {
  const qc = useQueryClient();
  return useMutation({
    meta: { feedback: "dialog" },
    mutationFn: async (payload: CreatePartyPayload) => (await apiClient.post<CreatePartyResult>("/v1/parties", payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["parties"] });
      void qc.invalidateQueries({ queryKey: ["chartOfAccounts"] });
    },
  });
}

export function useUpdateParty(partyId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdatePartyPayload) =>
      (await apiClient.patch<PartySummary>(`/v1/parties/${partyId}`, payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["parties"] });
      // The chart shows each linked account's party name.
      void qc.invalidateQueries({ queryKey: ["chartOfAccounts"] });
    },
  });
}
