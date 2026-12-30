// @vitest-environment happy-dom

/** Mirror repository roundtrip and streaming-delta merge regressions. */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, StrictMode, useEffect, useMemo } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  ExportedMessageRepository,
  useAui,
  useAuiState,
  useLocalRuntime,
  useRemoteThreadListRuntime,
  type ChatModelAdapter,
  type RemoteThreadListAdapter,
} from "@assistant-ui/react";
import type { ExportedMessageRepository as Repository } from "@assistant-ui/react";
import { emit, listen } from "@tauri-apps/api/event";
import { mergeMirrorDelta } from "./mirror-repository";
import { MirrorSync } from "./window-mirror";

vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async () => () => {}),
}));

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const stubModel: ChatModelAdapter = {
  async *run() {
    yield { content: [{ type: "text", text: "ok" }] };
  },
};

let captured: ReturnType<typeof useAui> | undefined;
let capturedSessionId: string | undefined;
const Capture = () => {
  const aui = useAui();
  const sessionId = useAuiState(
    (s) => s.threadListItem.remoteId ?? s.threadListItem.id,
  );
  useEffect(() => {
    captured = aui;
    capturedSessionId = sessionId;
  }, [aui, sessionId]);
  return null;
};

const Harness = () => {
  const runtime = useLocalRuntime(stubModel, {
    initialMessages: [
      {
        id: "u1",
        role: "user" as const,
        content: [{ type: "text" as const, text: "hello" }],
      },
      {
        id: "a1",
        role: "assistant" as const,
        content: [{ type: "text" as const, text: "world" }],
      },
    ],
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Capture />
    </AssistantRuntimeProvider>
  );
};

describe("mirror roundtrip", () => {
  it("export survives import unchanged", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    await act(async () => {
      createRoot(host).render(
        <StrictMode>
          <Harness />
        </StrictMode>,
      );
    });
    const aui = captured!;
    const first = JSON.stringify(aui.thread.export());
    await act(async () => {
      aui.thread.import(JSON.parse(first));
    });
    const second = JSON.stringify(aui.thread.export());
    if (first !== second) {
      console.log("FIRST:", first.slice(0, 2000));
      console.log("SECOND:", second.slice(0, 2000));
    }
    expect(second).toBe(first);
  });

  it("merges a streaming delta into the local repository before import", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    await act(async () => {
      createRoot(host).render(
        <StrictMode>
          <Harness />
        </StrictMode>,
      );
    });
    const aui = captured!;
    const current = aui.thread.export();
    const previous = current.messages.find((item) => item.message.id === "a1");
    if (!previous || previous.message.role !== "assistant")
      throw new Error("a1 missing");
    const incoming = {
      headId: "a1",
      messages: [
        {
          ...previous,
          message: {
            ...previous.message,
            content: [{ type: "text" as const, text: "world v2" }],
          },
        },
      ],
    };
    const merged = mergeMirrorDelta(current, incoming);
    expect(merged).toBeDefined();
    expect(
      mergeMirrorDelta(current, {
        ...incoming,
        messages: [
          {
            ...incoming.messages[0]!,
            message: { ...incoming.messages[0]!.message, id: "missing" },
          },
        ],
      }),
    ).toBeUndefined();
    await act(async () => {
      aui.thread.import(merged!);
    });
    const after = aui.thread.export();
    expect(
      after.messages.find((item) => item.message.id === "a1")?.message.content,
    ).toEqual([{ type: "text", text: "world v2" }]);
    expect(
      after.messages.find((item) => item.message.id === "u1")?.message.content,
    ).toEqual([{ type: "text", text: "hello" }]);
    expect(after.headId).toBe("a1");
    expect(after.messages).toHaveLength(current.messages.length);
  });
});

