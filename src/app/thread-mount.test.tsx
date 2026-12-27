// @vitest-environment happy-dom

/** Smoke: the thread tree mounts in a bare runtime without a context crash.
 *  Wiring-level regressions (a hook used outside its provider, a missing
 *  scope) take the whole window down, and pure-logic tests never see them. */

import { describe, expect, it } from "vitest";
import { act, StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
  useAui,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { appToolkit } from "./toolkit";
import { registerSessionRun } from "./run-control";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const stubModel: ChatModelAdapter = {
  async *run() {
    yield { content: [{ type: "text", text: "ok" }] };
  },
};

const ThreadHarness = () => {
  const runtime = useLocalRuntime(stubModel);
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread />
    </AssistantRuntimeProvider>
  );
};

const mediaResult = {
  content: [
    { type: "text", text: "Saved to /workspace/.katcpt/collected/a.png" },
    {
      type: "image",
      image: "data:image/png;base64,iVBORw0KGgo=",
      mediaType: "image/png",
    },
  ],
  path: ".katcpt/collected/a.png",
  width: 1,
  height: 1,
  bytes: 70,
  agent: "kat",
  session: "s1",
};

const mediaModel: ChatModelAdapter = {
  async *run() {
    yield {
      content: [{ type: "reasoning", text: "Let me look at the image." }],
    };
    await new Promise((resolve) => setTimeout(resolve, 0));
    yield {
      content: [
        { type: "reasoning", text: "Let me look at the image." },
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "media",
          args: { action: "view", source: "attachment:x" },
          argsText: '{"action":"view","source":"attachment:x"}',
        },
      ],
    };
    await new Promise((resolve) => setTimeout(resolve, 0));
    yield {
      content: [
        { type: "reasoning", text: "Let me look at the image." },
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "media",
          args: { action: "view", source: "attachment:x" },
          argsText: '{"action":"view","source":"attachment:x"}',
          result: mediaResult,
        },
      ],
    };
    await new Promise((resolve) => setTimeout(resolve, 0));
    yield {
      content: [
        { type: "reasoning", text: "Let me look at the image." },
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "media",
          args: { action: "view", source: "attachment:x" },
          argsText: '{"action":"view","source":"attachment:x"}',
          result: mediaResult,
        },
        { type: "text", text: "here it is" },
      ],
    };
  },
};

const failingMediaModel: ChatModelAdapter = {
  async *run() {
    yield {
      content: [
        { type: "reasoning", text: "Let me look at the image." },
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "media",
          args: { action: "view", source: "attachment:x" },
          argsText: '{"action":"view","source":"attachment:x"}',
        },
      ],
    };
    yield {
      content: [
        { type: "reasoning", text: "Let me look at the image." },
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "media",
          args: { action: "view", source: "attachment:x" },
          argsText: '{"action":"view","source":"attachment:x"}',
          result: mediaResult,
        },
      ],
    };
    throw new Error("AI_APICallError: Bad Request");
  },
};

const FailingMediaThreadHarness = () => {
  const runtime = useLocalRuntime(failingMediaModel, {
    initialMessages: [imageOnlyTurn],
  });
  return (
    <AssistantRuntimeProvider
      runtime={runtime}
      config={AuiConfig({ tools: Tools({ toolkit: appToolkit }) })}
    >
      <RunMedia />
      <Thread />
    </AssistantRuntimeProvider>
  );
};

const RunMedia = () => {
  const aui = useAui();
  useEffect(() => {
    void aui.thread.append({
      role: "user",
      content: [{ type: "text", text: "show it" }],
    });
  }, [aui]);
  return null;
};

const imageOnlyTurn = {
  id: "u-image",
  role: "user" as const,
  content: [],
  attachments: [
    {
      id: "bKoKtYd",
      type: "image",
      name: "card12.png",
      contentType: "image/png",
      status: { type: "complete" as const },
      content: [
        {
          type: "image" as const,
          image: "data:image/png;base64,iVBORw0KGgo=",
        },
      ],
    },
  ],
};

const MediaThreadHarness = () => {
  const runtime = useLocalRuntime(mediaModel, {
    initialMessages: [imageOnlyTurn],
  });
  return (
    <AssistantRuntimeProvider
      runtime={runtime}
      config={AuiConfig({ tools: Tools({ toolkit: appToolkit }) })}
    >
      <RunMedia />
      <Thread />
    </AssistantRuntimeProvider>
  );
};

/** Queue + Run now repro: mirrors the app's run-control wiring (a run abort
 *  union registered per session). Run 1 streams one chunk and hangs until the
 *  interrupt; run 2 settles at once. A cancel → dispatch handoff that loops or
 *  crashes takes the window down, so the mount must stay error-free. */
