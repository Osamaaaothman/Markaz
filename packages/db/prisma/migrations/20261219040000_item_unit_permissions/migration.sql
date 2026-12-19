-- Document snapshots are intentionally independent of the editable catalog.
GRANT SELECT, INSERT, UPDATE ON item_groups TO erp_app;
GRANT SELECT, INSERT, DELETE ON item_units TO erp_app;
