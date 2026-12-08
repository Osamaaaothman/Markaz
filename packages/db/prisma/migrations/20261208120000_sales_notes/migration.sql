-- Sales notes: part of a quotation per sales order, the delivery warehouse on a delivery note,
-- and the delivery note an invoice was raised from. Expand-only. Rollback: drop the two foreign
-- keys, the check and the four columns, and revoke the column grant.

ALTER TABLE "quotation_lines" ADD COLUMN "converted_quantity" DECIMAL(19,4) NOT NULL DEFAULT 0;
ALTER TABLE "sales_orders" ADD COLUMN "quotation_id" TEXT;
ALTER TABLE "goods_delivery_notes" ADD COLUMN "warehouse_id" TEXT;
ALTER TABLE "sales_invoices" ADD COLUMN "goods_delivery_note_id" TEXT;

-- Quotations converted before partial conversion existed were converted in full.
UPDATE "quotation_lines" l SET "converted_quantity" = l."quantity"
  FROM "quotations" q WHERE q."id" = l."quotation_id" AND q."status" = 'CONVERTED';
UPDATE "sales_orders" o SET "quotation_id" = q."id"
  FROM "quotations" q WHERE q."sales_order_id" = o."id";

ALTER TABLE "goods_delivery_notes" ADD CONSTRAINT "goods_delivery_notes_warehouse_id_fkey"
  FOREIGN KEY ("warehouse_id") REFERENCES "warehouses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "sales_invoices" ADD CONSTRAINT "sales_invoices_goods_delivery_note_id_fkey"
  FOREIGN KEY ("goods_delivery_note_id") REFERENCES "goods_delivery_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Never order more of a quotation line than was quoted.
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_converted_check"
  CHECK ("converted_quantity" >= 0 AND "converted_quantity" <= "quantity");

-- Only the conversion counter may change; what was quoted stays immutable.
GRANT UPDATE ("converted_quantity") ON "quotation_lines" TO erp_app;
