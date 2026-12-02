import { gfm } from "@joplin/turndown-plugin-gfm";
import { Readability } from "@mozilla/readability";
import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import TurndownService from "turndown";

export type FetchedPage = {
  url: string;
  title: string;
  domain: string;
  markdown: string;
};

/** Parsing a huge document blocks the UI, and the model reads no more than
 * this anyway; both caps keep one bad page from freezing the webview. */
const MAX_HTML_CHARS = 2_000_000;
const MAX_MARKDOWN_CHARS = 24_000;
const FETCH_TIMEOUT_MS = 30_000;
const TRUNCATED = "\n\n[content truncated]";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});
turndown.use(gfm);

/** Prompt-injection guard: a page the model can read must not become a way
 * to probe the user's machine or local network. */
const isLocalHost = (hostname: string): boolean => {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".local")) return true;
  if (host === "::1" || host === "0.0.0.0") return true;
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!octets) return false;
  const [a, b] = [Number(octets[1]), Number(octets[2])];
  return (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254)
  );
};

/** Markdown links keep working only if every href is absolute before the
 * page HTML leaves the browser's own parser. */
const absolutizeUrls = (doc: Document, pageUrl: string) => {
  for (const node of doc.querySelectorAll("a[href]")) {
    const href = node.getAttribute("href");
    if (!href) continue;
    try {
      node.setAttribute("href", new URL(href, pageUrl).href);
    } catch {
      // A malformed link stays as written.
    }
  }
  for (const node of doc.querySelectorAll("img[src]")) {
    const src = node.getAttribute("src");
    if (!src) continue;
    try {
      node.setAttribute("src", new URL(src, pageUrl).href);
    } catch {
      // A malformed source stays as written.
    }
  }
};

/** Read one page as the model sees it: Tauri's HTTP plugin avoids CORS, and
 * Readability plus Turndown turn the article into stable markdown. */
export const fetchPage = async (url: string): Promise<FetchedPage> => {
  const parsed = new URL(url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:")
    throw new Error("Only http(s) URLs can be fetched.");
  if (isLocalHost(parsed.hostname))
    throw new Error("Refusing to fetch a local address.");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await tauriFetch(url, {
      redirect: "follow",
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    if (
      !contentType.startsWith("text/") &&
      !contentType.startsWith("application/xhtml+xml") &&
      !contentType.startsWith("application/json")
    )
      throw new Error(`Unsupported content type: ${contentType || "unknown"}`);

    const html = (await res.text()).slice(0, MAX_HTML_CHARS);
    const doc = new DOMParser().parseFromString(html, "text/html");
    absolutizeUrls(doc, url);

    // Readability may strip the document while parsing, so keep the body for
    // the non-article fallback before it runs.
    const body = doc.body.innerHTML;
    const article = new Readability(doc, { charThreshold: 250 }).parse();
    const content = article?.content ?? body;
    const title = article?.title?.trim() || doc.title.trim() || parsed.hostname;

    let markdown = turndown
      .turndown(content)
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    if (markdown.length > MAX_MARKDOWN_CHARS)
      markdown = markdown.slice(0, MAX_MARKDOWN_CHARS) + TRUNCATED;

    return {
      url: parsed.href,
      title,
      domain: parsed.hostname,
      markdown,
    };
  } finally {
    clearTimeout(timer);
  }
};
