import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { localizedName } from "../../shared/lib/localized-name";
import { formatMoney } from "../../shared/lib/money";
import { posApi, type Approval, type HeldCart, type PosContext, type PosCustomer } from "./pos-api";
import type { CartLine, CatalogItem } from "./pos-cart";
import { usePosError } from "./use-pos-error";

interface BaseProps {
  onClose: () => void;
}

export function ApprovalDialog({ approvers, onClose, onApprove }: BaseProps & { approvers: PosContext["approvers"]; onApprove: (approval: Approval) => void }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [approverId, setApproverId] = useState(approvers[0]?.id ?? "");
  const [pin, setPin] = useState("");
  return (
    <Dialog header={t("approval.title")} visible onHide={onClose} className="pos-dialog">
      <form
        className="pos-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (approverId && pin.length >= 4) onApprove({ approverId, pin });
        }}
      >
        {approvers.length === 0 && <p className="pos-error">{t("approval.noApprovers")}</p>}
        <label>
          {t("approval.manager")}
          <select value={approverId} onChange={(e) => setApproverId(e.target.value)}>
            {approvers.map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("approval.pin")}
          <InputText type="password" inputMode="numeric" autoComplete="off" autoFocus value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
        </label>
        <Button type="submit" label={t("approval.approve")} disabled={pin.length < 4 || !approverId} />
      </form>
    </Dialog>
  );
}

export function LineDialog({ line, name, onClose, onSave, onStock }: BaseProps & { line: CartLine; name: string; onSave: (line: CartLine | null) => void; onStock: () => void }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [quantity, setQuantity] = useState(line.quantity);
  const [discount, setDiscount] = useState(line.discountPercent ?? "");
  const [price, setPrice] = useState(line.unitPriceOverride ?? "");
  return (
    <Dialog header={name} visible onHide={onClose} className="pos-dialog">
      <form
        className="pos-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (Number(quantity) > 0)
            onSave({ itemId: line.itemId, quantity, ...(Number(discount) > 0 ? { discountPercent: discount } : {}), ...(price ? { unitPriceOverride: price } : {}) });
        }}
      >
        <label>
          {t("line.quantity")}
          <InputText inputMode="decimal" autoFocus value={quantity} onFocus={(e) => e.target.select()} onChange={(e) => setQuantity(e.target.value)} />
        </label>
        <label>
          {t("line.discountPercent")}
          <InputText inputMode="decimal" value={discount} onChange={(e) => setDiscount(e.target.value)} />
        </label>
        <label>
          {t("line.priceOverride")}
          <InputText inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        <div className="pos-actions">
          <Button type="submit" label={t("common.save")} />
          <Button type="button" label={t("line.stock")} outlined onClick={onStock} />
          <Button type="button" label={t("line.remove")} severity="danger" outlined onClick={() => onSave(null)} />
        </div>
      </form>
    </Dialog>
  );
}

export function CustomerDialog({ onClose, onPick }: BaseProps & { onPick: (customer: PosCustomer | null) => void }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [found, setFound] = useState<PosCustomer[]>([]);
  const { error, guard } = usePosError();

  useEffect(() => {
    const timer = window.setTimeout(() => void guard(async () => setFound(await posApi.customers(query))), 250);
    return () => window.clearTimeout(timer);
  }, [query, guard]);

  return (
    <Dialog header={t("customer.title")} visible onHide={onClose} className="pos-dialog">
      <div className="pos-form">
        <InputText autoFocus placeholder={t("customer.search")} value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul className="pos-list">
          <li>
            <button type="button" onClick={() => onPick(null)}>{t("customer.walkIn")}</button>
          </li>
          {found.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onPick(c)}>
                <span>{localizedName(c, i18n.language)}</span>
                <span dir="ltr">{c.phone}</span>
                {Number(c.points) > 0 && <span>{t("customer.points", { points: c.points })}</span>}
              </button>
            </li>
          ))}
        </ul>
        {/^[+\d][\d\s-]{6,}$/.test(query.trim()) && (
          <form
            className="pos-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim()) void guard(async () => onPick(await posApi.quickCustomer(name, query.trim())));
            }}
          >
            <InputText placeholder={t("customer.name")} value={name} onChange={(e) => setName(e.target.value)} />
            <Button type="submit" label={t("customer.add")} disabled={!name.trim()} />
          </form>
        )}
        {error && <p className="pos-error">{error}</p>}
      </div>
    </Dialog>
  );
}

