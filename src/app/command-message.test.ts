import { describe, expect, it } from "vitest";
import {
  commandOf,
  commandText,
  contentMessages,
  isCommandMessage,
} from "./command-message";

const message = (
  role: "user" | "assistant",
  custom?: Record<string, unknown>,
) => ({ role, metadata: { custom: custom ?? {} } });

describe("command turns", () => {
  it("reads the command attached to a user turn", () => {
    const turn = message("user", {
      command: { name: "compact", args: "keep the API notes" },
    });

    expect(isCommandMessage(turn)).toBe(true);
    expect(commandOf(turn)).toEqual({
      name: "compact",
      args: "keep the API notes",
    });
    expect(commandText(commandOf(turn)!)).toBe(
      "/compact keep the API notes",
    );
  });

  it("leaves normal turns and assistant turns alone", () => {
    expect(isCommandMessage(message("user"))).toBe(false);
    expect(
      isCommandMessage(message("assistant", { command: { name: "compact" } })),
    ).toBe(false);
  });

  it("ignores a malformed command marker", () => {
    expect(isCommandMessage(message("user", { command: true }))).toBe(false);
    expect(
      isCommandMessage(message("user", { command: { name: "" } })),
    ).toBe(false);
  });

  it("filters command turns out of model content", () => {
    const turns = [
      message("user", { command: { name: "compact", args: "" } }),
      message("user"),
      message("assistant"),
    ];

    expect(contentMessages(turns)).toHaveLength(2);
    expect(contentMessages(turns).map((turn) => turn.role)).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("does not add a trailing space to a bare command", () => {
    expect(commandText({ name: "compact", args: "" })).toBe("/compact");
  });
});
