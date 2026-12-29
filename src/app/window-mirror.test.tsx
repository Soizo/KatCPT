// @vitest-environment happy-dom

/** Mirror repository roundtrip and streaming-delta merge regressions. */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  useAui,
  useAuiState,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react";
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
