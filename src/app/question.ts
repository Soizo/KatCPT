/** Model-facing interactive question tool (the opencode / Claude Code pattern):
 * the run pauses while the person picks options or types an answer, then the
 * answers flow back to the model and the run resumes. The execute awaits a
 * per-call promise that the renderer resolves; a Stop or dismiss rejects it so
 * the run never hangs on an unanswered question. */

import { jsonSchema, tool } from "ai";
import { emit, listen } from "@tauri-apps/api/event";
import { QUESTION_TOOL_DESCRIPTION } from "./model-instructions";
import { toolResultValue } from "./tool-output";

export type QuestionOption = { label: string; description?: string };
export type QuestionPrompt = {
  /** Very short label for the question. */
  header?: string;
  question: string;
  options: QuestionOption[];
  /** Allow selecting more than one option. */
  multiple?: boolean;
};
export type QuestionArgs = { questions: QuestionPrompt[] };

export type QuestionResult = {
  /** One answer list per question, in order; each entry is an option label or
   * the person's own text. */
  answers: string[][];
  content: { type: "text"; text: string }[];
};

type Pending = {
  resolve: (answers: string[][]) => void;
  reject: (reason: unknown) => void;
};
const pending = new Map<string, Pending>();
const listeners = new Set<() => void>();
const emitLocal = () => {
  for (const listener of listeners) listener();
};

export const subscribeQuestions = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const isQuestionPending = (toolCallId: string): boolean =>
  pending.has(toolCallId);

/** Whether a question is awaiting an answer in this window's run. */
export const hasPendingQuestion = (): boolean => pending.size > 0;

const ANSWER_EVENT = "katcpt:question-answer";
const DISMISS_EVENT = "katcpt:question-dismiss";
const source =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2);

const resolveLocal = (toolCallId: string, answers: string[][]) => {
  const entry = pending.get(toolCallId);
  if (!entry) return;
  pending.delete(toolCallId);
  emitLocal();
  entry.resolve(answers);
};

const rejectLocal = (toolCallId: string, reason: unknown) => {
  const entry = pending.get(toolCallId);
  if (!entry) return;
  pending.delete(toolCallId);
  emitLocal();
  entry.reject(reason);
};

/** The renderer submits the person's answers here. The paused execute lives in
 * the window that ran the tool; a mirror window forwards the answer there. */
export const answerQuestion = (toolCallId: string, answers: string[][]) => {
  if (pending.has(toolCallId)) {
    resolveLocal(toolCallId, answers);
    return;
  }
  void emit(ANSWER_EVENT, { source, toolCallId, answers }).catch(() => {});
};

/** Dismissing cancels the question; the execute rejects with an AbortError. */
export const dismissQuestion = (toolCallId: string) => {
  if (pending.has(toolCallId)) {
    rejectLocal(
      toolCallId,
      new DOMException("The user dismissed the question.", "AbortError"),
    );
    return;
  }
  void emit(DISMISS_EVENT, { source, toolCallId }).catch(() => {});
};

// The running window resolves answers/dismissals forwarded from a mirror.
void listen<{ source: string; toolCallId: string; answers: string[][] }>(
  ANSWER_EVENT,
  (event) => {
    const payload = event.payload;
    if (payload?.source === source || !payload?.toolCallId) return;
    resolveLocal(payload.toolCallId, payload.answers ?? []);
  },
).catch(() => {});
void listen<{ source: string; toolCallId: string }>(DISMISS_EVENT, (event) => {
  const payload = event.payload;
  if (payload?.source === source || !payload?.toolCallId) return;
  rejectLocal(
    payload.toolCallId,
    new DOMException("The user dismissed the question.", "AbortError"),
  );
}).catch(() => {});

const formatOutput = (
  questions: readonly QuestionPrompt[],
  answers: readonly string[][],
): string => {
  const formatted = questions
    .map(
      (question, index) =>
        `"${question.question}"="${
          answers[index]?.length ? answers[index].join(", ") : "Unanswered"
        }"`,
    )
    .join(", ");
  return `User has answered your questions: ${formatted}. You can now continue with the user's answers in mind.`;
};

const aborted = () =>
  new DOMException("The question was cancelled.", "AbortError");

export const createQuestionTool = () =>
  tool({
    description: QUESTION_TOOL_DESCRIPTION,
    inputSchema: jsonSchema<QuestionArgs>({
      type: "object",
      properties: {
        questions: {
          type: "array",
          description: "Questions to ask the user (1-4).",
          items: {
            type: "object",
            properties: {
              header: { type: "string", description: "Very short label." },
              question: {
                type: "string",
                description: "The complete question to ask.",
              },
              multiple: {
                type: "boolean",
                description: "Allow selecting more than one option.",
              },
              options: {
                type: "array",
                description:
                  "The choices. A free-form answer is always available, so do not add an 'Other' option. Put a recommended choice first with '(Recommended)' in its label.",
                items: {
                  type: "object",
                  properties: {
                    label: {
                      type: "string",
                      description: "Concise choice text.",
                    },
                    description: {
                      type: "string",
                      description: "What this choice means.",
                    },
                  },
                  required: ["label"],
                },
              },
            },
            required: ["question", "options"],
          },
        },
      },
      required: ["questions"],
    }),
    toModelOutput: ({ output }) => toolResultValue(output),
    execute: async (
      args,
      { toolCallId, abortSignal },
    ): Promise<QuestionResult> => {
      const questions = args.questions ?? [];
      if (!questions.length)
        return {
          answers: [],
          content: [{ type: "text", text: "No questions were asked." }],
        };
      let onAbort: (() => void) | undefined;
      try {
        const answers = await new Promise<string[][]>((resolve, reject) => {
          pending.set(toolCallId, { resolve, reject });
          emitLocal();
          onAbort = () => {
            if (pending.delete(toolCallId)) {
              emitLocal();
              reject(aborted());
            }
          };
          if (abortSignal?.aborted) {
            onAbort();
            return;
          }
          abortSignal?.addEventListener("abort", onAbort, { once: true });
        });
        return {
          answers,
          content: [{ type: "text", text: formatOutput(questions, answers) }],
        };
      } finally {
        if (onAbort) abortSignal?.removeEventListener("abort", onAbort);
        pending.delete(toolCallId);
      }
    },
  });
