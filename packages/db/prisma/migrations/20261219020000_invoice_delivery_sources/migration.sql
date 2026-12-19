-- Existing posted documents remain immutable. Read their links from the invoice header.
ALTER TABLE "sales_invoice_lines" ADD COLUMN "goods_delivery_note_id" TEXT
    REFERENCES "goods_delivery_notes" ("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "sales_invoice_lines_note_order_line_idx"
    ON "sales_invoice_lines" ("goods_delivery_note_id", "sales_order_line_id");
CREATE INDEX "sales_invoices_goods_delivery_note_id_idx"
    ON "sales_invoices" ("goods_delivery_note_id");
