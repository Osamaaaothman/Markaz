import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { Button } from "primereact/button";
import { localizedName } from "../../shared/lib/localized-name";
import { formatCalendarDate } from "../../shared/lib/format-date";
import type { FixedAssetDetail, TransferRow } from "./use-fixed-assets";

// Render only this document on paper. No remote QR service sees the company URL.
export function AssetPrint({ asset, transfer }: { asset: FixedAssetDetail; transfer?: TransferRow }) {
  const { t, i18n } = useTranslation();
  const [printing, setPrinting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [qr, setQr] = useState("");
  const title = t(transfer ? "fixedAssets.print.handover" : "fixedAssets.print.tag");
  const name = localizedName(asset, i18n.language);

  useEffect(() => {
    if (!printing) return;
    const finish = () => setPrinting(false);
    window.addEventListener("afterprint", finish);
    const frame = requestAnimationFrame(() => window.print());
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("afterprint", finish);
    };
  }, [printing]);

  async function prepare() {
    setFailed(false);
    try {
      if (!transfer) {
        const { toDataURL } = await import("qrcode");
        const url = new URL("/fixed-assets/" + encodeURIComponent(asset.id), window.location.origin);
        const image = new Image();
        image.src = await toDataURL(url.href, { width: 384, margin: 4 });
        await image.decode();
        setQr(image.src);
      }
      setPrinting(true);
    } catch {
      setFailed(true);
    }
  }

  return (
    <>
      <Button type="button" text icon={transfer ? "pi pi-print" : "pi pi-qrcode"} label={title} onClick={() => void prepare()} />
      {failed && <span role="alert">{t("status.error")}</span>}
      {printing && createPortal(
        <article className="fa-print" dir={i18n.dir()}>
          {transfer ? (
            <>
              <h1>{title}</h1>
              <p><bdi>{asset.number}</bdi> · {name}</p>
              <p>{formatCalendarDate(transfer.transferDate, i18n.language)}</p>
              {(["location", "custodian", "costCenter"] as const).map((key, i) => (
                <p key={key}><strong>{t("fixedAssets.fields." + key)}</strong>{" "}
                  {t("fixedAssets.detail.fromTo", {
                    from: [transfer.fromLocation, transfer.fromCustodian, transfer.fromCostCenter][i] ?? "—",
                    to: [transfer.toLocation, transfer.toCustodian, transfer.toCostCenter][i] ?? "—",
                  })}
                </p>
              ))}
              <p>{transfer.reason}</p>
              <footer><span>{t("fixedAssets.print.released")}</span><span>{t("fixedAssets.print.received")}</span></footer>
            </>
          ) : (
            <div className="fa-print__tag">
              <img src={qr} alt={asset.number} />
              <div><strong dir="ltr">{asset.number}</strong><br />{name}<br /><bdi>{asset.serialNumber}</bdi></div>
            </div>
          )}
        </article>, document.body)}
    </>
  );
}
