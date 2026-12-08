// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(() => Promise.resolve()),
}));

import { invoke } from "@tauri-apps/api/core";
import { handleLinkActivation } from "./external-link";

const open = vi.mocked(invoke);
const BASE = "tauri://localhost/";

const onActivate = (event: MouseEvent) => handleLinkActivation(event, BASE);

const mount = (html: string): Element => {
  document.body.innerHTML = html;
  const anchor = document.body.firstElementChild;
  if (!anchor) throw new Error("markup missing");
  return anchor;
};

const activate = (element: Element, type: string, button: number) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
  });
  element.dispatchEvent(event);
  return event;
};

beforeEach(() => {
  open.mockClear();
  document.addEventListener("click", onActivate, true);
  document.addEventListener("auxclick", onActivate, true);
});

afterEach(() => {
  document.removeEventListener("click", onActivate, true);
  document.removeEventListener("auxclick", onActivate, true);
  document.body.innerHTML = "";
});

describe("link activation", () => {
  it("opens an http link on a primary click", () => {
    const anchor = mount('<a href="https://example.com/a">a</a>');

    const event = activate(anchor, "click", 0);

    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith("open_url", {
      url: "https://example.com/a",
    });
  });

  it("opens a link on the middle button", () => {
    const anchor = mount('<a href="https://example.com/b">b</a>');

    const event = activate(anchor, "auxclick", 1);

    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith("open_url", {
      url: "https://example.com/b",
    });
  });

  it("reads the scheme case-insensitively", () => {
    const anchor = mount('<a href="HTTPS://Example.COM/x">x</a>');

    activate(anchor, "click", 0);

    expect(open).toHaveBeenCalledWith("open_url", {
      url: "https://example.com/x",
    });
  });

  it("cancels a relative link instead of loading it in the app", () => {
    const anchor = mount('<a href="/docs/guide">guide</a>');

    const event = activate(anchor, "click", 0);

    expect(event.defaultPrevented).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it("cancels a script link", () => {
    const anchor = mount('<a href="javascript:alert(1)">alert</a>');

    const event = activate(anchor, "click", 0);

    expect(event.defaultPrevented).toBe(true);
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves a fragment inside the document", () => {
    const anchor = mount('<a href="#note-1">note</a>');

    const event = activate(anchor, "click", 0);

    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("leaves the right button to the native menu", () => {
    const anchor = mount('<a href="https://example.com/c">c</a>');

    const event = activate(anchor, "auxclick", 2);

    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("keeps a local download native", () => {
    const anchor = mount(
      '<a href="blob:tauri://localhost/id" download="plot.png">plot</a>',
    );

    const event = activate(anchor, "click", 0);

    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it("still opens a remote download, as before", () => {
    const anchor = mount(
      '<a href="https://example.com/file.zip" download="file.zip">file</a>',
    );

    const event = activate(anchor, "click", 0);

    expect(event.defaultPrevented).toBe(true);
    expect(open).toHaveBeenCalledWith("open_url", {
      url: "https://example.com/file.zip",
    });
  });

  it("ignores a click that is not on a link", () => {
    const span = mount("<span>plain text</span>");

    const event = activate(span, "click", 0);

    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});
