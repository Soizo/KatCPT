/** Model-facing interactive question tool (the opencode / Claude Code pattern):
 * the run pauses while the person picks options or types an answer, then the
 * answers flow back to the model and the run resumes. The execute awaits a
 * per-call promise that the renderer resolves; a Stop or dismiss rejects it so
 * the run never hangs on an unanswered question. */

import { jsonSchema, tool } from "ai";
import i18n from "./i18n";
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
const emit = () => {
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

/** Whether any question is awaiting an answer; the thread indicator swaps to a
 * breathing question mark while true. A stable primitive snapshot. */
export const hasPendingQuestion = (): boolean => pending.size > 0;

/** The renderer submits the person's answers here; the paused execute resumes. */
export const answerQuestion = (toolCallId: string, answers: string[][]) => {
  const entry = pending.get(toolCallId);
  if (!entry) return;
  pending.delete(toolCallId);
  emit();
  entry.resolve(answers);
};

/** Dismissing cancels the question; the execute rejects with an AbortError. */
export const dismissQuestion = (toolCallId: string) => {
  const entry = pending.get(toolCallId);
  if (!entry) return;
  pending.delete(toolCallId);
  emit();
  entry.reject(
    new DOMException("The user dismissed the question.", "AbortError"),
  );
};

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
    description: i18n.t("question.toolDescription"),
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
          emit();
          onAbort = () => {
            if (pending.delete(toolCallId)) {
              emit();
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
