import { describe, expect, it } from "vitest";
import { abortKind } from "./run-trace";

describe("run trace abort kinds", () => {
  it("names a permanently detached runtime", () => {
    expect(abortKind({ detach: true })).toBe("detach");
  });

  it("names a stop or scope reset", () => {
    expect(abortKind({ detach: false })).toBe("cancel");
  });

  it("names a newer roundtrip taking the controller", () => {
    expect(abortKind(new DOMException("aborted", "AbortError"))).toBe(
      "superseded",
    );
    expect(abortKind(new Error("AbortError"))).toBe("unknown");
  });

  it("leaves anything else unknown", () => {
    expect(abortKind(undefined)).toBe("unknown");
    expect(abortKind("stop")).toBe("unknown");
  });
});
