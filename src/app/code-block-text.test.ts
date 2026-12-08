import { describe, expect, it } from "vitest";

import { codeBlockText } from "@/components/assistant-ui/elements/code-block-text";

describe("codeBlockText", () => {
  it("keeps leading spaces, tabs and blank lines", () => {
    expect(codeBlockText("  const a = 1;\n\tconst b = 2;")).toBe(
      "  const a = 1;\n\tconst b = 2;",
    );
    expect(codeBlockText("\n\n  indented")).toBe("\n\n  indented");
  });

  it("drops trailing whitespace a partial fence may leave", () => {
    expect(codeBlockText("  indented\n\n")).toBe("  indented");
  });
});
