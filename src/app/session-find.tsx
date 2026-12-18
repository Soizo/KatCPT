"use client";

import { useAuiState } from "@assistant-ui/react";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { Input } from "@/components/ui/input";
import { requestReveal } from "./reveal-message";
import { findSessionMatches, stepMatchIndex } from "./session-find-match";
import { applyFindHighlights, clearFindHighlights } from "./find-highlight";

const FIND_DEBOUNCE_MS = 150;

export function SessionFindBar({
  focusToken,
  onClose,
}: {
  focusToken: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const messages = useAuiState((s) => s.thread.messages);
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const [query, setQuery] = useState("");
  const [settledQuery, setSettledQuery] = useState("");
  const [current, setCurrent] = useState(0);
  const lastAutoRevealRef = useRef<string | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, [focusToken]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSettledQuery("");
      return undefined;
    }
    const timeout = window.setTimeout(
      () => setSettledQuery(trimmed),
      FIND_DEBOUNCE_MS,
    );
    return () => window.clearTimeout(timeout);
  }, [query]);

  const matches = useMemo(
    () => findSessionMatches(messages, settledQuery),
    [messages, settledQuery],
  );

  useEffect(() => {
    setCurrent(0);
  }, [settledQuery]);

  // When a query settles on its first result, reveal it; later message
  // updates for the same query and first result leave the position alone.
  useEffect(() => {
    if (!settledQuery) {
      lastAutoRevealRef.current = null;
      return;
    }
    const first = matches[0];
    if (!first || !sessionId) return;
    const key = `${settledQuery}\u0000${first}`;
    if (lastAutoRevealRef.current === key) return;
    lastAutoRevealRef.current = key;
    requestReveal(sessionId, first);
  }, [matches, sessionId, settledQuery]);

  const activeIndex =
    matches.length === 0
      ? -1
      : Math.min(Math.max(current, 0), matches.length - 1);
  const activeMessageId = activeIndex >= 0 ? matches[activeIndex] : undefined;

  // Mark the query in the matching messages (the navigated one stronger); the
  // CSS Highlight API mutates no DOM, so React renders stay untouched.
  useEffect(() => {
    applyFindHighlights(matches, settledQuery, activeMessageId);
  }, [matches, settledQuery, activeMessageId]);

  // Closing the bar removes every mark.
  useEffect(() => clearFindHighlights, []);

  const go = (delta: number) => {
    if (matches.length === 0) return;
    const next = stepMatchIndex(
      activeIndex < 0 ? 0 : activeIndex,
      delta,
      matches.length,
    );
    if (next < 0) return;
    setCurrent(next);
    const messageId = matches[next];
    if (sessionId && messageId) requestReveal(sessionId, messageId);
  };

  // Ending the search restores the message background and the query marks
  // immediately (the unmount cleanup is a backstop).
  const close = () => {
    clearFindHighlights();
    onClose();
  };

  const showCount = settledQuery.length > 0 && matches.length > 0;
  const showNoMatches = settledQuery.length > 0 && matches.length === 0;

  return (
    <div
      data-slot="aui_app-find"
      role="search"
      className="flex items-center gap-1 border-b px-2 py-1"
    >
      <Input
        ref={inputRef}
        data-slot="aui_app-find-input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.nativeEvent.isComposing ||
            event.nativeEvent.keyCode === 229
          )
            return;
          if (event.key === "Enter") {
            event.preventDefault();
            go(event.shiftKey ? -1 : 1);
          } else if (event.key === "Escape") {
            event.preventDefault();
            close();
          }
        }}
        aria-label={t("find.placeholder")}
        placeholder={t("find.placeholder")}
        className="h-8 min-w-0 flex-1 text-sm"
      />
      {showCount && (
        <span
          data-slot="aui_app-find-count"
          className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums"
        >
          {t("find.count", {
            current: activeIndex + 1,
            total: matches.length,
          })}
        </span>
      )}
      {showNoMatches && (
        <span
          data-slot="aui_app-find-empty"
          className="text-muted-foreground shrink-0 text-xs"
        >
          {t("find.noMatches")}
        </span>
      )}
      <TooltipIconButton
        tooltip={t("find.previous")}
        aria-label={t("find.previous")}
        data-slot="aui_app-find-previous"
        disabled={matches.length === 0}
        onClick={() => go(-1)}
      >
        <ChevronUpIcon className="size-4" />
      </TooltipIconButton>
      <TooltipIconButton
        tooltip={t("find.next")}
        aria-label={t("find.next")}
        data-slot="aui_app-find-next"
        disabled={matches.length === 0}
        onClick={() => go(1)}
      >
        <ChevronDownIcon className="size-4" />
      </TooltipIconButton>
      <TooltipIconButton
        tooltip={t("find.close")}
        aria-label={t("find.close")}
        data-slot="aui_app-find-close"
        onClick={close}
      >
        <XIcon className="size-4" />
      </TooltipIconButton>
    </div>
  );
}
