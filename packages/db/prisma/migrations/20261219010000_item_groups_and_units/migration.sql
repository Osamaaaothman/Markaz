CREATE TABLE item_groups (
 id TEXT PRIMARY KEY, company_id TEXT NOT NULL REFERENCES companies(id), parent_id TEXT,
 name TEXT NOT NULL CHECK (BTRIM(name) <> ''), UNIQUE(company_id, id),
 FOREIGN KEY(company_id, parent_id) REFERENCES item_groups(company_id, id),
 CHECK(parent_id IS DISTINCT FROM id)
);
CREATE UNIQUE INDEX item_groups_sibling_name ON item_groups(company_id, COALESCE(parent_id,''), LOWER(name));
ALTER TABLE items ADD COLUMN group_id TEXT, ADD CONSTRAINT items_group_fk FOREIGN KEY(company_id,group_id) REFERENCES item_groups(company_id,id);
CREATE INDEX items_company_id_group_id_idx ON items(company_id,group_id);
CREATE TABLE item_units (
 id TEXT PRIMARY KEY, item_id TEXT NOT NULL REFERENCES items(id), name TEXT NOT NULL,
 unit_code TEXT, factor DECIMAL(19,4) NOT NULL CHECK (factor > 0), price DECIMAL(19,4) CHECK (price >= 0),
 position INTEGER NOT NULL, UNIQUE(item_id,name), UNIQUE(item_id,position)
);
ALTER TABLE item_barcodes ADD COLUMN item_unit_id TEXT UNIQUE REFERENCES item_units(id) ON DELETE CASCADE;
ALTER TABLE goods_receipt_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE stock_issue_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE purchase_request_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE purchase_order_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE supplier_invoice_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE goods_return_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE quotation_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE sales_order_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE goods_delivery_note_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
ALTER TABLE sales_invoice_lines ADD COLUMN unit_name TEXT, ADD COLUMN unit_code TEXT, ADD COLUMN unit_factor DECIMAL(19,4) NOT NULL DEFAULT 1 CHECK(unit_factor > 0);
