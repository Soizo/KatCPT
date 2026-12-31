import { describe, expect, it, vi } from "vitest";
import { sendOnceWithoutHistory } from "./send-without-history";

describe("sendOnceWithoutHistory", () => {
  it("merges omitHistory for the send call and restores prior runConfig", () => {
    let current: { custom?: Record<string, unknown> } = {
      custom: { existing: 1 },
    };
    const composer = {
      getState: () => ({ runConfig: current }),
      setRunConfig: vi.fn((next: { custom?: Record<string, unknown> }) => {
        current = next;
      }),
      send: vi.fn(),
    };

    sendOnceWithoutHistory(composer);

    expect(composer.send).toHaveBeenCalledTimes(1);
    // Snapshot at send time carried omitHistory plus existing custom keys.
    const calls = composer.setRunConfig.mock.calls.map((c) => c[0]);
    expect(calls[0]).toEqual({ custom: { existing: 1, omitHistory: true } });
    expect(current).toBe(calls[1]);
    expect(current).toEqual({ custom: { existing: 1 } });
  });

  it("restores runConfig even when send throws synchronously", () => {
    const previous = { custom: { existing: true } };
    let current = previous;
    const composer = {
      getState: () => ({ runConfig: current }),
      setRunConfig: (next: typeof current) => {
        current = next;
      },
      send: () => {
        throw new Error("send failed");
      },
    };

    expect(() => sendOnceWithoutHistory(composer)).toThrow("send failed");
    expect(current).toBe(previous);
  });
});
