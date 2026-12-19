import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { useUpdateConversation } from "../ai-api";
import { useAiStore } from "../ai-store";
import { issueMessage } from "../issue-message";
import type { useAssistantChat } from "../use-assistant-chat";

export function Recovery({ chat }: { chat: ReturnType<typeof useAssistantChat> }): React.JSX.Element | null {
  const { t } = useTranslation();
  const { syncError, conversationId, busy, archived, resumable, held, draft, attachment, pending } = useAiStore();
  const update = useUpdateConversation();
  const { openConversation } = chat;
  useEffect(() => {
    if (!syncError || !conversationId || busy) return;
    const refresh = (): void => { void openConversation(conversationId); };
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [syncError, conversationId, busy, openConversation]);

  if (syncError) return (
    <div role="alert" className="ai-recovery">
      <span>{issueMessage(t, syncError)}</span>
      {conversationId ? <button type="button" className="ai-flow__btn" disabled={busy} onClick={() => void openConversation(conversationId)}>
        {t("ai.recovery.refresh")}
      </button> : null}
    </div>
  );
  if (archived && conversationId) return (
    <div className="ai-recovery">
      <span>{t("ai.history.archived")}</span>
      <button type="button" className="ai-flow__btn" disabled={update.isPending || busy}
        onClick={() => update.mutate({ id: conversationId, archived: false }, {
          onSuccess: () => { if (useAiStore.getState().conversationId === conversationId) void openConversation(conversationId); },
        })}>
        {t("ai.history.restore")}
      </button>
    </div>
  );
  if (busy) return null;
  const requests = pending.filter((p) => (p.conversationId ?? null) === conversationId);
  const drafts = !conversationId && !draft && !attachment ? Object.entries(held).filter(([key]) => key.startsWith("new:")) : [];
  return (
    <>
      {resumable ? (
        <div className="ai-recovery" role="status">
          <span>{t("ai.recovery.interrupted")}</span>
          <button type="button" className="ai-flow__btn is-primary" onClick={chat.resume}>{t("ai.recovery.resume")}</button>
        </div>
      ) : null}
      {requests.map((p) => (
        <div key={p.clientMessageId} className="ai-recovery" role="status">
          <span>{t("ai.recovery.unsent")} · {t("ai.mode." + p.mode)}
            <small><bdi>{p.text}</bdi> {p.file ? <bdi>{p.file.name}</bdi> : null}</small>
          </span>
          <button type="button" className="ai-flow__btn" onClick={() => chat.retryMessage(p)}>{t("ai.recovery.retry")}</button>
          <button type="button" className="ai-flow__btn" disabled={Boolean(draft || attachment)} onClick={() => {
            useAiStore.setState((s) => ({ draft: p.text, attachment: p.file ?? null, draftRequest: p, pending: s.pending.filter((item) => item !== p) }));
          }}>{t("ai.recovery.toDraft")}</button>
        </div>
      ))}
      {drafts.map(([id, saved]) => (
        <div className="ai-recovery" key={id}>
          <span>{t("ai.recovery.draft")}</span>
          <button type="button" className="ai-flow__btn" onClick={() => {
            const rest = { ...held };
            delete rest[id];
            useAiStore.setState({ draft: saved.text, attachment: saved.file, held: rest, draftRequest: saved.original });
          }}>{t("ai.recovery.toDraft")}</button>
        </div>
      ))}
    </>
  );
}
