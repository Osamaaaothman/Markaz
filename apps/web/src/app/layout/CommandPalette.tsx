import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "../../shared/api/client";
import { recordPath, type SearchRecord } from "../../shared/lib/document-path";
import { useDebouncedValue } from "../../shared/lib/use-debounced-value";
import { useCurrentUser } from "../../shared/auth/use-current-user";
import { usePermissions } from "../../shared/auth/use-permissions";
import { useThemeStore } from "../../shared/theme/theme-store";
import { CREATE_ACTIONS } from "./create-actions";
import { NAV_ITEMS } from "./NavConfig";
import { useAiStore } from "../../features/ai/ai-store";
import { useAssistantVisible } from "../../features/ai/use-assistant-visible";
import { isSearchShortcut } from "./search-shortcut";
import { useLayoutStore } from "./layout-store";

interface Command {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly icon: string;
  readonly section: "pages" | "create" | "settings" | "records";
  readonly run: () => void;
}

const RECORD_ICONS: Readonly<Record<string, string>> = {
  party: "pi pi-users",
  item: "pi pi-box",
  account: "pi pi-sitemap",
};

// A keyboard-first launcher (Ctrl+K or "/"): jump to any screen, start any document, flip a setting.
// Matches what the user can see — a screen they may not open is never offered.
export function CommandPalette(): React.JSX.Element | null {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { can, canAny } = usePermissions();
  const { data: user } = useCurrentUser();
  const dialog = useRef<HTMLDialogElement>(null);
  const assistantVisible = useAssistantVisible();
  const open = useLayoutStore((s) => s.paletteOpen);
  const openPalette = useLayoutStore((s) => s.openPalette);
  const closePalette = useLayoutStore((s) => s.closePalette);
  const toggleTheme = useThemeStore((s) => s.toggle);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Global shortcut: Ctrl/Cmd+K anywhere, or "/" when no field has focus.
  useEffect(() => {
    // Claim Ctrl+K before a field or grid can stop the event. Even repeated
    // keydowns have a browser default, but only the first should toggle search.
    const onShortcut = (event: KeyboardEvent): void => {
      if (!isSearchShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (useLayoutStore.getState().paletteOpen) closePalette();
      else openPalette();
    };
    const onSlash = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.key !== "/") return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      openPalette();
    };
    window.addEventListener("keydown", onShortcut, { capture: true, passive: false });
    document.addEventListener("keydown", onSlash);
    return () => {
      window.removeEventListener("keydown", onShortcut, true);
      document.removeEventListener("keydown", onSlash);
    };
  }, [openPalette, closePalette]);

  useLayoutEffect(() => {
    if (open) {
      setQuery("");
      setActive(0);
      const modal = dialog.current;
      modal?.showModal();
      inputRef.current?.focus();
      return () => modal?.close();
    }
  }, [open]);

  const commands = useMemo<Command[]>(() => {
    const go = (to: string) => () => void navigate(to);
    const pages: Command[] = NAV_ITEMS.filter((item) => canAny(item.permissions ?? [])).map((item) => ({
      id: `page:${item.to}`,
      label: t(item.labelKey),
      ...(item.groupKey ? { hint: t(item.groupKey) } : {}),
      icon: item.icon,
      section: "pages" as const,
      run: go(item.to),
    }));
    const create: Command[] = CREATE_ACTIONS.filter((a) => can(a.permission)).map((a) => ({
      id: a.id,
      label: t(a.labelKey),
      icon: a.icon,
      section: "create" as const,
      run: go(a.to),
    }));
    const settings: Command[] = [
      { id: "toggle-theme", label: t("shell.toggleTheme"), icon: "pi pi-moon", section: "settings", run: toggleTheme },
      {
        id: "switch-language",
        label: t("language.switch"),
        icon: "pi pi-language",
        section: "settings",
        run: () => void i18n.changeLanguage(i18n.language === "ar" ? "en" : "ar"),
      },
      {
        id: "design-system",
        label: t("shell.designSystem"),
        icon: "pi pi-palette",
        section: "settings",
        run: go("/design-system"),
      },
    ];
    return [...create, ...pages, ...settings];
  }, [t, i18n, navigate, can, canAny, toggleTheme]);

  const term = useDebouncedValue(query.trim(), 250);
  const current = open && query.trim().length >= 2 && !!user;
  const ready = current && term === query.trim();
  const search = useQuery({
    queryKey: ["globalSearch", user?.companyId, user?.id, user?.permissions, ready ? term : ""],
    queryFn: async ({ signal }) => (await apiClient.get<SearchRecord[]>("/v1/search", { signal, params: { q: term } })).data,
    enabled: ready,
    retry: false,
    gcTime: 0,
  });
  const loading = current && (!ready || search.isFetching);
  const failed = ready && !loading && (search.isError || search.isPaused);
  const records = ready && search.isSuccess && !loading ? search.data : undefined;

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (q === "") return commands;
    const found: Command[] = (records ?? []).flatMap((r): Command[] => {
      const path = recordPath(r);
      if (!path || !can(r.kind + ":read") || (r.kind === "account" && !can("journal_entry:read"))) return [];
      return [
        {
          id: `record:${r.kind}:${r.id}`,
          label: i18n.language.startsWith("ar") ? (r.titleAr ?? r.title) : r.title,
          hint: t(`shell.recordKinds.${r.kind}`),
          icon: RECORD_ICONS[r.kind] ?? "pi pi-file",
          section: "records",
          run: () => void navigate(path, { state: { fromSearch: true } }),
        },
      ];
    });
    const matches = [...commands.filter((c) => `${c.label} ${c.hint ?? ""}`.toLowerCase().includes(q)), ...found];
    // Anything typed can also go straight to the AI assistant (it lands in the chat box for review).
    if (!assistantVisible || loading || failed) return matches;
    const ask: Command = {
      id: "ask-ai",
      label: t("ai.palette.ask", { q: query.trim() }),
      icon: "pi pi-sparkles",
      section: "create",
      run: () => useAiStore.getState().openPanel(query.trim()),
    };
    return matches.length > 0 ? [...matches, ask] : [ask];
  }, [commands, query, assistantVisible, t, records, navigate, can, i18n.language, loading, failed]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    setActive((i) => Math.min(i, Math.max(0, results.length - 1)));
  }, [results.length]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, results.length]);

  if (!open) return null;

  const run = (command: Command | undefined): void => {
    if (!command) return;
    closePalette();
    command.run();
  };

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.nativeEvent.isComposing || (e.target !== inputRef.current && e.key !== "Escape")) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(results[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closePalette();
    }
  };

  let lastSection: Command["section"] | null = null;

  return (
    <dialog
      ref={dialog}
      aria-label={t("shell.search")}
      className="mk-palette-backdrop"
      onCancel={closePalette}
      onMouseDown={closePalette}
    >
      <div className="mk-palette" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown}>
        <div className="mk-palette__search">
          <i className="pi pi-search" aria-hidden="true" />
          <input
            role="combobox"
            aria-expanded="true"
            aria-autocomplete="list"
            aria-controls="mk-options"
            aria-activedescendant={results[active] ? "mk-option-" + active : undefined}
            maxLength={100}
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("shell.searchPlaceholder")}
            aria-label={t("shell.search")}
          />
          <button
            type="button"
            className="mk-palette__close"
            aria-label={t("shell.closeSearch")}
            onClick={closePalette}
          >
            <i className="pi pi-times" aria-hidden="true" />
          </button>
        </div>
        <div role="status" className="mk-palette__status">
          {failed ? (
            <>
              {t("shell.searchError")}{" "}
              <button
                type="button"
                className="erp-button-link"
                onClick={() => {
                  inputRef.current?.focus();
                  void search.refetch();
                }}
              >
                {t("actions.retry")}
              </button>
            </>
          ) : loading ? (
            t("shell.searching")
          ) : query.trim().length === 1 ? (
            t("shell.searchMinimum")
          ) : results.every((c) => c.id === "ask-ai") ? (
            t("shell.noResults")
          ) : null}
        </div>
        <ul className="mk-palette__list" id="mk-options" aria-label={t("shell.search")} ref={listRef} role="listbox">
          {results.map((command, index) => {
            const showHeading = command.section !== lastSection;
            lastSection = command.section;
            return (
              <li key={command.id} role="presentation">
                {showHeading ? (
                  <span className="mk-palette__heading">{t(`shell.sections.${command.section}`)}</span>
                ) : null}
                <button
                  type="button"
                  role="option"
                  id={"mk-option-" + index}
                  tabIndex={-1}
                  onMouseDown={(e) => e.preventDefault()}
                  aria-selected={index === active}
                  data-index={index}
                  className={`mk-palette__item${index === active ? " mk-palette__item--active" : ""}`}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(command)}
                >
                  <i className={command.icon} aria-hidden="true" />
                  <span className="mk-palette__label">
                    <bdi>{command.label}</bdi>
                  </span>
                  {command.hint ? <span className="mk-palette__hint">{command.hint}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
        <div className="mk-palette__foot">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> {t("shell.navigate")}
          </span>
          <span>
            <kbd>Enter</kbd> {t("shell.open")}
          </span>
          <span>
            <kbd>Esc</kbd> {t("shell.close")}
          </span>
        </div>
      </div>
    </dialog>
  );
}
