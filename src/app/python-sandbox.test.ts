import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const snapshot = { files: [], skipped: [], total: 0 };
vi.mock("./workspace", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./workspace")>();
  return {
    ...actual,
    readWorkspaceSnapshot: vi.fn(async () => snapshot),
  };
});

type DonePayload = {
  type: "done";
  id: string;
  result: Record<string, unknown>;
};

class FakeWorker {
  static instances: FakeWorker[] = [];
  static results: ((id: string) => DonePayload)[] = [];

  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror:
    ((event: { message?: string; preventDefault(): void }) => void) | null =
    null;
  onmessageerror: (() => void) | null = null;
  terminated = false;
  private readonly results: ((id: string) => DonePayload)[];

  constructor() {
    FakeWorker.instances.push(this);
    this.results = FakeWorker.results;
  }

  postMessage(message: { id: string }) {
    const next = this.results.shift();
    if (!next) return;
    queueMicrotask(() => {
      if (!this.terminated) this.onmessage?.({ data: next(message.id) });
    });
  }

  terminate() {
    this.terminated = true;
  }
}

const remote = (extra: Record<string, unknown> = {}) => ({
  stdout: "",
  stderr: "",
  result: "ok",
  files: [],
  deleted: [],
  skipped: [],
  durationMs: 5,
  ...extra,
});

beforeEach(() => {
  vi.resetModules();
  FakeWorker.instances = [];
  FakeWorker.results = [];
  vi.stubGlobal("Worker", FakeWorker);
  vi.mocked(invoke).mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("python worker lifecycle and write-back honesty", () => {
  it("replaces a worker after interpreter setup failure and succeeds next run", async () => {
    FakeWorker.results.push(
      (id) => ({
        type: "done",
        id,
        result: remote({
          result: undefined,
          error: "wheel missing",
          fatal: true,
        }),
      }),
      (id) => ({
        type: "done",
        id,
        result: remote({
          files: [{ path: "ok.txt", data: new Uint8Array(2) }],
        }),
      }),
    );
    vi.mocked(invoke).mockResolvedValue(null);
    const { runPython } = await import("./python-sandbox");

    const first = await runPython({ agent: "kat", session: "s1", code: "1+1" });
    expect(first.error).toBe("wheel missing");
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0]?.terminated).toBe(true);

    const second = await runPython({
      agent: "kat",
      session: "s1",
      code: "1+1",
    });
    expect(second.error).toBeUndefined();
    expect(second.files.map((file) => file.path)).toEqual(["ok.txt"]);
    expect(FakeWorker.instances).toHaveLength(2);
  });

  it("attempts every write/delete and reports only operations that landed", async () => {
    FakeWorker.results.push((id) => ({
      type: "done",
      id,
      result: remote({
        files: [
          { path: "a.txt", data: new Uint8Array(1) },
          { path: "bad.txt", data: new Uint8Array(2) },
          { path: "c.txt", data: new Uint8Array(3) },
        ],
        deleted: ["old-a.txt", "old-bad.txt"],
      }),
    }));
    vi.mocked(invoke).mockImplementation(async (command, args) => {
      const path = (args as { path?: string }).path;
      if (command === "workspace_write" && path === "bad.txt")
        throw new Error("permission denied");
      if (command === "workspace_remove" && path === "old-bad.txt")
        throw new Error("file is locked");
      return null;
    });
    const { runPython } = await import("./python-sandbox");

    const result = await runPython({
      agent: "kat",
      session: "s1",
      code: "x=1",
    });
    expect(result.files.map((file) => file.path)).toEqual(["a.txt", "c.txt"]);
    expect(result.deleted).toEqual(["old-a.txt"]);
    expect(result.error).toContain("bad.txt: permission denied");
    expect(result.error).toContain("old-bad.txt: file is locked");
    const writePaths = vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "workspace_write")
      .map(([, args]) => (args as { path: string }).path);
    const removePaths = vi
      .mocked(invoke)
      .mock.calls.filter(([command]) => command === "workspace_remove")
      .map(([, args]) => (args as { path: string }).path);
    expect(writePaths).toEqual(["a.txt", "bad.txt", "c.txt"]);
    expect(removePaths).toEqual(["old-a.txt", "old-bad.txt"]);
  });
});
