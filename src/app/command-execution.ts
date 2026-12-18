/** Command execution: the shared run-slot helpers and the /compact run that
 * waits for its own turn to land before rewriting history. Runs live in the
 * per-session registry, so a switch never owns or aborts them. */

import type { useAui } from "@assistant-ui/react";
import type { useTranslation } from "react-i18next";
import type { CommandRecord } from "./command-message";
import {
  beginCommandRun,
  hasActiveCommandRun,
  setCommandRunReceipt,
} from "./command-runs";
import { compactConversation } from "./compact";
import { errorMessage } from "./error-message";
import { readSessionNoMemory } from "./session-memory";
import { waitForHeadChange } from "./thread-wait";

type Aui = ReturnType<typeof useAui>;
type Translate = ReturnType<typeof useTranslation>["t"];

/** Only /compact executes today; any other command name stays inert. */
export const isRunnableCommand = (name: string) => name === "compact";

/** `/compact` is refused in a no-memory session: there is no history to
 * summarize, and the receipt explains why instead of running. */
export const noMemoryGuard = (
  sessionId: string | undefined,
  name: string,
  t: Translate,
): boolean => {
  if (!sessionId || name !== "compact" || !readSessionNoMemory(sessionId))
    return false;
  setCommandRunReceipt(sessionId, {
    name,
    phase: "notice",
    message: t("commands.compact.noMemory"),
  });
  return true;
};

/** A command sent while a thread or another command is running leaves an
 * error receipt instead of running; true when the caller must stop. */
export const threadRunningGuard = (
  aui: Aui,
  sessionId: string | undefined,
  name: string,
  t: Translate,
): boolean => {
  if (hasActiveCommandRun(sessionId)) return true;
  if (!aui.thread.getState().isRunning) return false;
  if (sessionId)
    setCommandRunReceipt(sessionId, {
      name,
      phase: "error",
      message: t("commands.compact.running"),
    });
  return true;
};

/** Run a command once its turn has landed. The caller passes the head that
 * was current before appending, so the run waits for its own turn instead of
 * the previous tail. Updating a sent command comes through here too. */
export const executeCommand = (
  aui: Aui,
  t: Translate,
  sessionId: string | undefined,
  record: CommandRecord,
  previousHead: string | undefined,
) => {
  if (!isRunnableCommand(record.name)) return;
  if (!sessionId) return;
  if (noMemoryGuard(sessionId, record.name, t)) return;
  if (threadRunningGuard(aui, sessionId, record.name, t)) return;

  const handle = beginCommandRun(sessionId, record.name);
  if (!handle) return;
  const { controller, settle } = handle;
  const stopped = () =>
    settle({
      name: record.name,
      phase: "notice",
      message: t("commands.compact.stopped"),
    });

  void waitForHeadChange(aui, previousHead)
    .then(() =>
      compactConversation(aui, sessionId, record.args, controller.signal),
    )
    .then((result) => {
      if (controller.signal.aborted) {
        stopped();
        return;
      }
      if (result.ok) {
        settle(
          result.changed
            ? null
            : {
                name: record.name,
                phase: "notice",
                message: t("commands.compact.nothing"),
              },
        );
        return;
      }
      settle({
        name: record.name,
        phase: "error",
        message: result.message,
      });
    })
    .catch((error) => {
      if (controller.signal.aborted) {
        stopped();
        return;
      }
      settle({
        name: record.name,
        phase: "error",
        message: errorMessage(error),
      });
    });
};
