// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ToolCallMessagePartProps } from "@assistant-ui/react";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./model-fetch", () => ({ fetchModelResource: vi.fn() }));

import {
  MediaToolUI,
  createMediaTool,
  type MediaArgs,
  type MediaToolResult,
} from "./media-tool";
import { fetchModelResource } from "./model-fetch";
import { Image as PreviewImage } from "@/components/assistant-ui/elements/image";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const mockInvoke = vi.mocked(invoke);
const mockFetchModelResource = vi.mocked(fetchModelResource);

beforeEach(() => {
  mockInvoke.mockReset();
  mockFetchModelResource.mockReset();
  mockInvoke.mockImplementation(async (cmd: string) => {
    if (cmd === "workspace_read") return "iVBORw0KGgo=";
    return null;
  });
});

const baseProps = {
  toolName: "media",
  toolCallId: "t1",
  argsText: '{"action":"view","source":"attachment:x"}',
  addResult: () => {},
  resume: () => {},
  interrupt: () => {},
  remove: () => {},
} as unknown as Omit<
  ToolCallMessagePartProps<MediaArgs, MediaToolResult>,
  "args" | "result" | "status"
>;

const completeResult: MediaToolResult = {
  content: [
    { type: "text", text: "attachment:x — 10x10, image/png, 68 bytes." },
    {
      type: "image",
      image: "data:image/png;base64,iVBORw0KGgo=",
      mediaType: "image/png",
    },
  ],
  path: ".katcpt/collected/abc.png",
  width: 10,
  height: 10,
  bytes: 68,
  agent: "kat",
  session: "s",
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

describe("media tool model output", () => {
  it("maps an image result to content parts instead of JSON-stringifying base64", () => {
    const mediaTool = createMediaTool({
      agent: "kat",
      session: "s",
      vision: true,
    }) as unknown as {
      toModelOutput: (args: { output: MediaToolResult }) => unknown;
    };
    const output = mediaTool.toModelOutput({ output: completeResult });
    expect(output).toEqual({
      type: "content",
      value: [
        {
          type: "text",
          text: "attachment:x — 10x10, image/png, 68 bytes.",
        },
        {
          type: "file",
          mediaType: "image/png",
          data: { type: "data", data: "iVBORw0KGgo=" },
        },
      ],
    });
    expect(JSON.stringify(output)).not.toContain("data:image/png;base64");
  });
});

describe("media fetch action", () => {
  const runFetch = async (url: string): Promise<MediaToolResult> => {
    const mediaTool = createMediaTool({
      agent: "kat",
      session: "s",
      vision: false,
    }) as unknown as {
      execute: (args: MediaArgs, options: never) => Promise<MediaToolResult>;
    };
    return mediaTool.execute({ action: "fetch", url }, {} as never);
  };

  it("passes MAX_FETCH_BYTES and the URL to model fetch and saves the bytes", async () => {
    mockFetchModelResource.mockResolvedValueOnce({
      status: 200,
      url: "https://example.com/a.png",
      contentType: "image/png; charset=binary",
      cfMitigated: null,
      data: Uint8Array.from([137, 80, 78, 71]),
    });

    const result = await runFetch("https://example.com/a.png");

    expect(mockFetchModelResource).toHaveBeenCalledTimes(1);
    expect(mockFetchModelResource).toHaveBeenCalledWith({
      url: "https://example.com/a.png",
      maxBytes: 10 * 1024 * 1024,
    });
    expect(result.error).toBeUndefined();
    expect(result.path).toMatch(/^\.katcpt\/collected\/[0-9a-f]{8}\.png$/);
    expect(mockInvoke).toHaveBeenCalledWith(
      "workspace_write",
      expect.objectContaining({
        agent: "kat",
        session: "s",
        path: result.path,
        data: "iVBORw==",
      }),
    );
  });

  it("reports non-2xx HTTP status and never writes the workspace", async () => {
    mockFetchModelResource.mockResolvedValueOnce({
      status: 403,
      url: "https://example.com/a.png",
      contentType: "text/html",
      cfMitigated: null,
      data: new Uint8Array(0),
    });

    const result = await runFetch("https://example.com/a.png");

    expect(result.error).toContain("HTTP 403");
    expect(result.path).toBeUndefined();
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "workspace_write",
      expect.anything(),
    );
  });

  it("never writes the workspace when native fetch rejects an oversized body", async () => {
    mockFetchModelResource.mockRejectedValueOnce(
      new Error("response exceeds the 10485760 byte limit"),
    );

    const result = await runFetch("https://example.com/huge.png");

    expect(result.error).toContain("byte limit");
    expect(result.path).toBeUndefined();
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "workspace_write",
      expect.anything(),
    );
  });

  it("refuses non-http URLs before calling model fetch", async () => {
    const result = await runFetch("file:///etc/passwd");

    expect(result.error).toBeTruthy();
    expect(mockFetchModelResource).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalledWith(
      "workspace_write",
      expect.anything(),
    );
  });
});

