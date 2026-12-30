/** Per-window session activity merge: an idle window on the same session must
 * not clear another window's live running indicator. */

import { beforeEach, describe, expect, it, vi } from "vitest";

const bus = vi.hoisted(() => {
  const listeners = new Map<
    string,
    Set<(event: { payload: unknown }) => void>
  >();
  return {
    listeners,
    emit: vi.fn(async (event: string, payload: unknown) => {
      for (const fn of [...(listeners.get(event) ?? [])]) {
        queueMicrotask(() => fn({ payload }));
      }
    }),
  };
});

vi.mock("@tauri-apps/api/event", () => ({
  emit: bus.emit,
  listen: vi.fn(
    async (event: string, handler: (e: { payload: unknown }) => void) => {
      let set = bus.listeners.get(event);
      if (!set) {
        set = new Set();
        bus.listeners.set(event, set);
      }
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
  ),
}));

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe("session activity across windows", () => {
  beforeEach(() => {
    bus.listeners.clear();
    bus.emit.mockClear();
  });

  it("keeps running when an idle window on the same session reports idle, and clears when the runner stops", async () => {
    const a = await import("./session-activity.ts?activity-window-a");
    const b = await import("./session-activity.ts?activity-window-b");

    const seenA: boolean[] = [];
    a.subscribeActivity(() => seenA.push(a.getActivity("s1").running));

    a.publishActivity("s1", true, false);
    await flush();
    expect(a.getActivity("s1").running).toBe(true);
    expect(b.getActivity("s1").running).toBe(true);

    // Second window opens the same session idle and reports its own false.
    b.publishActivity("s1", false, false);
    await flush();
    expect(a.getActivity("s1").running).toBe(true);
    expect(b.getActivity("s1").running).toBe(true);

    // Another window publishing false does not re-notify unchanged subscribers.
    const callsBefore = seenA.length;
    b.publishActivity("s1", false, false);
    await flush();
    expect(seenA.length).toBe(callsBefore);

    // When the actual runner finishes, its own false clears the merged state.
    a.publishActivity("s1", false, false);
    await flush();
    expect(a.getActivity("s1").running).toBe(false);
    expect(b.getActivity("s1").running).toBe(false);
    expect(seenA.at(-1)).toBe(false);
  });
});
