/** Transient Undo bar shown above the composer after a message delete. */

import { useEffect, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useAui, useAuiState } from "@assistant-ui/react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { errorMessage } from "./error-message";
import {
  clearMessageUndo,
  readMessageUndo,
  restoreDeletedMessage,
  subscribeMessageUndo,
} from "./message-undo";
import { writeSessionMessages, type SessionRepository } from "./user-data";

export const MessageUndoBar = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const offer = useSyncExternalStore(subscribeMessageUndo, readMessageUndo);
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!offer) return;
    const remaining = offer.expiresAt - Date.now();
    const timer = setTimeout(
      () => clearMessageUndo(offer.key),
      Math.max(0, remaining),
    );
    return () => clearTimeout(timer);
  }, [offer]);

  if (!offer || offer.sessionId !== sessionId) return null;

  const undo = async () => {
    if (busy || isRunning) return;
    setBusy(true);
    setError(undefined);
    try {
      const current = aui.thread.export();
      const restored = restoreDeletedMessage(
        offer.messageId,
        offer.before,
        offer.after,
        current,
      );
      if (offer.sessionId) {
        await writeSessionMessages(
          offer.sessionId,
          restored as unknown as SessionRepository,
        );
      }
      aui.thread.import(restored);
      clearMessageUndo(offer.key);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-slot="aui_message-undo-bar"
      role="status"
      className="border-border/60 bg-background flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs shadow-xs"
    >
      <span className="text-muted-foreground min-w-0 flex-1 truncate">
        {error ?? t("message.deleted")}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={busy || isRunning}
        onClick={() => void undo()}
        data-slot="aui_message-undo-action"
      >
        {t("action.undo")}
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={t("action.dismiss")}
        onClick={() => clearMessageUndo(offer.key)}
      >
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
};
