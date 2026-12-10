import { invoke } from "@tauri-apps/api/core";

/** Open an external http(s) URL in the system browser via the opener plugin. */
export const openExternal = (url: string): void => {
  void invoke("open_url", { url }).catch((error) => {
    console.error("open_url failed", error);
  });
};

const HTTP = /^https?:$/;

/**
 * The URL `href` reaches when it is `http:` or `https:`, resolved against
 * `base` the way the webview resolves it. A fragment, the app's own page or
 * any other scheme is `undefined`.
 */
export const externalHref = (
  href: string | null,
  base: string,
): string | undefined => {
  if (href === null || href === "" || href.startsWith("#")) return undefined;
  try {
    const url = new URL(href, base);
    if (!HTTP.test(url.protocol)) return undefined;
    // A relative href resolves to the app itself; it is not a web link.
    if (url.origin === new URL(base).origin) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
};

/** Layered documents (SVG in a mermaid diagram) may still use `xlink:href`. */
const ANCHOR = "a[href], a[xlink\\:href]";

/**
 * One rule for every link activation in both windows. The webview can reach
 * the user's files over IPC, so no link may load a page in it: `http(s)` goes
 * to the system browser, any other non-fragment target is dropped, and the
 * webview stays on the app. Primary clicks and keyboard activation arrive as
 * `click`; the middle button arrives as `auxclick`.
 */
export const handleLinkActivation = (
  event: MouseEvent,
  base: string = document.baseURI,
): void => {
  const activated =
    (event.type === "click" && event.button === 0) ||
    (event.type === "auxclick" && event.button === 1);
  if (!activated) return;

  const target = event.target;
  const anchor = target instanceof Element ? target.closest(ANCHOR) : null;
  if (!anchor) return;
  const href = anchor.getAttribute("href") ?? anchor.getAttribute("xlink:href");
  if (href === null || href.startsWith("#")) return;

  const url = externalHref(href, base);
  // A local download (`blob:` or `data:`) runs through the anchor itself.
  if (!url && anchor.hasAttribute("download")) return;

  event.preventDefault();
  if (url) openExternal(url);
};
