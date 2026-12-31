// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { installImeEnterGuard, isImeComposing, isImeEnter } from "./ime";

describe("IME composition guards", () => {
  it("detects composing Enter from React nativeEvent, isComposing and 229", () => {
    expect(isImeEnter({ key: "Enter", isComposing: true })).toBe(true);
    expect(isImeEnter({ key: "Enter", keyCode: 229 })).toBe(true);
    expect(
      isImeComposing({
        key: "Enter",
        nativeEvent: { isComposing: false, keyCode: 229 },
      }),
    ).toBe(true);
    expect(
      isImeComposing({ key: "z", nativeEvent: { isComposing: true } }),
    ).toBe(true);
    expect(isImeEnter({ key: "Enter" })).toBe(false);
    expect(isImeEnter({ key: "Escape", isComposing: true })).toBe(false);
  });

  describe("global capture guard", () => {
    let cleanup: (() => void) | undefined;
    afterEach(() => {
      cleanup?.();
      cleanup = undefined;
    });

    const pressEnterOnInput = (init: KeyboardEventInit) => {
      const input = document.createElement("input");
      document.body.appendChild(input);
      const onInputKeyDown = vi.fn();
      input.addEventListener("keydown", onInputKeyDown);
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      input.dispatchEvent(event);
      input.remove();
      return { onInputKeyDown, event };
    };

    it("blocks composing Enter from input and window bubble handlers without preventing default", () => {
      cleanup = installImeEnterGuard(window);
      const onWindowBubble = vi.fn();
      window.addEventListener("keydown", onWindowBubble);
      try {
        const composing = pressEnterOnInput({ isComposing: true });
        expect(composing.onInputKeyDown).not.toHaveBeenCalled();
        expect(onWindowBubble).not.toHaveBeenCalled();
        expect(composing.event.defaultPrevented).toBe(false);

        // Plain Enter still reaches handlers normally.
        const plain = pressEnterOnInput({ isComposing: false });
        expect(plain.onInputKeyDown).toHaveBeenCalledTimes(1);
        expect(onWindowBubble).toHaveBeenCalledTimes(1);
      } finally {
        window.removeEventListener("keydown", onWindowBubble);
      }
    });

    it("removes the capture listener on cleanup", () => {
      cleanup = installImeEnterGuard(window);
      cleanup();
      cleanup = undefined;
      const after = pressEnterOnInput({ isComposing: true });
      expect(after.onInputKeyDown).toHaveBeenCalledTimes(1);
    });
  });
});
