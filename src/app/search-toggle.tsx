import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAuiState } from "@assistant-ui/react";
import { DropdownMenuCheckboxItem } from "@/components/ui/dropdown-menu";
import { opencodeAvailable } from "./opencode";
import { searchEnabledFor, setSearchPreference } from "./user-data";

/** The web search toggle inside the Upload and tools menu. */
export function SearchToggleMenuItem() {
  const threadId = useAuiState((s) => s.threadListItem?.id);
  return <SessionSearchToggle key={threadId ?? "new"} threadId={threadId} />;
}

/** Remounts per session so the stored pick loads; picks persist through the
 * store so the adapter receives them on the next run. */
function SessionSearchToggle({ threadId }: { threadId?: string }) {
  const { t } = useTranslation();
  const [checked, setChecked] = useState(() => searchEnabledFor(threadId));
  const [available, setAvailable] = useState(true);

  useEffect(() => {
    void opencodeAvailable().then(setAvailable);
  }, []);

  const toggle = (next: boolean) => {
    setChecked(next);
    if (threadId) setSearchPreference(threadId, next);
  };

  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      disabled={!available}
      onCheckedChange={toggle}
      title={available ? undefined : t("search.noCli")}
    >
      {t("search.toggle")}
    </DropdownMenuCheckboxItem>
  );
}