export function HeldDialog({ registerId, onClose, onRecall }: BaseProps & { registerId: string; onRecall: (held: HeldCart) => void }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [held, setHeld] = useState<HeldCart[] | null>(null);
  const { error, guard } = usePosError();
  useEffect(() => {
    void guard(async () => setHeld(await posApi.held(registerId)));
  }, [registerId, guard]);
  return (
    <Dialog header={t("held.title")} visible onHide={onClose} className="pos-dialog">
      {held?.length === 0 && <p>{t("held.empty")}</p>}
      <ul className="pos-list">
        {held?.map((h) => (
          <li key={h.id}>
            <button type="button" onClick={() => void guard(async () => onRecall(await posApi.recall(h.id)))}>
              <span>{h.label}</span>
              <span>{t("held.lines", { count: h.cart.lines.length })}</span>
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="pos-error">{error}</p>}
    </Dialog>
  );
}

export function StockDialog({ item, warehouseId, onClose }: BaseProps & { item: CatalogItem; warehouseId: string }): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const [rows, setRows] = useState<Awaited<ReturnType<typeof posApi.stock>>>([]);
  const [asked, setAsked] = useState<string[]>([]);
  const { error, guard } = usePosError();
  useEffect(() => {
    void guard(async () => setRows(await posApi.stock(item.id)));
  }, [item.id, guard]);
  return (
    <Dialog header={localizedName(item, i18n.language)} visible onHide={onClose} className="pos-dialog">
      <ul className="pos-list">
        {rows.map((r) => (
          <li key={r.warehouseId} className="pos-row">
            <span>{localizedName(r, i18n.language)}</span>
            <strong dir="ltr">{Number(r.quantity)}</strong>
            {r.warehouseId !== warehouseId && Number(r.quantity) > 0 && (
              <Button
                label={asked.includes(r.warehouseId) ? t("stock.requested") : t("stock.request")}
                outlined
                disabled={asked.includes(r.warehouseId)}
                onClick={() =>
                  void guard(async () => {
                    await posApi.requestTransfer({ itemId: item.id, fromWarehouseId: r.warehouseId, toWarehouseId: warehouseId, quantity: "1" });
                    setAsked((a) => [...a, r.warehouseId]);
                  })
                }
              />
            )}
          </li>
        ))}
      </ul>
      {error && <p className="pos-error">{error}</p>}
    </Dialog>
  );
}

const QUICK_NOTES = ["10", "50", "100", "200", "500"];

export interface PaymentChoice {
  tenders: { method: "CASH" | "CARD"; amount: string; reference?: string }[];
  cashReceived?: string;
}

export function PaymentDialog({ payable, currency, hasCard, busy, error, onClose, onPay }: BaseProps & { payable: string; currency: string; hasCard: boolean; busy: boolean; error: string | null; onPay: (choice: PaymentChoice) => void }): React.JSX.Element {
  const { t } = useTranslation("pos");
  const [received, setReceived] = useState("");
  const [card, setCard] = useState("");
  const [reference, setReference] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // Halalas as integers: the split and the change are exact.
  const halalas = (v: string): number => {
    const [whole, fraction = ""] = v.split(".");
    return Number((whole || "0") + fraction.padEnd(2, "0"));
  };
  const money = (v: number): string => Math.trunc(v / 100) + "." + String(v % 100).padStart(2, "0");
  const valid = (v: string): boolean => v === "" || /^\d{1,12}(?:\.\d{1,2})?$/.test(v);
  const total = halalas(payable);
  const invalid = !valid(card) || halalas(card) > total || !valid(received);
  const cardPart = valid(card) ? Math.min(halalas(card), total) : 0;
  const cashPart = total - cardPart;
  const handed = !cashPart || received === "" || !valid(received) ? cashPart : halalas(received);
  const change = handed - cashPart;
  const needsReference = cardPart > 0 && !reference.trim();

  const pay = (): void => {
    if (busy || invalid || change < 0 || needsReference) return;
    onPay({
      tenders: [
        ...(cashPart > 0 ? [{ method: "CASH" as const, amount: money(cashPart) }] : []),
        ...(cardPart > 0 ? [{ method: "CARD" as const, amount: money(cardPart), reference: reference.trim() }] : []),
      ],
      ...(cashPart > 0 ? { cashReceived: money(handed) } : {}),
    });
  };

  return (
    <Dialog header={t("payment.title")} visible onHide={() => !busy && onClose()} className="pos-dialog" onShow={() => input.current?.focus()}>
      <form
        className="pos-form"
        onSubmit={(e) => {
          e.preventDefault();
          pay();
        }}
      >
        <p className="pos-due" dir="ltr">{formatMoney(payable, currency)}</p>
        {cashPart > 0 && (
          <>
            <label>
              {t("payment.received")}
              <InputText ref={input} inputMode="decimal" value={received} placeholder={money(cashPart)} onChange={(e) => setReceived(e.target.value)} />
            </label>
            <div className="pos-quick">
              <Button type="button" outlined label={t("payment.exact")} onClick={() => setReceived(money(cashPart))} />
              {QUICK_NOTES.filter((n) => halalas(n) >= cashPart).map((n) => (
                <Button type="button" outlined key={n} label={n} onClick={() => setReceived(n)} />
              ))}
            </div>
          </>
        )}
        {hasCard && (
          <>
            <label>
              {t("payment.cardAmount")}
              <InputText inputMode="decimal" value={card} onChange={(e) => setCard(e.target.value)} />
            </label>
            <Button type="button" outlined label={t("payment.allCard")} onClick={() => setCard(payable)} />
            {cardPart > 0 && (
              <label>
                {t("payment.approvalCode")}
                <InputText value={reference} onChange={(e) => setReference(e.target.value)} maxLength={100} />
              </label>
            )}
          </>
        )}
        <p className="pos-row">
          <span>{t("payment.change")}</span>
          <strong dir="ltr">{formatMoney(money(Math.max(change, 0)), currency)}</strong>
        </p>
        {error && <p className="pos-error" role="alert">{error}</p>}
        {invalid && <p role="alert" className="pos-error">{t("payment.invalid")}</p>}
        <Button type="submit" className="pos-primary" label={t("payment.confirm")} loading={busy} disabled={invalid || change < 0 || needsReference} />
      </form>
    </Dialog>
  );
}
