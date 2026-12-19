import { StockDocumentsList, useStockFilters } from "./StockDocumentsList";
import { useStockIssues } from "./use-stock-issues";

export function StockIssuesPage(): React.JSX.Element {
  const filters = useStockFilters();
  const query = useStockIssues(filters.params);
  return <StockDocumentsList kind="stock-issues" filters={filters} query={query} />;
}
