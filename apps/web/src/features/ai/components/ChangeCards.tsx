import { useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { aiKeys, reviseItem, type ChangeItem, type ChangePreview, type ChatMessage, type ConversationDetail } from "../ai-api";
import { useAiStore } from "../ai-store";
import { blockingWarnings } from "../approval-warnings";
import { valueLabel } from "../value-label";
import { CardEditor, WarehouseSelect } from "./CardEditor";
import "./approval-flow.css";

export type Decisions = Record<string, "approve" | "reject">;

interface ChangeCardsProps {
  changes: ChangeItem[];
  busy: boolean;
  canDecide: boolean;
  onDecide: (decisions: Decisions) => void;
  // Notification dialogs can belong to a different conversation than the open chat.
  target?: { conversationId: string; key: string };
  onOpenLink?: () => void;
}

const approvalLabels: Record<string, string> = {
  purchasing_receiveOrder: "approveReceipt",
  purchasing_createSupplierInvoice: "approveInvoice",
  purchasing_approveOrder: "approveOrder",
  payments_supplierPayment: "approvePayment",
};
const impacts: Record<string, string> = {
  purchasing_receiveOrder: "receiptImpact",
  purchasing_createSupplierInvoice: "invoiceImpact",
  payments_supplierPayment: "paymentImpact",
};
const waitingLabels: Record<string, string> = {
  purchasing_receiveOrder: "awaitingReceipt",
  purchasing_createSupplierInvoice: "awaitingInvoice",
  purchasing_approveOrder: "awaitingApproval",
};
const isPending = (c: ChangeItem): boolean => c.status === "PROPOSED";

function flowTitle(changes: ChangeItem[]): string {
  if (changes.length > 1) {
    if (changes.every((c) => c.tool.startsWith("purchasing_") || c.tool === "payments_supplierPayment")) return "ai.change.purchase";
    if (changes.every((c) => c.tool.startsWith("sales_") || c.tool === "payments_customerReceipt")) return "ai.change.sale";
  }
  return "ai.change.actions";
}

export function ChangeCards({ changes, busy, canDecide, onDecide, target, onOpenLink }: ChangeCardsProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const uid = useId();
  const qc = useQueryClient();
  const chatId = useAiStore((s) => s.conversationId);
  const conversationId = target?.conversationId ?? chatId;
  const [selected, setSelected] = useState<string | null>(target?.key ?? null);
  const [edited, setEdited] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejectKeys, setRejectKeys] = useState<string[] | null>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  if (!changes.length) return null;

  const pending = changes.filter(isPending);
  const byKey = new Map(changes.map((c) => [c.key, c]));
  const prerequisite = (c: ChangeItem): string | undefined => c.dependsOn.find((key) => byKey.get(key)?.status !== "EXECUTED");
  const blocked = (c: ChangeItem): boolean => blockingWarnings(c.preview, prerequisite(c) ? c.dependsOn : []).length > 0;
  const next = pending.find((c) => !prerequisite(c)) ?? pending[0];
  const current = selected ?? next?.key ?? changes.find((c) => c.status === "FAILED")?.key ?? changes.at(-1)?.key;
  const locked = busy || saving;
  const simple = pending.filter((c) => c.risk === "low" && !prerequisite(c) && !blocked(c) && !c.preview.warningKeys?.length);
  const rejecting = pending.filter((c) => rejectKeys?.includes(c.key));
  const title = (c: ChangeItem): string => t(c.preview.titleKey || `ai.tool.${c.tool}`, { defaultValue: t(`ai.tool.${c.tool}`, { defaultValue: c.tool }) });
  const label = (value: string): string => {
    const ref = /^\$ref:([^.]+)/.exec(value)?.[1];
    if (ref) {
      const index = changes.findIndex((c) => c.key === ref);
      return byKey.get(ref)?.link?.label ?? (index >= 0 ? t("ai.change.linkStep", { number: index + 1 }) : ref);
    }
    return valueLabel(i18n, value);
  };
  const summary = (c: ChangeItem): string => {
    const values = (c.preview.fields ?? []).filter((f) => f.value && f.value !== "—").map((f) => label(f.value));
    return [...new Set([c.link?.label, ...values].filter(Boolean))].slice(0, 2).join(" · ");
  };
  const fields = changes.flatMap((c) => c.preview.fields ?? []);
  const party = fields.find((f) => ["ai.col.supplier", "ai.col.customer", "ai.col.party"].includes(f.labelKey))?.value;
  const document = fields.find((f) => f.labelKey === "ai.col.document")?.value ?? changes.find((c) => c.link)?.link?.label;
  const subtitle = [party, document].filter((v): v is string => Boolean(v && !v.startsWith("$ref:"))).join(" · ");

  const saved = (key: string, args: ChangeItem["args"], preview: ChangePreview, dependsOn?: string[]): void => {
    const replace = (messages: ChatMessage[]): ChatMessage[] => messages.map((m) => ({
      ...m, changes: m.changes.map((c) => c.key === key && isPending(c) ? { ...c, args, preview, dependsOn: dependsOn ?? c.dependsOn } : c),
    }));
    if (conversationId && useAiStore.getState().conversationId === conversationId) useAiStore.getState().setMessages(replace);
    if (conversationId) qc.setQueryData<ConversationDetail>(aiKeys.conversation(conversationId), (d) => d && { ...d, messages: replace(d.messages) });
    void qc.invalidateQueries({ queryKey: aiKeys.mcpActivity });
    setEdited((keys) => new Set([...keys, key]));
    setSelected(key);
    setEditing(null);
    setError(null);
  };

  const saveWarehouse = async (c: ChangeItem, warehouseCode: string): Promise<void> => {
    if (!warehouseCode || !conversationId || locked) return;
    setSaving(true);
    setError(null);
    try {
      const result = await reviseItem(conversationId, c.key, { ...c.args, warehouseCode }, i18n.language);
      saved(c.key, result.args, result.preview, result.dependsOn);
    } catch (e) {
      const code = isAxiosError(e) ? (e.response?.data as { code?: string } | undefined)?.code : undefined;
      setError(t(`ai.error.${code ?? "TOOL_FAILED"}`, { defaultValue: t("ai.error.TOOL_FAILED") }));
    } finally {
      setSaving(false);
    }
  };

  const decide = (items: ChangeItem[], decision: "approve" | "reject"): void => {
    if (!canDecide || locked || !items.length) return;
    setRejectKeys(null);
    setSelected(null);
    setError(null);
    setEditing(null);
    onDecide(Object.fromEntries(items.map((c) => [c.key, decision])));
  };
  const toggleReject = (open: boolean): void => {
    // Take a snapshot. A new proposal arriving during confirmation is never rejected by this click.
    setRejectKeys(open ? pending.map((c) => c.key) : null);
    requestAnimationFrame(() => (open ? cancelButton : rejectButton).current?.focus());
  };
  const confirm = rejectKeys !== null && rejecting.length > 0;

  return (
    <section className="ai-flow" aria-labelledby={uid} aria-busy={saving}>
      <header className="ai-flow__header">
        <div>
          <strong id={uid}>{t(flowTitle(changes))}</strong>
          {subtitle ? <small dir="auto">{subtitle}</small> : null}
        </div>
        {canDecide && pending.length > 0 && !confirm ? (
          <button type="button" ref={rejectButton} className="ai-flow__btn is-danger" disabled={locked} onClick={() => toggleReject(true)}>
            <i className="pi pi-times-circle" aria-hidden="true" />{t("ai.change.rejectAll")} ({pending.length})
          </button>
        ) : null}
      </header>
      <div className="ai-flow__progress" role="status">
        {t("ai.change.progress", { done: changes.filter((c) => c.status === "EXECUTED").length, total: changes.length })}
        <div aria-hidden="true">{changes.map((c) => <span key={c.key} data-status={isPending(c) && c.preview.warningKeys?.length ? "attention" : c.status} />)}</div>
      </div>
      {confirm ? (
        <div className="ai-flow__confirm" role="group" aria-labelledby={uid + "-confirm"} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); toggleReject(false); } }}>
          <strong id={uid + "-confirm"}>{t("ai.change.confirmReject")}</strong>
          <p>{t("ai.change.rejectHint")}</p>
          <ul>{rejecting.map((c) => <li key={c.key}>{title(c)} <small><bdi>{summary(c)}</bdi></small></li>)}</ul>
          <div className="ai-flow__buttons">
            <button type="button" ref={cancelButton} className="ai-flow__btn" onClick={() => toggleReject(false)}>{t("ai.change.cancelEdit")}</button>
            <button type="button" className="ai-flow__btn is-destructive" disabled={locked} onClick={() => decide(rejecting, "reject")}>
              {t("ai.change.rejectAll")} ({rejecting.length})
            </button>
          </div>
        </div>
      ) : null}
      <div hidden={confirm}>
        <ol className="ai-flow__steps">
          {changes.map((c, index) => {
            const open = c.key === current;
            const proposed = isPending(c);
            const warnings = proposed ? [...new Set(c.preview.warningKeys)] : [];
            const attention = warnings.length > 0;
            const needs = proposed ? prerequisite(c) : null;
            const parent = needs ? byKey.get(needs) : undefined;
            const isEditing = proposed && editing === c.key;
            const disabled = locked || (editing !== null && !isEditing);
            const quickWarehouse = canDecide && conversationId && warnings.includes("ai.warn.warehouseRequired") && c.tool === "purchasing_receiveOrder";
            const state = !proposed ? c.status : attention ? "attention" : needs || (!open && c !== next) ? "queued" : "review";
            const pendingLabel = state === "queued" && parent ? waitingLabels[parent.tool] ?? "queued" : state;
            const status = !proposed ? t(`ai.change.status.${c.status}`) : t(`ai.change.${isEditing ? "editing" : pendingLabel}`);
            const icon = proposed ? null : c.status === "EXECUTED" ? "check" : c.status === "FAILED" ? "exclamation-triangle" : c.status === "SKIPPED" ? "forward" : "times";
            const detailsId = uid + "-" + c.key;
            const meta = summary(c);
            return (
              <li key={c.key} className="ai-flow__step" data-status={state} data-open={open}>
                <div className="ai-flow__row">
                  <button type="button" className="ai-flow__toggle" aria-expanded={open} aria-controls={detailsId}
                    disabled={disabled || isEditing} onClick={() => { setSelected(open ? "" : c.key); setError(null); }}>
                    <span aria-hidden="true" className="ai-flow__node">{icon ? <i className={`pi pi-${icon}`} /> : index + 1}</span>
                    <span className="ai-flow__name">
                      <strong>{title(c)}</strong>
                      {meta ? <small><bdi>{meta}</bdi></small> : null}
                    </span>
                    <span className="ai-flow__status">
                      {attention ? <i className="pi pi-exclamation-triangle" aria-hidden="true" /> : null}
                      {status}
                    </span>
                    <i className={`pi pi-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
                  </button>
                  {proposed && canDecide && !c.auto && conversationId && !isEditing ? (
                    <button type="button" className="ai-flow__edit" disabled={disabled} aria-label={`${t("ai.change.edit")} ${title(c)}`}
                      onClick={() => { setSelected(c.key); setEditing(c.key); setError(null); }}>
                      <i className="pi pi-pencil" aria-hidden="true" />{t("ai.change.edit")}
                    </button>
                  ) : null}
                </div>
                <div id={detailsId} hidden={!open}>
                  {open ? (
                    <div className="ai-flow__body">
                      {needs ? <p className="ai-flow__note"><i className="pi pi-link" aria-hidden="true" />
                        {t("ai.change.waitingFor", { step: parent ? title(parent) : needs })}</p> : null}
                      {warnings.filter((w) => !(quickWarehouse && ["ai.warn.warehouseRequired", "ai.error.WAREHOUSE_REQUIRED"].includes(w))).map((w) => (
                        <p key={w} className="ai-flow__note is-warning"><i className="pi pi-exclamation-triangle" aria-hidden="true" />{t(w, { defaultValue: t("ai.error.INVALID_INPUT") })}</p>
                      ))}
                      {isEditing && conversationId ? (
                        <CardEditor conversationId={conversationId} change={c} onSaved={(args, preview, deps) => saved(c.key, args, preview, deps)} onClose={() => setEditing(null)} onSavingChange={setSaving} />
                      ) : (
                        <>
                          {quickWarehouse ? (
                            <div className="ai-flow__warehouse">
                              <label htmlFor={uid + "-warehouse"}>{t("ai.change.receiptWarehouse")}</label>
                              <WarehouseSelect id={uid + "-warehouse"} selectionOnly required disabled={locked} value={typeof c.args.warehouseCode === "string" ? c.args.warehouseCode : ""}
                                describedBy={uid + "-hint"} onChange={(code) => void saveWarehouse(c, code)} />
                              <small id={uid + "-hint"}>{t("ai.change.warehouseHint")}</small>
                            </div>
                          ) : null}
                          {error ? <p role="alert" className="ai-flow__note is-error">{error}</p> : null}
                          {c.preview.fields?.length ? (
                            <dl className="ai-flow__fields">
                              {c.preview.fields.map((f, i) => (
                                <div key={i}>
                                  <dt>{t(f.labelKey)}</dt>
                                  <dd>
                                    {f.before !== undefined ? <><del><bdi>{label(f.before)}</bdi></del><i className="pi pi-arrow-right" aria-hidden="true" /></> : null}
                                    <bdi>{label(f.value)}</bdi>
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          ) : null}
                          {c.status === "FAILED" && c.errorCode ? <p className="ai-flow__note is-error" role="alert">{t(`ai.error.${c.errorCode}`, { defaultValue: t("ai.error.TOOL_FAILED") })}</p> : null}
                          {c.auto ? <small><i className="pi pi-bolt" aria-hidden="true" /> {t("ai.change.auto")}</small> : null}
                          {c.link ? <Link className="ai-flow__link" to={c.link.path} onClick={onOpenLink}>{t("ai.change.open", { label: c.link.label })} <i className="pi pi-arrow-up-right" aria-hidden="true" /></Link> : null}
                          {proposed && edited.has(c.key) ? <small role="status"><i className="pi pi-pencil" aria-hidden="true" /> {t("ai.change.edited")}</small> : null}
                          {proposed && pending.some((p) => p.dependsOn.includes(c.key)) ? <small>{t("ai.change.dependentReject")}</small> : null}
                          {proposed ? (
                            <footer className="ai-flow__footer">
                              {c.risk === "high" ? <div className="ai-flow__care">
                                <strong><i className="pi pi-shield" aria-hidden="true" /> {t("ai.risk.high")}</strong>
                                <small>{t(`ai.change.${impacts[c.tool] ?? "approvalRequired"}`)}</small>
                              </div> : null}
                              {canDecide ? (
                                <div className="ai-flow__buttons">
                                  <button type="button" className="ai-flow__btn" disabled={locked} onClick={() => decide([c], "reject")}>{t("ai.change.reject")}</button>
                                  <button type="button" className="ai-flow__btn is-primary" disabled={locked || Boolean(needs) || blocked(c)} onClick={() => decide([c], "approve")}>
                                    <i className="pi pi-check" aria-hidden="true" />{t(`ai.change.${approvalLabels[c.tool] ?? "approve"}`)}
                                  </button>
                                </div>
                              ) : <small>{t("ai.mcpBell.noDecidePermission")}</small>}
                            </footer>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
        {canDecide && !target && simple.length > 1 && !editing ? (
          <button type="button" className="ai-flow__btn ai-flow__bulk" disabled={locked} onClick={() => decide(simple, "approve")}>
            <i className="pi pi-check-circle" aria-hidden="true" />{t("ai.change.approveReady", { total: simple.length })}
          </button>
        ) : null}
      </div>
    </section>
  );
}
