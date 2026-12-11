import { describe, expect, it } from "vitest";
import {
  commandBodyOf,
  commandBodyText,
  commandDraftOf,
  commandOf,
  commandText,
  contentMessages,
  isCommandMessage,
} from "./command-message";
import { commandFormatter, slashMatcher } from "./command-directive";

type Content = { type: string; name?: unknown; data?: unknown; text?: string };

const message = (
  role: "user" | "assistant",
  custom?: Record<string, unknown> | undefined,
  content: readonly Content[] = [],
) => ({ role, content, metadata: { custom: custom ?? {} } });

const commandPart = (name: string) => ({
  type: "data",
  name: "command",
  data: { name },
});

describe("command turns", () => {
  it("reads the command data part attached to a user turn", () => {
    const turn = message("user", undefined, [
      commandPart("compact"),
      { type: "text", text: "keep the API notes" },
    ]);

    expect(isCommandMessage(turn)).toBe(true);
    expect(commandOf(turn)).toEqual({
      name: "compact",
      args: "keep the API notes",
    });
    expect(commandText(commandOf(turn)!)).toBe("/compact keep the API notes");
    expect(commandText({ name: "compact", args: "" })).toBe("/compact");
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
      commandPart("compact"),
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

describe("command drafts", () => {
  const names = ["compact"];

  it("reads a leading command token with its arguments", () => {
    expect(commandDraftOf("/compact", names)).toEqual({
      name: "compact",
      args: "",
    });
    expect(commandDraftOf("/compact keep the API notes", names)).toEqual({
      name: "compact",
      args: "keep the API notes",
    });
    expect(commandDraftOf("/compact\nsecond line", names)).toEqual({
      name: "compact",
      args: "second line",
    });
  });

  it("leaves unknown, partial and mid-draft tokens as plain text", () => {
    expect(commandDraftOf("/comp", names)).toBeUndefined();
    expect(commandDraftOf("/compactness", names)).toBeUndefined();
    expect(commandDraftOf("hello /compact", names)).toBeUndefined();
    expect(commandDraftOf("/", names)).toBeUndefined();
    expect(commandDraftOf("/ compact", names)).toBeUndefined();
    expect(commandDraftOf("plain text", names)).toBeUndefined();
  });

  it("round-trips a command chip through the directive formatter", () => {
    const item = {
      id: "compact",
      type: "command",
      label: "/compact",
    };
    expect(commandFormatter.serialize(item)).toBe("/compact");
    expect(commandFormatter.parse("/compact keep notes")).toEqual([
      { kind: "mention", id: "compact", type: "command", label: "/compact" },
      { kind: "text", text: " keep notes" },
    ]);
    expect(commandFormatter.parse("/compact")).toEqual([
      { kind: "mention", id: "compact", type: "command", label: "/compact" },
    ]);
    expect(commandFormatter.parse("hello /compact")).toEqual([
      { kind: "text", text: "hello /compact" },
    ]);
  });

  it("opens the menu only on a leading token with matching commands", () => {
    // Caret inside the token: the whole token is the replace span.
    expect(slashMatcher("/comp", "/", 5)).toEqual({
      query: "comp",
      offset: 0,
      endOffset: 5,
    });
    expect(slashMatcher("/", "/", 1)).toEqual({
      query: "",
      offset: 0,
      endOffset: 1,
    });
    // Caret in the arguments, before the slash, or on a dead query: closed.
    expect(slashMatcher("/compact args", "/", 10)).toBeNull();
    expect(slashMatcher("/compact", "/", 0)).toBeNull();
    expect(slashMatcher("/xyz", "/", 4)).toBeNull();
    expect(slashMatcher("hello /comp", "/", 11)).toBeNull();
  });
});
