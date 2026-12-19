/* oxlint-disable react/only-export-components -- The renderer ships beside its tool entry. */
import { useState, useSyncExternalStore } from "react";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { CheckIcon, MessageCircleQuestionIcon, XIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { mono, paper } from "@/components/assistant-ui/elements/surfaces";
import {
  answerQuestion,
  dismissQuestion,
  isQuestionPending,
  subscribeQuestions,
  type QuestionArgs,
  type QuestionPrompt,
  type QuestionResult,
} from "./question";

/** The interactive form: one block per question, options as selectable rows,
 * a free-form answer always available, then Submit / Dismiss. */
function QuestionForm({
  toolCallId,
  questions,
}: {
  toolCallId: string;
  questions: readonly QuestionPrompt[];
}) {
  const { t } = useTranslation();
  const [selections, setSelections] = useState<string[][]>(() =>
    questions.map(() => []),
  );
  const [custom, setCustom] = useState<string[]>(() => questions.map(() => ""));
  const [customOn, setCustomOn] = useState<boolean[]>(() =>
    questions.map(() => false),
  );

  const answersFor = (index: number): string[] => {
    const picked = selections[index] ?? [];
    const own = customOn[index] ? (custom[index] ?? "").trim() : "";
    return own ? [...picked, own] : [...picked];
  };
  const ready = questions.every((_, index) => answersFor(index).length > 0);

  const toggle = (index: number, label: string, multiple: boolean) => {
    setSelections((current) => {
      const next = current.map((list) => [...list]);
      const list = next[index] ?? [];
      if (multiple) {
        const at = list.indexOf(label);
        if (at >= 0) list.splice(at, 1);
        else list.push(label);
      } else {
        next[index] = list.includes(label) ? [] : [label];
      }
      return next;
    });
    // Picking an option leaves the free-form field; typing your own answer is
    // a separate, additive choice for multi-select.
    if (!multiple)
      setCustomOn((current) =>
        current.map((v, i) => (i === index ? false : v)),
      );
  };

  const submit = () => {
    if (!ready) return;
    answerQuestion(
      toolCallId,
      questions.map((_, index) => answersFor(index)),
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
        const multiple = question.multiple === true;
        const picked = selections[index] ?? [];
        return (
          <div key={index} className="flex flex-col gap-1.5">
            <p className="text-foreground text-sm">{question.question}</p>
            <div className="flex flex-col gap-1">
              {(question.options ?? []).map((option) => {
                const selected = picked.includes(option.label);
                return (
                  <Button
                    key={option.label}
                    type="button"
                    variant="outline"
                    size="sm"
                    aria-pressed={selected}
                    onClick={() => toggle(index, option.label, multiple)}
                    className={cn(
                      "h-auto justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left",
                      selected && "border-foreground/40 bg-foreground/[0.06]",
                    )}
                    data-slot="aui_question-option"
                  >
                    <span
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-full border",
                        selected
                          ? "border-foreground bg-foreground text-background"
                          : "border-muted-foreground/40",
                      )}
                    >
                      {selected && <CheckIcon className="size-3" />}
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="text-foreground text-xs font-medium">
                        {option.label}
                      </span>
                      {option.description && (
                        <span className="text-muted-foreground text-xs">
                          {option.description}
                        </span>
                      )}
                    </span>
                  </Button>
                );
              })}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-pressed={customOn[index]}
                onClick={() =>
                  setCustomOn((current) =>
                    current.map((v, i) => (i === index ? !v : v)),
                  )
                }
                className="h-auto justify-start gap-2 rounded-lg px-2.5 py-1.5 text-left"
                data-slot="aui_question-custom-toggle"
              >
                <span className="text-muted-foreground text-xs">
                  {t("question.custom")}
                </span>
              </Button>
              {customOn[index] && (
                <Textarea
                  value={custom[index] ?? ""}
                  onChange={(event) =>
                    setCustom((current) =>
                      current.map((v, i) =>
                        i === index ? event.target.value : v,
                      ),
                    )
                  }
                  placeholder={t("question.customPlaceholder")}
                  className="min-h-16 text-sm"
                  data-slot="aui_question-custom-input"
                />
              )}
            </div>
          </div>
        );
      })}
      <div className="flex items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!ready}
          onClick={submit}
          data-slot="aui_question-submit"
        >
          {t("question.submit")}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => dismissQuestion(toolCallId)}
          data-slot="aui_question-dismiss"
        >
          <XIcon className="size-3.5" />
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
        <div key={index} className="text-xs">
          <p className="text-foreground">{question.question}</p>
          <p className={cn(mono, "text-muted-foreground mt-0.5")}>
            {answers[index]?.length
              ? answers[index].join(", ")
              : t("question.unanswered")}
          </p>
        </div>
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
  const pending = useSyncExternalStore(subscribeQuestions, () =>
    isQuestionPending(toolCallId),
  );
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
  if (pending)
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
