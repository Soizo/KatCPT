// @vitest-environment happy-dom

/** Mirror repository roundtrip and streaming-delta merge regressions. */

import { describe, expect, it } from "vitest";
import { act, StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  useAui,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react";
import { mergeMirrorDelta } from "./mirror-repository";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const stubModel: ChatModelAdapter = {
  async *run() {
    yield { content: [{ type: "text", text: "ok" }] };
  },
};

let captured: ReturnType<typeof useAui> | undefined;
const Capture = () => {
  const aui = useAui();
  useEffect(() => {
    captured = aui;
  }, [aui]);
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
