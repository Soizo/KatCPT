/** Emoji inside the Lexical composer. The editor engine owns selection, IME
 *  and undo; a TextNode transform splits emoji clusters (the shared
 *  `splitEmoji` segmentation) into token-mode TextNodes whose inline style
 *  paints the bundled Twemoji SVG over a transparent glyph — the playground
 *  EmojiNode rendering, on public API only: LexicalComposerInput builds its
 *  own editor and Lexical has no public hook to register a node class from a
 *  child plugin, so the emoji stays a TextNode. The model keeps the real
 *  character, so composer text, copy and the send path are unchanged.
 *
 *  A missing asset (a newer Unicode than the pinned Twemoji set) must never
 *  hide the character: the glyph stays visible until an Image probe confirms
 *  the SVG, and a failed probe keeps the native glyph for good. */
/* oxlint-disable react/only-export-components -- the style helper ships beside its plugin for tests. */

import { useEffect, useSyncExternalStore, type FC } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $nodesOfType, TextNode, type LexicalEditor } from "lexical";
import { splitEmoji } from "./emoji";
import { getEmojiMode, subscribeEmojiMode } from "./emoji-mode";
import { twemojiSrc } from "./twemoji";

export type EmojiAssetState = "pending" | "ok" | "missing";

/** The style marker that identifies an emoji TextNode (token mode alone is
 *  not enough: other plugins may own token nodes too). */
export const EMOJI_STYLE_MARKER = "--aui-emoji";

/** The inline style for one emoji cluster. Only a confirmed asset paints the
 *  image and hides the glyph; pending and missing keep the platform glyph. */
export const emojiStyle = (char: string, state: EmojiAssetState): string => {
  const marker = `${EMOJI_STYLE_MARKER}: 1`;
  if (state !== "ok") return marker;
  return (
    `${marker}; color: transparent;` +
    ` background-image: url("${twemojiSrc(char)}");` +
    " background-size: 1em 1em;" +
    " background-position: center;" +
    " background-repeat: no-repeat"
  );
};

const assets = new Map<string, EmojiAssetState>();
const editors = new Set<LexicalEditor>();

/** Re-apply the resolved asset state to every mounted editor's emoji nodes. */
const refreshEditors = () => {
  for (const editor of editors) {
    editor.update(() => {
      for (const node of $nodesOfType(TextNode)) {
        if (node.getMode() !== "token") continue;
        if (!node.getStyle().includes(EMOJI_STYLE_MARKER)) continue;
        const text = node.getTextContent();
        const state = assets.get(text);
        if (state === "ok" || state === "missing")
          node.setStyle(emojiStyle(text, state));
      }
    });
  }
};

const probeAsset = (char: string) => {
  if (assets.has(char)) return;
  assets.set(char, "pending");
  const image = new Image();
  image.onload = () => {
    assets.set(char, "ok");
    refreshEditors();
  };
  image.onerror = () => {
    assets.set(char, "missing");
    refreshEditors();
  };
  image.src = twemojiSrc(char);
};

const isEmojiNode = (node: TextNode): boolean =>
  node.getMode() === "token" && node.getStyle().includes(EMOJI_STYLE_MARKER);

/** Split one plain TextNode at its emoji boundaries and mark the emoji
 *  segments. Idempotent: emoji segments are token nodes and skip, text
 *  segments hold no emoji, so the re-run on the split children terminates. */
const transformTextNode = (editor: LexicalEditor) => (node: TextNode) => {
  if (node.getMode() === "token") return;
  if (editor.isComposing()) return;
  const text = node.getTextContent();
  const boundaries: number[] = [];
  let at = 0;
  for (const part of splitEmoji(text)) {
    if (part.emoji) boundaries.push(at, at + part.text.length);
    at += part.text.length;
  }
  if (boundaries.length === 0) return;
  const inner = [...new Set(boundaries)].filter(
    (offset) => offset > 0 && offset < text.length,
  );
  for (const segment of node.splitText(...inner)) {
    const value = segment.getTextContent();
    const parts = splitEmoji(value);
    if (parts.length !== 1 || !parts[0].emoji) continue;
    probeAsset(value);
    segment.setMode("token");
    segment.setStyle(emojiStyle(value, assets.get(value) ?? "pending"));
  }
};

export const EmojiPlugin: FC = () => {
  const [editor] = useLexicalComposerContext();
  const mode = useSyncExternalStore(subscribeEmojiMode, getEmojiMode);

  useEffect(() => {
    editors.add(editor);
    return () => {
      editors.delete(editor);
    };
  }, [editor]);

  useEffect(() => {
    if (mode !== "twemoji") {
      // Back to native glyphs: drop the token mode and the image style.
      editor.update(() => {
        for (const node of $nodesOfType(TextNode)) {
          if (!isEmojiNode(node)) continue;
          node.setMode("normal");
          node.setStyle("");
        }
      });
      return;
    }
    const unregister = editor.registerNodeTransform(
      TextNode,
      transformTextNode(editor),
    );
    // Existing plain text is not dirty; force one pass so mounted text
    // (an edit seed, a mode switch) picks the images up.
    editor.update(() => {
      for (const node of $nodesOfType(TextNode)) {
        if (node.getMode() !== "token") node.setStyle(node.getStyle());
      }
    });
    return unregister;
  }, [editor, mode]);

  return null;
};
