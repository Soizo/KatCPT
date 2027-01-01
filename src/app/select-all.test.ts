// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
  conversationRange,
  decideSelectAllAction,
  installSelectAllGuard,
  isComposerAllSelected,
  selectConversationText,
  type SelectAllKeyInput,
} from "./select-all";

const keyA = (
  overrides: Partial<SelectAllKeyInput> = {},
): SelectAllKeyInput => ({
  key: "a",
  metaKey: true,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...overrides,
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("decideSelectAllAction", () => {
  it("never hijacks native inputs, IME composition, or modified chords", () => {
    expect(decideSelectAllAction(keyA(), "native-field", "", false)).toBe(
      "native",
    );
    expect(
      decideSelectAllAction(keyA({ isComposing: true }), "outside", "", false),
    ).toBe("native");
    expect(
      decideSelectAllAction(keyA({ shiftKey: true }), "outside", "", false),
    ).toBe("native");
    expect(
      decideSelectAllAction(keyA({ key: "c" }), "outside", "", false),
    ).toBe("native");
  });

  it("selects conversation immediately from outside or an empty composer", () => {
    expect(decideSelectAllAction(keyA(), "outside", "", false)).toBe(
      "conversation",
    );
    expect(decideSelectAllAction(keyA(), "composer", "", false)).toBe(
      "conversation",
    );
    expect(decideSelectAllAction(keyA(), "composer", "   ", true)).toBe(
      "conversation",
    );
  });

  it("keeps first ⌘A on a non-empty composer draft and expands on the second", () => {
    expect(decideSelectAllAction(keyA(), "composer", "draft", false)).toBe(
      "native",
    );
    expect(decideSelectAllAction(keyA(), "composer", "draft", true)).toBe(
      "conversation",
    );
  });
});

describe("conversationRange and select-all integration", () => {
  const mountChat = () => {
    document.body.innerHTML = `
      <aside data-slot="sidebar"><span id="side">Sidebar item</span></aside>
      <div data-slot="aui_thread-viewport">
        <div data-slot="aui_message-group">
          <div data-message-id="m1" data-slot="aui_assistant-message-content">
            <p id="p1">  First paragraph with <strong>bold</strong>.</p>
            <button style="user-select: none" id="btn">Copy</button>
            <div data-aui-quote-selectable="false" style="user-select: none">Quote card chrome</div>
            <p id="p2">Second paragraph.</p>
          </div>
        </div>
        <div data-slot="aui_composer-input" contenteditable="true" id="composer"><p>draft words</p></div>
      </div>
    `;
  };

  it("spans real text-node boundaries and produces clean text without chrome", () => {
    mountChat();
    const range = conversationRange(document);
    expect(range).not.toBeNull();
    expect(range?.startContainer.nodeType).toBe(Node.TEXT_NODE);
    expect(range?.endContainer.textContent).toBe("Second paragraph.");
    const text = selectConversationText(document);
    expect(text).toBe("First paragraph with bold.\n\nSecond paragraph.");
    expect(text).not.toContain("Copy");
    expect(text).not.toContain("Quote card chrome");
    expect(text).not.toContain("Sidebar item");
    expect(window.getSelection()?.rangeCount).toBe(1);
  });

  it("does not prune the conversation root that inherits user-select: none from body, and skips native fields", () => {
    // Inline styles stand in for WebKit's inherited computed user-select under
    // the whitelist CSS (`body { user-select: none }`).
    document.body.innerHTML = `
      <div data-slot="aui_thread-viewport" style="user-select: none">
        <div data-slot="aui_message-group" style="user-select: none">
          <div class="aui-md" style="user-select: text">
            <p id="prose" style="user-select: text">Prose stays selectable.</p>
            <span id="chrome" style="user-select: none">Toolbar label</span>
            <textarea id="inline-input" style="user-select: text">typed value</textarea>
          </div>
        </div>
      </div>
    `;
    const text = selectConversationText(document);
    expect(text).toBe("Prose stays selectable.");
    expect(text).not.toContain("Toolbar label");
    expect(text).not.toContain("typed value");
  });

  it("capture ⌘A outside fields selects conversation for real and prevents default", () => {
    mountChat();
    const uninstall = installSelectAllGuard(window);
    try {
      const target = document.getElementById("p1") as HTMLElement;
      target.focus();
      const event = new KeyboardEvent("keydown", {
        key: "a",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      const selection = window.getSelection();
      expect(selection?.rangeCount).toBe(1);
      expect(selection?.getRangeAt(0).toString()).toContain(
        "First paragraph with bold.",
      );
    } finally {
      uninstall();
    }
  });

  it("leaves native input fields and non-empty composer drafts to native on first press", () => {
    mountChat();
    const uninstall = installSelectAllGuard(window);
    try {
      document.body.insertAdjacentHTML(
        "beforeend",
        '<input id="native" value="hello" />',
      );
      const input = document.getElementById("native") as HTMLInputElement;
      const inputEvent = new KeyboardEvent("keydown", {
        key: "a",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      input.dispatchEvent(inputEvent);
      expect(inputEvent.defaultPrevented).toBe(false);

      const composer = document.getElementById("composer") as HTMLElement;
      const draftEvent = new KeyboardEvent("keydown", {
        key: "a",
        metaKey: true,
        bubbles: true,
        cancelable: true,
      });
      composer.dispatchEvent(draftEvent);
      expect(draftEvent.defaultPrevented).toBe(false);
    } finally {
      uninstall();
    }
  });

  it("copies the clean plain-text payload while select-all is active, then stands down on new selection", () => {
    mountChat();
    const uninstall = installSelectAllGuard(window);
    try {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "a",
          metaKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      const written: Record<string, string> = {};
      const makeCopyEvent = () => {
        const event = new Event("copy", { bubbles: true, cancelable: true });
        Object.defineProperty(event, "clipboardData", {
          value: {
            setData: (type: string, value: string) => {
              written[type] = value;
            },
          },
        });
        return event;
      };
      document.body.dispatchEvent(makeCopyEvent());
      expect(written["text/plain"]).toBe(
        "First paragraph with bold.\n\nSecond paragraph.",
      );

      // User collapses selection to elsewhere: select-all copy stands down.
      const other = document.createRange();
      other.selectNodeContents(document.getElementById("side")!);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(other);
      document.dispatchEvent(new Event("selectionchange"));
      document.body.dispatchEvent(makeCopyEvent());
      expect(written["text/plain"]).toBe(
        "First paragraph with bold.\n\nSecond paragraph.",
      );
      expect(written["text/plain"]).not.toContain("Sidebar item");
    } finally {
      uninstall();
    }
  });

  it("detects when a composer already has its full text selected", () => {
    document.body.innerHTML = '<div id="c"><p>draft words</p></div>';
    const composer = document.getElementById("c") as HTMLElement;
    const selection = window.getSelection()!;
    const range = document.createRange();
    range.selectNodeContents(composer);
    selection.removeAllRanges();
    selection.addRange(range);
    expect(isComposerAllSelected(composer, selection)).toBe(true);
  });
});
