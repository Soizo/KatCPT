import { describe, expect, it } from "vitest";
import {
  decodeBase64,
  encodeBase64,
  isImage,
  mimeFor,
  workspacePathFromSrc,
  type WorkspaceFile,
} from "./workspace";
import { resolveWorkspacePath } from "./workspace-fs";

describe("workspace helpers", () => {
  it("maps common output extensions to MIME types", () => {
    expect(mimeFor("plot.png")).toBe("image/png");
    expect(mimeFor("notes.csv")).toBe("text/csv");
    expect(mimeFor("report.pdf")).toBe("application/pdf");
    expect(mimeFor("song.wav")).toBe("audio/wav");
    expect(mimeFor(".gitignore")).toBe("application/octet-stream");
    expect(mimeFor("archive.unknown")).toBe("application/octet-stream");
  });

  it("recognises only image MIME types as previewable", () => {
    const file = (mime: string): WorkspaceFile => ({
      path: "file",
      mime,
      bytes: 1,
    });
    expect(isImage(file("image/svg+xml"))).toBe(true);
    expect(isImage(file("audio/wav"))).toBe(false);
    expect(isImage(file("image/png"))).toBe(true);
  });

  it("round-trips arbitrary bytes through base64", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);
    expect(decodeBase64(encodeBase64(bytes))).toEqual(bytes);
    expect(encodeBase64(new Uint8Array())).toBe("");
  });

  it("recognises workspace image sources and decodes their paths", () => {
    expect(workspacePathFromSrc("/workspace/quadratic_2var_conics.png")).toBe(
      "quadratic_2var_conics.png",
    );
    expect(workspacePathFromSrc("workspace/plots/a%20b.png")).toBe(
      "plots/a b.png",
    );
    expect(workspacePathFromSrc("/workspace/%E5%9C%86.png?raw=1#top")).toBe(
      "圆.png",
    );
  });

  it("leaves ordinary image URLs and traversal alone", () => {
    expect(workspacePathFromSrc("https://example.com/a.png")).toBeNull();
    expect(workspacePathFromSrc("data:image/png;base64,AAAA")).toBeNull();
    expect(workspacePathFromSrc("a.png")).toBeNull();
    expect(workspacePathFromSrc("/workspace/")).toBeNull();
    expect(workspacePathFromSrc("/workspace/../etc/passwd")).toBeNull();
    expect(workspacePathFromSrc("/workspace/./a.png")).toBeNull();
  });

  it("resolves file-tool paths against the virtual workspace root", () => {
    expect(resolveWorkspacePath("notes/todo.md")).toEqual({
      virtual: "/workspace/notes/todo.md",
      relative: "notes/todo.md",
    });
    expect(resolveWorkspacePath("/workspace/notes/todo.md")).toEqual({
      virtual: "/workspace/notes/todo.md",
      relative: "notes/todo.md",
    });
    expect(resolveWorkspacePath("notes/../todo.md")).toEqual({
      virtual: "/workspace/todo.md",
      relative: "todo.md",
    });
    expect(resolveWorkspacePath("/workspace")).toEqual({
      virtual: "/workspace",
      relative: "",
    });
  });

  it("refuses file-tool paths outside the workspace or in .git", () => {
    expect(resolveWorkspacePath("../escape.md")).toEqual({
      reason: "outside-allowed-roots",
    });
    expect(resolveWorkspacePath("/etc/passwd")).toEqual({
      reason: "outside-allowed-roots",
    });
    expect(resolveWorkspacePath(".git/config")).toMatchObject({
      reason: "dangerous-path",
    });
    expect(resolveWorkspacePath("notes/.git/config")).toMatchObject({
      reason: "dangerous-path",
    });
  });
});
