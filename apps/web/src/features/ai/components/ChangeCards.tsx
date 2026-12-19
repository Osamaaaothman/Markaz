import { useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { usePermissions } from "../../../shared/auth/use-permissions";
import { aiKeys, fetchConversation, reviseItem, type ChangeItem, type PlanStep, type RevisedItem, type WorkflowPlan } from "../ai-api";
import { useAiStore } from "../ai-store";
import { blockingWarnings } from "../approval-warnings";
import { issueMessage } from "../issue-message";
import { valueLabel } from "../value-label";
import { canCorrect, documentPath, prerequisiteFor, rejectedDependents, reviewSteps, warningField, type ReviewStep } from "../workflow";
import { CardEditor, WarehouseSelect } from "./CardEditor";
import "./approval-flow.css";

export type Decisions = Record<string, "approve" | "reject">;

interface ChangeCardsProps {
  changes: ChangeItem[];
  plan?: WorkflowPlan;
  busy: boolean;
  canDecide: boolean;
  onDecide: (decisions: Decisions) => void;
  onRecheck?: () => void;
  target?: { conversationId: string; key: string; cards: ChangeItem[] };
  onOpenLink?: () => void;
}

const approvalLabels: Record<string, string> = {
  purchasing_receiveOrder: "approveReceipt",
  purchasing_createSupplierInvoice: "approveInvoice",
  purchasing_approveOrder: "approveOrder",
  payments_supplierPayment: "approvePayment",
  sales_createInvoice: "issueInvoice",
  sales_createDeliveryNote: "recordDelivery",
  sales_createCreditNote: "issueCredit",
};
const impacts: Record<string, string> = {
  purchasing_receiveOrder: "receiptImpact",
  purchasing_createSupplierInvoice: "invoiceImpact",
  payments_supplierPayment: "paymentImpact",
  sales_createDeliveryNote: "deliveryImpact",
  sales_createInvoice: "salesInvoiceImpact",
  sales_createCreditNote: "creditImpact",
};
const waitingLabels: Record<string, string> = {
  purchasing_receiveOrder: "awaitingReceipt",
  purchasing_createSupplierInvoice: "awaitingInvoice",
  purchasing_approveOrder: "awaitingApproval",
  sales_createInvoice: "awaitingInvoice",
  sales_createDeliveryNote: "awaitingDelivery",
};

function flowTitle(changes: ChangeItem[]): string {
  if (changes.length > 1) {
    if (changes.every((c) => c.tool.startsWith("purchasing_") || c.tool === "payments_supplierPayment")) return "ai.change.purchase";
    if (changes.every((c) => c.tool.startsWith("sales_") || c.tool === "payments_customerReceipt")) return "ai.change.sale";
  }
  return "ai.change.actions";
}

export function ChangeCards({ changes, plan, busy, canDecide, onDecide, onRecheck, target, onOpenLink }: ChangeCardsProps): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const perms = usePermissions();
  const uid = useId();
  const qc = useQueryClient();
  const chatId = useAiStore((s) => s.conversationId);
  const chatMessages = useAiStore((s) => s.messages);
  const conversationId = target?.conversationId ?? chatId;
  const [selected, setSelected] = useState<string | null>(target?.key ?? null);
  const [edited, setEdited] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<{ id: string; field?: string | undefined } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [rejectKeys, setRejectKeys] = useState<Map<string, number | undefined> | null>(null);
  const rejectButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);

  const rows = reviewSteps(changes, plan);
  if (!rows.length) return null;
  const byId = new Map(rows.map((r) => [r.id, r]));
  const cards = new Map((target ? target.cards : chatMessages.flatMap((m) => m.changes)).map((c) => [c.key, c]));
  const byKey = new Map(rows.flatMap((r) => r.key ? [[r.key, r] as const] : []));
  const pending = rows.flatMap((r) => r.card?.status === "PROPOSED" && (r.status === "PROPOSED" || r.status === "BLOCKED") ? [r.card] : []);
  const prerequisite = (row: ReviewStep): string | undefined => prerequisiteFor(row, byId, cards);
  const warnings = (row: ReviewStep): string[] => {
    if (["EXECUTED", "SKIPPED", "REJECTED"].includes(row.status)) return [];
    return [...new Set([...row.warningKeys, ...(row.card?.preview.warningKeys ?? []), ...(row.errorCode ? [row.errorCode] : [])])];
  };
  const ready = (card: ChangeItem): boolean => {
    const row = byKey.get(card.key);
    if (!row || row.status !== "PROPOSED" || prerequisite(row)) return false;
    const warningKeys = warnings(row);
    return !row.errorCode && (card.tool.startsWith("sales_") ? !warningKeys.length : !blockingWarnings({ warningKeys }, []).length);
  };
  const next = pending.find(ready) ?? pending[0];
  const current = selected ?? (next && byKey.get(next.key)?.id) ?? rows.find((r) => r.status === "FAILED" || r.status === "BLOCKED")?.id ?? rows.at(-1)?.id;
  const locked = busy || saving;
  const simple = pending.filter((c) => c.risk === "low" && ready(c) && !c.preview.warningKeys?.length);
  const rejecting = pending.filter((c) => rejectKeys?.has(c.key) && rejectKeys.get(c.key) === c.revision);
  const dependents = rejectedDependents(rows, rejecting.map((c) => c.key));
  const title = (row: PlanStep): string => {
    const card = byId.get(row.id)?.card;
    const tool = t(`ai.plan.tools.${row.tool}`, { defaultValue: t(`ai.tool.${row.tool}`, { defaultValue: row.tool }) });
    return !plan && card?.preview.titleKey ? t(card.preview.titleKey, { defaultValue: tool }) : tool;
  };
  const label = (value: string): string => {
    const ref = /^\$ref:([^.]+)/.exec(value)?.[1];
    if (ref) {
      const index = rows.findIndex((r) => r.key === ref);
      return byKey.get(ref)?.card?.link?.label ?? (index >= 0 ? t("ai.change.linkStep", { number: index + 1 }) : ref);
    }
    return valueLabel(i18n, value);
  };
  const summary = (c: ChangeItem): string => {
    const values = (c.preview.fields ?? []).filter((f) => f.value && f.value !== "—").map((f) => label(f.value));
    return [...new Set([c.link?.label, ...values].filter(Boolean))].slice(0, 2).join(" · ");
  };
  const fields = changes.flatMap((c) => c.preview.fields ?? []);
  const party = fields.find((f) => ["ai.col.supplier", "ai.col.customer", "ai.col.party"].includes(f.labelKey))?.value;
  const documentLabel = fields.find((f) => f.labelKey === "ai.col.document")?.value ?? changes.find((c) => c.link)?.link?.label;
  const subtitle = [party, documentLabel].filter((v): v is string => Boolean(v && !v.startsWith("$ref:"))).join(" · ");

  const saved = async (row: ReviewStep, result: RevisedItem): Promise<void> => {
    if (!conversationId) return;
    const generation = useAiStore.getState().generation;
    setSaving(true);
    try {
      // A corrected failed card can be replaced with a new key. Refresh the entire plan including
      // dependent checks, never mutate the previous failed attempt into an unconfirmed success.
      const fresh = await fetchConversation(conversationId);
      const chat = useAiStore.getState();
      if (chat.conversationId === conversationId && chat.generation === generation && !chat.busy) {
        chat.setConversation(fresh);
        if (fresh.conversation.running) useAiStore.setState({ syncError: "TURN_RUNNING" });
      }
      qc.setQueryData(aiKeys.conversation(conversationId), fresh);
      void qc.invalidateQueries({ queryKey: aiKeys.mcpActivity });
      void qc.invalidateQueries({ queryKey: [...aiKeys.conversations, "list"] });
      setEdited((keys) => new Set([...keys, result.key ?? row.key ?? row.id]));
      setSelected(row.id);
      setError(null);
    } catch {
      const chat = useAiStore.getState();
      if (chat.conversationId === conversationId && chat.generation === generation) useAiStore.setState({ syncError: "NETWORK" });
      void qc.invalidateQueries({ queryKey: aiKeys.conversation(conversationId) });
      setError(t("ai.error.REVIEW_INTERRUPTED"));
    } finally {
      setEditing(null);
      setSaving(false);
    }
  };

  const saveWarehouse = async (row: ReviewStep, warehouseCode: string): Promise<void> => {
    const c = row.card;
    if (!warehouseCode || !conversationId || locked || !c) return;
    setSaving(true);
    setError(null);
    try {
      const result = await reviseItem(conversationId, c.key, { ...c.args, warehouseCode }, i18n.language, c.revision);
      await saved(row, result);
    } catch (e) {
      const code = isAxiosError(e) ? (e.response?.data as { code?: string } | undefined)?.code : undefined;
      setError(issueMessage(t, code ?? "REVIEW_INTERRUPTED"));
    } finally {
      setSaving(false);
    }
  };

  const decide = (items: ChangeItem[], decision: "approve" | "reject"): void => {
    if (!canDecide || locked || !items.length || (decision === "approve" && !items.every(ready))) return;
    setRejectKeys(null);
    setSelected(null);
    setError(null);
    setEditing(null);
    onDecide(Object.fromEntries(items.map((c) => [c.key, decision])));
  };
  const toggleReject = (open: boolean): void => {
    setRejectKeys(open ? new Map(pending.map((c) => [c.key, c.revision])) : null);
    requestAnimationFrame(() => (open ? cancelButton : rejectButton).current?.focus());
  };
  const confirm = rejectKeys !== null && rejecting.length > 0;
  const alerts = rows.flatMap((row) => {
    const reasons = new Map(warnings(row).map((key) => [issueMessage(t, key, "ai.error.INVALID_INPUT"), key]));
    return [...reasons].map(([message, key]) => ({ row, message, key }));
  });
  const editable = (row: ReviewStep): boolean => Boolean(canDecide && conversationId && row.card && canCorrect(row.card)
    && ["PROPOSED", "BLOCKED", "FAILED"].includes(row.status));
  const reveal = (row: ReviewStep, reason?: string): void => {
    setSelected(row.id);
    setError(null);
    const field = reason && warningField(reason);
    if (field && editable(row)) setEditing({ id: row.id, field });
    else requestAnimationFrame(() => document.getElementById(uid + "-" + row.id + "-toggle")?.focus());
  };
  const done = rows.filter((r) => r.status === "EXECUTED").length;
  const customer = rows.find((r) => r.tool === "parties_createCustomer" && r.status === "EXECUTED");
  const customerLink = customer?.link ?? customer?.card?.link;
  const customerPath = customerLink ? documentPath(customerLink, "parties_createCustomer") : "/parties?kind=CUSTOMER";

  return (
    <section className="ai-flow" aria-labelledby={uid} aria-busy={saving}>
      <header className="ai-flow__header">
        <div>
          <strong id={uid}><bdi>{plan?.goal || t(plan ? "ai.plan.title" : flowTitle(changes))}</bdi></strong>
          {subtitle ? <small><bdi>{subtitle}</bdi></small> : null}
        </div>
        {canDecide && pending.length > 0 && !confirm ? (
          <button type="button" ref={rejectButton} className="ai-flow__btn is-danger" disabled={locked || Boolean(editing)} onClick={() => toggleReject(true)}>
            <i className="pi pi-times-circle" aria-hidden="true" />{t("ai.change.rejectAll")} ({pending.length})
          </button>
        ) : null}
      </header>
      <div className="ai-flow__progress" role="status">
        {t("ai.change.progress", { done, total: rows.length })}
        <div aria-hidden="true">{rows.map((r) => <span key={r.id} data-status={r.status === "PROPOSED" && warnings(r).length ? "attention" : r.status} />)}</div>
      </div>
      {confirm ? (
        <div className="ai-flow__confirm" role="group" aria-labelledby={uid + "-confirm"} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); toggleReject(false); } }}>
          <strong id={uid + "-confirm"}>{t("ai.change.confirmReject")}</strong>
          <p>{t("ai.change.rejectHint")}</p>
          <ul>{rejecting.map((c) => <li key={c.key}>{title(byKey.get(c.key)!)} <small><bdi>{summary(c)}</bdi></small></li>)}</ul>
          {dependents.length ? <p>{t("ai.plan.skips")} {dependents.map(title).join(" · ")}</p> : null}
          <div className="ai-flow__buttons">
            <button type="button" ref={cancelButton} className="ai-flow__btn" onClick={() => toggleReject(false)}>{t("ai.change.cancelEdit")}</button>
            <button type="button" className="ai-flow__btn is-destructive" disabled={locked} onClick={() => decide(rejecting, "reject")}>
              {t("ai.change.rejectAll")} ({rejecting.length})
            </button>
          </div>
        </div>
      ) : null}
      <div hidden={confirm}>
        {alerts.length ? (
          <div className="ai-flow__issues" role="status">
            <strong><i className="pi pi-exclamation-triangle" aria-hidden="true" /> {t("ai.plan.needsReview")}</strong>
            <ul>{alerts.map(({ row, message, key }) => (
              <li key={row.id + "-" + key}>
                {key.includes("COMPLIANCE_BUYER_") && row.tool.startsWith("sales_") && perms.can("party:read") ? (
                  <Link to={customerPath} onClick={onOpenLink}>
                    <span>{title(row)}</span> · {message} <i className="pi pi-external-link" aria-hidden="true" />
                  </Link>
                ) : (
                  <button type="button" disabled={Boolean(editing) || locked} onClick={() => reveal(row, key)}>
                    <span>{title(row)}</span> · {message}
                  </button>
                )}
              </li>
            ))}</ul>
          </div>
        ) : null}
        {error ? <p role="alert" className="ai-flow__note is-error">{error}</p> : null}
        <ol className="ai-flow__steps">
          {rows.map((row, index) => {
            const c = row.card;
            const open = row.id === current;
            const proposed = c && pending.includes(c);
            const problems = warnings(row);
            const attention = problems.length > 0 || (row.status === "BLOCKED" && !prerequisite(row));
            const needs = prerequisite(row);
            const parent = needs ? byId.get(needs) : undefined;
            const isEditing = editable(row) && editing?.id === row.id;
            const disabled = saving || (editing !== null && !isEditing);
            const quickWarehouse = canDecide && conversationId && problems.includes("ai.warn.warehouseRequired") && row.tool === "purchasing_receiveOrder";
            const future = row.status === "PLANNED" || row.status === "BLOCKED";
            const state = !proposed && !future ? row.status : attention ? "attention" : needs || future ? "queued" : "review";
            const pendingLabel = state === "queued" && parent ? waitingLabels[parent.tool] ?? "queued" : state;
            const status = !proposed && !future ? t(`ai.change.status.${row.status}`) : t(`ai.change.${isEditing ? "editing" : pendingLabel}`);
            const icon = row.status === "EXECUTED" ? "check" : row.status === "FAILED" ? "exclamation-triangle" : row.status === "SKIPPED" ? "forward" : row.status === "REJECTED" ? "times" : null;
            const detailsId = uid + "-" + row.id;
            const meta = c ? summary(c) : row.link?.label;
            const link = row.link ?? c?.link;
            const fallback = canDecide && (proposed || future || row.status === "FAILED") && row.fallbackPath
              && /^\/sales\/invoices\/new(?:\?|$)/.test(row.fallbackPath) && perms.can("sales_invoice:create") ? row.fallbackPath : undefined;
            const impact = impacts[row.tool];
            return (
              <li key={row.id} className="ai-flow__step" data-status={state} data-open={open}>
                <div className="ai-flow__row">
                  <button type="button" className="ai-flow__toggle" id={detailsId + "-toggle"} aria-expanded={open} aria-controls={detailsId}
                    disabled={disabled || isEditing} onClick={() => { setSelected(open ? "" : row.id); setError(null); }}>
                    <span aria-hidden="true" className="ai-flow__node">{icon ? <i className={`pi pi-${icon}`} /> : index + 1}</span>
                    <span className="ai-flow__name">
                      <strong>{title(row)}</strong>
                      {meta ? <small><bdi>{meta}</bdi></small> : null}
                      {parent && (proposed || future) ? <small>{t("ai.change.waitingFor", { step: title(parent) })}</small> : null}
                    </span>
                    <span className="ai-flow__status">
                      {attention && state !== "FAILED" ? <i className="pi pi-exclamation-triangle" aria-hidden="true" /> : null}
                      {status}
                    </span>
                    <i className={`pi pi-chevron-${open ? "up" : "down"}`} aria-hidden="true" />
                  </button>
                  {editable(row) && !isEditing ? (
                    <button type="button" className="ai-flow__edit" disabled={busy || disabled} aria-label={`${t("ai.change.edit")} ${title(row)}`}
                      onClick={() => { setSelected(row.id); setEditing({ id: row.id }); setError(null); }}>
                      <i className="pi pi-pencil" aria-hidden="true" />{t("ai.change.edit")}
                    </button>
                  ) : null}
                </div>
                <div id={detailsId} hidden={!open}>
                  {open ? (
                    <div className="ai-flow__body">
                      {isEditing && conversationId && c ? (
                        <CardEditor conversationId={conversationId} change={c} focusField={editing?.field}
                          onSaved={(result) => saved(row, result)} onClose={() => setEditing(null)} onSavingChange={setSaving} />
                      ) : (
                        <>
                          {quickWarehouse && c && proposed ? (
                            <div className="ai-flow__warehouse">
                              <label htmlFor={uid + "-warehouse"}>{t("ai.change.receiptWarehouse")}</label>
                              <WarehouseSelect id={uid + "-warehouse"} selectionOnly required disabled={locked} value={typeof c.args.warehouseCode === "string" ? c.args.warehouseCode : ""}
                                describedBy={uid + "-hint"} onChange={(code) => void saveWarehouse(row, code)} />
                              <small id={uid + "-hint"}>{t("ai.change.warehouseHint")}</small>
                            </div>
                          ) : null}
                          {c?.preview.fields?.length ? (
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
                          {!c && future ? <p className="ai-flow__note">{t("ai.plan.future")}</p> : null}
                          {c?.auto && row.status === "EXECUTED" ? <small><i className="pi pi-bolt" aria-hidden="true" /> {t("ai.change.auto")}</small> : null}
                          {link && (!link.path.startsWith("/parties/") || perms.can("party:read")) ? <Link className="ai-flow__link" to={documentPath(link, row.tool)} onClick={onOpenLink}>{t("ai.change.open", { label: link.label })} <i className="pi pi-arrow-up-right" aria-hidden="true" /></Link> : null}
                          {fallback ? <Link className="ai-flow__link" to={fallback} onClick={onOpenLink}>{t("ai.plan.manualInvoice")}</Link> : null}
                          {row.attempts.length ? (
                            <details className="ai-flow__attempts">
                              <summary>{t("ai.plan.history", { count: row.attempts.length })}</summary>
                              {row.attempts.map((a) => <small key={a.key}><bdi>{summary(a)}</bdi> · {a.errorCode ? issueMessage(t, a.errorCode) : t(`ai.change.status.${a.status}`)}</small>)}
                            </details>
                          ) : null}
                          {c && proposed && edited.has(c.key) ? <small role="status"><i className="pi pi-pencil" aria-hidden="true" /> {t("ai.change.edited")}</small> : null}
                          {proposed && rows.some((r) => r.dependsOn.includes(row.id)) ? <small>{t("ai.change.dependentReject")}</small> : null}
                          {impact && (future || proposed) ? <p className="ai-flow__note"><i className="pi pi-shield" aria-hidden="true" />{t(`ai.change.${impact}`)}</p> : null}
                          {proposed && c ? (
                            <footer className="ai-flow__footer">
                              {c.risk === "high" ? <div className="ai-flow__care">
                                <strong><i className="pi pi-shield" aria-hidden="true" /> {t("ai.risk.high")}</strong>
                                {!impact ? <small>{t("ai.change.approvalRequired")}</small> : null}
                              </div> : null}
                              {canDecide ? (
                                <div className="ai-flow__buttons">
                                  <button type="button" className="ai-flow__btn" disabled={locked} onClick={() => decide([c], "reject")}>{t("ai.change.reject")}</button>
                                  <button type="button" className="ai-flow__btn is-primary" disabled={locked || !ready(c)} onClick={() => decide([c], "approve")}>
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
        {canDecide && onRecheck && (alerts.length || rows.some((r) => r.status === "BLOCKED" || r.status === "PLANNED")) ? (
          <button type="button" className="ai-flow__btn ai-flow__bulk" disabled={locked || Boolean(editing)} onClick={onRecheck}>
            <i className="pi pi-refresh" aria-hidden="true" /> {t("ai.plan.recheck")}
          </button>
        ) : null}
        {canDecide && !target && simple.length > 1 && !editing ? (
          <button type="button" className="ai-flow__btn ai-flow__bulk" disabled={locked} onClick={() => decide(simple, "approve")}>
            <i className="pi pi-check-circle" aria-hidden="true" />{t("ai.change.approveReady", { total: simple.length })}
          </button>
        ) : null}
      </div>
    </section>
  );
}
