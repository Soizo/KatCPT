import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAui, useAuiState } from "@assistant-ui/react";
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { opencodeAvailable } from "./opencode";
import {
  readSessionMeta,
  subscribeUserData,
  writeSessionMeta,
} from "./user-data";

/** What a run reads: the composer's run config while a session has not
 * materialized yet, else the stored flag, else off. */
export const searchEnabledFor = (
  threadId?: string,
  runConfig?: { custom?: Record<string, unknown> },
): boolean => {
  const fromRun = runConfig?.custom?.search;
  if (typeof fromRun === "boolean") return fromRun;
  return threadId ? (readSessionMeta(threadId)?.search ?? false) : false;
};

/** The web search toggle inside the Upload and tools menu. */
export function SearchToggleMenuItem() {
  const { t } = useTranslation();
  const aui = useAui();
  const threadId = useAuiState((s) => s.threadListItem?.id);
  const runConfig = useAuiState((s) => s.composer.runConfig);
  const meta = useSyncExternalStore(subscribeUserData, () =>
    threadId ? readSessionMeta(threadId) : undefined,
  );
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    void opencodeAvailable().then(setAvailable);
  }, []);

  const fromRun = runConfig?.custom?.search;
  const enabled =
    typeof fromRun === "boolean" ? fromRun : (meta?.search ?? false);

  const toggle = (next: boolean) => {
    // The run config carries the pick into the first run of a new session;
    // the sidecar remembers it for every run after that.
    aui.composer.setRunConfig({
      custom: { ...runConfig?.custom, search: next },
    });
    if (threadId && meta) void writeSessionMeta({ ...meta, search: next });
  };

  return (
    <DropdownMenuCheckboxItem
      checked={enabled}
      disabled={!available}
      onCheckedChange={toggle}
      title={available ? undefined : t("search.noCli")}
    >
      {t("search.toggle")}
    </DropdownMenuCheckboxItem>
  );
}
