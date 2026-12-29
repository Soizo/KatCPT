import { describe, expect, it } from "vitest";
import type {
  ExportedMessageRepository,
  ExportedMessageRepositoryItem,
} from "@assistant-ui/react";
import { restoreDeletedMessage } from "./message-undo";

const item = (
  id: string,
  parentId: string | null,
): ExportedMessageRepositoryItem => ({
  parentId,
  message: {
    id,
    role: "user",
    createdAt: new Date(0),
    content: [{ type: "text", text: id }],
    metadata: { custom: {} },
  } as unknown as ExportedMessageRepositoryItem["message"],
});

const repo = (
  headId: string | null,
  entries: [string, string | null][],
): ExportedMessageRepository => ({
  headId,
  messages: entries.map(([id, parentId]) => item(id, parentId)),
});

const ids = (r: ExportedMessageRepository) =>
  r.messages.map(
    (entry) => `${String(entry.message.id)}@${entry.parentId ?? "-"}`,
  );

describe("restoreDeletedMessage", () => {
  it("restores a deleted head message with its original head selection", () => {
    const before = repo("a2", [
      ["u1", null],
      ["a1", "u1"],
      ["u2", "a1"],
      ["a2", "u2"],
    ]);
    const after = repo("u2", [
      ["u1", null],
      ["a1", "u1"],
      ["u2", "a1"],
    ]);

    const restored = restoreDeletedMessage("a2", before, after, after);

    expect(restored.headId).toBe("a2");
    expect(ids(restored)).toEqual(ids(before));
  });

  it("reinserts a middle message before its surviving children and relinks them back", () => {
    const before = repo("c1", [
      ["r", null],
      ["m", "r"],
      ["c1", "m"],
      ["sibling", "r"],
    ]);
    const after = repo("c1", [
      ["r", null],
      ["c1", "r"],
      ["sibling", "r"],
    ]);

    const restored = restoreDeletedMessage("m", before, after, after);

    expect(restored.headId).toBe("c1");
    expect(ids(restored)).toEqual(["r@-", "m@r", "c1@m", "sibling@r"]);
  });

  it("keeps turns added after the deletion and leaves their head untouched", () => {
    const before = repo("m", [
      ["r", null],
      ["m", "r"],
    ]);
    const after = repo("r", [["r", null]]);
    const current = repo("new", [
      ["r", null],
      ["new", "r"],
    ]);

    const restored = restoreDeletedMessage("m", before, after, current);

    expect(restored.headId).toBe("new");
    expect(restored.messages.map((entry) => String(entry.message.id))).toEqual([
      "r",
      "m",
      "new",
    ]);
  });

  it("leaves a branch alone when the user re-parented its child after deletion", () => {
    const before = repo("c1", [
      ["r", null],
      ["m", "r"],
      ["c1", "m"],
    ]);
    const after = repo("c1", [
      ["r", null],
      ["c1", "r"],
    ]);
    const current = repo("other", [
      ["r", null],
      ["other", "r"],
      ["c1", "other"],
    ]);

    const restored = restoreDeletedMessage("m", before, after, current);

    expect(restored.headId).toBe("other");
    expect(ids(restored)).toContain("c1@other");
    expect(ids(restored)).toContain("m@r");
  });

  it("is a no-op when the message is unknown or already present", () => {
    const current = repo("m", [
      ["r", null],
      ["m", "r"],
    ]);
    expect(restoreDeletedMessage("m", current, current, current)).toBe(current);
    expect(restoreDeletedMessage("missing", current, current, current)).toBe(
      current,
    );
  });
});
