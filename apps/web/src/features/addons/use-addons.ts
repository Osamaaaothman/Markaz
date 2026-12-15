import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { apiClient } from "../../shared/api/client";

// HTTP surface of apps/api/src/addons. Secrets are write-only: the server only says which are set.
export type Environment = "SANDBOX" | "PRODUCTION";
export type InboundMode = "WEBHOOK_AND_POLLING" | "POLLING_ONLY";

export interface Field {
  readonly key: string;
  readonly kind: "secret" | "text" | "select";
  readonly labelKey: string;
  readonly helpKey: string;
  readonly required: boolean;
  readonly options?: ReadonlyArray<{ readonly value: string; readonly labelKey: string }>;
}

export interface Connection {
  readonly id: string;
  readonly environment: Environment;
  readonly status: "DRAFT" | "TESTED" | "ACTIVE" | "DEGRADED" | "SUSPENDED" | "DISCONNECTED";
  readonly inboundMode: InboundMode;
  readonly config: Readonly<Record<string, string>>;
  readonly secrets: Record<Environment, ReadonlyArray<{ key: string; set: boolean; hint: string | null }>>;
  readonly secretsUnreadable: boolean;
  readonly testedAt: Record<Environment, string | null>;
  readonly lastSuccessAt: string | null;
  readonly lastErrorAt: string | null;
  readonly lastErrorCode: string | null;
  readonly version: number;
}

export interface Addon {
  readonly environments: readonly Environment[];
  readonly key: string;
  readonly nameKey: string;
  readonly descriptionKey: string;
  readonly vendor: { readonly name: string; readonly docsUrl: string };
  readonly credentialFields: readonly Field[];
  readonly configFields: readonly Field[];
  readonly webhookSupported: boolean;
  readonly pollingSupported: boolean;
  readonly requiredMappings: readonly string[];
  readonly state: "ACTIVE" | "WARNING" | "READ_ONLY" | "NOT_ENTITLED";
  readonly validUntil: string | null;
  readonly connections: readonly Connection[];
}

export interface Catalog {
  readonly license: { readonly status: "VALID" | "MISSING" | "INVALID" | "DEVELOPMENT" };
  readonly platform: { readonly webhooksAvailable: boolean; readonly encryptionReady: boolean };
  readonly addons: readonly Addon[];
}

export interface Activity {
  readonly events: ReadonlyArray<{ id: string; eventType: string | null; status: string; receivedAt: string }>;
  readonly runs: ReadonlyArray<{ status: string; startedAt: string; itemsSeen: number; itemsHandled: number }>;
}

export interface GoLiveCheck {
  readonly key: string;
  readonly kind: "automatic" | "manual";
  readonly labelKey: string;
  readonly passed: boolean;
}

export interface ExternalReference {
  readonly id: string;
  readonly addonKey: string;
  readonly environment: Environment;
  readonly externalId: string;
  readonly externalUrl: string | null;
}

const ERROR_CODES = new Set([
  "ADDON_NOT_ENTITLED",
  "ADDON_READ_ONLY",
  "CONNECTION_EXISTS",
  "INVALID_FIELDS",
  "KEY_ENVIRONMENT_MISMATCH",
  "ENCRYPTION_KEY_MISSING",
  "SECRETS_UNREADABLE",
  "VERSION_CONFLICT",
  "GO_LIVE_BLOCKED",
  "LICENSE_INVALID",
]);

export function addonErrorKey(error: unknown): string {
  const code = isAxiosError<{ error?: { code?: string } }>(error) ? error.response?.data?.error?.code : undefined;
  return `addons:errors.${code && ERROR_CODES.has(code) ? code : "UNKNOWN"}`;
}

const KEY = ["addons"] as const;

export const useAddonCatalog = () =>
  useQuery({ queryKey: [...KEY, "catalog"], queryFn: async () => (await apiClient.get<Catalog>("/v1/addons/catalog")).data });

export const useActivity = (connectionId: string) =>
  useQuery({
    queryKey: [...KEY, "activity", connectionId],
    queryFn: async () => (await apiClient.get<Activity>(`/v1/addons/connections/${connectionId}/activity`)).data,
    refetchInterval: 10_000,
  });

export const useGoLiveChecks = (connectionId: string, enabled = true) =>
  useQuery({
    enabled,
    queryKey: [...KEY, "golive", connectionId],
    queryFn: async () => (await apiClient.get<GoLiveCheck[]>(`/v1/addons/connections/${connectionId}/go-live`)).data,
  });

export const useWebhookUrl = (connectionId: string) =>
  useQuery({
    queryKey: [...KEY, "webhook", connectionId],
    gcTime: 0,
    queryFn: async () => (await apiClient.get<{ url: string | null }>(`/v1/addons/connections/${connectionId}/webhook-url`)).data.url,
  });

export const useExternalReferences = (entityType: string, entityId: string, enabled: boolean) =>
  useQuery({
    queryKey: [...KEY, "links", entityType, entityId],
    enabled: enabled && entityId !== "",
    queryFn: async () => (await apiClient.get<ExternalReference[]>("/v1/addons/external-links", { params: { entityType, entityId } })).data,
  });

// One mutation for every add-on action; each refreshes what the page shows.
export function useAddonAction<T = unknown>() {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0,
    retry: false,
    mutationFn: async (request: { method: "post" | "put" | "patch" | "delete"; path: string; body?: unknown }) =>
      (await apiClient.request<T>({ method: request.method, url: `/v1/addons/${request.path}`, data: request.body })).data,
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}
