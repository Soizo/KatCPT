/** The question tool pauses the run until the person answers; a dismiss or a
 * Stop must reject it so the run never hangs on an unanswered question. */

import { describe, expect, it } from "vitest";
import {
  answerQuestion,
  createQuestionTool,
  dismissQuestion,
  isQuestionPending,
  type QuestionArgs,
  type QuestionResult,
} from "./question";

const args: QuestionArgs = {
  questions: [
    {
      question: "Which approach?",
      options: [{ label: "A" }, { label: "B" }],
    },
  ],
};

type ExecOptions = Parameters<
  NonNullable<ReturnType<typeof createQuestionTool>["execute"]>
>[1];

const execute = (
  toolCallId: string,
  abortSignal?: AbortSignal,
): Promise<QuestionResult> =>
  createQuestionTool().execute!(args, {
    toolCallId,
    messages: [],
    abortSignal,
    context: undefined,
  } as unknown as ExecOptions) as Promise<QuestionResult>;

describe("question tool", () => {
  it("pauses until answered, then returns the formatted answers", async () => {
    const pending = execute("call-1");
    expect(isQuestionPending("call-1")).toBe(true);
    answerQuestion("call-1", [["A"]]);
    const result = await pending;
    expect(isQuestionPending("call-1")).toBe(false);
    expect(result.answers).toEqual([["A"]]);
    expect(result.content[0].text).toContain('"Which approach?"="A"');
  });

  it("rejects with an AbortError when dismissed", async () => {
    const pending = execute("call-2");
    dismissQuestion("call-2");
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(isQuestionPending("call-2")).toBe(false);
  });

  it("rejects and cleans up when the run aborts", async () => {
    const controller = new AbortController();
    const pending = execute("call-3", controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(isQuestionPending("call-3")).toBe(false);
  });

  it("returns immediately when no questions are asked", async () => {
    const result = (await createQuestionTool().execute!({ questions: [] }, {
      toolCallId: "call-4",
      messages: [],
      context: undefined,
    } as unknown as ExecOptions)) as QuestionResult;
    expect(result.answers).toEqual([]);
    expect(isQuestionPending("call-4")).toBe(false);
  });
});
