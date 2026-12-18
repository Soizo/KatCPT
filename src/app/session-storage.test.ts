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
import {
  copyRepository,
  duplicateSession,
  forkSession,
  repositoryUpTo,
} from "./session-duplicate";
import { setSessionNoMemory } from "./session-memory";
import {
  initUserData,
  readSessionMeta,
  readSessionMessages,
  type SessionMeta,
  type SessionRepository,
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

describe("session transcript copies", () => {
  const repository = ({
    headId = "a2",
    messages,
  }: {
    headId?: string;
    messages: [string, string | null][];
  }): SessionRepository => ({
    headId,
    messages: messages.map(([id, parentId]) => ({
      parentId,
      message: { id, role: "user", content: [] },
    })),
  });
  const branched = repository({
    headId: "a3",
    messages: [
      ["m1", null],
      ["u2", "m1"],
      ["a2", "u2"],
      ["u3", "m1"],
      ["a3", "u3"],
    ],
  });

  it("duplicate keeps every branch and the original head", () => {
    const copy = copyRepository(branched);
    expect(copy.headId).toBe("a3");
    expect(copy.messages.map((item) => item.message.id)).toEqual([
      "m1",
      "u2",
      "a2",
      "u3",
      "a3",
    ]);
  });

  it("duplicate handles an empty session with no repository", () => {
    expect(copyRepository(undefined)).toEqual({ messages: [] });
    expect(copyRepository({ messages: [] })).toEqual({ messages: [] });
  });

  it("fork keeps only the parent chain through the target", () => {
    const fork = repositoryUpTo(branched, "a2");
    expect(fork?.headId).toBe("a2");
    expect(fork?.messages.map((item) => item.message.id)).toEqual([
      "m1",
      "u2",
      "a2",
    ]);
  });

  it("forking a user message ends at that question", () => {
    const fork = repositoryUpTo(branched, "u3");
    expect(fork?.headId).toBe("u3");
    expect(fork?.messages.map((item) => item.message.id)).toEqual(["m1", "u3"]);
  });

  it("fork fails when the target is not in the repository", () => {
    expect(repositoryUpTo(branched, "missing")).toBeUndefined();
    expect(repositoryUpTo(null, "m1")).toBeUndefined();
  });

  const fakeAui = () => {
    let main = "old";
    let count = 0;
    let switched = 0;
    let reloaded = 0;
    return {
      aui: {
        threads: {
          getState: () => ({ mainThreadId: main }),
          switchToNewThread: () => {
            switched++;
            main = `new-${++count}`;
            return Promise.resolve();
          },
          item: (_selector: "main") => ({
            getState: () => ({ id: main, remoteId: main }),
            initialize: async () => ({ remoteId: main }),
          }),
          reloadMainThread: async () => {
            reloaded++;
          },
        },
      },
      state: () => ({ main, switched, reloaded }),
    };
  };

  it("duplicates an empty session with inherited config and a copy title", async () => {
    const stored: SessionMeta = {
      id: "s1",
      agentId: "kat",
      title: "",
      createdAt: 1,
      model: { value: "demo/showcase", effort: "high" },
      noMemory: true,
    };
    sessionIds = ["s1"];
    sessionFiles.set("kat/s1/session.json", JSON.stringify(stored));
    await initUserData();
    const fake = fakeAui();

    await duplicateSession(fake.aui, "s1");

    expect(fake.state()).toEqual({ main: "new-1", switched: 1, reloaded: 1 });
    const copy = readSessionMeta("new-1");
    expect(copy?.title).toBe("New Session (copy)");
    expect(copy?.model).toEqual({ value: "demo/showcase", effort: "high" });
    expect(copy?.noMemory).toBe(true);
    expect(await readSessionMessages("new-1")).toEqual({ messages: [] });
  });

  it("does not switch when the fork target is missing", async () => {
    const stored: SessionMeta = {
      id: "s1",
      agentId: "kat",
      title: "Source",
      createdAt: 1,
    };
    sessionIds = ["s1"];
    sessionFiles.set("kat/s1/session.json", JSON.stringify(stored));
    await initUserData();
    const fake = fakeAui();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    await forkSession(fake.aui, "s1", "missing");

    expect(fake.state().switched).toBe(0);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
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
