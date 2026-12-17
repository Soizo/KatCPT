// @vitest-environment happy-dom

/** Smoke: the thread tree mounts in a bare runtime without a context crash.
 *  Wiring-level regressions (a hook used outside its provider, a missing
 *  scope) take the whole window down, and pure-logic tests never see them. */

import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";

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

describe("Thread mount", () => {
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
