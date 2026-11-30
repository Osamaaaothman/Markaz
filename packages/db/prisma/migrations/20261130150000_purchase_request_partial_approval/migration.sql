-- Partial approval of purchase requests, and several orders from one request.
-- Expand-only. Rollback: drop the index, the foreign key, the constraints and the three columns, and
-- revoke the column grant.

ALTER TABLE "purchase_request_lines" ADD COLUMN "approved_quantity" DECIMAL(19,4);
ALTER TABLE "purchase_request_lines" ADD COLUMN "ordered_quantity" DECIMAL(19,4) NOT NULL DEFAULT 0;
ALTER TABLE "purchase_order_lines" ADD COLUMN "purchase_request_line_id" TEXT;

CREATE INDEX "purchase_order_lines_purchase_request_line_id_idx" ON "purchase_order_lines"("purchase_request_line_id");

ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_purchase_request_line_id_fkey"
  FOREIGN KEY ("purchase_request_line_id") REFERENCES "purchase_request_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Never approve more than was asked for; never order more than was approved.
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_approved_check"
  CHECK ("approved_quantity" IS NULL OR ("approved_quantity" >= 0 AND "approved_quantity" <= "quantity"));
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_ordered_check"
  CHECK ("ordered_quantity" >= 0 AND "ordered_quantity" <= COALESCE("approved_quantity", 0));

-- A request accepted before this change was accepted in full and has no order yet. Requests already
-- processed keep NULL: which quantities their old order took cannot be known reliably.
UPDATE "purchase_request_lines" AS l
  SET "approved_quantity" = l."quantity"
  FROM "purchase_requests" AS r
  WHERE r."id" = l."purchase_request_id" AND r."status" = 'ACCEPTED';

-- Only the two review/ordering counters may change; what was asked for stays immutable.
GRANT UPDATE ("approved_quantity", "ordered_quantity") ON "purchase_request_lines" TO erp_app;
