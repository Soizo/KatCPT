import { describe, expect, it } from "vitest";
import { readWindowParams } from "./window-params";

describe("window params", () => {
  it("reads a fresh window", () => {
    expect(readWindowParams("?new=1")).toEqual({ fresh: true });
  });

  it("reads an agent and session window", () => {
    expect(readWindowParams("?agent=kat&session=abc-123")).toEqual({
      agentId: "kat",
      sessionId: "abc-123",
      fresh: false,
    });
  });

  it("ignores empty values and unrelated params", () => {
    expect(readWindowParams("?session=&agent=&warm=1")).toEqual({
      fresh: false,
    });
  });
});
