import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";

export interface Pack {
  name: string;
  unitCode: string | null;
  price: string | null;
  barcode: string | null;
  ratio: string;
  factor: string;
}
export interface ItemGroup {
  id: string;
  name: string;
  parentId: string | null;
}
export interface ItemSummary {
  readonly units?: Pack[];
  readonly groupId?: string | null;
  readonly id: string;
  readonly ref: string;
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly unit: string;
  readonly unitCode: string | null;
  readonly reorderPoint: string;
  readonly isActive: boolean;
  // Id of the current picture (changes when it is replaced), or null.
  readonly pictureId: string | null;
}

interface ItemListPage {
  readonly data: readonly ItemSummary[];
  readonly pageInfo: { readonly hasMore: boolean; readonly nextCursor: string | null };
}

export interface ItemFilter {
  readonly groupId?: string;
  readonly groupScope?: "direct";
  readonly q: string;
  readonly recordId?: string;
  readonly includeInactive: boolean;
}

export interface CreateItemPayload {
  readonly code: string;
  readonly name: string;
  readonly nameAr?: string;
  readonly unit: string;
  readonly unitCode?: string;
  readonly groupId?: string | null;
  readonly units?: Omit<Pack, "factor">[];
  readonly reorderPoint?: string;
}

export interface UpdateItemPayload {
  readonly name?: string;
  readonly nameAr?: string | null;
  readonly unit?: string;
  readonly unitCode?: string | null;
  readonly groupId?: string | null;
  readonly units?: Omit<Pack, "factor">[];
  readonly reorderPoint?: string;
  readonly isActive?: boolean;
}

function listParams(filter: ItemFilter, cursor?: string): Record<string, string> {
  const q = filter.q.trim();
  return {
    limit: "50",
    ...(filter.groupId ? { groupId: filter.groupId } : {}),
    ...(filter.groupScope ? { groupScope: filter.groupScope } : {}),
    ...(q ? { q } : {}),
    ...(filter.recordId ? { recordId: filter.recordId } : {}),
    ...(filter.includeInactive ? { includeInactive: "true" } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

export function useItems(filter: ItemFilter, enabled = true) {
  const { can } = usePermissions();
  return useInfiniteQuery({
    queryKey: ["items", "list", filter],
    queryFn: async ({ pageParam }) =>
      (await apiClient.get<ItemListPage>("/v1/items", { params: listParams(filter, pageParam) }))
        .data,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.pageInfo.nextCursor ?? undefined,
    staleTime: 30_000,
    enabled: enabled && can("item:read"),
  });
}

export interface ItemGroupCount {
  readonly groupId: string | null;
  readonly count: number;
}

export function useItemGroupCounts(query: string, includeInactive: boolean, enabled: boolean) {
  const { can } = usePermissions();
  const q = query.trim();
  return useQuery({
    queryKey: ["items", "group-counts", q, includeInactive],
    queryFn: async ({ signal }) =>
      (
        await apiClient.get<ItemGroupCount[]>("/v1/item-groups/counts", {
          signal,
          params: { ...(q ? { q } : {}), ...(includeInactive ? { includeInactive: "true" } : {}) },
        })
      ).data,
    staleTime: 30_000,
    enabled: enabled && can("item:read"),
  });
}

// Every active item, for a document line's item picker.
export function useAllItems() {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["items", "all"],
    queryFn: async () => {
      const items: ItemSummary[] = [];
      let cursor: string | null = null;
      do {
        const page: ItemListPage = (
          await apiClient.get<ItemListPage>("/v1/items", { params: { limit: "100", cursor } })
        ).data;
        items.push(...page.data);
        cursor = page.pageInfo.nextCursor;
      } while (cursor);
      return items;
    },
    staleTime: 60_000,
    enabled: can("item:read"),
  });
}

export function useCreateItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateItemPayload) =>
      (await apiClient.post<ItemSummary>("/v1/items", payload)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["items"] }),
  });
}

export function useUpdateItem(itemId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdateItemPayload) =>
      (await apiClient.patch<ItemSummary>(`/v1/items/${itemId}`, payload)).data,
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["items"] }),
  });
}

export function useGroups() {
  const { can } = usePermissions();
  return useQuery({
    queryKey: ["items", "groups"],
    queryFn: async () => (await apiClient.get<ItemGroup[]>("/v1/item-groups")).data,
    enabled: can("item:read"),
  });
}
export function useSaveGroup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...body }: ItemGroup) =>
      (id
        ? await apiClient.patch<ItemGroup>("/v1/item-groups/" + id, body)
        : await apiClient.post<ItemGroup>("/v1/item-groups", body)
      ).data,
    onSuccess: () => qc.invalidateQueries({ queryKey: ["items"] }),
  });
}
