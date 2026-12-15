import { useQuery } from "@tanstack/react-query";
import { Button } from "primereact/button";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router-dom";
import { formatMoney } from "../../shared/lib/money";
import { PageSkeleton } from "../../shared/ui/PageSkeleton";
import { posApi, type Quote, type Receipt } from "./pos-api";
import { renderReceipt } from "./receipt-print";
import { DISPLAY_CHANNEL } from "./SellScreen";
import "./pos.css";

// The digital receipt a customer opens from the link: the same drawing the printer gets.
export function PublicReceiptPage(): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const { token = "" } = useParams();
  const [renderFailed, setRenderFailed] = useState(false);
  const [image, setImage] = useState("");
  const receipt = useQuery<Receipt>({ queryKey: ["pos", "public-receipt", token], queryFn: () => posApi.publicReceipt(token), retry: false });

  useEffect(() => {
    setImage("");
    setRenderFailed(false);
    if (!receipt.data) return;
    let alive = true;
    void renderReceipt(receipt.data, i18n.getFixedT(i18n.language, "pos"), i18n.language, false).then((canvas) => {
      if (alive) setImage(canvas.toDataURL("image/png"));
    }).catch(() => {
      if (alive) setRenderFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [receipt.data, i18n, i18n.language]);

  if (receipt.isPending) return <PageSkeleton />;
  return (
    <div className="pos-start">
      <Button text label={t("sell.language")} onClick={() => void i18n.changeLanguage(i18n.language.startsWith("ar") ? "en" : "ar")} />
      {renderFailed || receipt.isError ? (
        <>
          <p className="pos-error" role="alert">{t(receipt.isError ? "receipt.notFound" : "errors.UNKNOWN")}</p>
          <Button label={t("common.retry")} onClick={() => window.location.reload()} />
        </>
      ) : !image ? <p role="status">{t("sell.receiptLoading")}</p> : <img className="pos-receipt-image" src={image} alt={receipt.data.number} />}
    </div>
  );
}

// Second screen facing the customer, fed by the till window in the same browser.
export function CustomerDisplayPage(): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const [state, setState] = useState<{ quote: Quote | null; currency: string; change: string | null }>({ quote: null, currency: "SAR", change: null });

  useEffect(() => {
    const channel = new BroadcastChannel(DISPLAY_CHANNEL);
    channel.onmessage = (event: MessageEvent<typeof state>) => setState(event.data);
    return () => channel.close();
  }, []);

  const { quote, currency, change } = state;
  return (
    <div className="pos-display">
      {!quote && change === null && <h1>{t("display.welcome")}</h1>}
      {!quote && change !== null && (
        <>
          <h1>{t("display.thanks")}</h1>
          <p className="pos-due">
            {t("payment.change")} <span dir="ltr">{formatMoney(change, currency)}</span>
          </p>
        </>
      )}
      {quote && (
        <>
          <ul className="pos-lines">
            {quote.lines.map((line, i) => (
              <li key={i} className="pos-row">
                <span>
                  {(i18n.language.startsWith("ar") && line.nameAr) || line.description} <span dir="ltr">× {Number(line.quantity)}</span>
                </span>
                <strong dir="ltr">{Number(line.gross).toFixed(2)}</strong>
              </li>
            ))}
          </ul>
          <p className="pos-row"><span>{t("receipt.tax")}</span><span dir="ltr">{Number(quote.tax).toFixed(2)}</span></p>
          <p className="pos-due"><span dir="ltr">{formatMoney(quote.payable, currency)}</span></p>
        </>
      )}
    </div>
  );
}
