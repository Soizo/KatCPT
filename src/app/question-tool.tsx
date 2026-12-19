/* oxlint-disable react/only-export-components -- The renderer ships beside its tool entry. */
import { useState } from "react";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { MessageCircleQuestionIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { paper, pressable } from "@/components/assistant-ui/elements/surfaces";
import {
  answerQuestion,
  dismissQuestion,
  type QuestionArgs,
  type QuestionPrompt,
  type QuestionResult,
} from "./question";

/** The interactive form, in the registry's approval-question style: stock
 * Button options (filled when chosen), a free-form textarea always available,
 * then Send / Dismiss. */
function QuestionForm({
  toolCallId,
  questions,
}: {
  toolCallId: string;
  questions: readonly QuestionPrompt[];
}) {
  const { t } = useTranslation();
  const [selected, setSelected] = useState<string[][]>(() =>
    questions.map(() => []),
  );
  const [typed, setTyped] = useState<string[]>(() => questions.map(() => ""));

  const toggle = (index: number, label: string, multiple: boolean) =>
    setSelected((current) => {
      const next = current.map((list) => [...list]);
      const chosen = next[index] ?? [];
      if (multiple) {
        const at = chosen.indexOf(label);
        if (at >= 0) chosen.splice(at, 1);
        else chosen.push(label);
      } else {
        next[index] = chosen.includes(label) ? [] : [label];
      }
      return next;
    });

  const answerFor = (index: number): string[] => {
    const own = typed[index]?.trim();
    const picked = selected[index] ?? [];
    return own ? [...picked, own] : [...picked];
  };
  const complete =
    questions.length > 0 &&
    questions.every((_, index) => answerFor(index).length > 0);
  const send = () => {
    if (!complete) return;
    answerQuestion(
      toolCallId,
      questions.map((_, index) => answerFor(index)),
    );
  };

  return (
    <div
      data-slot="aui_question-tool"
      className={cn("my-2 flex flex-col gap-3 rounded-xl px-3 py-3", paper)}
    >
      <div className="flex items-center gap-2">
        <MessageCircleQuestionIcon className="text-muted-foreground size-3.5 shrink-0" />
        <span className="text-foreground text-xs font-medium">
          {t("question.title")}
        </span>
      </div>
      {questions.map((question, index) => {
        const chosen = selected[index] ?? [];
        const described =
          question.options?.some((option) => option.description) ?? false;
        return (
          <div
            key={index}
            role="group"
            aria-label={question.question}
            className="flex flex-col gap-2"
          >
            <p className="text-foreground whitespace-pre-line text-sm">
              {question.header ? (
                <span className="text-muted-foreground me-1.5 text-xs font-medium uppercase">
                  {question.header}
                </span>
              ) : null}
              {question.question}
            </p>
            {question.options && question.options.length > 0 ? (
              <div
                className={cn(
                  "flex gap-2",
                  described
                    ? "flex-col items-stretch"
                    : "flex-wrap items-center",
                )}
              >
                {question.options.map((option) => {
                  const pressed = chosen.includes(option.label);
                  return (
                    <Button
                      key={option.label}
                      size="sm"
                      variant={pressed ? "default" : "outline"}
                      className={cn(
                        "rounded-xl",
                        pressable,
                        described &&
                          "h-auto flex-col items-start gap-0.5 py-2 text-start whitespace-normal",
                      )}
                      aria-pressed={pressed}
                      onClick={() =>
                        toggle(index, option.label, question.multiple === true)
                      }
                      data-slot="aui_question-option"
                    >
                      <span>{option.label}</span>
                      {option.description ? (
                        <span className="text-xs font-normal opacity-80">
                          {option.description}
                        </span>
                      ) : null}
                    </Button>
                  );
                })}
              </div>
            ) : null}
            <Textarea
              value={typed[index] ?? ""}
              onChange={(event) =>
                setTyped((current) =>
                  current.map((value, i) =>
                    i === index ? event.target.value : value,
                  ),
                )
              }
              aria-label={question.question}
              placeholder={t("question.customPlaceholder")}
              data-slot="aui_question-custom-input"
            />
          </div>
        );
      })}
      <div className="flex items-center gap-2">
        <Button
          size="sm"
          className={pressable}
          onClick={send}
          disabled={!complete}
          data-slot="aui_question-submit"
        >
          {t("question.submit")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          className={pressable}
          onClick={() => dismissQuestion(toolCallId)}
          data-slot="aui_question-dismiss"
        >
          {t("question.dismiss")}
        </Button>
      </div>
    </div>
  );
}

/** The settled card: each question with the answers the person gave. */
function QuestionAnswered({
  questions,
  answers,
}: {
  questions: readonly QuestionPrompt[];
  answers: readonly string[][];
}) {
  const { t } = useTranslation();
  return (
    <div
      data-slot="aui_question-tool"
      className={cn("my-2 flex flex-col gap-2 rounded-xl px-3 py-2", paper)}
    >
      <div className="flex items-center gap-2">
        <MessageCircleQuestionIcon className="text-muted-foreground size-3.5 shrink-0" />
        <span className="text-foreground text-xs font-medium">
          {t("question.answered")}
        </span>
      </div>
      {questions.map((question, index) => (
        <p key={index} className="text-foreground whitespace-pre-line text-xs">
          <span className="text-muted-foreground">
            {question.header ?? question.question}
          </span>{" "}
          ·{" "}
          {answers[index]?.length
            ? answers[index].join(", ")
            : t("question.unanswered")}
        </p>
      ))}
    </div>
  );
}

function QuestionToolUI({
  args,
  result,
  isError,
  status,
  toolCallId,
}: ToolCallMessagePartProps<QuestionArgs, QuestionResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;
  const questions = args.questions ?? [];
  if (result)
    return <QuestionAnswered questions={questions} answers={result.answers} />;
  if (isError)
    return (
      <p
        data-slot="aui_question-tool"
        className="text-muted-foreground my-2 px-1 text-xs"
      >
        {t("question.dismissed")}
      </p>
    );
  // Render while the tool runs, not from a window-local pending flag: a mirror
  // window imports the running tool-call and shows the same form. Answering
  // routes to the window that owns the paused execute.
  const running =
    status.type === "running" || status.type === "requires-action";
  if (running && questions.length > 0)
    return (
      <QuestionForm
        key={toolCallId}
        toolCallId={toolCallId}
        questions={questions}
      />
    );
  return (
    <p
      data-slot="aui_question-tool"
      className="text-muted-foreground my-2 px-1 text-xs"
    >
      {t("question.waiting")}
    </p>
  );
}

export const questionToolkit: Toolkit = {
  question: {
    type: "backend",
    display: "standalone",
    render: QuestionToolUI,
  },
};
