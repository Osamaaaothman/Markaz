import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useLocation } from "react-router-dom";
import { aiKeys, ChatHttpError, fetchConversation, recheckConversation, stopConversation, streamChat, type ChatEvent, type ChatMessage, type DisplayBlock } from "./ai-api";
import { applyEvent } from "./chat-events";
import { useAiStore } from "./ai-store";
import { decisionVersions, messageRequest, type PendingMessage } from "./workflow";
import { looksLikeWrite } from "./write-intent";

let tempId = 0;
const localId = (): string => `local-${Date.now()}-${tempId++}`;
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const store = useAiStore;
const current = (generation: number): boolean => store.getState().generation === generation;
const blank = (): ChatMessage => ({ id: localId(), role: "assistant", text: "", blocks: [], timeline: [], errorCode: null, changes: [] });

// A disconnected POST is never retried as a decision. Re-read saved outcomes and follow the
// server turn until it ends. Changing views detaches this reader without stopping the server.
async function sync(id: string, generation: number): Promise<void> {
  let failures = 0;
  while (current(generation)) {
    try {
      const detail = await fetchConversation(id);
      if (!current(generation)) return;
      store.getState().setConversation(detail);
      if (!detail.conversation.running) return;
      failures = 0;
      await sleep(1500);
    } catch {
      if (++failures >= 3) throw new ChatHttpError(0, "NETWORK");
      await sleep(500 * failures);
    }
  }
}

