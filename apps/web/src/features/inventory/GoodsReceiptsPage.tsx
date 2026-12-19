import { StockDocumentsList, useStockFilters } from "./StockDocumentsList";
import { useGoodsReceipts } from "./use-goods-receipts";

export function GoodsReceiptsPage(): React.JSX.Element {
  const filters = useStockFilters();
  const query = useGoodsReceipts(filters.params);
  return <StockDocumentsList kind="goods-receipts" filters={filters} query={query} />;
}
