import { describe, expect, it } from "vitest";
import {
  commandBodyOf,
  commandBodyText,
  commandOf,
  commandText,
  contentMessages,
  isCommandMessage,
} from "./command-message";

type Content = { type: string; name?: unknown; data?: unknown; text?: string };

const message = (
  role: "user" | "assistant",
  custom?: Record<string, unknown> | undefined,
  content: readonly Content[] = [],
) => ({ role, content, metadata: { custom: custom ?? {} } });

const commandPart = (name: string, args = "") => ({
  type: "data",
  name: "command",
  data: { name, args },
});

describe("command turns", () => {
  it("reads the command data part attached to a user turn", () => {
    const turn = message("user", undefined, [
      commandPart("compact", "keep the API notes"),
      { type: "text", text: "keep the API notes" },
    ]);

    expect(isCommandMessage(turn)).toBe(true);
    expect(commandOf(turn)).toEqual({
      name: "compact",
      args: "keep the API notes",
    });
    expect(commandText(commandOf(turn)!)).toBe("/compact keep the API notes");
  });

  it("still reads a command marker from older turns", () => {
    const turn = message("user", {
      command: { name: "compact", args: "keep the API notes" },
    });

    expect(commandOf(turn)).toEqual({
      name: "compact",
      args: "keep the API notes",
    });
  });

  it("leaves normal turns and assistant turns alone", () => {
    expect(isCommandMessage(message("user"))).toBe(false);
    expect(
      isCommandMessage(message("assistant", { command: { name: "compact" } })),
    ).toBe(false);
  });

  it("ignores a malformed command marker", () => {
    expect(isCommandMessage(message("user", { command: true }))).toBe(false);
    expect(isCommandMessage(message("user", { command: { name: "" } }))).toBe(
      false,
    );
    expect(
      isCommandMessage(
        message("user", undefined, [
          { type: "data", name: "command", data: {} },
        ]),
      ),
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

  it("splits the command from the message body", () => {
    expect(commandBodyText("compact", "/compact keep the API notes")).toBe(
      "keep the API notes",
    );
    expect(commandBodyText("compact", "/compact")).toBe("");
    expect(commandBodyText("compact", "keep the API notes")).toBe(
      "keep the API notes",
    );
  });

  it("reads the body as stored once the command is a data part", () => {
    const turn = message("user", undefined, [
      commandPart("compact", "/compact is a command"),
      { type: "text", text: "/compact is a command" },
    ]);

    expect(commandBodyOf(turn)).toBe("/compact is a command");
    expect(
      commandBodyOf(
        message(
          "user",
          { command: { name: "compact", args: "keep the API notes" } },
          [{ type: "text", text: "/compact keep the API notes" }],
        ),
      ),
    ).toBe("keep the API notes");
  });
});
