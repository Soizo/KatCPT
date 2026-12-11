// @vitest-environment jsdom

/** The emoji transform on a real Lexical editor: clusters become token-mode
 *  TextNodes carrying the Twemoji style marker, the model keeps the real
 *  characters, text-presentation symbols stay plain, and a mode switch
 *  restores native glyphs. jsdom never loads the probed images, so assets
 *  stay pending — the glyph must remain visible until one confirms. */

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, type FC } from "react";
import { createRoot, type Root } from "react-dom/client";
import { LexicalExtensionComposer } from "@lexical/react/LexicalExtensionComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { PlainTextExtension } from "@lexical/plain-text";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  defineExtension,
  type LexicalEditor,
} from "lexical";
import { EMOJI_STYLE_MARKER, EmojiPlugin, emojiStyle } from "./lexical-emoji";
import { setEmojiMode } from "./emoji-mode";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

const testExtension = defineExtension({
  name: "test-emoji",
  dependencies: [PlainTextExtension],
});

let editor: LexicalEditor;
const CaptureEditor: FC = () => {
  [editor] = useLexicalComposerContext();
  return null;
};

const typeText = async (text: string) =>
  await act(async () => {
    editor.update(() => {
      const root = $getRoot();
      root.clear();
      const paragraph = $createParagraphNode();
      paragraph.append($createTextNode(text));
      root.append(paragraph);
    });
  });

const textNodes = () =>
  editor.getEditorState().read(() =>
    $getRoot()
      .getAllTextNodes()
      .map((node) => ({
        text: node.getTextContent(),
        mode: node.getMode(),
        style: node.getStyle(),
      })),
  );

const rootText = () =>
  editor.getEditorState().read(() => $getRoot().getTextContent());

describe("emoji style", () => {
  it("paints the image only for a confirmed asset", () => {
    const ok = emojiStyle("😂", "ok");
    expect(ok).toContain(EMOJI_STYLE_MARKER);
    expect(ok).toContain("color: transparent");
    expect(ok).toContain("/twemoji/svg/1f602.svg");
    for (const state of ["pending", "missing"] as const) {
      const style = emojiStyle("😂", state);
      expect(style).toContain(EMOJI_STYLE_MARKER);
      expect(style).not.toContain("transparent");
      expect(style).not.toContain("background-image");
    }
  });
});

describe("EmojiPlugin", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root.render(
        <LexicalExtensionComposer extension={testExtension}>
          <CaptureEditor />
          <EmojiPlugin />
        </LexicalExtensionComposer>,
      );
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    setEmojiMode("twemoji");
  });

  it("splits emoji clusters into token nodes and keeps the characters", async () => {
    await typeText("123😂456");
    const nodes = textNodes();
    expect(nodes.map((node) => node.text)).toEqual(["123", "😂", "456"]);
    expect(nodes[0].mode).toBe("normal");
    expect(nodes[1].mode).toBe("token");
    expect(nodes[1].style).toContain(EMOJI_STYLE_MARKER);
    // The probe cannot confirm in jsdom: the glyph stays visible.
    expect(nodes[1].style).not.toContain("transparent");
    expect(rootText()).toBe("123😂456");
  });

  it("keeps ZWJ sequences whole and text symbols plain", async () => {
    await typeText("👨‍👩‍👧©™❤");
    const nodes = textNodes();
    expect(nodes.map((node) => node.text)).toEqual(["👨‍👩‍👧", "©™❤"]);
    expect(nodes[0].mode).toBe("token");
    expect(nodes[1].mode).toBe("normal");
  });

  it("restores native glyphs when the mode leaves twemoji", async () => {
    await typeText("a😂b");
    await act(async () => setEmojiMode("system"));
    for (const node of textNodes()) {
      expect(node.mode).toBe("normal");
      expect(node.style).toBe("");
    }
    expect(rootText()).toBe("a😂b");
    await act(async () => setEmojiMode("twemoji"));
    const nodes = textNodes();
    expect(nodes.map((node) => node.text)).toEqual(["a", "😂", "b"]);
    expect(nodes[1].mode).toBe("token");
  });
});
