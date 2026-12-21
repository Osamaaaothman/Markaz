# Item groups and packaging

## Catalog

**Inventory → Items** opens on top-level group cards. Each count includes matching items in all descendants. Select a group to browse its subgroups or, at the last level, the items table. **No subgroup** opens items assigned directly to a parent. **No group** opens items with no assignment. Follow a breadcrumb or use browser history to go back. Search also matches a group name or an exact unit barcode.

New groups and items default to the open group. Clear the parent for a top-level group. The pencil edits the selected name or parent. Direct item links from global search still open the requested record. Group drawings follow common English and Arabic names, with a storage bin for other names. Drawings do not affect item assignments.

Keep the smallest stocked unit in the stock unit field. A single-unit product needs no packaging setup. Expand the sales and purchasing section for a price, a barcode or additional packages. Each larger unit specifies how many of the preceding unit it contains. Selling prices are explicit, in the same price basis as the sales document line. No price is inferred from the packaging ratio. Purchase costs are entered on the purchasing document. Select a separate standard code per pack when using electronic invoicing.

* GET /v1/item-groups, POST /v1/item-groups and PATCH /v1/item-groups/:id use item read, create and update permissions respectively. Supply name and parentId (null for root).
* GET /v1/item-groups/counts requires item read permission. It returns one aggregate per nonempty group as `{ groupId, count }` in an array. Each item contributes to its own group only. A null groupId counts ungrouped items. The optional q and includeInactive filters match GET /v1/items. Totals cover all matching items, independent of pagination.
* GET /v1/items includes descendants when given a groupId. Add `groupScope=direct` to include only items assigned directly to that group, or send `groupScope=direct` without a groupId for ungrouped items. The existing q, includeInactive and cursor filters work in both modes.
* Create and update accept groupId and units. Omit units on a patch to keep the catalog unchanged, or send the entire list including the base unit. An empty list clears package prices and barcodes. All quantities and prices are decimal strings.

Example of the unit list for one item

```json
[
  {"name":"Piece","ratio":"1","price":"1.25","barcode":"000101","unitCode":"PCE"},
  {"name":"Box","ratio":"100","price":"110","barcode":"000102","unitCode":"BOX"},
  {"name":"Carton","ratio":"10","price":"980","barcode":"000103","unitCode":"CTN"}
]
```

The official code field uses the existing product selector. The operator is responsible for matching the selected code to the actual goods. Only whole pack counts greater than one are supported, with up to 16 levels including the base.

## Documents and inventory

For direct lines use unitName. The server resolves the factor from that company's item. An omitted unit uses the base. A source-linked line inherits the original unit snapshot. Document lines preserve quantity, unit price or cost and the multiplier. Price checks compare equivalent quantities. Stock movements, stock counts, reorder points and stock pools use the base unit. A receipt worth 2 × 123.4567 adds 246.9134 to the pool even if the implied per-piece price cannot be represented in four decimals.

Two cartons add 2,000 pieces. Selling three boxes and five pieces leaves 1,695. The stock screen can also express the balance as one carton, six boxes and 95 pieces, using the current packaging. These are equivalent quantities and do not track sealed packaging.

Past sales, purchase, delivery and return lines keep their snapshots after catalog edits. Earlier single-unit lines use factor one. The base unit cannot be renamed once documents exist. Re-select a changed unit on an open standalone draft before posting. The existing POS profile and its barcode aliases remain separate. Package barcodes share the company uniqueness constraint and do not silently ring up as single pieces at the till.

## Verification

Apply the four December 19 migrations in order and regenerate the Prisma client. The final grant migration gives the restricted application role access to the new catalog tables. Use a disposable PostgreSQL database and the runtime role for tests. Run the core tests from packages/core and API tests from apps/api. The browser checks in apps/web/e2e/item-units.cjs, apps/web/e2e/stock-lists.cjs and scripts/check-sales-delivery.mjs use intercepted API fixtures. For the item check, start the local web server on port 5179, then run node apps/web/e2e/item-units.cjs. The optional ITEM_PREVIEW_OUTPUT points to an existing directory for screenshots.
