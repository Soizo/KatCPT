import { describe, expect, it } from "vitest";
import { readWindowParams } from "./window-params";

describe("window params", () => {
  it("reads a fresh window", () => {
    expect(readWindowParams("?new=1")).toEqual({ fresh: true });
  });

  it("reads a session window", () => {
    expect(readWindowParams("?session=abc-123")).toEqual({
      sessionId: "abc-123",
      fresh: false,
    });
  });

  it("ignores an empty session and unrelated params", () => {
    expect(readWindowParams("?session=&warm=1")).toEqual({ fresh: false });
  });
});
