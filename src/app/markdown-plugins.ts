/** The markdown pipeline's plugin lists, owned here so the maintained
 *  markdown-text copy stays thin and tests can run the exact same pipeline.
 *
 *  CJK emphasis: CommonMark's flanking rules treat CJK punctuation as
 *  punctuation, so `。**加粗**：` never parses as bold. remark-cjk-friendly
 *  relaxes the rules for CJK punctuation only (underscore intraword emphasis
 *  stays strict); the companion package does the same for GFM strikethrough. Both
 *  ride parse-only — this app renders markdown, it never stringifies it. */

import rehypeKatex from "rehype-katex";
import remarkBreaks from "remark-breaks";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkCjkFriendlyGfmStrikethrough from "remark-cjk-friendly-gfm-strikethrough/parseOnly";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { PluggableList } from "unified";
import { rehypeCopySource } from "./rehype-copy-source";
import { rehypeImageParagraphs } from "./rehype-image-paragraphs";
import { remarkDisplayMath } from "./remark-display-math";
import { remarkInlineMath } from "./remark-inline-math";

export const markdownRemarkPlugins: PluggableList = [
  remarkGfm,
  remarkCjkFriendly,
  remarkCjkFriendlyGfmStrikethrough,
  remarkMath,
  remarkInlineMath,
  remarkBreaks,
  remarkDisplayMath,
];

export const markdownRehypePlugins: PluggableList = [
  rehypeImageParagraphs,
  rehypeCopySource,
  rehypeKatex,
];
