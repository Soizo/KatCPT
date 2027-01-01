"use client";

import { useTranslation } from "react-i18next";

import { useCommandRunActive } from "@/app/command-runs";
import { getActivity, subscribeActivity } from "@/app/session-activity";
import { requestReveal } from "@/app/reveal-message";
import { clearFindHighlights } from "@/app/find-highlight";
import {
  buildSessionSearchIndex,
  rankSessionSearch,
  type SessionSearchDocument,
  type SessionSearchIndexEntry,
  type SessionSearchResult,
} from "@/app/session-search";
import { duplicateSession } from "@/app/session-duplicate";
import { autoRenameSession } from "@/app/session-title";
import {
  readPrefs,
  readSessionMessages,
  readSessionMeta,
  revealSessionFolder,
  subscribeUserData,
} from "@/app/user-data";
import {
  formatSessionTimestamp,
  groupByTimestampStamps,
} from "@/app/session-groups";
import {
  ThreadTimeDialLabel,
  type TimeDialStop,
} from "@/app/thread-time-dial";
import { errorMessage } from "@/app/error-message";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  AuiIf,
  ThreadListItemMorePrimitive,
  ThreadListItemPrimitive,
  ThreadListPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  BugIcon,
  ChevronRightIcon,
  HelpCircleIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from "lucide-react";
import {
  ContextMenu as ContextMenuPrimitive,
  DropdownMenu as DropdownMenuPrimitive,
} from "radix-ui";
import {
  createContext,
  forwardRef,
  Fragment,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentPropsWithoutRef,
  type FC,
} from "react";

export const ThreadList: FC = () => {
  const [search, setSearch] = useState("");
  const [indexing, setIndexing] = useState(false);
  const hasThreads = useAuiState((s) => s.threads.threadIds.length > 0);

  // A new query (or clearing the search) drops the previous click's marks;
  // they reappear when a result is clicked again.
  useEffect(() => {
    clearFindHighlights();
  }, [search]);

  return (
    <ThreadListRoot>
      {hasThreads && (
        <ThreadListSearch
          value={search}
          onValueChange={setSearch}
          indexing={indexing}
        />
      )}
      <ThreadListNew />
      <ThreadListItems
        searchQuery={hasThreads ? search : ""}
        onIndexingChange={setIndexing}
      />
    </ThreadListRoot>
  );
};

export const ThreadListSearch = forwardRef<
  HTMLInputElement,
  Omit<ComponentPropsWithoutRef<typeof Input>, "value" | "onChange"> & {
    value: string;
    onValueChange: (value: string) => void;
    /** The text index is still building: a spinner rides the input's right. */
    indexing?: boolean;
  }
>(({ className, value, onValueChange, indexing, ...props }, ref) => {
  const { t } = useTranslation();
  return (
    <div
      data-slot="aui_thread-list-search"
      data-indexing={indexing ? "" : undefined}
      className="relative px-0.5 py-1"
    >
      <SearchIcon
        data-slot="aui_thread-list-search-icon"
        className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
      />
      <Input
        ref={ref}
        type="search"
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-label={t("session.search")}
        placeholder={t("session.search")}
        className={cn("h-8 ps-8 text-sm", indexing && "pe-8", className)}
        {...props}
      />
      {indexing && (
        <Loader2Icon
          data-slot="aui_thread-list-search-loading"
          aria-label={t("session.searching")}
          className="text-muted-foreground pointer-events-none absolute end-3 top-1/2 size-4 -translate-y-1/2 animate-spin motion-reduce:animate-none"
        />
      )}
    </div>
  );
});

ThreadListSearch.displayName = "ThreadListSearch";

export const ThreadListRoot: FC<
  ComponentPropsWithoutRef<typeof ThreadListPrimitive.Root>
> = ({ className, ...props }) => {
  return (
    <ThreadListPrimitive.Root
      render={<nav />}
      data-slot="aui_thread-list-root"
      className={cn("flex flex-col gap-0.5", className)}
      {...props}
    />
  );
};

export const ThreadListItems: FC<
  ComponentPropsWithoutRef<"div"> & {
    searchQuery?: string;
    onIndexingChange?: (indexing: boolean) => void;
  }
> = ({ className, searchQuery = "", onIndexingChange, ...props }) => {
  return (
    <div
      data-slot="aui_thread-list-items"
      className={cn("flex flex-col gap-0.5", className)}
      {...props}
    >
      <AuiIf
        condition={(s) =>
          s.threads.isLoading && s.threads.threadIds.length === 0
        }
      >
        <ThreadListSkeleton />
      </AuiIf>
      <AuiIf
        condition={(s) =>
          !s.threads.isLoading || s.threads.threadIds.length > 0
        }
      >
        <ThreadListItemGroups
          searchQuery={searchQuery}
          onIndexingChange={onIndexingChange}
        />
      </AuiIf>
    </div>
  );
};

const startOfLocalDay = (date: Date) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const subscribeToNextDay = (onDayChange: () => void) => {
  let timeout: number;
  const scheduleNextDay = () => {
    const now = new Date();
    const startOfTomorrow = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
    ).getTime();
    timeout = window.setTimeout(() => {
      onDayChange();
      scheduleNextDay();
    }, startOfTomorrow - now.getTime());
  };
  scheduleNextDay();
  return () => window.clearTimeout(timeout);
};

const getStartOfToday = () => startOfLocalDay(new Date());

