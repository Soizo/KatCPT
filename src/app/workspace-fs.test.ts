import { beforeEach, describe, expect, it, vi } from "vitest";
import { createAiSdkFsTools } from "@better-fs-tools/ai-sdk";
import {
  runFileSystemConformance,
  runWritableFileSystemConformance,
} from "@better-fs-tools/fs";
import { memoryStore } from "@better-fs-tools/read";
import {
  deleteFileTool,
  fileEditSignature,
  fileReadSignature,
  readBeforeWrite,
  type DeleteFileResult,
} from "./files";
import { decodeBase64, encodeBase64 } from "./workspace";
import {
  resolveWorkspacePath,
  workspaceFileSystem,
  workspaceReadState,
} from "./workspace-fs";

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }));

vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const encoder = new TextEncoder();
const decoder = new TextDecoder();

const parentOf = (path: string): string =>
  path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";

const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

describe("workspace file backend", () => {
  let files: Map<string, Uint8Array>;
  let directories: Set<string>;
  let generation: number;

  const missingParents = (path: string): string[] => {
    const missing: string[] = [];
    let parent = parentOf(path);
    while (parent && !directories.has(parent)) {
      missing.unshift(parent);
      parent = parentOf(parent);
    }
    return missing;
  };

  const createParents = (path: string): string[] => {
    const created: string[] = [];
    let parent = parentOf(path);
    const pending: string[] = [];
    while (parent && !directories.has(parent)) {
      pending.unshift(parent);
      parent = parentOf(parent);
    }
    for (const directory of pending) {
      directories.add(directory);
      created.push(directory);
    }
    return created;
  };

  beforeEach(() => {
    files = new Map([
      ["a.txt", encoder.encode("alpha\n")],
      ["dir/keep.md", encoder.encode("keep\n")],
    ]);
    directories = new Set(["", "dir", "scratch"]);
    generation = 1;
    invokeMock.mockReset();
    invokeMock.mockImplementation(
      async (command: string, args?: Record<string, unknown>) => {
        const path = typeof args?.path === "string" ? args.path : "";
        switch (command) {
          case "workspace_stat": {
            if (files.has(path)) {
              const bytes = files.get(path);
              return {
                exists: true,
                kind: "file",
                size: bytes?.byteLength ?? 0,
                mtimeMs: generation,
                version: `${bytes?.byteLength ?? 0}:${generation}`,
                missingDirectories: [],
              };
            }
            if (directories.has(path)) {
              return {
                exists: true,
                kind: "directory",
                size: 0,
                mtimeMs: generation,
                version: `dir:${generation}`,
                missingDirectories: [],
              };
            }
            return {
              exists: false,
              kind: "",
              size: 0,
              mtimeMs: 0,
              version: "",
              missingDirectories: missingParents(path),
            };
          }
          case "workspace_read":
            return files.has(path) ? encodeBase64(files.get(path)!) : null;
          case "workspace_write": {
            const data =
              typeof args?.data === "string"
                ? decodeBase64(args.data)
                : new Uint8Array();
            createParents(path);
            files.set(path, data);
            generation += 1;
            return null;
          }
          case "workspace_remove":
            files.delete(path);
            generation += 1;
            return null;
          case "workspace_list_dir": {
            const limit = typeof args?.limit === "number" ? args.limit : 200;
            const children = new Map<string, "file" | "directory">();
            for (const file of files.keys()) {
              if (parentOf(file) === path) children.set(nameOf(file), "file");
            }
            for (const directory of directories) {
              if (
                directory &&
                directory !== path &&
                parentOf(directory) === path
              )
                children.set(nameOf(directory), "directory");
            }
            const entries = [...children]
              .map(([name, kind]) => ({ name, kind }))
              .sort((left, right) => left.name.localeCompare(right.name));
            return {
              entries: entries.slice(0, limit),
              truncated: entries.length > limit,
            };
          }
          default:
            throw new Error(`unexpected command ${command}`);
        }
      },
    );
  });

  it("refuses .git case-insensitively and Windows alias components", () => {
    for (const path of [
      "/workspace/.GIT/config",
      "/workspace/.Git/HEAD",
      "/workspace/notes/.gIt/config",
      "/workspace/notes./a.txt",
      "/workspace/notes /a.txt",
      "/workspace/a:b.txt",
    ]) {
      const resolved = resolveWorkspacePath(path);
      expect("reason" in resolved ? resolved.reason : null).toBe(
        "dangerous-path",
      );
    }
    for (const path of ["/workspace/.gitignore", "/workspace/notes/a.txt"]) {
      expect("reason" in resolveWorkspacePath(path)).toBe(false);
    }
  });

  it("keeps the read and write filesystem contract", async () => {
    const fs = workspaceFileSystem({ agent: "kat", session: "one" });
    const read = await runFileSystemConformance(fs, {
      existingFile: {
        path: "/workspace/a.txt",
        bytes: encoder.encode("alpha\n"),
      },
      missingPath: "/workspace/missing.txt",
      directoryPath: "/workspace/dir",
      refusedPath: "/workspace/.git/config",
      listDirectory: "/workspace",
      mutate: () => {
        files.set("a.txt", encoder.encode("beta\n"));
        generation += 1;
      },
    });
    const write = await runWritableFileSystemConformance(fs, {
      scratchDirectory: "/workspace/scratch",
      refusedPath: "/workspace/.git/new.txt",
    });

    expect(
      [...read.checks, ...write.checks]
        .filter((check) => !check.ok)
        .map((check) => `${check.name}: ${check.detail}`),
    ).toEqual([]);
    expect(read.passed).toBe(true);
    expect(write.passed).toBe(true);
  });

  it("reads, writes and edits through the package tools", async () => {
    const session = { agent: "kat", session: "package-tools" };
    const makeBundle = () =>
      createAiSdkFsTools({
        fs: workspaceFileSystem(session),
        state: workspaceReadState(session.agent, session.session),
        read: { converters: [] },
      });
    const call = (
      bundle: ReturnType<typeof makeBundle>,
      name: string,
      input: Record<string, unknown>,
    ) =>
      (
        bundle.tools[name] as {
          execute?: (value: unknown, options: unknown) => Promise<unknown>;
        }
      ).execute?.(input, {});

    const first = makeBundle();
    const read = (await call(first, "read", { path: "/workspace/a.txt" })) as {
      status: string;
      content?: { type: string; text: string }[];
    };
    expect(read.status).toBe("ok");
    expect(read.content?.some((part) => part.text.includes("alpha"))).toBe(
      true,
    );

    const write = (await call(first, "write", {
      path: "/workspace/notes.md",
      content: "hello\n",
    })) as { status: string };
    expect(write.status).toBe("ok");
    expect(decoder.decode(files.get("notes.md"))).toBe("hello\n");

    // A later run shares the read state, so the write above counts as a read.
    const second = makeBundle();
    const edit = (await call(second, "edit", {
      path: "/workspace/notes.md",
      old_string: "hello",
      new_string: "hi",
    })) as { status: string };
    expect(edit.status).toBe("ok");
    expect(decoder.decode(files.get("notes.md"))).toBe("hi\n");
  });

  it("accepts the numeric and boolean strings the model emits", async () => {
    const bundle = createAiSdkFsTools({
      fs: workspaceFileSystem({ agent: "kat", session: "tolerant-input" }),
      state: memoryStore(),
      read: { converters: [], signature: fileReadSignature() },
      edit: { signature: fileEditSignature() },
    });
    await bundle.write.execute(
      { path: "/workspace/notes.md", content: "one\none\n" },
      {} as never,
    );

    const readInput = {
      path: "/workspace/notes.md",
      offset: "1",
      limit: "50",
    };
    const readCheck = await bundle.read.inputSchema.validate?.(readInput);
    expect(readCheck).toMatchObject({ success: true });

    const read = (await bundle.read.execute(readInput, {} as never)) as {
      status: string;
      request?: { offset?: number; limit?: number };
    };
    expect(read.status).toBe("ok");
    expect(read.request?.offset).toBe(1);
    expect(read.request?.limit).toBe(50);

    const editInput = {
      path: "/workspace/notes.md",
      old_string: "one",
      new_string: "two",
      replace_all: "true",
    };
    const editCheck = await bundle.edit.inputSchema.validate?.(editInput);
    expect(editCheck).toMatchObject({ success: true });

    const edit = (await bundle.edit.execute(editInput, {} as never)) as {
      status: string;
    };
    expect(edit.status).toBe("ok");
    expect(decoder.decode(files.get("notes.md"))).toBe("two\ntwo\n");
  });

  it("reads before an edit when the run has not seen the file", async () => {
    const fs = workspaceFileSystem({ agent: "kat", session: "auto-read" });
    const seed = createAiSdkFsTools({
      fs,
      state: memoryStore(),
      read: { converters: [] },
    });
    await seed.write.execute(
      { path: "/workspace/notes.md", content: "hello\n" },
      {} as never,
    );

    // A fresh store models a restart where the earlier write is not remembered.
    const fresh = createAiSdkFsTools({
      fs,
      state: memoryStore(),
      read: { converters: [] },
    });
    const edit = readBeforeWrite(fresh.edit, fresh.read);
    const result = (await edit.execute(
      {
        path: "/workspace/notes.md",
        old_string: "hello",
        new_string: "hi",
      },
      {} as never,
    )) as { status: string };

    expect(result.status).toBe("ok");
    expect(decoder.decode(files.get("notes.md"))).toBe("hi\n");
  });

  it("deletes text files but refuses binary files and directories", async () => {
    files.set("blob.bin", new Uint8Array([0, 1, 2]));
    const remove = deleteFileTool(
      workspaceFileSystem({ agent: "kat", session: "one" }),
    );

    await expect(
      remove.execute?.({ path: "/workspace/a.txt" }, {} as never),
    ).resolves.toEqual({ path: "/workspace/a.txt", deleted: true });
    expect(files.has("a.txt")).toBe(false);

    const binary = (await remove.execute?.(
      { path: "/workspace/blob.bin" },
      {} as never,
    )) as DeleteFileResult;
    expect(binary.error).toBeTruthy();
    expect(files.has("blob.bin")).toBe(true);

    const directory = (await remove.execute?.(
      { path: "/workspace/dir" },
      {} as never,
    )) as DeleteFileResult;
    expect(directory.error).toBeTruthy();
    expect(directories.has("dir")).toBe(true);
  });
});