let queueRunCount = 0;
const queueInterruptModel: ChatModelAdapter = {
  async *run(options) {
    queueRunCount += 1;
    const count = queueRunCount;
    const runAbort = new AbortController();
    const forward = () => runAbort.abort(options.abortSignal.reason);
    if (options.abortSignal.aborted) forward();
    else options.abortSignal.addEventListener("abort", forward, { once: true });
    const unregister = registerSessionRun(options.unstable_threadId, runAbort);
    try {
      yield { content: [{ type: "text", text: `run ${count}` }] };
      if (count === 1) {
        await new Promise((_resolve, reject) => {
          const rejectAborted = () => reject(runAbort.signal.reason);
          if (runAbort.signal.aborted) rejectAborted();
          else
            runAbort.signal.addEventListener("abort", rejectAborted, {
              once: true,
            });
        });
      }
    } finally {
      options.abortSignal.removeEventListener("abort", forward);
      unregister();
    }
  },
};

let capturedAui: ReturnType<typeof useAui> | undefined;
const CaptureAui = () => {
  capturedAui = useAui();
  return null;
};

const QueueThreadHarness = () => {
  const runtime = useLocalRuntime(queueInterruptModel, {
    unstable_enableMessageQueue: true,
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <CaptureAui />
      <Thread />
    </AssistantRuntimeProvider>
  );
};

describe("Thread mount", () => {
  it("survives a queued message dispatched by Run now", async () => {
    queueRunCount = 0;
    capturedAui = undefined;
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    let error: unknown;
    try {
      await act(async () => {
        root = createRoot(host, {
          onUncaughtError: (cause) => {
            error = cause;
          },
          onCaughtError: (cause) => {
            error = cause;
          },
        });
        root.render(
          <StrictMode>
            <QueueThreadHarness />
          </StrictMode>,
        );
      });
      const aui = capturedAui as ReturnType<typeof useAui> | undefined;
      if (!aui) throw new Error("aui not captured");
      const waitFor = async (check: () => boolean) => {
        for (let i = 0; i < 40 && !check(); i++) {
          await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 25));
          });
        }
        expect(check()).toBe(true);
      };
      // Start a run that streams one chunk, then hangs until interrupted.
      await act(async () => {
        void aui.thread.append({
          role: "user",
          content: [{ type: "text", text: "one" }],
        });
      });
      await waitFor(() => (host.textContent ?? "").includes("run 1"));
      // A second send mid-run waits in the native queue.
      await act(async () => {
        void aui.thread.append({
          role: "user",
          content: [{ type: "text", text: "two" }],
        });
      });
      await waitFor(
        () => host.querySelector(".aui-composer-queue-steer") !== null,
      );
      const runNow = host.querySelector<HTMLButtonElement>(
        ".aui-composer-queue-steer",
      );
      // Run now: steer the item to the head and interrupt the live run.
      await act(async () => {
        runNow?.click();
      });
      await waitFor(() => (host.textContent ?? "").includes("run 2"));
      expect(error).toBeUndefined();
      expect(host.querySelector("[data-slot='aui_composer-queue']")).toBeNull();
    } catch (cause) {
      if (!error) error = cause;
    }
    expect(error).toBeUndefined();
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });

  it("renders a media tool call result without a crash", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    let error: unknown;
    try {
      await act(async () => {
        root = createRoot(host, {
          onUncaughtError: (cause) => {
            error = cause;
          },
          onCaughtError: (cause) => {
            error = cause;
          },
        });
        root.render(
          <StrictMode>
            <MediaThreadHarness />
          </StrictMode>,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeUndefined();
    expect(host.querySelector("[data-slot='media-tool']")).not.toBeNull();
    expect(host.textContent).toContain("here it is");
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });

  it("renders an error after a media tool result without a crash", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    let error: unknown;
    try {
      await act(async () => {
        root = createRoot(host, {
          onUncaughtError: (cause) => {
            error = cause;
          },
          onCaughtError: (cause) => {
            error = cause;
          },
        });
        root.render(
          <StrictMode>
            <FailingMediaThreadHarness />
          </StrictMode>,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeUndefined();
    expect(host.textContent).toContain("AI_APICallError: Bad Request");
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });

  it("renders the thread tree without a crash", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    let error: unknown;
    try {
      await act(async () => {
        root = createRoot(host, {
          onUncaughtError: (cause) => {
            error = cause;
          },
          onCaughtError: (cause) => {
            error = cause;
          },
        });
        root.render(<ThreadHarness />);
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeUndefined();
    expect(host.querySelector(".aui-thread-root")).not.toBeNull();
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });
});
