import { create } from "zustand";
import { persist } from "zustand/middleware";
import { useAuthStore } from "../../shared/auth/auth-store";
import { tokenPrincipal } from "../../shared/auth/token-principal";
import type { AssistantMode, ChatMessage, ConversationDetail, WorkflowPlan } from "./ai-api";
import { pendingSnapshot, restorePending, type PendingMessage } from "./workflow";

interface Draft { text: string; file: File | null; original: PendingMessage | null }

// UI state of the assistant. The panel and the live conversation are shared between the side panel
// and the full page so switching between them keeps the chat. Only the chosen mode is remembered.
interface AiState {
  panelOpen: boolean;
  openPanel: (prefill?: string) => void;
  closePanel: () => void;
  togglePanel: () => void;
  prefill: string | null;
  takePrefill: () => string | null;

  mode: AssistantMode;
  setMode: (mode: AssistantMode) => void;

  conversationId: string | null;
  messages: ChatMessage[];
  status: "IDLE" | "AWAITING_APPROVAL";
  busy: boolean;
  archived: boolean;
  plans: WorkflowPlan[];
  resumable: boolean;
  syncError: string | null;
  // Only the owner of the active view may apply delayed stream/poll results.
  generation: number;
  fresh: () => void;
  setConversation: (detail: ConversationDetail) => void;
  setMessages: (update: (messages: ChatMessage[]) => ChatMessage[]) => void;
  setStatus: (status: "IDLE" | "AWAITING_APPROVAL") => void;
  setBusy: (busy: boolean) => void;
  setConversationId: (id: string) => void;

  // Drives the orb: dictation in progress, and a short success/error flash after a turn.
  listening: boolean;
  setListening: (listening: boolean) => void;
  flash: "success" | "error" | null;
  flashOnce: (flash: "success" | "error") => void;

  // The composer: the unsent text survives switching between the panel and the full page; the page
  // the user is on is sent as context unless they remove the chip; ArrowUp recalls earlier messages.
  draft: string;
  attachment: File | null;
  held: Record<string, Draft>;
  edits: Record<string, { revision: number | undefined; values: Record<string, unknown> }>;
  pending: PendingMessage[];
  draftRequest: PendingMessage | null;
  setAttachment: (file: File | null) => void;
  setDraft: (draft: string) => void;
  includePage: boolean;
  setIncludePage: (include: boolean) => void;
  sent: string[];
  remember: (text: string) => void;

  // The assistant's face: one of the three designs (Settings → Interface), remembered on this device.
  orbStyle: OrbStyle;
  setOrbStyle: (style: OrbStyle) => void;
  // Microphone level 0..1 while dictating, for the "listening" state.
  audioLevel: number;
  setAudioLevel: (level: number) => void;

  // Full page: the conversation list column, open or collapsed (remembered on this device).
  historyOpen: boolean;
  toggleHistory: () => void;
}

// a = living emblem, b = dot matrix, c = precision instrument (docs/Planning/design/assistant-orb).
export type OrbStyle = "a" | "b" | "c";
export const ORB_STYLES: readonly OrbStyle[] = ["a", "b", "c"];

let flashTimer: ReturnType<typeof setTimeout> | undefined;

function heldDrafts(s: AiState): Record<string, Draft> {
  if (!s.draft && !s.attachment) return s.held;
  return { ...s.held, [s.conversationId ?? ("new:" + crypto.randomUUID())]: { text: s.draft, file: s.attachment, original: s.draftRequest } };
}

