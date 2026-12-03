/** A blob URL for one workspace file, read on mount. The URL is revoked with
 * the card; a missing file leaves the caller to show its fallback. */

import { useEffect, useState } from "react";
import { decodeBase64, readWorkspaceFile } from "./workspace";

export const useWorkspaceBlob = (
  agent: string,
  session: string,
  path: string,
  mime: string,
): string | undefined => {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!agent || !session || !path) return undefined;
    let alive = true;
    let current: string | undefined;
    void readWorkspaceFile(agent, session, path)
      .then((base64) => {
        if (!alive || !base64) return;
        current = URL.createObjectURL(
          new Blob([decodeBase64(base64)], { type: mime }),
        );
        setUrl(current);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (current) URL.revokeObjectURL(current);
    };
  }, [agent, session, path, mime]);
  return url;
};