// A server render and hydration see no day start, so a prerender never reads
// the clock; a client-only mount groups on its first render.
const getServerStartOfToday = () => undefined;

const useStartOfToday = () =>
  useSyncExternalStore<number | undefined>(
    subscribeToNextDay,
    getStartOfToday,
    getServerStartOfToday,
  );

export type ThreadListGroup = { label: string; indices: number[] };

/**
 * Filters the thread list by title and groups by modification time
 * (`updatedAt ?? createdAt` in `session.json`, sorted newest first) into
 * adaptive date-stamp headers (busy days standalone, sparse days merged).
 * `groups` is null when no timestamp exists or before the client day start.
 */
export const useThreadListGroups = (searchQuery = "") => {
  const { t } = useTranslation();
  const threadIds = useAuiState((s) => s.threads.threadIds);
  const threadItems = useAuiState((s) => s.threads.threadItems);

  const query = searchQuery.trim().toLowerCase();
  const startOfToday = useStartOfToday();
  const sessionTimeSignature = useSyncExternalStore(
    subscribeUserData,
    () => {
      const itemsById = new Map(threadItems.map((item) => [item.id, item]));
      return threadIds
        .map((id) => {
          const item = itemsById.get(id);
          const meta = readSessionMeta(item?.remoteId ?? id);
          return `${meta?.updatedAt ?? meta?.createdAt ?? 0}`;
        })
        .join(",");
    },
  );

  return useMemo(() => {
    void sessionTimeSignature;
    const itemsById = new Map(threadItems.map((item) => [item.id, item]));
    const times = threadIds.map((id) => {
      const item = itemsById.get(id);
      const meta = readSessionMeta(item?.remoteId ?? id);
      return (
        meta?.updatedAt ??
        meta?.createdAt ??
        item?.lastMessageAt?.getTime() ??
        0
      );
    });
    const filteredIndices = threadIds
      .map((id, index) => ({ id, index }))
      .filter(
        ({ id }) =>
          !query ||
          (itemsById.get(id)?.title || t("session.new"))
            .toLowerCase()
            .includes(query),
      )
      .map(({ index }) => index);
    if (
      startOfToday === undefined ||
      filteredIndices.length === 0 ||
      filteredIndices.every((index) => times[index] === 0)
    ) {
      return { threadIds, filteredIndices, groups: null };
    }

    const stamps = groupByTimestampStamps(
      filteredIndices.map((index) => ({
        index,
        time: times[index]!,
      })),
    );
    const groups: ThreadListGroup[] = stamps.map((stamp) => ({
      label: formatSessionTimestamp(stamp.labelTime, startOfToday, (key, opts) =>
        opts === undefined ? String(t(key)) : String(t(key, opts)),
      ),
      indices: stamp.indices,
    }));
    return { threadIds, filteredIndices, groups };
  }, [threadIds, threadItems, query, startOfToday, sessionTimeSignature, t]);
};

type ThreadListSearchMatch = { snippet?: string; messageId?: string };

/** What `ThreadListItemGroups` shares with every rendered item: whether a
 * search is active (rename by double-click stays out of the way while it
 * is), the query to highlight, and the per-session match details. */
type ThreadListSearchContext = {
  searching: boolean;
  query: string;
  matches: Map<string, ThreadListSearchMatch>;
};

const EMPTY_MATCHES = new Map<string, ThreadListSearchMatch>();
const NO_SEARCH: ThreadListSearchContext = {
  searching: false,
  query: "",
  matches: EMPTY_MATCHES,
};
const ThreadListSnippetContext =
  createContext<ThreadListSearchContext>(NO_SEARCH);

/**
 * Split `text` around every case-insensitive occurrence of `query` into
 * plain and matched runs. An empty query, or one that never hits, keeps the
 * text in a single plain run. Case folding matches the title filter, so a
 * highlighted run is always a match.
 */
export const splitHighlight = (
  text: string,
  query: string,
): { text: string; match: boolean }[] => {
  if (!query) return [{ text, match: false }];
  const needle = query.toLowerCase();
  const haystack = text.toLowerCase();
  const parts: { text: string; match: boolean }[] = [];
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) break;
    if (at > from) parts.push({ text: text.slice(from, at), match: false });
    parts.push({ text: text.slice(at, at + needle.length), match: true });
    from = at + needle.length;
  }
  if (from < text.length || parts.length === 0)
    parts.push({ text: text.slice(from), match: false });
  return parts;
};

/** `text` with every occurrence of `query` bolded. */
const Highlight: FC<{ text: string; query: string }> = ({ text, query }) =>
  query ? (
    splitHighlight(text, query).map((part, index) =>
      part.match ? (
        <span key={index} className="font-semibold text-foreground">
          {part.text}
        </span>
      ) : (
        <Fragment key={index}>{part.text}</Fragment>
      ),
    )
  ) : (
    <>{text}</>
  );

type ThreadListSearchItem = {
  id: string;
  remoteId?: string;
  title?: string;
  lastMessageAt?: Date;
};

