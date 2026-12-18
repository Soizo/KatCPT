/** Session adapter regression: a thread-list metadata write (rename, auto
 * title) must not drop the model flags the runtime owns. */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async () => () => {}),
}));
import { emit } from "@tauri-apps/api/event";
import { createSessionAdapter } from "./session-storage";
import { setSessionNoMemory } from "./session-memory";
import {
  initUserData,
  readSessionMeta,
  readSessionMessages,
  type SessionMeta,
} from "./user-data";

const mockInvoke = vi.mocked(invoke);
const mockEmit = vi.mocked(emit);

let yamlDoc: string | null;
let sessionIds: string[];
const sessionFiles = new Map<string, string>();

beforeEach(async () => {
  yamlDoc = null;
  sessionIds = [];
  sessionFiles.clear();
  mockEmit.mockClear();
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
  it("keeps the model flags through a title rewrite", async () => {
    const stored: SessionMeta = {
      id: "s1",
      agentId: "kat",
      title: "First question",
      createdAt: 1,
      model: { value: "demo/showcase", effort: "high" },
    };
    sessionIds = ["s1"];
    sessionFiles.set("kat/s1/session.json", JSON.stringify(stored));
    await initUserData();

    // The adapter rewrites the whole thread list when a title changes.
    await createSessionAdapter("kat").rename("s1", "Auto title");

    const meta = readSessionMeta("s1");
    expect(meta?.title).toBe("Auto title");
    expect(meta?.model).toEqual({ value: "demo/showcase", effort: "high" });
    // The sidecar is the source of truth after a reload, so it must keep them.
    await initUserData();
    expect(readSessionMeta("s1")?.model?.value).toBe("demo/showcase");
  });

  it("persists no memory mode and broadcasts its toggle to other windows", async () => {
    const stored: SessionMeta = {
      id: "s1",
      agentId: "kat",
      title: "First question",
      createdAt: 1,
    };
    sessionIds = ["s1"];
    sessionFiles.set("kat/s1/session.json", JSON.stringify(stored));
    await initUserData();

    await setSessionNoMemory("s1", true);
    expect(readSessionMeta("s1")?.noMemory).toBe(true);
    expect(mockEmit).toHaveBeenCalledWith(
      "katcpt:session-meta-changed",
      expect.anything(),
    );

    // A thread-list metadata write must keep the runtime flag, and a reload
    // reads it back from the sidecar.
    await createSessionAdapter("kat").rename("s1", "Renamed");
    expect(readSessionMeta("s1")?.noMemory).toBe(true);
    await initUserData();
    expect(readSessionMeta("s1")?.noMemory).toBe(true);

    mockEmit.mockClear();
    await setSessionNoMemory("s1", false);
    expect(readSessionMeta("s1")?.noMemory).toBe(false);
    expect(mockEmit).toHaveBeenCalledWith(
      "katcpt:session-meta-changed",
      expect.anything(),
    );
  });
});

describe("stored attachment normalization", () => {
  it("fills a missing status so the tile cannot crash the render", async () => {
    const stored: SessionMeta = {
      id: "s1",
      agentId: "kat",
      title: "image turn",
      createdAt: 1,
    };
    sessionIds = ["s1"];
    sessionFiles.set("kat/s1/session.json", JSON.stringify(stored));
    // A hand-edited or older transcript: no status, and a stray File handle
    // that JSON turned into {}.
    const line = {
      op: "append",
      item: {
        parentId: null,
        message: {
          id: "m1",
          role: "user",
          createdAt: "2026-01-01T00:00:00.000Z",
          content: [],
          attachments: [
            {
              id: "a1",
              type: "image",
              name: "x.png",
              contentType: "image/png",
              file: {},
              content: [{ type: "image", image: "data:image/png;base64,AA==" }],
            },
          ],
          metadata: { custom: {} },
        },
      },
    };
    sessionFiles.set("kat/s1/messages.jsonl", `${JSON.stringify(line)}\n`);
    await initUserData();

    const repository = await readSessionMessages("s1");
    const attachment = (
      repository?.messages[0]?.message as {
        attachments?: { status?: { type?: string }; file?: unknown }[];
      }
    ).attachments?.[0];
    expect(attachment?.status).toEqual({ type: "complete" });
    expect(attachment?.file).toBeUndefined();
  });
});
