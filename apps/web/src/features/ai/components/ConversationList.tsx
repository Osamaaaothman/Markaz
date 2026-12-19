import { useState } from "react";
import { useTranslation } from "react-i18next";
import { formatDateTime } from "../../../shared/lib/format-date";
import { useConversations, useUpdateConversation } from "../ai-api";
import { useAiStore } from "../ai-store";
import { useAssistantChat } from "../use-assistant-chat";

export function ConversationList({ onPicked }: { onPicked?: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const [archived, setArchived] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const list = useConversations(archived);
  const update = useUpdateConversation();
  const activeId = useAiStore((s) => s.conversationId);
  const chat = useAssistantChat();
  const items = list.data?.pages.flat() ?? [];
  const label = t(archived ? "ai.history.restore" : "ai.history.archive");

  const pick = async (id: string): Promise<void> => {
    setOpenFailed(false);
    if (await chat.openConversation(id)) onPicked?.();
    else setOpenFailed(true);
  };

  const toggleArchive = (id: string): void => {
    update.mutate({ id, archived: !archived }, {
      onSuccess: () => {
        if (useAiStore.getState().conversationId !== id) return;
        if (archived) useAiStore.setState({ archived: false });
        else chat.newChat();
      },
    });
  };

  return (
    <div className="ai-history">
      <button type="button" className="ai-history__new" onClick={() => { chat.newChat(); onPicked?.(); }}>
        <i className="pi pi-plus" aria-hidden="true" /> {t("ai.history.new")}
      </button>
      <div className="ai-history__filters" role="group" aria-label={t("ai.history.title")}>
        {[false, true].map((view) => (
          <button key={String(view)} type="button" aria-pressed={archived === view}
            onClick={() => { setArchived(view); setOpenFailed(false); }}>
            {t(view ? "ai.history.archiveTab" : "ai.history.activeTab")}
          </button>
        ))}
      </div>
      {list.isLoading ? <p className="ai-history__empty" role="status">{t("status.loading")}</p> : null}
      {list.isError || openFailed ? (
        <p className="ai-history__empty" role="alert">{t("ai.error.NETWORK")}
          {list.isError ? <button type="button" className="ai-btn ai-btn--ghost" onClick={() => void list.refetch()}>{t("ai.recovery.refresh")}</button> : null}
        </p>
      ) : null}
      {list.isSuccess && items.length === 0 ? <p className="ai-history__empty">{t(archived ? "ai.history.emptyArchive" : "ai.history.empty")}</p> : null}
      <ul>
        {items.map((c) => (
          <li key={c.id} className={c.id === activeId ? "is-active" : undefined}>
            <button type="button" className="ai-history__item" onClick={() => void pick(c.id)}>
              <span className="ai-history__title" title={c.title}>
                {c.pinned ? <i className="pi pi-thumbtack" aria-hidden="true" /> : null}
                {c.status === "AWAITING_APPROVAL" ? <span className="ai-dot" title={t("ai.history.waiting")} /> : null}
                <span><bdi>{c.title}</bdi></span>
              </span>
              <span className="ai-history__meta">{c.running ? t("ai.timeline.working") : t(`ai.mode.${c.mode}`)} · {formatDateTime(c.updatedAt, i18n.language)}</span>
            </button>
            <span className="ai-history__actions">
              {!archived ? (
                <button type="button" className={`ai-icon-btn${c.pinned ? " is-pinned" : ""}`} disabled={update.isPending}
                  onClick={() => update.mutate({ id: c.id, pinned: !c.pinned })}
                  aria-label={t(c.pinned ? "ai.history.unpin" : "ai.history.pin")} title={t(c.pinned ? "ai.history.unpin" : "ai.history.pin")}>
                  <i className="pi pi-thumbtack" aria-hidden="true" />
                </button>
              ) : null}
              <button type="button" className="ai-icon-btn" disabled={update.isPending} aria-label={label + " · " + c.title}
                title={label} onClick={() => toggleArchive(c.id)}>
                <i className={archived ? "pi pi-replay" : "pi pi-inbox"} aria-hidden="true" />
              </button>
            </span>
          </li>
        ))}
      </ul>
      {list.hasNextPage ? (
        <button type="button" className="ai-btn ai-btn--ghost" disabled={list.isFetching} onClick={() => void list.fetchNextPage()}>
          {t(list.isFetchingNextPage ? "status.loading" : "ai.history.more")}
        </button>
      ) : null}
    </div>
  );
}
