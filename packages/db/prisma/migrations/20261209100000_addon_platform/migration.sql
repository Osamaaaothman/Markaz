-- Add-on platform (docs/adr/0006). Expand-only: one new nullable column and four new tables.

ALTER TABLE "license_state" ADD COLUMN "license_document" TEXT;

CREATE TABLE "integration_connections" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "addon_key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "environment" TEXT NOT NULL DEFAULT 'SANDBOX',
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "inbound_mode" TEXT NOT NULL DEFAULT 'WEBHOOK_AND_POLLING',
  "config" JSONB NOT NULL,
  "sandbox_secrets_ciphertext" BYTEA,
  "production_secrets_ciphertext" BYTEA,
  "sandbox_tested_at" TIMESTAMP(3),
  "production_tested_at" TIMESTAMP(3),
  "sandbox_run_at" TIMESTAMP(3),
  "webhook_token" TEXT NOT NULL,
  "webhook_verified_at" TIMESTAMP(3),
  "poll_cursor" TEXT,
  "next_poll_at" TIMESTAMP(3),
  "last_success_at" TIMESTAMP(3),
  "last_error_at" TIMESTAMP(3),
  "last_error_code" TEXT,
  "consecutive_failures" INTEGER NOT NULL DEFAULT 0,
  "signature_alert_at" TIMESTAMP(3),
  "manual_checks" JSONB NOT NULL DEFAULT '{}',
  "went_live_at" TIMESTAMP(3),
  "went_live_by" TEXT,
  "data_sharing_accepted_at" TIMESTAMP(3) NOT NULL,
  "data_sharing_accepted_by" TEXT NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "created_by" TEXT NOT NULL,
  "updated_by" TEXT NOT NULL,
  "version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "integration_connections_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_connections_environment_check" CHECK ("environment" IN ('SANDBOX', 'PRODUCTION')),
  CONSTRAINT "integration_connections_status_check" CHECK ("status" IN ('DRAFT', 'TESTED', 'ACTIVE', 'DEGRADED', 'SUSPENDED', 'DISCONNECTED')),
  CONSTRAINT "integration_connections_inbound_mode_check" CHECK ("inbound_mode" IN ('WEBHOOK_AND_POLLING', 'POLLING_ONLY')),
  CONSTRAINT "integration_connections_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "integration_connections_company_id_addon_key_label_key" ON "integration_connections"("company_id", "addon_key", "label");
CREATE UNIQUE INDEX "integration_connections_company_id_id_key" ON "integration_connections"("company_id", "id");
CREATE INDEX "integration_connections_status_next_poll_at_idx" ON "integration_connections"("status", "next_poll_at");

-- The composite foreign keys below make it impossible for a child row to name another company's connection.
CREATE TABLE "integration_webhook_events" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "addon_key" TEXT NOT NULL,
  "external_event_id" TEXT NOT NULL,
  "event_type" TEXT,
  "environment" TEXT NOT NULL,
  "signature_valid" BOOLEAN NOT NULL,
  "body_sha256" TEXT NOT NULL,
  "payload_ciphertext" BYTEA,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "error_code" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processed_at" TIMESTAMP(3),
  CONSTRAINT "integration_webhook_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_webhook_events_status_check" CHECK ("status" IN ('PENDING', 'PROCESSED', 'IGNORED', 'FAILED', 'REJECTED')),
  CONSTRAINT "integration_webhook_events_connection_fkey" FOREIGN KEY ("company_id", "connection_id") REFERENCES "integration_connections"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "integration_webhook_events_addon_key_connection_id_external_key" ON "integration_webhook_events"("addon_key", "connection_id", "external_event_id");
CREATE INDEX "integration_webhook_events_company_id_connection_id_receive_idx" ON "integration_webhook_events"("company_id", "connection_id", "received_at");

CREATE TABLE "external_links" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "addon_key" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "environment" TEXT NOT NULL,
  "entity_type" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "external_type" TEXT NOT NULL,
  "external_id" TEXT NOT NULL,
  "external_url" TEXT,
  "status" TEXT,
  "last_synced_at" TIMESTAMP(3) NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "external_links_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "external_links_connection_fkey" FOREIGN KEY ("company_id", "connection_id") REFERENCES "integration_connections"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "external_links_connection_id_external_type_external_id_key" ON "external_links"("connection_id", "external_type", "external_id");
CREATE UNIQUE INDEX "external_links_connection_id_entity_type_entity_id_external_key" ON "external_links"("connection_id", "entity_type", "entity_id", "external_type");
CREATE INDEX "external_links_company_id_entity_type_entity_id_idx" ON "external_links"("company_id", "entity_type", "entity_id");

CREATE TABLE "integration_sync_runs" (
  "id" TEXT NOT NULL,
  "company_id" TEXT NOT NULL,
  "connection_id" TEXT NOT NULL,
  "environment" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'RUNNING',
  "started_at" TIMESTAMP(3) NOT NULL,
  "finished_at" TIMESTAMP(3),
  "items_seen" INTEGER NOT NULL DEFAULT 0,
  "items_handled" INTEGER NOT NULL DEFAULT 0,
  "items_failed" INTEGER NOT NULL DEFAULT 0,
  "cursor" TEXT,
  "error_code" TEXT,
  CONSTRAINT "integration_sync_runs_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "integration_sync_runs_status_check" CHECK ("status" IN ('RUNNING', 'SUCCEEDED', 'FAILED')),
  CONSTRAINT "integration_sync_runs_connection_fkey" FOREIGN KEY ("company_id", "connection_id") REFERENCES "integration_connections"("company_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "integration_sync_runs_company_id_connection_id_started_at_idx" ON "integration_sync_runs"("company_id", "connection_id", "started_at");

-- Runtime role. No DELETE anywhere: disconnecting keeps history. The inbox is insert-only apart from the
-- processing columns and the retention purge of the payload.
GRANT SELECT, INSERT, UPDATE ON "integration_connections", "external_links", "integration_sync_runs" TO erp_app;
GRANT SELECT, INSERT ON "integration_webhook_events" TO erp_app;
GRANT UPDATE ("status", "error_code", "attempts", "processed_at", "event_type", "payload_ciphertext") ON "integration_webhook_events" TO erp_app;

INSERT INTO "permissions" ("id", "code", "description")
VALUES
  (gen_random_uuid()::text, 'addon:read', 'View add-ons, their connections and sync health'),
  (gen_random_uuid()::text, 'addon:manage', 'Install a licence, connect add-ons, rotate keys and go live')
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "role_permissions" ("role_id", "permission_id")
SELECT r."id", p."id"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."name" = 'Admin'
  AND p."code" IN ('addon:read', 'addon:manage')
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
