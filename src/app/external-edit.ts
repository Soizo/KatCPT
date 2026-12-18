/** Open a settings field's text in the OS default editor and apply the result
 * when the editor closes: the Rust command writes a scratch temp file, runs
 * `open -W`, waits for the editor to exit, and hands back the final contents.
 * `stop()` cancels a pending apply and removes the scratch file. A failed open
 * rejects `done` for the caller to surface. */

import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "./error-message";

export type ExternalEditHandle = {
  /** Cancel a pending apply and remove the scratch file (best effort). */
  stop: () => void;
  /** Resolves after the editor closes and the text has been applied; rejects
   * if the scratch file could not be opened. */
  done: Promise<void>;
};

export const startExternalEdit = (options: {
  /** Path-safe file name, e.g. "variables.ts". */
  name: string;
  /** The field's current text, seeded into the scratch file. */
  value: string;
  /** Called once with the scratch file's contents when the editor closes. */
  onApply: (contents: string) => void;
}): ExternalEditHandle => {
  const { name, value, onApply } = options;
  let stopped = false;
  const done = invoke<string>("external_edit_open", {
    name,
    contents: value,
  }).then((contents) => {
    if (!stopped) onApply(contents);
  });
  return {
    done,
    stop: () => {
      if (stopped) return;
      stopped = true;
      void invoke("external_edit_close", { name }).catch((error: unknown) => {
        console.error("external_edit_close failed", errorMessage(error));
      });
    },
  };
};
