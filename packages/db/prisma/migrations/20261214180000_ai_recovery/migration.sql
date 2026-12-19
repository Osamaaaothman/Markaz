-- Existing conversations remain readable. No history, decisions or business documents are rewritten.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE "ai_conversations"
  ADD COLUMN "plans" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "resumable" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "turn_owner" TEXT,
  ADD COLUMN "turn_until" TIMESTAMP(3);
ALTER TABLE "ai_messages" ADD COLUMN "request_key" TEXT;
CREATE UNIQUE INDEX "ai_messages_request_key_key" ON "ai_messages" ("request_key");
ALTER TABLE "ai_change_items"
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "edited_fields" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
COMMIT;
