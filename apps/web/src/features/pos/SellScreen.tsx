import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { localizedName } from "../../shared/lib/localized-name";
import { formatAmount, formatMoney } from "../../shared/lib/money";
import { useOnlineStatus } from "../../shared/offline/use-online-status";
import { posApi, type Approval, type PosContext, type PosCustomer, type Quote, type Receipt, type RegisterContext, type SaleResult } from "./pos-api";
import { addToCart, matchScan, searchItems, type CartLine, type CatalogItem } from "./pos-cart";
import { ApprovalDialog, CustomerDialog, HeldDialog, LineDialog, PaymentDialog, StockDialog, type PaymentChoice } from "./PosDialogs";
import { openDrawer, printReceipt } from "./receipt-print";
import { CashDialog, CloseDialog, ReturnDialog, ShiftReportDialog } from "./ShiftDialogs";
import { useCatalog } from "./use-catalog";
import { usePosError } from "./use-pos-error";

type Open = "payment" | "customer" | "held" | "cash" | "report" | "close" | "returns" | null;

export const DISPLAY_CHANNEL = "erp-pos-display";

interface Props {
  context: PosContext;
  register: RegisterContext;
  sessionId: string;
  onSessionChange: () => void;
}

export function SellScreen({ context, register, sessionId, onSessionChange }: Props): React.JSX.Element {
  const { t, i18n } = useTranslation("pos");
  const language = i18n.language;
  const online = useOnlineStatus();
  const { items, stock, ready, failed, refresh } = useCatalog(register.id);
  const [lines, setLines] = useState<CartLine[]>([]);
  const [invoiceDiscount, setInvoiceDiscount] = useState("");
  const [customer, setCustomer] = useState<PosCustomer | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | null>("*favourites");
  const [menuOpen, setMenuOpen] = useState(false);
  const [dialog, setDialog] = useState<Open>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [stockItem, setStockItem] = useState<CatalogItem | null>(null);
  const [pendingChoice, setPendingChoice] = useState<PaymentChoice | null>(null);
  const [done, setDone] = useState<{ result: SaleResult; receipt: Receipt | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Keep only the random key through reloads, never tenders, PINs or customer data.
  const pendingSale = "pos-sale:" + sessionId;
  const [saleKey, setSaleKey] = useState<string>(() => sessionStorage.getItem(pendingSale) ?? crypto.randomUUID());
  const [recovered, setRecovered] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const quoting = usePosError();
  const paying = usePosError();
  const guardQuote = quoting.guard;

  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const categories = useMemo(() => [...new Set(items.flatMap((i) => (i.isActive && i.category ? [i.category] : [])))].sort(), [items]);
  const hasFavourites = items.some((i) => i.isFavourite && i.isActive);
  const shown = searchItems(items, query, category === "*favourites" && !hasFavourites ? null : category);

  const body = useMemo(
    () => ({ lines, ...(Number(invoiceDiscount) > 0 ? { invoiceDiscountPercent: invoiceDiscount } : {}), ...(customer ? { customerId: customer.id } : {}) }),
    [lines, invoiceDiscount, customer],
  );

  const [retry, setRetry] = useState(0);
  const [receiptFailed, setReceiptFailed] = useState(false);
  // The server prices the cart; the screen only shows what it answers.
  useEffect(() => {
    setQuote(null);
    if (body.lines.length === 0) return;
    let stale = false;
    const timer = window.setTimeout(
      () =>
        void guardQuote(async () => {
          const next = await posApi.quote(body);
          if (!stale) setQuote(next);
        }),
      120,
    );
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [body, guardQuote, retry]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(DISPLAY_CHANNEL);
    channel.postMessage({ quote: lines.length ? quote : null, currency: context.currency, change: done?.result.changeDue ?? null });
    channel.close();
  }, [quote, lines.length, done, context.currency]);

  const focusSearch = useCallback(() => search.current?.focus(), []);
  const busyDialog = dialog !== null || editing !== null || done !== null || stockItem !== null || pendingChoice !== null;
  useEffect(() => {
    if (!busyDialog) focusSearch();
  }, [busyDialog, focusSearch]);

  const add = (itemId: string, quantity = "1", price?: string): void => {
    setNotice(null);
    setLines((current) => addToCart(current, itemId, quantity, price));
  };

  const submitSearch = (): void => {
    const scan = matchScan(query, items, context.barcodeRules);
    const only = !scan && shown.length === 1 ? shown[0] : undefined;
    if (scan) add(scan.item.id, scan.quantity, scan.unitPriceOverride);
    else if (only) add(only.id);
    else {
      setNotice(t("sell.notFound", { code: query }));
      return;
    }
    setQuery("");
  };

  const reset = (): void => {
    setLines([]);
    setInvoiceDiscount("");
    setCustomer(null);
    setQuote(null);
    setSaleKey(sessionStorage.getItem(pendingSale) ?? crypto.randomUUID());
  };

  const finish = (result: SaleResult, drawer: boolean): void => {
    setDialog(null);
    setRecovered(false);
    setDone({ result, receipt: null });
    if (drawer) void openDrawer();
    setReceiptFailed(false);
    void refresh();
    void loadReceipt(result);
  };

  const loadReceipt = useCallback(async (result: SaleResult): Promise<void> => {
    setReceiptFailed(false);
    // The tax QR is signed in the background; give it a few seconds before showing the receipt without it.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const receipt = await posApi.receipt(result.id).catch(() => null);
      if (receipt && (!receipt.qrPending || attempt === 4)) {
        setDone((current) => (current?.result.id === result.id ? { result, receipt } : current));
        return;
      }
      await new Promise((resolve) => window.setTimeout(resolve, 800));
    }
    setReceiptFailed(true);
  }, []);

  // A reload or lost response can hide a committed transaction. Reopen its
  // receipt without posting again, clearing a new cart, or touching the drawer.
  const recover = useCallback(async (storageKey: string) => {
    const key = sessionStorage.getItem(storageKey);
    if (!key) return;
    const response = await posApi.recover(sessionId, key).catch(() => null);
    const result = response?.transaction;
    if (!result || sessionStorage.getItem(storageKey) !== key) return;
    sessionStorage.removeItem(storageKey);
    if (storageKey === pendingSale) setSaleKey(crypto.randomUUID());
    setRecovered(true);
    setDialog(null);
    setDone({ result, receipt: null });
    void loadReceipt(result);
  }, [pendingSale, sessionId, loadReceipt]);

  useEffect(() => {
    if (dialog || done || !online) return;
    void recover(pendingSale);
    void recover("pos-return:" + sessionId);
  }, [recover, pendingSale, sessionId, dialog, done, online]);

  const checkout = async (choice: PaymentChoice, approval?: Approval): Promise<void> => {
    if (!quote || paying.busy || !online) return;
    const code = await paying.guard(async () => {
      sessionStorage.setItem(pendingSale, saleKey);
      const result = await posApi.checkout({ ...body, ...choice, sessionId, expectedPayable: quote.payable, ...(approval ? { approval } : {}) }, saleKey);
      sessionStorage.removeItem(pendingSale);
      reset();
      finish(result, choice.tenders.some((tender) => tender.method === "CASH"));
    });
    if (code && !["UNKNOWN", "OFFLINE", "DUPLICATE"].includes(code)) sessionStorage.removeItem(pendingSale);
    if (code === "DUPLICATE") await recover(pendingSale);
    if (code === "APPROVAL_REQUIRED") setPendingChoice(choice);
    if (code === "PRICE_CHANGED") {
      setDialog(null);
      setRetry((v) => v + 1);
      setNotice(t("errors.PRICE_CHANGED"));
    }
  };

  const hold = (): void => {
    if (lines.length === 0 || paying.busy || !online) return;
    void paying.guard(async () => {
      const label = customer ? localizedName(customer, language) : new Date().toLocaleTimeString("en-GB");
      await posApi.hold(register.id, label, { lines, customer, ...(invoiceDiscount ? { invoiceDiscountPercent: invoiceDiscount } : {}) });
      reset();
    });
  };

  // Keyboard-only selling: every action has a function key.
  const keys = useRef<Record<string, () => void>>({});
  keys.current = {
    F2: focusSearch,
    F4: () => setDialog("customer"),
    F6: hold,
    F7: () => setDialog("held"),
    F8: () => context.can.return && setDialog("returns"),
    F9: () => {
      if (!paying.busy && online && quote && lines.length) {
        paying.clear();
        setDialog("payment");
      }
    },
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const action = keys.current[event.key];
      if (!action) return;
      event.preventDefault();
      if (!busyDialog && !paying.busy && !event.repeat) action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busyDialog, paying.busy]);

  const editingLine = editing === null ? undefined : lines[editing];
  const nameOf = (itemId: string): string => {
    const item = byId.get(itemId);
    return item ? localizedName(item, language) : itemId;
  };

  return (
    <div className="pos-screen">
      <header className="pos-bar">
        <Link to="/" className="pos-bar__home" aria-label={t("sell.exit")}>
          <i className="pi pi-home" />
        </Link>
        <strong>{localizedName(register, language)}</strong>
        <span className={online ? "pos-badge" : "pos-badge pos-badge--off"}>{online ? t("sell.online") : t("sell.offline")}</span>
        <span className="pos-bar__spacer" />
        <Button className="pos-menu-toggle" text icon={menuOpen ? "pi pi-times" : "pi pi-bars"} label={t("sell.actions")} aria-expanded={menuOpen} aria-controls="pos-menu" onClick={() => setMenuOpen(!menuOpen)} />
        <div id="pos-menu" className={menuOpen ? "pos-menu pos-menu--open" : "pos-menu"} onClick={() => setMenuOpen(false)}>
        {context.can.return && <Button text icon="pi pi-replay" label={t("returns.title")} onClick={() => setDialog("returns")} />}
        <Button text icon="pi pi-clock" label={t("held.title")} onClick={() => setDialog("held")} />
        <Button text icon="pi pi-money-bill" label={t("cash.title")} onClick={() => setDialog("cash")} />
        <Button text icon="pi pi-chart-bar" label={t("report.xTitle")} onClick={() => setDialog("report")} />
        <Button text icon="pi pi-lock" label={t("close.title")} onClick={() => setDialog("close")} />
        <Button text icon="pi pi-desktop" aria-label={t("sell.customerDisplay")} tooltip={t("sell.customerDisplay")} onClick={() => window.open("/pos/display", "erp-pos-display")} />
        <Button
          text
          icon="pi pi-window-maximize"
          aria-label={t("sell.fullscreen")}
          tooltip={t("sell.fullscreen")}
          onClick={() => void (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen())}
        />
        </div>
        <Button text label={t("sell.language")} onClick={() => void i18n.changeLanguage(language.startsWith("ar") ? "en" : "ar")} />
      </header>

      <section className="pos-catalog">
        <InputText
          ref={search}
          className="pos-search"
          aria-label={t("sell.search")}
          placeholder={t("sell.search")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && query.trim()) submitSearch();
            if (e.key === "Escape") setQuery("");
          }}
        />
        {notice && <p className="pos-error" role="alert">{notice}</p>}
        <nav className="pos-categories">
          {hasFavourites && <Button outlined={category !== "*favourites"} label={t("sell.favourites")} onClick={() => setCategory("*favourites")} />}
          <Button outlined={category !== null && (category !== "*favourites" || hasFavourites)} label={t("sell.all")} onClick={() => setCategory(null)} />
          {categories.map((c) => (
            <Button key={c} outlined={category !== c} label={c} onClick={() => setCategory(c)} />
          ))}
        </nav>
        {failed && <div role="alert" className="pos-row pos-error">{t("sell.catalogError")}<Button outlined label={t("common.retry")} onClick={() => void refresh()} /></div>}
        {!ready && !failed && <p role="status">{t("sell.loading")}</p>}
        <div className="pos-grid">
          {ready && shown.length === 0 && <p>{items.length === 0 ? t("sell.noItems") : t("sell.noMatch")}</p>}
          {shown.slice(0, 120).map((item) => {
            const onHand = Number(stock[item.id] ?? "0");
            const low = onHand <= Number(item.reorderPoint);
            return (
              <button type="button" key={item.id} className="pos-tile" onClick={() => add(item.id)}>
                <bdi className="pos-tile__code">{item.code}</bdi>
                <span className="pos-tile__name">{localizedName(item, language)}</span>
                <span className="pos-tile__price" dir="ltr">{formatAmount(item.price, context.currency)}</span>
                <span className={low ? "pos-tile__stock pos-tile__stock--low" : "pos-tile__stock"}>{t("sell.onHand", { quantity: onHand })}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="pos-cart">
        <Button outlined icon="pi pi-user" label={customer ? localizedName(customer, language) : t("customer.walkIn")} onClick={() => setDialog("customer")} />
        <ul className="pos-lines">
          {lines.length === 0 && <li className="pos-empty"><i aria-hidden="true" className="pi pi-shopping-cart" />{t("sell.emptyCart")}</li>}
          {lines.map((line, index) => {
            const priced = quote?.lines[index]?.itemId === line.itemId ? quote.lines[index] : undefined;
            return (
              <li key={`${line.itemId}-${index}`}>
                <button type="button" onClick={() => setEditing(index)}>
                  <span className="pos-lines__name">{nameOf(line.itemId)}</span>
                  <span dir="ltr">× {Number(line.quantity)}</span>
                  <strong dir="ltr">{priced ? formatAmount(priced.gross, context.currency) : "…"}</strong>
                  {priced && Number(priced.discount) > 0 && <small>{t("sell.saved", { amount: formatAmount(priced.discount, context.currency) })}</small>}
                </button>
              </li>
            );
          })}
        </ul>
        <label className="pos-discount">
          {t("sell.invoiceDiscount")}
          <InputText inputMode="decimal" value={invoiceDiscount} onChange={(e) => setInvoiceDiscount(e.target.value)} />
        </label>
        <div className="pos-totals">
          <p className="pos-row"><span>{t("receipt.net")}</span><span dir="ltr">{quote ? formatAmount(quote.net, context.currency) : lines.length ? "…" : "0.00"}</span></p>
          <p className="pos-row"><span>{t("receipt.tax")}</span><span dir="ltr">{quote ? formatAmount(quote.tax, context.currency) : lines.length ? "…" : "0.00"}</span></p>
          <p className="pos-due pos-row" aria-live="polite"><span>{t("receipt.total")}</span><span dir="ltr">{!quote && lines.length ? "…" : formatMoney(quote?.payable ?? "0", context.currency)}</span></p>
        </div>
        {lines.length > 0 && quoting.error && <div className="pos-error pos-row" role="alert">{quoting.error}<Button outlined label={t("common.retry")} onClick={() => setRetry((v) => v + 1)} /></div>}
        {!dialog && paying.error && <p className="pos-error" role="alert">{paying.error}</p>}
        <div className="pos-actions">
          <Button outlined label={t("held.hold")} disabled={paying.busy || !online || lines.length === 0} onClick={hold} />
          <Button outlined severity="danger" label={t("sell.clear")} disabled={paying.busy || lines.length === 0} onClick={reset} />
        </div>
        <Button
          className="pos-primary"
          label={`${t("sell.pay")} (F9)`}
          disabled={paying.busy || !quote || lines.length === 0 || !online}
          onClick={() => keys.current["F9"]?.()}
        />
      </section>

      {dialog === "payment" && quote && (
        <PaymentDialog payable={quote.payable} currency={context.currency} hasCard={register.hasCard} busy={paying.busy} error={online ? paying.error : t("sell.offline")} onClose={() => setDialog(null)} onPay={(choice) => void checkout(choice)} />
      )}
      {pendingChoice && (
        <ApprovalDialog
          approvers={context.approvers}
          onClose={() => setPendingChoice(null)}
          onApprove={(approval) => {
            const choice = pendingChoice;
            setPendingChoice(null);
            void checkout(choice, approval);
          }}
        />
      )}
      {editingLine && (
        <LineDialog
          line={editingLine}
          name={nameOf(editingLine.itemId)}
          onClose={() => setEditing(null)}
          onStock={() => {
            setStockItem(byId.get(editingLine.itemId) ?? null);
            setEditing(null);
          }}
          onSave={(next) => {
            setLines((current) => (next ? current.map((l, i) => (i === editing ? next : l)) : current.filter((_, i) => i !== editing)));
            setEditing(null);
          }}
        />
      )}
      {stockItem && <StockDialog item={stockItem} warehouseId={register.warehouseId} onClose={() => setStockItem(null)} />}
      {dialog === "customer" && (
        <CustomerDialog
          onClose={() => setDialog(null)}
          onPick={(picked) => {
            setCustomer(picked);
            setDialog(null);
          }}
        />
      )}
      {dialog === "held" && (
        <HeldDialog
          registerId={register.id}
          onClose={() => setDialog(null)}
          onRecall={(held) => {
            setLines(held.cart.lines);
            setCustomer(held.cart.customer ?? null);
            setInvoiceDiscount(held.cart.invoiceDiscountPercent ?? "");
            setSaleKey(sessionStorage.getItem(pendingSale) ?? crypto.randomUUID());
            setDialog(null);
          }}
        />
      )}
      {dialog === "cash" && <CashDialog sessionId={sessionId} approvers={context.approvers} onClose={() => setDialog(null)} />}
      {dialog === "report" && <ShiftReportDialog sessionId={sessionId} currency={context.currency} blind={register.blindClose && !context.can.read} onClose={() => setDialog(null)} />}
      {dialog === "close" && <CloseDialog sessionId={sessionId} currency={context.currency} hasCard={register.hasCard} onClose={() => setDialog(null)} onClosed={onSessionChange} />}
      {dialog === "returns" && (
        <ReturnDialog sessionId={sessionId} currency={context.currency} hasCard={register.hasCard} onClose={() => setDialog(null)} onReturned={(result, cash) => void finish(result, cash)} />
      )}

      {done && (
        <Dialog header={done.result.invoiceNumber} visible onHide={() => setDone(null)} className="pos-dialog">
          <div className="pos-form">
            {recovered && <p role="status">{t("sell.recovered")}</p>}
            <p className="pos-row"><span>{t("receipt.total")}</span><strong dir="ltr">{formatMoney(done.result.payable, context.currency)}</strong></p>
            <p className="pos-due"><span>{t("payment.change")} </span><span dir="ltr">{formatMoney(done.result.changeDue, context.currency)}</span></p>
            {!done.receipt && (receiptFailed ? <div role="alert" className="pos-row pos-error">{t("sell.receiptError")}<Button label={t("common.retry")} onClick={() => void loadReceipt(done.result)} /></div> : <p role="status">{t("sell.receiptLoading")}</p>)}
            {done.receipt?.qrPending && <p className="pos-hint">{t("receipt.qrPending")}</p>}
            <Button autoFocus className="pos-primary" label={t("sell.nextSale")} onClick={() => setDone(null)} />
            <div className="pos-actions">
              <Button outlined icon="pi pi-print" label={t("receipt.print")} disabled={!done.receipt} onClick={() => done.receipt && void printReceipt(done.receipt, i18n.getFixedT(language, "pos"), language)} />
              <Button outlined label={t("receipt.printCopy")} disabled={!done.receipt} onClick={() => done.receipt && void printReceipt(done.receipt, i18n.getFixedT(language, "pos"), language, { copy: true })} />
              <a className="p-button p-button-outlined" href={`/receipts/${done.result.receiptToken}`} target="_blank" rel="noreferrer">{t("receipt.digital")}</a>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
