import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { Dialog } from "primereact/dialog";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { apiClient } from "../../shared/api/client";
import { usePermissions } from "../../shared/auth/use-permissions";
import { aiKeys, ChatHttpError, fetchConversation, streamChat } from "./ai-api";
import { useAiStore } from "./ai-store";
import { groupChanges } from "./change-groups";
import { decisionVersions } from "./workflow";
import { issueMessage } from "./issue-message";
import { ChangeCards, type Decisions } from "./components/ChangeCards";

type Target = { conversationId: string; key: string };

export function McpCardDialog({ target, onClose }: { target: Target | null; onClose: () => void }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const perms = usePermissions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = target?.conversationId ?? "";
  const chatBusy = useAiStore((s) => s.conversationId === id && s.busy);
  const detail = useQuery({
    queryKey: aiKeys.conversation(id),
    enabled: Boolean(target),
    queryFn: () => fetchConversation(id),
  });
  const changes = [...groupChanges(detail.data?.messages ?? []).values()].find((items) => items.some((c) => c.key === target?.key));
  const close = (): void => {
    if (busy) return;
    setError(null);
    onClose();
  };

  const decide = async (decisions: Decisions): Promise<void> => {
    if (!target || busy || chatBusy) return;
    const entries = Object.entries(decisions);
    const locale = i18n.language === "ar" ? "ar" : "en";
    setBusy(true);
    setError(null);
    try {
      if (entries.length === 1) {
        const [key, decision] = entries[0]!;
        await apiClient.post(`/v1/ai/conversations/${id}/items/${key}/decision`, { decision, locale, revision: changes?.find((c) => c.key === key)?.revision });
      } else if (entries.length && entries.every(([, decision]) => decision === "reject")) {
        // A rejection-only batch never invokes a model. MCP approvals always use the single-item endpoint.
        let failure: string | undefined;
        let completed = false;
        await streamChat(`/v1/ai/conversations/${id}/decisions`, { decisions, locale, versions: decisionVersions(changes ?? [], decisions) }, (e) => {
          if (e.type === "error") failure = e.code;
          if (e.type === "done") completed = true;
        }, new AbortController().signal);
        if (failure || !completed) throw new ChatHttpError(0, failure ?? "NETWORK");
      }
    } catch (e) {
      const code = e instanceof ChatHttpError ? e.code : isAxiosError(e) ? (e.response?.data as { code?: string } | undefined)?.code : undefined;
      setError(issueMessage(t, code ?? "REVIEW_INTERRUPTED"));
    } finally {
      // Include changes to dependent steps and keep a matching open chat in sync.
      const fresh = await detail.refetch();
      const chat = useAiStore.getState();
      if (fresh.isSuccess && chat.conversationId === id && !chat.busy) {
        chat.setConversation(fresh.data);
      }
      setBusy(false);
      void qc.invalidateQueries({ queryKey: aiKeys.mcpActivity });
      void qc.invalidateQueries({ queryKey: [...aiKeys.conversations, "list"] });
    }
  };

  return (
    <Dialog visible={target !== null} onHide={close} closable={!busy} closeOnEscape={!busy}
      header={detail.data?.conversation.title ?? t("ai.mcpBell.title")} className="ai-mcp-dialog" draggable={false}>
      {detail.isPending ? <p className="ai-tokens__note">{t("status.loading")}</p> : null}
      {detail.isError || (detail.isSuccess && !changes) ? <p className="erp-page__error">{t(detail.isError ? "ai.error.NETWORK" : "ai.error.CHANGE_NOT_FOUND")}</p> : null}
      {error ? <p className="ai-error" role="alert">{error}</p> : null}
      {changes && target && detail.isSuccess ? (
        <ChangeCards key={id + target.key} target={{ ...target, cards: detail.data.messages.flatMap((m) => m.changes) }} changes={changes} busy={busy || chatBusy || detail.isFetching || detail.data.conversation.running === true}
          canDecide={perms.can("ai_assistant:interact")} onDecide={(d) => void decide(d)} onOpenLink={close} />
      ) : null}
    </Dialog>
  );
}
