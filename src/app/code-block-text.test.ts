import { describe, expect, it } from "vitest";

import { codeBlockText } from "@/components/assistant-ui/elements/code-block-text";

describe("codeBlockText", () => {
  it("keeps leading spaces and tabs on the first line", () => {
    expect(codeBlockText("  const a = 1;\n\tconst b = 2;")).toBe(
      "  const a = 1;\n\tconst b = 2;",
    );
  });

  it("keeps leading blank lines", () => {
    expect(codeBlockText("\n\n  indented")).toBe("\n\n  indented");
  });

  it("drops trailing whitespace a partial fence may leave", () => {
    expect(codeBlockText("  indented\n\n")).toBe("  indented");
  });
});
