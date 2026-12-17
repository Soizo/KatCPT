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

describe("Thread mount", () => {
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