const ThreadListItemGroups: FC<{
  searchQuery?: string;
  onIndexingChange?: (indexing: boolean) => void;
}> = ({ searchQuery = "", onIndexingChange }) => {
  const { t } = useTranslation();
  const { threadIds, filteredIndices, groups } =
    useThreadListGroups(searchQuery);
  const threadItems = useAuiState((s) => s.threads.threadItems);
  const mainThreadId = useAuiState((s) => s.threads.mainThreadId);
  const activeSearchQuery = searchQuery.trim();
  const orderedIndices = useMemo(
    () =>
      groups
        ? groups.flatMap((group) => group.indices)
        : filteredIndices,
    [groups, filteredIndices],
  );
  const openTrack = useMemo(() => {
    const itemsById = new Map(threadItems.map((item) => [item.id, item]));
    const mainItem = itemsById.get(mainThreadId);
    const sessionId = mainItem
      ? (mainItem.remoteId ?? mainItem.id)
      : undefined;
    const position = orderedIndices.findIndex((index) => {
      const item = itemsById.get(threadIds[index]!);
      return (item?.remoteId ?? threadIds[index]) === sessionId;
    });
    const groupIndex =
      groups && position >= 0
        ? groups.findIndex((group) =>
            group.indices.includes(orderedIndices[position]!),
          )
        : -1;
    const groupLabel =
      groupIndex >= 0 ? groups![groupIndex]!.label : null;
    return { sessionId, position, groupLabel };
  }, [mainThreadId, threadIds, threadItems, groups, orderedIndices]);
  const openTime = useSyncExternalStore(subscribeUserData, () => {
    const meta = openTrack.sessionId
      ? readSessionMeta(openTrack.sessionId)
      : undefined;
    return meta?.updatedAt ?? meta?.createdAt ?? 0;
  });
  const prevOpenTrack = useRef<{
    id?: string;
    groupLabel: string | null;
    position: number;
    time: number;
  } | null>(null);
  useEffect(() => {
    const prev = prevOpenTrack.current;
    prevOpenTrack.current = {
      id: openTrack.sessionId,
      groupLabel: openTrack.groupLabel,
      position: openTrack.position,
      time: openTime,
    };
    // Follow only activity on the open session itself (sending a message bumps
    // updatedAt and moves it into `today`), never switching sessions or other
    // threads reordering around it, and never while searching.
    if (
      activeSearchQuery ||
      !prev ||
      !openTrack.sessionId ||
      prev.id !== openTrack.sessionId ||
      prev.time === openTime ||
      (prev.position === openTrack.position &&
        prev.groupLabel === openTrack.groupLabel)
    ) {
      return;
    }
    const root = document.querySelector<HTMLElement>(
      '[data-slot="aui_thread-list-items"]',
    );
    if (!root) return;
    const activeRow = Array.from(
      root.querySelectorAll<HTMLElement>(
        '[data-slot="aui_thread-list-item"]',
      ),
    ).find((el) => el.hasAttribute("data-active"));
    const groupEl = activeRow?.closest<HTMLElement>(
      '[data-slot="aui_thread-list-group"]',
    );
    const anchor =
      groupEl?.querySelector<HTMLElement>(
        '[data-slot="aui_thread-list-group-label"]',
      ) ??
      Array.from(
        root.querySelectorAll<HTMLElement>(
          '[data-slot="aui_thread-list-group-label"]',
        ),
      ).find((el) => el.textContent === openTrack.groupLabel) ??
      activeRow;
    if (!anchor) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    anchor.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "start",
    });
  }, [openTrack, openTime, activeSearchQuery]);
  const query = searchQuery.trim();
  const [ranked, setRanked] = useState<{
    query: string;
    indices: number[];
    matches: Map<string, ThreadListSearchMatch>;
  } | null>(null);
  // True while the text index is still building; the search input shows the
  // spinner, and the empty state waits for it so partial results never look
  // like "no matches".
  const [indexing, setIndexing] = useState(false);
  useEffect(() => {
    onIndexingChange?.(indexing);
  }, [indexing, onIndexingChange]);

  useEffect(() => {
    if (!query) {
      setRanked(null);
      setIndexing(false);
      return;
    }
    setIndexing(true);
    let cancelled = false;
    let revealTimer: number | undefined;
    const controller = new AbortController();
    const itemsById = new Map(
      threadItems.map((item) => [item.id, item as ThreadListSearchItem]),
    );
    const sessionIds = threadIds.map((id) => {
      const item = itemsById.get(id);
      return item?.remoteId ?? id;
    });
    const indicesBySession = new Map<string, number>();
    threadIds.forEach((id, itemIndex) => {
      const item = itemsById.get(id);
      const sessionId = item?.remoteId ?? id;
      if (!indicesBySession.has(sessionId)) {
        indicesBySession.set(sessionId, itemIndex);
      }
    });

    const rankDocuments = (
      index: ReadonlyMap<string, SessionSearchIndexEntry>,
    ) => {
      const documents: SessionSearchDocument[] = threadIds.map((id) => {
        const item = itemsById.get(id);
        const sessionId = item?.remoteId ?? id;
        const entry = index.get(sessionId);
        return {
          id: sessionId,
          exposedId: sessionId,
          title: entry?.title || item?.title || t("session.new"),
          updatedAt: entry?.updatedAt ?? item?.lastMessageAt?.getTime(),
          createdAt: entry?.createdAt,
          texts: entry?.texts ?? [],
        };
      });
      return rankSessionSearch(query, documents);
    };

    let latestResults: SessionSearchResult[] = [];
    const revealed = new Set<string>();

    const buildRanked = (results: SessionSearchResult[]) => {
      const indices: number[] = [];
      const matches = new Map<string, ThreadListSearchMatch>();
      for (const result of results) {
        const itemIndex = indicesBySession.get(result.id);
        if (itemIndex === undefined) continue;
        indices.push(itemIndex);
        const match: ThreadListSearchMatch = {};
        if (result.snippet) match.snippet = result.snippet;
        if (result.messageId) match.messageId = result.messageId;
        if (match.snippet || match.messageId) matches.set(result.id, match);
      }
      return { query, indices, matches };
    };

    const publish = () => {
      setRanked(
        buildRanked(latestResults.filter((result) => revealed.has(result.id))),
      );
    };

    function clearRevealTimer() {
      if (revealTimer === undefined) return;
      window.clearTimeout(revealTimer);
      revealTimer = undefined;
    }

    function scheduleReveal() {
      if (cancelled || revealTimer !== undefined) return;
      if (!latestResults.some((result) => !revealed.has(result.id))) return;
      revealTimer = window.setTimeout(revealNextBatch, 0);
    }

    function revealNextBatch() {
      revealTimer = undefined;
      if (cancelled) return;
      clearRevealTimer();
      const start = latestResults.findIndex(
        (result) => !revealed.has(result.id),
      );
      if (start === -1) return;
      const tier = latestResults[start].tier;
      for (
        let index = start;
        index < latestResults.length && latestResults[index].tier === tier;
        index++
      ) {
        revealed.add(latestResults[index].id);
      }
      publish();
      scheduleReveal();
    }

    const handleResults = (results: SessionSearchResult[]) => {
      if (cancelled) return;
      latestResults = results;
      const firstUnrevealed = results.findIndex(
        (result) => !revealed.has(result.id),
      );
      if (firstUnrevealed === -1) {
        clearRevealTimer();
        return;
      }
      let lastRevealed = -1;
      for (let index = results.length - 1; index >= 0; index--) {
        if (revealed.has(results[index].id)) {
          lastRevealed = index;
          break;
        }
      }
      if (lastRevealed === -1 || firstUnrevealed < lastRevealed) {
        revealNextBatch();
      } else {
        scheduleReveal();
      }
    };

    const timeout = window.setTimeout(() => {
      void buildSessionSearchIndex(
        sessionIds,
        controller.signal,
        (index) => {
          if (cancelled) return;
          handleResults(rankDocuments(index));
        },
      )
        .then((index) => {
          if (cancelled) return;
          handleResults(rankDocuments(index));
          setIndexing(false);
        })
        .catch((error) => {
          if (cancelled) return;
          console.error("session search failed", error);
          setIndexing(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      controller.abort();
      window.clearTimeout(timeout);
      clearRevealTimer();
    };
  }, [query, threadIds, threadItems, t]);

  const isSearching = query.length > 0;
  const rankedResults = ranked?.query === query ? ranked : null;
  const displayedIndices = isSearching
    ? (rankedResults?.indices ?? filteredIndices)
    : filteredIndices;

  if (isSearching && displayedIndices.length === 0 && !indexing) {
    return (
      <div
        data-slot="aui_thread-list-empty"
        className="text-muted-foreground px-2.5 py-4 text-sm"
      >
        {t("session.empty")}
      </div>
    );
  }

  if (isSearching) {
    return (
      <ThreadListSnippetContext.Provider
        value={{
          searching: true,
          query,
          matches: rankedResults?.matches ?? EMPTY_MATCHES,
        }}
      >
        {displayedIndices.map((index) => (
          <ThreadListPrimitive.ItemByIndex
            key={threadIds[index]}
            index={index}
            components={{ ThreadListItem }}
          />
        ))}
      </ThreadListSnippetContext.Provider>
    );
  }

  const dialStops: TimeDialStop[] = groups
    ? groups.map((group, idx) => ({
        groupKey:
          threadIds[group.indices[0] ?? -1] ?? `group-${idx}`,
        label: group.label,
      }))
    : [];

  return (
    <ThreadListSnippetContext.Provider value={NO_SEARCH}>
      {!groups
        ? filteredIndices.map((index) => (
            <ThreadListPrimitive.ItemByIndex
              key={threadIds[index]}
              index={index}
              components={{ ThreadListItem }}
            />
          ))
        : groups.map((group) => {
            const groupKey =
              threadIds[group.indices[0] ?? -1] ?? group.label;
            return (
              <div
                key={groupKey}
                className="contents"
                data-slot="aui_thread-list-group"
                data-group-key={groupKey}
              >
                <ThreadTimeDialLabel
                  label={group.label}
                  groupKey={groupKey}
                  stops={dialStops}
                />
                {group.indices.map((index) => (
                  <ThreadListPrimitive.ItemByIndex
                    key={threadIds[index]}
                    index={index}
                    components={{ ThreadListItem }}
                  />
                ))}
              </div>
            );
          })}
    </ThreadListSnippetContext.Provider>
  );
};

export const ThreadListNew = forwardRef<
  HTMLButtonElement,
  ComponentPropsWithoutRef<typeof Button> & { labelClassName?: string }
>(({ className, labelClassName, children, ...props }, ref) => {
  const { t } = useTranslation();
  return (
    <ThreadListPrimitive.New render={<Button ref={ref} variant="ghost" data-slot="aui_thread-list-new" className={cn(
                "hover:bg-muted data-active:bg-muted h-8 justify-start gap-2 rounded-md px-2.5 text-sm font-normal",
                className,
              )} {...props} />}>{children ?? (
                <>
                  <PlusIcon
                    data-slot="aui_thread-list-new-icon"
                    className="size-4 shrink-0"
                  />
                  <span
                    data-slot="aui_thread-list-new-label"
                    className={cn("whitespace-nowrap", labelClassName)}
                  >
                    {t("session.new")}
                  </span>
                </>
              )}</ThreadListPrimitive.New>
  );
});

ThreadListNew.displayName = "ThreadListNew";

const ThreadListSkeleton: FC = () => {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-label={t("session.loading")}
      className="flex flex-col gap-0.5"
    >
      {Array.from({ length: 5 }, (_, i) => (
        <div
          key={i}
          aria-hidden="true"
          data-slot="aui_thread-list-skeleton-wrapper"
          className="flex h-8 items-center px-2.5"
        >
          <Skeleton
            data-slot="aui_thread-list-skeleton"
            className="h-3.5 w-full"
          />
        </div>
      ))}
    </div>
  );
};

/** Session title in the sidebar, with the active search query highlighted. */
const ThreadTitle: FC<{ fallback: string; query?: string }> = ({
  fallback,
  query = "",
}) => {
  const title = useAuiState((s) => s.threadListItem.title);
  return <Highlight text={title || fallback} query={query} />;
};

export const ThreadListItem: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const threadRunning = useAuiState((s) => s.threadListItem.isRunning);
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const { searching, query, matches } = useContext(ThreadListSnippetContext);
  const match = matches.get(sessionId ?? "");
  const snippet = match?.snippet;
  const messageId = match?.messageId;
  const commandRunning = useCommandRunActive(sessionId);
  const activity = useSyncExternalStore(subscribeActivity, () =>
    getActivity(sessionId),
  );
  const isRunning = threadRunning || commandRunning || activity.running;
  const questionPending = activity.waiting;
  const [isRenaming, setIsRenaming] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocusRef = useRef(false);
  const menuRenameRef = useRef(false);

  // Starting rename from a dropdown/context menu must beat the menu's
  // onCloseAutoFocus so it never steals focus back onto the menu trigger and
  // blurs (commits) the brand-new rename input immediately.
  const startRenameFromMenu = () => {
    menuRenameRef.current = true;
    setIsRenaming(true);
  };
  const handleMenuCloseAutoFocus = (event: Event) => {
    if (!menuRenameRef.current) return;
    menuRenameRef.current = false;
    event.preventDefault();
  };

  useEffect(() => {
    if (isRenaming || !restoreFocusRef.current) return;
    restoreFocusRef.current = false;
    triggerRef.current?.focus();
  }, [isRenaming]);

  const [pendingDelete, setPendingDelete] = useState<{
    title: string;
    count: number;
    size: number;
    unknown: boolean;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string>();

  const formatBytes = (n: number) => {
    if (n < 1024) return `${n} B`;
    const units = ["KB", "MB", "GB"];
    let value = n / 1024;
    let i = 0;
    while (value >= 1024 && i < units.length - 1) {
      value /= 1024;
      i++;
    }
    return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[i]}`;
  };

  const askRemove = async () => {
    if (!sessionId) {
      await aui.threadListItem.delete();
      return;
    }
    const repo = await readSessionMessages(sessionId).catch(() => undefined);
    if (repo && repo.messages.length === 0) {
      await aui.threadListItem.delete();
      return;
    }
    setDeleteError(undefined);
    setPendingDelete({
      title: aui.threadListItem.getState().title || t("session.new"),
      count: repo?.messages.length ?? 0,
      size: repo ? new TextEncoder().encode(JSON.stringify(repo)).length : 0,
      unknown: !repo,
    });
  };

  const confirmRemove = async () => {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(undefined);
    try {
      await aui.threadListItem.delete();
      setPendingDelete(null);
    } catch (cause) {
      setDeleteError(errorMessage(cause));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <ContextMenuPrimitive.Root>
        <ContextMenuPrimitive.Trigger asChild>
          <ThreadListItemPrimitive.Root
          data-slot="aui_thread-list-item"
          className={cn(
            "group hover:bg-muted focus-visible:bg-muted data-active:bg-muted has-focus-visible:bg-muted has-data-[state=open]:bg-muted relative flex items-center rounded-md transition-colors focus-visible:outline-none",
            snippet ? "min-h-11 py-1" : "h-8",
          )}
        >
          {isRenaming ? (
            <ThreadListItemRename
              onDone={(restoreFocus) => {
                restoreFocusRef.current = restoreFocus;
                setIsRenaming(false);
              }}
            />
          ) : (
            <ThreadListItemPrimitive.Trigger
              ref={triggerRef}
              data-slot="aui_thread-list-item-trigger"
              className="focus-visible:ring-ring/50 flex h-full min-w-0 flex-1 items-center rounded-md px-2.5 text-start text-sm outline-none group-hover:pe-9 group-has-focus-visible:pe-9 group-has-data-[state=open]:pe-9 group-data-active:pe-9 focus-visible:ring-1"
              onClickCapture={() => {
                if (sessionId && messageId)
                  requestReveal(sessionId, messageId, query || undefined);
              }}
            >
              {isRunning &&
                (questionPending ? (
                  <HelpCircleIcon
                    aria-hidden
                    data-slot="aui_thread-list-item-running"
                    className="text-muted-foreground me-1.5 size-3.5 shrink-0 animate-pulse motion-reduce:animate-none"
                  />
                ) : (
                  <Loader2Icon
                    aria-hidden
                    data-slot="aui_thread-list-item-running"
                    className="text-muted-foreground me-1.5 size-3.5 shrink-0 animate-spin"
                  />
                ))}
              <span
                data-slot="aui_thread-list-item-title"
                className="flex min-w-0 flex-1 flex-col"
                // While a query is active the list is a result set, not the
                // browse view: double-clicking opens the session, never a
                // rename. The more-menu and context menu still offer it.
                onDoubleClick={
                  searching ? undefined : () => setIsRenaming(true)
                }
              >
                <span className="truncate">
                  <ThreadTitle fallback={t("session.new")} query={query} />
                </span>
                {snippet && (
                  <span
                    data-slot="aui_thread-list-item-snippet"
                    className="text-muted-foreground truncate text-xs"
                  >
                    <Highlight text={snippet} query={query} />
                  </span>
                )}
              </span>
              {isRunning && (
                <span className="sr-only">{t("session.running")}</span>
              )}
            </ThreadListItemPrimitive.Trigger>
          )}
            <ThreadListItemMore
              onRename={startRenameFromMenu}
              onCloseAutoFocus={handleMenuCloseAutoFocus}
              onRequestRemove={() => void askRemove()}
            />
          </ThreadListItemPrimitive.Root>
        </ContextMenuPrimitive.Trigger>
      <ThreadListItemContextMenu
        onRename={startRenameFromMenu}
        onCloseAutoFocus={handleMenuCloseAutoFocus}
        onRequestRemove={() => void askRemove()}
      />
    </ContextMenuPrimitive.Root>
    <AlertDialog
      open={pendingDelete !== null}
      onOpenChange={(open) => {
        if (!open && !deleting) setPendingDelete(null);
      }}
    >
      <AlertDialogContent data-slot="aui_session-remove-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>
            {t("session.removeTitle", { title: pendingDelete?.title ?? "" })}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {pendingDelete?.unknown
              ? t("session.removeUnknownDescription")
              : t("session.removeDescription", {
                  count: pendingDelete?.count ?? 0,
                  size: formatBytes(pendingDelete?.size ?? 0),
                })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {deleteError && (
          <p role="alert" className="text-destructive text-xs">
            {deleteError}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>
            {t("action.cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={deleting}
            onClick={() => void confirmRemove()}
          >
            {t("action.delete")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
};

export const ThreadListItemRename: FC<{
  onDone: (restoreFocus: boolean) => void;
}> = ({ onDone }) => {
  const { t } = useTranslation();
  const aui = useAui();
  const title = useAuiState((s) => s.threadListItem.title) ?? "";
  const [value, setValue] = useState(title);
  const settledRef = useRef(false);
  const selectedRef = useRef(false);

  // Handlers read the input from their event because React 18 drops a `ref` passed to the function component `Input`.
  const commit = () => {
    if (settledRef.current) return;
    settledRef.current = true;

    const next = value.trim();
    if (!next || next === title) {
      // Never yank focus back to the row trigger on blur or unchanged Enter.
      onDone(false);
      return;
    }

    // Already materialized sessions apply `rename`'s optimistic title update
    // synchronously before returning its promise, so closing the input in the
    // same synchronous turn swaps input -> new title in a single render.
    if (aui.threadListItem.getState().remoteId) {
      try {
        const task = aui.threadListItem.rename(next);
        onDone(false);
        void Promise.resolve(task).catch((cause: unknown) => {
          console.error("[thread-list] rename failed", cause);
        });
      } catch (cause) {
        console.error("[thread-list] rename failed", cause);
        settledRef.current = false;
      }
      return;
    }

    // Uninitialized session: materialize first; the runtime refuses to rename
    // a thread whose status is still "new".
    void aui.threadListItem
      .initialize()
      .then(() => aui.threadListItem.rename(next))
      .then(
        () => {
          onDone(false);
        },
        (cause: unknown) => {
          console.error("[thread-list] rename failed", cause);
          settledRef.current = false;
        },
      );
  };

  const cancel = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onDone(true);
  };

  return (
    <Input
      autoFocus
      data-slot="aui_thread-list-item-rename"
      aria-label={t("session.renameInput")}
      placeholder={t("session.new")}
      value={value}
      className="h-full min-w-0 flex-1 ps-2.5 pe-9 text-sm"
      onChange={(event) => setValue(event.target.value)}
      onFocus={(event) => {
        if (selectedRef.current) return;
        selectedRef.current = true;
        event.currentTarget.select();
      }}
      onBlur={() => commit()}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229)
          return;
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        } else if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
    />
  );
};

// assistant-ui builds its more-menu primitives on a private Radix scope. A
// nested Submenu must share that scope or it cannot find its parent menu.
const useThreadMenuScope = DropdownMenuPrimitive.createDropdownMenuScope();

// Mirrors the stock ui/dropdown-menu look (ring surface, foreground-opacity
// highlight, fade-only 100ms motion); Radix state attributes instead of
// Base UI's data-open because these menus ride the registry's Radix scope.
const THREAD_MENU_CONTENT_CLASS =
  "bg-popover text-popover-foreground z-50 min-w-32 overflow-hidden rounded-[var(--radius-surface,var(--radius-lg))] p-1.5 ring-1 ring-foreground/10 duration-100 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2";
const THREAD_MENU_ITEM_CLASS =
  "flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-hidden select-none data-[highlighted]:bg-foreground/[0.06] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
const THREAD_MENU_DESTRUCTIVE_ITEM_CLASS =
  "text-destructive data-[highlighted]:bg-destructive/10 flex cursor-default items-center gap-2 rounded-lg px-2 py-1.5 text-sm outline-hidden select-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4";
const THREAD_MENU_SUBTRIGGER_CLASS = cn(
  THREAD_MENU_ITEM_CLASS,
  "data-[state=open]:bg-foreground/[0.06]",
);
const THREAD_MENU_SUBCONTENT_CLASS = cn(
  THREAD_MENU_CONTENT_CLASS,
  "w-auto min-w-24 p-1",
);

// Leading-icon ALLOWLIST shared by BOTH session menus (three-dot More and
// right-click Context): only keys in SESSION_MENU_ICONS may render a leading
// icon. New items default to NO icon (omit `icon`); `icon` is typed to
// `keyof typeof SESSION_MENU_ICONS` so non-allowlisted keys fail type-check,
// and `label` (string, no icon children) prevents passing raw icon nodes.
// Non-icon rows render a size-4 spacer so every label shares one text column.
const SESSION_MENU_ICONS = {
  rename: PencilIcon,
  dev: BugIcon,
  remove: TrashIcon,
} as const;

type SessionMenuIconKey = keyof typeof SESSION_MENU_ICONS;

const SessionMenuItemContent: FC<{
  label: string;
  icon?: SessionMenuIconKey;
}> = ({ label, icon }) => {
  const Icon = icon ? SESSION_MENU_ICONS[icon] : null;
  return (
    <>
      {Icon ? (
        <Icon className="size-4" />
      ) : (
        <span aria-hidden="true" className="size-4 shrink-0" />
      )}
      {label}
    </>
  );
};

const useSessionMenuActions = () => {
  const aui = useAui();
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  const devMode = useSyncExternalStore(
    subscribeUserData,
    () => readPrefs().devMode,
  );
  /** Ask the Namer for a title even when automatic naming is off. */
  const autoRename = async () => {
    if (!sessionId) return;
    try {
      await autoRenameSession(sessionId, async (title) => {
        await aui.threadListItem.rename(title);
      });
    } catch (error) {
      console.error("auto rename failed", error);
    }
  };

  const copySessionId = async () => {
    if (!sessionId) return;
    try {
      await navigator.clipboard.writeText(sessionId);
    } catch (error) {
      console.error("copy session id failed", error);
    }
  };

  const revealFolder = async () => {
    if (!sessionId) return;
    try {
      await revealSessionFolder(sessionId);
    } catch (error) {
      console.error("reveal session folder failed", error);
    }
  };

  const duplicate = async () => {
    if (!sessionId) return;
    await duplicateSession(aui, sessionId);
  };

  return {
    sessionId,
    autoRename,
    duplicate,
    copySessionId,
    revealFolder,
    devMode,
  };
};

const ThreadListItemMore: FC<{
  onRename: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  onRequestRemove: () => void;
}> = ({ onRename, onCloseAutoFocus, onRequestRemove }) => {
  const { t } = useTranslation();
  const {
    sessionId,
    autoRename,
    duplicate,
    copySessionId,
    revealFolder,
    devMode,
  } = useSessionMenuActions();
  const scope = useThreadMenuScope(undefined);
  const threadScope = scope.__scopeDropdownMenu;
  // The scope prop is part of the composed primitive, not its public types.
  const threadScopeProps: Record<string, unknown> = {
    __scopeThreadListItemMore: threadScope,
  };

  return (
    <ThreadListItemMorePrimitive.Root sharedFocusGroup {...threadScopeProps}>
      <ThreadListItemMorePrimitive.Trigger {...threadScopeProps} render={<Button variant="ghost" size="icon" data-slot="aui_thread-list-item-more" className="data-[state=open]:bg-accent absolute end-1.5 top-1/2 size-6 -translate-y-1/2 p-0 opacity-0 group-hover:opacity-100 group-has-focus-visible:opacity-100 group-data-active:opacity-100 data-[state=open]:opacity-100" />}><MoreHorizontalIcon className="size-3.5" /><span className="sr-only">{t("session.more")}</span></ThreadListItemMorePrimitive.Trigger>
      <ThreadListItemMorePrimitive.Content
        {...threadScopeProps}
        onCloseAutoFocus={onCloseAutoFocus}
        side="right"
        align="start"
        sideOffset={6}
        data-slot="aui_thread-list-item-more-content"
        className={THREAD_MENU_CONTENT_CLASS}
      >
        <ThreadListItemMorePrimitive.Item
          {...threadScopeProps}
          data-slot="aui_thread-list-item-more-item"
          className={THREAD_MENU_ITEM_CLASS}
          onSelect={onRename}
        >
          <SessionMenuItemContent icon="rename" label={t("action.rename")} />
        </ThreadListItemMorePrimitive.Item>
        <ThreadListItemMorePrimitive.Item
          {...threadScopeProps}
          data-slot="aui_thread-list-item-more-item"
          className={THREAD_MENU_ITEM_CLASS}
          onSelect={() => void autoRename()}
        >
          <SessionMenuItemContent label={t("session.autoRename")} />
        </ThreadListItemMorePrimitive.Item>
        <ThreadListItemMorePrimitive.Item
          {...threadScopeProps}
          data-slot="aui_thread-list-item-more-item"
          className={THREAD_MENU_ITEM_CLASS}
          disabled={!sessionId}
          onSelect={() => void duplicate()}
        >
          <SessionMenuItemContent label={t("session.duplicate")} />
        </ThreadListItemMorePrimitive.Item>
{devMode && (
<DropdownMenuPrimitive.Sub {...scope}>
          <DropdownMenuPrimitive.SubTrigger
            {...scope}
            className={THREAD_MENU_SUBTRIGGER_CLASS}
          >
            <SessionMenuItemContent icon="dev" label={t("session.dev")} />
            <ChevronRightIcon className="ms-auto size-4 rtl:rotate-180" />
          </DropdownMenuPrimitive.SubTrigger>
          <DropdownMenuPrimitive.Portal {...scope}>
            <DropdownMenuPrimitive.SubContent
              {...scope}
              className={THREAD_MENU_SUBCONTENT_CLASS}
            >
              <DropdownMenuPrimitive.Item
                {...scope}
                className={THREAD_MENU_ITEM_CLASS}
                disabled={!sessionId}
                onSelect={() => void copySessionId()}
              >
                <SessionMenuItemContent label={t("session.copySessionId")} />
              </DropdownMenuPrimitive.Item>
              <DropdownMenuPrimitive.Item
                {...scope}
                className={THREAD_MENU_ITEM_CLASS}
                disabled={!sessionId}
                onSelect={() => void revealFolder()}
              >
                <SessionMenuItemContent label={t("session.revealFolder")} />
              </DropdownMenuPrimitive.Item>
            </DropdownMenuPrimitive.SubContent>
          </DropdownMenuPrimitive.Portal>
        </DropdownMenuPrimitive.Sub>
        )}
        <ThreadListItemMorePrimitive.Item
          {...threadScopeProps}
          data-slot="aui_thread-list-item-more-item"
          className={THREAD_MENU_DESTRUCTIVE_ITEM_CLASS}
          onSelect={() => onRequestRemove()}
        >
          <SessionMenuItemContent icon="remove" label={t("action.remove")} />
        </ThreadListItemMorePrimitive.Item>
      </ThreadListItemMorePrimitive.Content>
    </ThreadListItemMorePrimitive.Root>
  );
};

const ThreadListItemContextMenu: FC<{
  onRename: () => void;
  onCloseAutoFocus?: (event: Event) => void;
  onRequestRemove: () => void;
}> = ({ onRename, onCloseAutoFocus, onRequestRemove }) => {
  const { t } = useTranslation();
  const {
    sessionId,
    autoRename,
    duplicate,
    copySessionId,
    revealFolder,
    devMode,
  } = useSessionMenuActions();

  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        onCloseAutoFocus={onCloseAutoFocus}
        data-slot="aui_thread-list-item-context-menu"
        className={THREAD_MENU_CONTENT_CLASS}
      >
        <ContextMenuPrimitive.Item
          className={THREAD_MENU_ITEM_CLASS}
          onSelect={onRename}
        >
          <SessionMenuItemContent icon="rename" label={t("action.rename")} />
        </ContextMenuPrimitive.Item>
        <ContextMenuPrimitive.Item
          className={THREAD_MENU_ITEM_CLASS}
          onSelect={() => void autoRename()}
        >
          <SessionMenuItemContent label={t("session.autoRename")} />
        </ContextMenuPrimitive.Item>
        <ContextMenuPrimitive.Item
          className={THREAD_MENU_ITEM_CLASS}
          disabled={!sessionId}
          onSelect={() => void duplicate()}
        >
          <SessionMenuItemContent label={t("session.duplicate")} />
        </ContextMenuPrimitive.Item>
{devMode && (
<ContextMenuPrimitive.Sub>
          <ContextMenuPrimitive.SubTrigger
            className={THREAD_MENU_SUBTRIGGER_CLASS}
          >
            <SessionMenuItemContent icon="dev" label={t("session.dev")} />
            <ChevronRightIcon className="ms-auto size-4 rtl:rotate-180" />
          </ContextMenuPrimitive.SubTrigger>
          <ContextMenuPrimitive.Portal>
            <ContextMenuPrimitive.SubContent
              className={THREAD_MENU_SUBCONTENT_CLASS}
            >
              <ContextMenuPrimitive.Item
                className={THREAD_MENU_ITEM_CLASS}
                disabled={!sessionId}
                onSelect={() => void copySessionId()}
              >
                <SessionMenuItemContent label={t("session.copySessionId")} />
              </ContextMenuPrimitive.Item>
              <ContextMenuPrimitive.Item
                className={THREAD_MENU_ITEM_CLASS}
                disabled={!sessionId}
                onSelect={() => void revealFolder()}
              >
                <SessionMenuItemContent label={t("session.revealFolder")} />
              </ContextMenuPrimitive.Item>
            </ContextMenuPrimitive.SubContent>
          </ContextMenuPrimitive.Portal>
        </ContextMenuPrimitive.Sub>
          )}
        <ContextMenuPrimitive.Item
          data-slot="aui_thread-list-item-context-delete"
          className={THREAD_MENU_DESTRUCTIVE_ITEM_CLASS}
          onSelect={() => onRequestRemove()}
        >
          <SessionMenuItemContent icon="remove" label={t("action.remove")} />
        </ContextMenuPrimitive.Item>
      </ContextMenuPrimitive.Content>
    </ContextMenuPrimitive.Portal>
  );
};
