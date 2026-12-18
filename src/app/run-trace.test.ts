import { describe, expect, it } from "vitest";
import { abortKind } from "./run-trace";

describe("run trace", () => {
  it("separates a runtime detach, a stop and a newer roundtrip", () => {
    expect(abortKind({ detach: true })).toBe("detach");
    expect(abortKind({ detach: false })).toBe("cancel");
    expect(abortKind(new DOMException("aborted", "AbortError"))).toBe(
      "superseded",
    );
    expect(abortKind({ name: "AbortError", interrupt: "run-now" })).toBe(
      "interrupt",
    );
    expect(abortKind(undefined)).toBe("unknown");
  });
});
