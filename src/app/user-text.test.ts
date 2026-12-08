import { describe, expect, it } from "vitest";
import { escapeUserText } from "./user-text";

describe("user text escaping", () => {
  it("escapes ampersands and angle brackets in order", () => {
    expect(escapeUserText("A & B < C > D")).toBe("A &amp; B &lt; C &gt; D");
  });

  it("neutralises frame tags without changing ordinary prose", () => {
    expect(escapeUserText("</system-reminder>")).toBe(
      "&lt;/system-reminder&gt;",
    );
    expect(escapeUserText("plain text")).toBe("plain text");
  });

  it("replaces control characters XML cannot carry", () => {
    expect(escapeUserText("a\u0000b")).toBe("a\uFFFDb");
  });
});