describe("mirror publishing scope", () => {
  let root: Root | undefined;
  let host: HTMLDivElement | undefined;

  afterEach(async () => {
    if (root) {
      const current = root;
      await act(async () => {
        current.unmount();
      });
      root = undefined;
    }
    host?.remove();
    host = undefined;
    vi.useRealTimers();
    vi.mocked(emit).mockClear();
  });

  const mountMirror = async () => {
    vi.useFakeTimers();
    const MirrorHarness = () => {
      const runtime = useLocalRuntime(stubModel, {
        initialMessages: [
          {
            id: "u1",
            role: "user" as const,
            content: [{ type: "text" as const, text: "hello" }],
          },
          {
            id: "a1",
            role: "assistant" as const,
            content: [{ type: "text" as const, text: "world" }],
          },
        ],
      });
      return (
        <AssistantRuntimeProvider runtime={runtime}>
          <MirrorSync />
          <Capture />
        </AssistantRuntimeProvider>
      );
    };
    host = document.createElement("div");
    document.body.appendChild(host);
    const currentRoot = createRoot(host);
    root = currentRoot;
    await act(async () => {
      currentRoot.render(<MirrorHarness />);
    });
    // Let the initial mount publish settle so assertions see only new emits.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    vi.mocked(emit).mockClear();
  };

  it("publishes non-running repository changes and keeps draft and scroll local", async () => {
    await mountMirror();
    const aui = captured!;
    const sessionId = capturedSessionId!;
    const mockEmit = vi.mocked(emit);

    // Non-running append (the compact startRun:false shape) must publish.
    expect(aui.thread.getState().isRunning).toBe(false);
    await act(async () => {
      aui.thread.append({
        role: "user",
        content: [{ type: "text", text: "settled edit without run" }],
        startRun: false,
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(mockEmit).toHaveBeenCalled();
    const payloads = mockEmit.mock.calls.map(
      (call) => call[1] as Record<string, unknown>,
    );
    for (const payload of payloads) {
      expect(payload).not.toHaveProperty("draft");
      expect(payload).not.toHaveProperty("scroll");
    }
    const last = payloads.at(-1)!;
    expect(last.sessionId).toBe(sessionId);
    expect(last.running).toBe(false);
    expect(String(last.repo)).toContain("settled edit without run");

    // Typing a draft alone never broadcasts.
    mockEmit.mockClear();
    await act(async () => {
      aui.composer.setText("my own draft");
      await vi.advanceTimersByTimeAsync(300);
    });
    expect(mockEmit).not.toHaveBeenCalled();

    // Incoming snapshots import messages only: local draft is untouched even
    // when a payload carries legacy draft/scroll fields, and no echo is sent.
    const listenMock = vi.mocked(listen);
    const handler = listenMock.mock.calls
      .filter(([event]) => event === "katcpt:mirror-state")
      .at(-1)?.[1] as unknown as
      ((event: { payload: unknown }) => void) | undefined;
    expect(handler).toBeDefined();
    const remoteRepo = aui.thread.export();
    const target = remoteRepo.messages.find(
      (item) => item.message.id === "a1",
    )!;
    target.message = {
      ...target.message,
      content: [{ type: "text", text: "remote repository change" }],
    };
    await act(async () => {
      handler!({
        payload: {
          source: "another-window",
          sessionId,
          seq: 1,
          repo: JSON.stringify(remoteRepo),
          delta: false,
          running: false,
          draft: "remote draft that must not apply",
          scroll: 500,
        },
      });
      await vi.advanceTimersByTimeAsync(300);
    });
    const textOfA1 = aui.thread
      .getState()
      .messages.find((m) => m.id === "a1")?.content;
    expect(textOfA1).toEqual([
      { type: "text", text: "remote repository change" },
    ]);
    expect(aui.composer.getState().text).toBe("my own draft");
    expect(mockEmit).not.toHaveBeenCalled();
  });
});

describe("two windows on the same session", () => {
  type Listener = (event: { payload: unknown }) => void;
  const bus = new Map<string, Set<Listener>>();
  let roots: Root[] = [];

  beforeEach(() => {
    bus.clear();
    roots = [];
    vi.useFakeTimers();
    vi.mocked(listen).mockImplementation(async (event, handler) => {
      let set = bus.get(event);
      if (!set) {
        set = new Set();
        bus.set(event, set);
      }
      const fn = handler as Listener;
      set.add(fn);
      return () => {
        set.delete(fn);
      };
    });
    vi.mocked(emit).mockImplementation(async (event, payload) => {
      const handlers = [...(bus.get(event) ?? [])];
      for (const fn of handlers) queueMicrotask(() => fn({ payload }));
    });
  });

  afterEach(async () => {
    for (const root of roots) {
      await act(async () => {
        root.unmount();
      });
    }
    roots = [];
    document.body.innerHTML = "";
    bus.clear();
    vi.useRealTimers();
    vi.mocked(listen).mockImplementation(async () => () => {});
    vi.mocked(emit).mockImplementation(async () => {});
  });

  const advance = async (ms: number) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      for (let j = 0; j < 50; j++) await Promise.resolve();
    });
  };

  const settleMicrotasks = async () => {
    await act(async () => {
      for (let j = 0; j < 100; j++) await Promise.resolve();
    });
  };

  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 400 && !check(); i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(25);
        for (let j = 0; j < 50; j++) await Promise.resolve();
      });
    }
    expect(check()).toBe(true);
  };

  const lastText = (aui?: ReturnType<typeof useAui>) =>
    aui?.thread
      .getState()
      .messages.at(-1)
      ?.content.filter((p) => p.type === "text")
      .map((p) => p.text)
      .join("") ?? "";

  const textsOf = (aui: ReturnType<typeof useAui>) =>
    aui.thread.getState().messages.map((m) =>
      m.content
        .filter((p) => p.type === "text")
        .map((p) => p.text)
        .join(""),
    );

  const createRig = (options?: {
    initialRepo?: Repository;
    holdLoad?: (window: string) => Promise<void> | undefined;
  }) => {
    let disk: Repository = JSON.parse(
      JSON.stringify(options?.initialRepo ?? { messages: [] }),
    );
    let loadStartedFor = new Set<string>();

    const upsertDisk = (
      item: Repository["messages"][number],
      moveHead: boolean,
    ) => {
      const next = JSON.parse(JSON.stringify(disk)) as Repository;
      const idx = next.messages.findIndex(
        (m) => m.message.id === item.message.id,
      );
      if (idx >= 0) next.messages[idx] = item;
      else next.messages.push(item);
      if (moveHead) next.headId = item.message.id;
      disk = next;
    };

    const makeHistory = (window: string) => ({
      async load() {
        // Snapshot disk bytes at call time, like load_session_file over IPC.
        const raw = JSON.stringify(disk);
        loadStartedFor.add(window);
        await options?.holdLoad?.(window);
        return JSON.parse(raw) as Repository;
      },
      async append(item: Repository["messages"][number]) {
        upsertDisk(item, true);
      },
      async update(item: Repository["messages"][number]) {
        upsertDisk(item, false);
      },
    });

    const makeAdapter = (window: string): RemoteThreadListAdapter => ({
      async list() {
        return {
          threads: [{ remoteId: "s1", status: "regular" as const, title: "T" }],
        };
      },
      async fetch(id) {
        return { remoteId: id, status: "regular" as const, title: "T" };
      },
      async initialize(id) {
        return { remoteId: id };
      },
      async rename() {},
      async archive() {},
      async unarchive() {},
      async delete() {},
      async generateTitle() {
        const { createAssistantStream } = await import("assistant-stream");
        return createAssistantStream(() => {});
      },
      unstable_useAdapters() {
        return { history: makeHistory(window) };
      },
    });

    // Controlled model: each pushed chunk advances the cumulative reply;
    // between pushes the run stays active and silent (e.g. inside a tool call).
    const steps: string[] = [];
    let notifyChunk: (() => void) | undefined;
    let streamDone = false;
    const model: ChatModelAdapter = {
      async *run() {
        let acc = "";
        for (;;) {
          while (!steps.length && !streamDone) {
            await new Promise<void>((resolve) => {
              notifyChunk = resolve;
            });
          }
          while (steps.length) {
            acc += steps.shift();
            yield {
              content: [{ type: "text" as const, text: acc }],
              status: { type: "running" as const },
            };
          }
          if (streamDone) {
            yield {
              content: [{ type: "text" as const, text: acc }],
              status: { type: "complete" as const, reason: "stop" as const },
            };
            return;
          }
        }
      },
    };

    const mirrors = new Map<string, typeof MirrorSync>();
    const captures: Record<string, ReturnType<typeof useAui>> = {};
    const mounted = new Map<string, Root>();

    const mount = async (window: string) => {
      let MirrorComponent = mirrors.get(window);
      if (!MirrorComponent) {
        // Distinct literal query URLs give each simulated window its own
        // module-level `source` token, like two separate webviews.
        const mod =
          window === "a"
            ? await import("./window-mirror.tsx?mirror-window-a")
            : await import("./window-mirror.tsx?mirror-window-b");
        MirrorComponent = mod.MirrorSync;
        mirrors.set(window, MirrorComponent);
      }
      const MirrorNode = MirrorComponent;
      const CaptureLocal = () => {
        const aui = useAui();
        useEffect(() => {
          captures[window] = aui;
        }, [aui]);
        return null;
      };
      const useWindowRuntime = () => useLocalRuntime(model);
      const WindowApp = () => {
        const adapter = useMemo(() => makeAdapter(window), []);
        const runtime = useRemoteThreadListRuntime({
          runtimeHook: useWindowRuntime,
          adapter,
          threadId: "s1",
        });
        return (
          <AssistantRuntimeProvider runtime={runtime}>
            <MirrorNode />
            <CaptureLocal />
          </AssistantRuntimeProvider>
        );
      };
      const host = document.createElement("div");
      document.body.appendChild(host);
      const root = createRoot(host);
      mounted.set(window, root);
      roots.push(root);
      await act(async () => {
        root.render(<WindowApp />);
      });
      await advance(50);
    };

    const pushChunk = async (text: string) => {
      steps.push(text);
      notifyChunk?.();
      notifyChunk = undefined;
      await settleMicrotasks();
    };

    const finishStream = async () => {
      streamDone = true;
      notifyChunk?.();
      notifyChunk = undefined;
      await settleMicrotasks();
    };

    // Repo-bearing mirror payloads (excludes heartbeats and full requests).
    const repoPublishes = () =>
      vi
        .mocked(emit)
        .mock.calls.filter(
          (c) =>
            c[0] === "katcpt:mirror-state" &&
            typeof (c[1] as Record<string, unknown>).repo === "string",
        )
        .map((c) => c[1] as Record<string, unknown>);

    const diskTexts = () =>
      disk.messages.map((m) =>
        m.message.content
          .filter((p) => p.type === "text")
          .map((p) => p.text)
          .join(""),
      );

    return {
      mount,
      captures,
      pushChunk,
      finishStream,
      advance,
      waitFor,
      textsOf,
      diskTexts,
      repoPublishes,
      hasLoadStarted: (window: string) => loadStartedFor.has(window),
    };
  };

  it("keeps the runner streaming and persists the reply when a slow-loading second window catches up", async () => {
    let releaseLoad: (() => void) | undefined;
    const slowLoad = new Promise<void>((resolve) => {
      releaseLoad = resolve;
    });
    const seed = ExportedMessageRepository.fromBranchableArray(
      [
        {
          parentId: null,
          message: {
            id: "u0",
            role: "user" as const,
            content: [{ type: "text" as const, text: "earlier question" }],
            createdAt: new Date("2026-01-01T00:00:00Z"),
          },
        },
        {
          parentId: "u0",
          message: {
            id: "a0",
            role: "assistant" as const,
            content: [{ type: "text" as const, text: "earlier answer" }],
            status: {
              type: "complete" as const,
              reason: "stop" as const,
            },
          },
        },
      ],
      { headId: "a0" },
    );

    const rig = createRig({
      initialRepo: seed,
      holdLoad: (window) => (window === "b" ? slowLoad : undefined),
    });

    await rig.mount("a");
    await advance(300);
    await rig.mount("b");
    expect(rig.hasLoadStarted("b")).toBe(true);

    await act(async () => {
      rig.captures.a!.thread.append({
        role: "user",
        content: [{ type: "text", text: "hello from A" }],
      });
    });
    await advance(100);
    await rig.pushChunk("Hello");
    await rig.waitFor(() => lastText(rig.captures.a) === "Hello");
    await advance(1100);
    expect(lastText(rig.captures.a)).toBe("Hello");

    // B's slow load resolves with pre-run disk bytes and starts publishing
    // opportunities; none of them may overwrite A's live run.
    vi.mocked(emit).mockClear();
    await act(async () => {
      releaseLoad!();
    });
    await advance(400);
    expect(rig.textsOf(rig.captures.a!)).toContain("hello from A");
    expect(lastText(rig.captures.a)).toBe("Hello");

    // The stream in A is still alive after B loaded, and B catches up to it.
    await rig.pushChunk(" world");
    await rig.waitFor(() => lastText(rig.captures.a) === "Hello world");
    await rig.waitFor(() => lastText(rig.captures.b) === "Hello world");

    // While A runs, every repo snapshot on the bus comes from a running window
    // (never an idle follower re-publishing its local view back into A).
    expect(rig.repoPublishes().length).toBeGreaterThan(0);
    for (const payload of rig.repoPublishes()) {
      expect(payload.running).toBe(true);
    }

    await rig.pushChunk("!");
    await rig.finishStream();
    await advance(2500);

    expect(rig.textsOf(rig.captures.a!)).toContain("Hello world!");
    expect(rig.textsOf(rig.captures.b!)).toContain("Hello world!");
    expect(rig.diskTexts()).toContain("Hello world!");
    expect(rig.captures.a!.thread.getState().isRunning).toBe(false);
    const lastB = rig.captures.b!.thread.getState().messages.at(-1);
    expect(lastB?.status?.type).toBe("complete");
  });

  it("syncs a window joining a silent run immediately and keeps it through long silence", async () => {
    const rig = createRig();
    await rig.mount("a");
    await advance(300);

    await act(async () => {
      rig.captures.a!.thread.append({
        role: "user",
        content: [{ type: "text", text: "start tool run" }],
      });
    });
    await rig.pushChunk("Working");
    await rig.waitFor(() => lastText(rig.captures.a) === "Working");
    await advance(1200);

    // Join B mid-run while A produces no new tokens. Disk only holds the user
    // turn (running assistant messages are not persisted yet), so B must pull
    // A's in-memory state through the mirror rather than wait for a token.
    await rig.mount("b");
    await rig.waitFor(() => lastText(rig.captures.b) === "Working");

    // Silent tool stretch longer than the remote-run TTL: heartbeats keep the
    // run owned by A and B publishes no competing snapshot of its own.
    vi.mocked(emit).mockClear();
    await rig.advance(12_000);
    expect(rig.repoPublishes()).toHaveLength(0);
    expect(lastText(rig.captures.b)).toBe("Working");

    await rig.pushChunk(" done");
    await rig.finishStream();
    await advance(2500);

    expect(rig.textsOf(rig.captures.a!)).toContain("Working done");
    expect(rig.textsOf(rig.captures.b!)).toContain("Working done");
    expect(rig.diskTexts()).toContain("Working done");
  });
});
