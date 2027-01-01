/** The markdown pipeline's plugin lists and URL transform, owned here so the
 *  maintained markdown-text copy stays thin and tests run the exact pipeline.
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
import { defaultUrlTransform, type UrlTransform } from "react-markdown";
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

const DATA_IMAGE_MIMES = new Set([
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/svg+xml",
  "image/webp",
  "image/x-icon",
]);

/** `defaultUrlTransform` allows only http(s)/mailto/etc., so `data:image/...`
 *  images reach the image renderer with `src=""` and render nothing. Allow safe
 *  `data:image/...` payloads on `<img src>` only (CSP `img-src` already permits
 *  `data:`); links and non-image data URIs stay stripped. */
export const markdownUrlTransform: UrlTransform = (url, key, node) => {
  const safe = defaultUrlTransform(url);
  if (safe) return safe;
  if (key !== "src" || node.tagName !== "img") return "";
  const mime = /^data:([^;,\s]+)(?:;[^,]*)?,/i.exec(url)?.[1]?.toLowerCase();
  return mime && DATA_IMAGE_MIMES.has(mime) ? url : "";
};
