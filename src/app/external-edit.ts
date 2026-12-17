/** Open a settings field's text in the OS default editor and apply saves back
 * live: the Rust commands write a scratch temp file, open it, and hand back a
 * path to poll. A failed open rejects for the caller to surface; a failed
 * poll is transient (an editor save replaces the file) and the next tick
 * simply retries. */

import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "./error-message";

/** How often the scratch file is checked for a newer save. */
const POLL_MS = 500;

export type ExternalEditHandle = {
  /** Stop polling and remove the scratch file (best effort). */
  stop: () => void;
};

export const startExternalEdit = async (options: {
  /** Path-safe file name, e.g. "variables.ts". */
  name: string;
  /** The field's current text, seeded into the scratch file. */
  value: string;
  /** Called for every save whose contents differ from the last applied text. */
  onApply: (contents: string) => void;
}): Promise<ExternalEditHandle> => {
  const { name, value, onApply } = options;
  const path = await invoke<string>("external_edit_open", {
    name,
    contents: value,
  });
  let lastApplied = value;
  let busy = false;
  const timer = setInterval(() => {
    // Skip a tick while the previous read is still in flight.
    if (busy) return;
    busy = true;
    void invoke<[string, number] | null>("external_edit_read", { path })
      .then((result) => {
        if (result === null) return;
        const [contents] = result;
        if (contents !== lastApplied) {
          lastApplied = contents;
          onApply(contents);
        }
      })
      .catch((error: unknown) => {
        console.error("external_edit_read failed", errorMessage(error));
      })
      .finally(() => {
        busy = false;
      });
  }, POLL_MS);
  return {
    stop: () => {
      clearInterval(timer);
      void invoke("external_edit_close", { path }).catch((error: unknown) => {
        console.error("external_edit_close failed", errorMessage(error));
      });
    },
  };
};
