/** Command execution: the shared run-slot helpers and the /compact run that
 * waits for its own turn to land before rewriting history. */

import type { useAui } from "@assistant-ui/react";
import type { useTranslation } from "react-i18next";
import type { CommandRecord } from "./command-message";
import type { CommandRun } from "./command-run";
import { compactConversation } from "./compact";
import { errorMessage } from "./error-message";
import { waitForHeadChange } from "./thread-wait";

type Aui = ReturnType<typeof useAui>;
type Translate = ReturnType<typeof useTranslation>["t"];
type RunRef = { current: AbortController | null };
type SetRun = (run: CommandRun | null) => void;

/** Only /compact executes today; any other command name stays inert. */
export const isRunnableCommand = (name: string) => name === "compact";

/** Claim the single run slot and return its settle: a controller that no
 * longer owns the slot (session switch, stop) can never write run state. */
export const beginRun = (runRef: RunRef, setRun: SetRun, name: string) => {
  const controller = new AbortController();
  runRef.current = controller;
  setRun({ name, phase: "running" });
  const settle = (next: CommandRun | null) => {
    if (runRef.current !== controller) return;
    runRef.current = null;
    setRun(next);
  };
  return { controller, settle };
};

/** A command sent while the thread is streaming leaves an error receipt
 * instead of running; true when the caller must stop. */
export const threadRunningGuard = (
  aui: Aui,
  name: string,
  t: Translate,
  setRun: SetRun,
): boolean => {
  if (!aui.thread.getState().isRunning) return false;
  setRun({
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
  runRef: RunRef,
  setRun: SetRun,
  record: CommandRecord,
  previousHead: string | undefined,
) => {
  if (!isRunnableCommand(record.name)) return;
  if (runRef.current) return;
  if (threadRunningGuard(aui, record.name, t, setRun)) return;

  const { controller, settle } = beginRun(runRef, setRun, record.name);
  const stopped = () =>
    settle({
      name: record.name,
      phase: "notice",
      message: t("commands.compact.stopped"),
    });

  void waitForHeadChange(aui, previousHead)
    .then(() => compactConversation(aui, record.args, controller.signal))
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