export const useAiStore = create<AiState>()(
  persist(
    (set, get) => ({
      panelOpen: false,
      openPanel: (prefill) => {
        if (!get().panelOpen && !get().busy) get().fresh();
        set({ panelOpen: true, prefill: prefill ?? null });
      },
      closePanel: () => set({ panelOpen: false }),
      togglePanel: () => get().panelOpen ? get().closePanel() : get().openPanel(),
      prefill: null,
      takePrefill: () => {
        const p = get().prefill;
        if (p !== null) set({ prefill: null });
        return p;
      },
      mode: "ask",
      setMode: (mode) => set({ mode }),
      conversationId: null,
      messages: [],
      status: "IDLE",
      busy: false,
      plans: [],
      archived: false,
      resumable: false,
      syncError: null,
      generation: 0,
      fresh: () => set((s) => ({
        conversationId: null, messages: [], plans: [], status: "IDLE", archived: false, busy: false,
        resumable: false, syncError: null, sent: [], held: heldDrafts(s), draft: "", attachment: null,
        prefill: null, draftRequest: null, flash: null, generation: s.generation + 1,
      })),
      setConversation: ({ conversation, messages, plans, resumable }) => set((s) => {
        const same = s.conversationId === conversation.id;
        const held = same ? s.held : { ...heldDrafts(s) };
        const draft = held[conversation.id];
        if (!same) delete held[conversation.id];
        return {
          conversationId: conversation.id, messages, status: conversation.status, plans: plans ?? [],
          resumable: resumable === true, archived: conversation.archived === true, syncError: null,
          ...(!same ? { mode: conversation.mode, held, sent: [], draft: draft?.text ?? "", attachment: draft?.file ?? null, draftRequest: draft?.original ?? null } : {}),
        };
      }),
      setMessages: (update) => set({ messages: update(get().messages) }),
      setStatus: (status) => set({ status }),
      setBusy: (busy) => set({ busy }),
      setConversationId: (conversationId) => set({ conversationId }),
      listening: false,
      setListening: (listening) => set({ listening }),
      flash: null,
      flashOnce: (flash) => {
        clearTimeout(flashTimer);
        set({ flash });
        flashTimer = setTimeout(() => set({ flash: null }), 1600);
      },
      draft: "",
      attachment: null,
      setAttachment: (attachment) => set({ attachment }),
      held: {},
      edits: {},
      pending: [],
      draftRequest: null,
      setDraft: (draft) => set({ draft, ...(!draft && !get().attachment ? { draftRequest: null } : {}) }),
      includePage: true,
      setIncludePage: (includePage) => set({ includePage }),
      sent: [],
      orbStyle: "a",
      setOrbStyle: (orbStyle) => set({ orbStyle }),
      audioLevel: 0,
      setAudioLevel: (audioLevel) => set({ audioLevel }),
      historyOpen: true,
      toggleHistory: () => set({ historyOpen: !get().historyOpen }),
      remember: (text) => set({ sent: [...get().sent.filter((x) => x !== text), text].slice(-20) }),
    }),
    // Persist preferences only. Ignore conversationId already written by older versions.
    {
      name: "erp-ai-assistant",
      partialize: (s) => ({ mode: s.mode, historyOpen: s.historyOpen, orbStyle: s.orbStyle }),
      merge: (persisted, current) => {
        const prefs = persisted as Partial<AiState> | undefined;
        return { ...current, mode: prefs?.mode ?? current.mode, historyOpen: prefs?.historyOpen ?? current.historyOpen, orbStyle: prefs?.orbStyle ?? current.orbStyle };
      },
    },
  ),
);

// Never carry drafts, files, approvals or late responses across sign-ins in the same tab.
useAuthStore.subscribe((next, prev) => {
  if (tokenPrincipal(next.accessToken) === tokenPrincipal(prev.accessToken)) return;
  useAiStore.getState().fresh();
  useAiStore.setState({ panelOpen: false, pending: [], held: {}, edits: {}, listening: false, mode: "ask" });
});

// Reload in the same tab recovers unacknowledged text with the original request ID.
// The user chooses whether to retry. Successful acknowledgment or sign-out clears it.
if (typeof window !== "undefined") {
  const key = "erp-ai-pending-text";
  const principal = () => tokenPrincipal(useAuthStore.getState().accessToken);
  try {
    const pending = restorePending(principal(), window.sessionStorage.getItem(key), Date.now());
    if (pending.length) useAiStore.setState({ pending });
    else window.sessionStorage.removeItem(key);
  } catch { /* The in-memory queue and leave warning still work in privacy mode. */ }
  useAiStore.subscribe((s, prev) => {
    if (s.pending === prev.pending) return;
    try {
      const raw = pendingSnapshot(principal(), s.pending, Date.now());
      if (raw) window.sessionStorage.setItem(key, raw);
      else window.sessionStorage.removeItem(key);
    } catch { /* Storage blocked or full. Keep the live outbox. */ }
  });
}

// Only register a leave guard while a hard navigation would lose local work. Acknowledged
// messages and approvals are durable on the server and can be recovered through history.
if (typeof window !== "undefined") {
  const unsaved = (s: AiState): boolean => Boolean(
    s.draft || s.attachment || s.pending.length || Object.keys(s.held).length || Object.keys(s.edits).length,
  );
  const warn = (event: BeforeUnloadEvent): void => {
    event.preventDefault();
    event.returnValue = true;
  };
  if (unsaved(useAiStore.getState())) window.addEventListener("beforeunload", warn);
  useAiStore.subscribe((s, prev) => {
    if (unsaved(s) === unsaved(prev)) return;
    if (unsaved(s)) window.addEventListener("beforeunload", warn);
    else window.removeEventListener("beforeunload", warn);
  });
}
