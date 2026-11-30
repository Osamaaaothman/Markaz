import { useTranslation } from "react-i18next";
import { Tag } from "primereact/tag";
import type { PurchaseOrderStatus, PurchaseRequestStatus } from "./use-purchasing";

type Severity = "success" | "info" | "warning" | "danger" | "secondary";

const REQUEST_SEVERITY: Record<PurchaseRequestStatus, Severity> = {
  PENDING: "warning",
  ACCEPTED: "info",
  PROCESSED: "success",
  REJECTED: "danger",
};

const ORDER_SEVERITY: Record<PurchaseOrderStatus, Severity> = {
  PENDING_APPROVAL: "warning",
  APPROVED: "info",
  REJECTED: "danger",
  PARTIALLY_RECEIVED: "info",
  RECEIVED: "success",
  CANCELLED: "secondary",
};

// An accepted request whose quantity is already partly on an order, or a rejected one whose remainder was
// closed after an order, reads differently from a fresh decision.
export function RequestStatusTag({
  status,
  hasOrderedQuantity = false,
}: {
  status: PurchaseRequestStatus;
  hasOrderedQuantity?: boolean;
}): React.JSX.Element {
  const { t } = useTranslation();
  const label =
    status === "ACCEPTED" && hasOrderedQuantity
      ? t("purchasing.requestStatus.partiallyOrdered")
      : status === "REJECTED" && hasOrderedQuantity
        ? t("purchasing.requestStatus.remainderClosed")
        : t(`purchasing.requestStatus.${status}`);
  return <Tag value={label} severity={REQUEST_SEVERITY[status]} />;
}

export function OrderStatusTag({ status }: { status: PurchaseOrderStatus }): React.JSX.Element {
  const { t } = useTranslation();
  return <Tag value={t(`purchasing.orderStatus.${status}`)} severity={ORDER_SEVERITY[status]} />;
}