export function useAssistantChat() {
  const { i18n } = useTranslation();
  const location = useLocation();
  const qc = useQueryClient();
  const locale = i18n.language === "ar" ? "ar" : "en";

  const refreshHistory = useCallback(() => {
    void qc.invalidateQueries({ queryKey: aiKeys.conversations });
    void qc.invalidateQueries({ queryKey: aiKeys.me });
    void qc.invalidateQueries({ queryKey: aiKeys.mcpActivity });
  }, [qc]);

  const openConversation = useCallback(async (id: string, check = false) => {
    const generation = store.getState().generation + 1;
    store.setState({ generation, busy: true, syncError: null });
    try {
      if (check) await recheckConversation(id, locale);
      await sync(id, generation);
      return current(generation);
    } catch {
      if (current(generation) && store.getState().conversationId === id) store.setState({ syncError: check ? "CHECK_UNAVAILABLE" : "NETWORK" });
      return false;
    } finally {
      if (current(generation)) store.setState({ busy: false });
      refreshHistory();
    }
  }, [locale, refreshHistory]);

  const run = useCallback(
    async (path: string, body: Record<string, unknown> | FormData, request?: PendingMessage) => {
      const s = store.getState();
      if (s.busy || s.archived || s.syncError) return;
      const generation = s.generation + 1;
      const assistant: ChatMessage = { ...blank(), streaming: true };
      const userBlocks: DisplayBlock[] = request?.file ? [{ kind: "upload", name: request.file.name, contentType: request.file.type, sizeBytes: request.file.size }] : [];
      const user: ChatMessage | null = request ? { ...blank(), role: "user", text: request.text, blocks: userBlocks } : null;
      let acknowledged = !request;
      let completed = false;
      let streamError: string | undefined;
      store.setState({ generation, busy: true, resumable: false, syncError: null,
        ...(request ? { pending: [...s.pending.filter((p) => p.clientMessageId !== request.clientMessageId), request] } : {}),
      });
      s.setMessages((m) => [...m, ...(user ? [user] : []), assistant]);
      const update = (e: ChatEvent): void => {
        if (e.type === "conversation" && request) {
          acknowledged = true;
          store.setState((state) => ({ pending: state.pending.filter((p) => p.clientMessageId !== request.clientMessageId) }));
          if (current(generation)) store.getState().setConversationId(e.id);
          return;
        }
        if (!current(generation)) return;
        if (e.type === "plans") { store.setState({ plans: e.plans }); return; }
        if (e.type === "error") { streamError = e.code; store.getState().flashOnce("error"); }
        if (e.type === "executed" || (e.type === "outcome" && e.outcome.status === "EXECUTED")) store.getState().flashOnce("success");
        if (e.type === "compacted") {
          store.getState().setMessages((list) => {
            const at = list.map((m) => m.role).lastIndexOf("user");
            const divider: ChatMessage = { ...blank(), role: "divider", text: null };
            return at < 0 ? [...list, divider] : [...list.slice(0, at), divider, ...list.slice(at)];
          });
          return;
        }
        if (e.type === "outcome" || e.type === "preview_updated") {
          const key = e.type === "outcome" ? e.outcome.key : e.key;
          store.getState().setMessages((list) => list.map((msg) => ({
            ...msg, changes: msg.changes.map((c) => {
              if (c.key !== key) return c;
              if (e.type === "preview_updated") return { ...c, preview: e.preview, ...(e.revision !== undefined ? { revision: e.revision } : {}) };
              return { ...c, status: e.outcome.status, link: e.outcome.link ?? c.link, errorCode: e.outcome.errorCode ?? null };
            }),
          })));
          return;
        }
        if (e.type === "done") { completed = true; store.getState().setStatus(e.status); }
        store.getState().setMessages((list) => list.map((msg) => msg.id === assistant.id ? applyEvent(msg, e) : msg));
      };
      try {
        // A dead connection may never close the stream. The server keeps running while we
        // reconcile through GET, without sending the original approval again.
        const signal = typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(120_000) : new AbortController().signal;
        await streamChat(path, body, update, signal);
      } catch (error) {
        streamError = error instanceof ChatHttpError ? error.code : "NETWORK";
      } finally {
        if (current(generation)) {
          const id = store.getState().conversationId;
          const code = streamError ?? "NETWORK";
          // An unacknowledged message is still in the outbox, including its original file and ID.
          // Erase the optimistic copy so a retry never shows two sent messages.
          if (!acknowledged) {
            s.setMessages((list) => list.filter((m) => m.id !== user?.id && m.id !== assistant.id));
          }
          if (id) {
            try {
              await sync(id, generation);
            } catch {
              if (current(generation)) store.setState({ syncError: "NETWORK" });
            }
          }
          if (current(generation)) {
            if (!completed && (!acknowledged || (streamError && streamError !== "NETWORK"))) {
              s.setMessages((list) => [...list, { ...blank(), errorCode: code }]);
            }
            s.setMessages((list) => list.map((msg) => msg.streaming ? { ...msg, streaming: false, errorCode: code } : msg));
            store.setState({ busy: false });
          }
        }
        refreshHistory();
      }
    },
    [refreshHistory],
  );

  const retryMessage = useCallback((pending: PendingMessage) => {
    if ((pending.conversationId ?? null) !== store.getState().conversationId) return;
    const { path, body } = messageRequest(pending);
    void run(path, body, pending);
  }, [run]);

  const send = useCallback(
    (text: string, opts: { force?: boolean; file?: File } = {}) => {
      const s = store.getState();
      const trimmed = text.trim();
      if (!trimmed || s.busy || s.archived || s.syncError) return;
      s.remember(trimmed);
      if (s.mode === "ask" && !opts.force && !opts.file && looksLikeWrite(trimmed)) {
        s.setMessages((m) => [...m, { ...blank(), role: "user", text: trimmed }, { ...blank(), text: null, blocks: [{ kind: "needsMode", text: trimmed }] }]);
        return;
      }
      const entityId = /\/([0-9a-f]{8}-[0-9a-f-]{27,})$/.exec(location.pathname)?.[1];
      // Restoring a draft or recalling the same unconfirmed text must not mint another ID.
      const original = [s.draftRequest, ...s.pending].find((p) =>
        p && (p.conversationId ?? null) === s.conversationId && p.text === trimmed && p.file === opts.file,
      );
      retryMessage({ clientMessageId: original?.clientMessageId ?? crypto.randomUUID(), text: trimmed, mode: s.mode, locale,
        ...(s.conversationId ? { conversationId: s.conversationId } : {}),
        ...(s.includePage ? { page: { route: location.pathname, ...(entityId ? { entityId } : {}) } } : {}),
        ...(opts.file ? { file: opts.file } : {}),
      });
    },
    [locale, location.pathname, retryMessage],
  );

  const decide = useCallback((decisions: Record<string, "approve" | "reject">) => {
    const { conversationId: id, messages } = store.getState();
    if (!id) return;
    const versions = decisionVersions(messages.flatMap((m) => m.changes), decisions);
    void run(`/v1/ai/conversations/${id}/decisions`, { decisions, versions, locale });
  }, [locale, run]);

  const resume = useCallback(() => {
    const { conversationId: id, resumable } = store.getState();
    if (id && resumable) void run(`/v1/ai/conversations/${id}/resume`, { locale });
  }, [locale, run]);

  const stop = useCallback(() => {
    const { conversationId: id, generation } = store.getState();
    if (id) void stopConversation(id).catch(() => {
      if (current(generation)) store.setState({ syncError: "NETWORK" });
    });
  }, []);

  const newChat = useCallback(() => store.getState().fresh(), []);

  const switchAndSend = useCallback((text: string) => {
    store.getState().setMode("review");
    send(text, { force: true });
  }, [send]);

  return { send, switchAndSend, decide, stop, newChat, openConversation, retryMessage, resume };
}
