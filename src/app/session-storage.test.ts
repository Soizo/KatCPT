/** Session adapter regressions: a thread-list metadata write (rename, auto
 * title, archive) must not drop the flags the runtime and toggle own. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { createSessionAdapter } from "./session-storage";
import { initUserData, readSessionMeta, type SessionMeta } from "./user-data";

const mockInvoke = vi.mocked(invoke);

let yamlDoc: string | null;
let sessionIds: string[];
const sessionFiles = new Map<string, string>();

beforeEach(async () => {
  yamlDoc = null;
  sessionIds = [];
  sessionFiles.clear();
  mockInvoke.mockImplementation(async (cmd: string, args?: unknown) => {
    const a = (args ?? {}) as Record<string, unknown>;
    const key = `${a.agent}/${a.session}/${a.name}`;
    switch (cmd) {
      case "load_user_data":
        return yamlDoc;
      case "save_user_data":
        yamlDoc = a.contents as string;
        return null;
      case "list_legacy_sessions":
        return [];
      case "list_sessions":
        return sessionIds.map((id) => ["kat", id]);
      case "load_session_file":
        return sessionFiles.get(key) ?? null;
      case "save_session_file":
        sessionFiles.set(key, a.contents as string);
        return null;
      case "append_session_file":
        sessionFiles.set(key, (sessionFiles.get(key) ?? "") + a.contents);
        return null;
      case "remove_session_file":
        sessionFiles.delete(key);
        return null;
      case "remove_session":
        for (const k of [...sessionFiles.keys()])
          if (k.startsWith(`${a.agent}/${a.session}/`)) sessionFiles.delete(k);
        return null;
      default:
        return null;
    }
  });
});

describe("thread metadata reconciliation", () => {
  it("keeps the model and search flags through a title rewrite", async () => {
    const stored: SessionMeta = {
      id: "s1",
      agentId: "kat",
      title: "First question",
      createdAt: 1,
      model: { value: "demo/showcase", effort: "high" },
      search: true,
    };
    sessionIds = ["s1"];
    sessionFiles.set("kat/s1/session.json", JSON.stringify(stored));
    await initUserData();

    // The adapter rewrites the whole thread list when a title changes.
    await createSessionAdapter("kat").rename("s1", "Auto title");

    const meta = readSessionMeta("s1");
    expect(meta?.title).toBe("Auto title");
    expect(meta?.model).toEqual({ value: "demo/showcase", effort: "high" });
    expect(meta?.search).toBe(true);
    // The sidecar is the source of truth after a reload, so it must keep them.
    await initUserData();
    expect(readSessionMeta("s1")?.model?.value).toBe("demo/showcase");
    expect(readSessionMeta("s1")?.search).toBe(true);
  });
});