describe("MediaToolUI", () => {
  it("renders running then complete states without crashing", async () => {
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
            <MediaToolUI
              {...baseProps}
              args={{ action: "view" }}
              status={{ type: "running" }}
            />
          </StrictMode>,
        );
      });
      await act(async () => {
        root?.render(
          <StrictMode>
            <MediaToolUI
              {...baseProps}
              args={{ action: "view", source: "attachment:x" }}
              result={completeResult}
              status={{ type: "complete", reason: "stop" }}
            />
          </StrictMode>,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeUndefined();
    expect(host.querySelector("[data-slot='media-tool']")).not.toBeNull();
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });

  it("renders the image preview path with a blob URL", async () => {
    const blob = URL.createObjectURL(new Blob([Uint8Array.from([1, 2, 3])]));
    const { root, error } = await mount(
      <PreviewImage.Root size="full" className="w-fit max-w-full">
        <PreviewImage.Zoom src={blob} alt="x">
          <PreviewImage.Preview
            src={blob}
            alt="x"
            className="max-h-96 w-auto max-w-full"
          />
        </PreviewImage.Zoom>
      </PreviewImage.Root>,
    );
    expect(error).toBeUndefined();
    await act(async () => {
      root?.unmount();
    });
    URL.revokeObjectURL(blob);
  });

  it("opens the card when a fetch result arrives with a path", async () => {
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
          <MediaToolUI
            {...baseProps}
            args={{ action: "fetch", url: "https://x/a.png" }}
            status={{ type: "running" }}
          />,
        );
      });
      await act(async () => {
        root?.render(
          <MediaToolUI
            {...baseProps}
            args={{ action: "fetch", url: "https://x/a.png" }}
            result={completeResult}
            status={{ type: "complete" }}
          />,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeUndefined();
    expect(host.querySelector("[data-slot='image-root']")).not.toBeNull();
    expect(host.querySelector("[data-slot='file-root']")).not.toBeNull();
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });

  it("renders a completed fetch result with its workspace blob", async () => {
    const { host, root, error } = await mount(
      <MediaToolUI
        {...baseProps}
        args={{ action: "fetch", url: "https://x/a.png" }}
        result={completeResult}
        status={{ type: "complete" }}
      />,
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(error).toBeUndefined();
    // The blob resolved and the preview path rendered. happy-dom cannot decode
    // the image, so it lands in the error state rather than a loaded <img>.
    expect(host.querySelector("[data-slot='image-root']")).not.toBeNull();
    expect(host.querySelector("[data-slot='image-preview']")).not.toBeNull();
    await act(async () => {
      root?.unmount();
    });
  });

  it("opens the card after an error result transition", async () => {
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
          <MediaToolUI
            {...baseProps}
            args={{ action: "view", source: "attachment:x" }}
            status={{ type: "running" }}
          />,
        );
      });
      await act(async () => {
        root?.render(
          <MediaToolUI
            {...baseProps}
            args={{ action: "view", source: "attachment:x" }}
            result={{
              error: "The attachment was not found.",
              agent: "kat",
              session: "s",
            }}
            status={{ type: "complete" }}
          />,
        );
      });
      await act(async () => {
        host
          .querySelector<HTMLButtonElement>("[data-slot='collapsible-trigger']")
          ?.click();
      });
      await act(async () => {
        root?.render(
          <MediaToolUI
            {...baseProps}
            args={{ action: "fetch", url: "https://x/a.png" }}
            result={completeResult}
            status={{ type: "complete" }}
          />,
        );
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    } catch (cause) {
      error = cause;
    }
    expect(error).toBeUndefined();
    await act(async () => {
      root?.unmount();
    });
    host.remove();
  });

  it("renders a completed view result without a path", async () => {
    const { host, root, error } = await mount(
      <MediaToolUI
        {...baseProps}
        args={{ action: "view", source: "attachment:x" }}
        result={{
          content: completeResult.content,
          width: 10,
          height: 10,
          bytes: 68,
          agent: "kat",
          session: "s",
        }}
        status={{ type: "complete" }}
      />,
    );
    expect(error).toBeUndefined();
    expect(host.querySelector("[data-slot='media-tool']")).not.toBeNull();
    await act(async () => {
      root?.unmount();
    });
  });
});
