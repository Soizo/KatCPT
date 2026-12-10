/** The interrupt-send contract: cancelRun clears the native queue, so the
 * cancel must land before the send or it wipes the outgoing message; and only
 * a plain mid-run send with content interrupts — voice, idle, empty and
 * queue-less threads keep their own send paths. */

import { describe, expect, it } from "vitest";
import type { AssistantClient, AssistantState } from "@assistant-ui/react";
import { interruptAndSend, isInterruptSend } from "./interrupt-send";

describe("interruptAndSend", () => {
  it("cancels before sending so the cancel cannot wipe the message", () => {
    const calls: string[] = [];
    const aui = {
      thread: {
        cancelRun: () => {
          calls.push("cancel");
        },
      },
      composer: {
        send: () => {
          calls.push("send");
          return Promise.resolve();
        },
      },
    } as unknown as AssistantClient;
    interruptAndSend(aui);
    expect(calls).toEqual(["cancel", "send"]);
  });
});

describe("isInterruptSend", () => {
  const state = (
    thread: Partial<{
      isRunning: boolean;
      capabilities: { queue: boolean };
      voice: unknown;
    }>,
    composer: Partial<{ isEmpty: boolean }>,
  ) =>
    ({
      thread: {
        isRunning: true,
        capabilities: { queue: true },
        voice: undefined,
        ...thread,
      },
      composer: { isEmpty: false, ...composer },
    }) as unknown as Pick<AssistantState, "thread" | "composer">;

  it("interrupts a plain mid-run send with content", () => {
    expect(isInterruptSend(state({}, {}))).toBe(true);
  });

  it("leaves idle, empty, queue-less and voice sends alone", () => {
    expect(isInterruptSend(state({ isRunning: false }, {}))).toBe(false);
    expect(isInterruptSend(state({}, { isEmpty: true }))).toBe(false);
    expect(isInterruptSend(state({ capabilities: { queue: false } }, {}))).toBe(
      false,
    );
    expect(isInterruptSend(state({ voice: {} }, {}))).toBe(false);
  });
});
