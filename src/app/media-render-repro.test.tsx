// @vitest-environment happy-dom

/** Repro loop for the media white-screen: render the media tool card through
 *  its real states (running, image result, error result) and the thread tree
 *  with a media tool-call part. A throw here is the user's crash. */

import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  AuiConfig,
  Tools,
  useLocalRuntime,
  type ChatModelAdapter,
} from "@assistant-ui/react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { appToolkit } from "./toolkit";
import { mediaToolkit } from "./media-tool";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const IMAGE =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const mediaResult = {
  content: [
    { type: "text", text: "Saved to /workspace/.katcpt/collected/a.png" },
    { type: "image", image: IMAGE, mediaType: "image/png" },
  ],
  path: ".katcpt/collected/a.png",
  width: 1,
  height: 1,
  bytes: 70,
  agent: "kat",
  session: "s1",
};

const mount = async (element: React.ReactElement) => {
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
      root.render(element);
    });
  } catch (cause) {
    error = cause;
  }
  return { host, root, error };
};

const MediaCard = (props: Record<string, unknown>) => {
  const Render = mediaToolkit.media!.render as React.ComponentType<
    Record<string, unknown>
  >;
  return <Render {...props} />;
};

describe("media card render", () => {
  it("renders the running state", async () => {
    const { host, root, error } = await mount(
      <MediaCard
        args={{ action: "view", source: "attachment:x" }}
        argsText='{"action":"view"}'
        status={{ type: "running" }}
        toolCallId="t1"
        toolName="media"
      />,
    );
    expect(error).toBeUndefined();
    await act(async () => root?.unmount());
    host.remove();
  });

  it("renders a complete image result", async () => {
    const { host, root, error } = await mount(
      <MediaCard
        args={{ action: "fetch", url: "https://x/a.png" }}
        argsText="{}"
        result={mediaResult}
        status={{ type: "complete" }}
        toolCallId="t1"
        toolName="media"
      />,
    );
    expect(error).toBeUndefined();
    await act(async () => root?.unmount());
    host.remove();
  });

  it("renders an error result", async () => {
    const { host, root, error } = await mount(
      <MediaCard
        args={{ action: "view" }}
        argsText="{}"
        result={{
          error: "The source is not an image.",
          agent: "kat",
          session: "s1",
        }}
        status={{ type: "complete" }}
        toolCallId="t1"
        toolName="media"
      />,
    );
    expect(error).toBeUndefined();
    await act(async () => root?.unmount());
    host.remove();
  });
});

const stubWithMedia: ChatModelAdapter = {
  async *run() {
    yield {
      content: [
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

let driveSend: (() => void) | undefined;

const ThreadWithMedia = () => {
  const runtime = useLocalRuntime(stubWithMedia);
  driveSend = () =>
    runtime.thread.append({
      role: "user",
      content: [{ type: "text", text: "go" }],
    });
  return (
    <AssistantRuntimeProvider
      runtime={runtime}
      config={AuiConfig({ tools: Tools({ toolkit: appToolkit }) })}
    >
      <Thread />
    </AssistantRuntimeProvider>
  );
};

describe("thread with a media tool call", () => {
  it("streams a media tool call and result without a crash", async () => {
    const { host, root, error } = await mount(<ThreadWithMedia />);
    expect(error).toBeUndefined();
    await act(async () => {
      driveSend?.();
    });
    expect(error).toBeUndefined();
    expect(host.querySelector("[data-slot='media-tool']")).not.toBeNull();
    await act(async () => root?.unmount());
    host.remove();
  });
});

let driveAppends: (() => void) | undefined;

const TwoUserMessages = () => {
  const runtime = useLocalRuntime(stubWithMedia);
  driveAppends = () => {
    runtime.thread.append({
      role: "user",
      content: [{ type: "text", text: "a text turn" }],
      startRun: false,
    });
    runtime.thread.append({
      role: "user",
      content: [],
      attachments: [
        {
          id: "a1",
          type: "image",
          name: "x.png",
          contentType: "image/png",
          status: { type: "complete" },
          content: [{ type: "image", image: IMAGE }],
        },
      ],
      startRun: false,
    });
  };
  return (
    <AssistantRuntimeProvider
      runtime={runtime}
      config={AuiConfig({ tools: Tools({ toolkit: appToolkit }) })}
    >
      <Thread />
    </AssistantRuntimeProvider>
  );
};

describe("user action bar consistency", () => {
  it("attachment-only turns hide/show exactly like text turns", async () => {
    const { host, root, error } = await mount(<TwoUserMessages />);
    expect(error).toBeUndefined();
    await act(async () => {
      driveAppends?.();
    });
    expect(error).toBeUndefined();

    const roots = host.querySelectorAll("[data-slot='aui_user-message-root']");
    expect(roots.length).toBe(2);
    const bars = () =>
      host.querySelectorAll(".aui-user-action-bar-root").length;

    // The last message (attachment-only) shows its bar; the earlier text
    // message hides it until hovered — the same rule for both kinds.
    expect(bars()).toBe(1);
    expect(roots[1]!.querySelector(".aui-user-action-bar-root")).not.toBeNull();
    expect(roots[0]!.querySelector(".aui-user-action-bar-root")).toBeNull();

    // Hovering the text turn reveals its bar, same as hovering the tiles.
    await act(async () => {
      roots[0]!.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    });
    expect(roots[0]!.querySelector(".aui-user-action-bar-root")).not.toBeNull();
    await act(async () => {
      roots[0]!.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
    });
    expect(roots[0]!.querySelector(".aui-user-action-bar-root")).toBeNull();

    await act(async () => root?.unmount());
    host.remove();
  });
});

let driveMixed: (() => void) | undefined;

const tileAttachment = (id: string) => ({
  id,
  type: "image" as const,
  name: "x.png",
  contentType: "image/png",
  status: { type: "complete" as const },
  content: [{ type: "image" as const, image: IMAGE }],
});

const MixedUserMessages = () => {
  const runtime = useLocalRuntime(stubWithMedia);
  driveMixed = () => {
    runtime.thread.append({
      role: "user",
      content: [{ type: "text", text: "text only" }],
      startRun: false,
    });
    runtime.thread.append({
      role: "user",
      content: [{ type: "text", text: "tiles and text" }],
      attachments: [tileAttachment("a1")],
      startRun: false,
    });
    runtime.thread.append({
      role: "user",
      content: [],
      attachments: [tileAttachment("a2")],
      startRun: false,
    });
  };
  return (
    <AssistantRuntimeProvider
      runtime={runtime}
      config={AuiConfig({ tools: Tools({ toolkit: appToolkit }) })}
    >
      <Thread />
    </AssistantRuntimeProvider>
  );
};

describe("user action bar row placement", () => {
  it("rides the text bubble's row when tiles share the turn", async () => {
    const { host, root, error } = await mount(<MixedUserMessages />);
    expect(error).toBeUndefined();
    await act(async () => {
      driveMixed?.();
    });
    expect(error).toBeUndefined();

    const roots = host.querySelectorAll("[data-slot='aui_user-message-root']");
    expect(roots.length).toBe(3);
    const rowOf = (message: Element) =>
      (message.querySelector(".aui-user-action-bar-wrapper") as HTMLElement)
        ?.style.gridRow;

    // The tiles render first (row 1); the bar must sit on the bubble's row,
    // not collapse onto the tiles. Attachment-only turns keep the tiles' row.
    expect(rowOf(roots[0]!)).toBe("1");
    expect(rowOf(roots[1]!)).toBe("2");
    expect(rowOf(roots[2]!)).toBe("1");

    await act(async () => root?.unmount());
    host.remove();
  });
});
