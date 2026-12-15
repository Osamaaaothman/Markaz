import { useTranslation } from "react-i18next";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";

export function RangeStatus({ loading, error, retry }: { loading: boolean; error: boolean; retry: () => unknown }) {
  const { t } = useTranslation();
  if (loading) return <PageSkeleton />;
  return (
    <p role="status" className="erp-page__empty">
      {t("shell.chooseDates")}
      {error ? (
        <button type="button" className="erp-button-link" onClick={() => void retry()}>
          {t("actions.retry")}
        </button>
      ) : null}
    </p>
  );
}
