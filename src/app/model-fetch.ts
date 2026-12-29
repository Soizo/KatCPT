import { invoke } from "@tauri-apps/api/core";
import { decodeBase64 } from "./workspace";

export type ModelFetchResource = {
  status: number;
  url: string;
  contentType: string | null;
  cfMitigated: string | null;
  data: Uint8Array<ArrayBuffer>;
};

type ModelFetchResponse = {
  status: number;
  url: string;
  contentType: string | null;
  cfMitigated: string | null;
  dataBase64: string;
};

/** Model-supplied URLs only. The native command enforces http(s), refuses
 * local/blocked targets and redirects, pins DNS to a verified IP, caps the
 * body at `maxBytes` and bounds the whole read with one timeout. User-configured
 * provider or local service URLs must keep their own HTTP paths. */
export const fetchModelResource = async ({
  url,
  maxBytes,
  timeoutMs,
}: {
  url: string;
  maxBytes: number;
  timeoutMs?: number;
}): Promise<ModelFetchResource> => {
  const response = await invoke<ModelFetchResponse>("model_fetch_url", {
    url,
    maxBytes,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  return {
    status: response.status,
    url: response.url,
    contentType: response.contentType ?? null,
    cfMitigated: response.cfMitigated ?? null,
    data: decodeBase64(response.dataBase64),
  };
};
