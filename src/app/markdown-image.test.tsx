// @vitest-environment happy-dom

/** Regression: inline `data:image/...` markdown images vanished entirely because
 *  react-markdown's defaultUrlTransform blanks `data:` URLs before the custom
 *  image renderer sees them. Message images also render at natural pixel size
 *  (`w-auto` inside a `w-fit` frame), never stretched to the column width. */

import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  AssistantRuntimeProvider,
  useExternalStoreRuntime,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { Thread } from "@/components/assistant-ui/elements/thread.aui";
import { markdownUrlTransform } from "./markdown-plugins";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const PNG_A =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAKAAAABgCAIAAAAVRe7OAAAArElEQVR42u3RAQ0AAAjDsLtDCP41gAMEkCZTsGa69LhYAFiABViABViABRiwAAuwAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACDFiABViABViABRiwAAuwAAuwAAuwAAMWYAEWYAEWYAEGLMACLMACLMACDNgFwAIswAIswAIswIAFWIAFWIAFWIABC7AAC7AAC7AACzBgARZgARZgARZgwAIswAIswAKsqwWWkaHOkiO3fQAAAABJRU5ErkJggg==";
const PNG_B =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const HTML_DATA = "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==";

const REPLY = [
  `![Coral swatch](${PNG_A})`,
  "",
  `![Blue swatch](${PNG_B})`,
  "",
  `![Html payload](${HTML_DATA})`,
  "",
  `[Js link](javascript:alert(1))`,
  "",
  `[Data link](${HTML_DATA})`,
  "",
  `[Safe link](https://example.com/docs)`,
].join("\n");

const Harness = () => {
  const runtime = useExternalStoreRuntime<ThreadMessageLike>({
    messages: [
      {
        id: "a1",
        role: "assistant",
        content: [
          { type: "text", text: REPLY },
          { type: "image", image: PNG_A },
          { type: "file", data: PNG_B, mimeType: "image/png" },
        ],
        status: { type: "complete", reason: "stop" },
      },
    ],
    convertMessage: (message) => message,
    isRunning: false,
    onNew: async () => {},
  });
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread />
    </AssistantRuntimeProvider>
  );
};

describe("markdown image URLs", () => {
  it("renders inline data:image markdown images and keeps unsafe URLs stripped", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    await act(async () => {
      root = createRoot(host);
      root.render(<Harness />);
      // Let happy-dom decode the data URIs so Image.Preview settles to loaded.
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    try {
      for (const [alt, src] of [
        ["Coral swatch", PNG_A],
        ["Blue swatch", PNG_B],
      ] as const) {
        const img = host.querySelector<HTMLImageElement>(`img[alt="${alt}"]`);
        expect(img?.getAttribute("src")).toBe(src);
        expect(img?.classList.contains("invisible")).toBe(false);
      }

      expect(host.querySelector('img[alt="Html payload"]')).toBeNull();

      const links = [...host.querySelectorAll<HTMLAnchorElement>(".aui-md a")];
      const hrefs = Object.fromEntries(
        links.map((a) => [a.textContent, a.getAttribute("href")]),
      );
      expect(hrefs["Js link"] || null).toBeNull();
      expect(hrefs["Data link"] || null).toBeNull();
      expect(hrefs["Safe link"]).toBe("https://example.com/docs");
    } finally {
      await act(async () => root?.unmount());
      host.remove();
    }
  });

  it("renders markdown, native image and image file parts at natural pixel size", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let root: Root | undefined;
    await act(async () => {
      root = createRoot(host);
      root.render(<Harness />);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    try {
      const targets: (HTMLImageElement | null)[] = [
        host.querySelector('img[alt="Coral swatch"]'),
        host.querySelector("[data-slot='aui_assistant-message-image'] img"),
        host.querySelector("[data-slot='aui_assistant-message-file'] img"),
      ];
      expect(targets.every((img) => img !== null)).toBe(true);

      for (const img of targets) {
        expect(img?.classList.contains("w-auto")).toBe(true);
        expect(img?.classList.contains("w-full")).toBe(false);
        const frame = img?.closest("[data-slot='image-root']");
        expect(frame?.classList.contains("w-fit")).toBe(true);
        expect(frame?.classList.contains("w-full")).toBe(false);
        const preview = img?.closest("[data-slot='image-preview']");
        expect(preview?.classList.contains("min-h-0")).toBe(true);
        expect(preview?.classList.contains("min-h-32")).toBe(false);
      }
    } finally {
      await act(async () => root?.unmount());
      host.remove();
    }
  });

  it("allows data:image only on img src", () => {
    const imgNode = {
      type: "element",
      tagName: "img",
      properties: {},
    } as never;
    const aNode = { type: "element", tagName: "a", properties: {} } as never;

    expect(markdownUrlTransform(PNG_A, "src", imgNode)).toBe(PNG_A);
    expect(markdownUrlTransform(PNG_A, "href", aNode)).toBe("");
    expect(markdownUrlTransform(HTML_DATA, "src", imgNode)).toBe("");
    expect(
      markdownUrlTransform("https://example.com/a.png", "src", imgNode),
    ).toBe("https://example.com/a.png");
    expect(markdownUrlTransform("/workspace/plots/a.png", "src", imgNode)).toBe(
      "/workspace/plots/a.png",
    );
  });
});
