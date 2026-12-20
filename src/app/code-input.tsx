/** A settings code field: the native textarea/input stays the source of
 *  truth (selection, IME, undo, form semantics) while a Shiki mirror behind
 *  it paints the tokens — the same themes as markdown code blocks, from one
 *  shared constant. Prism-based editor dependencies cannot share the Shiki
 *  themes, so the mirror is a thin overlay on the existing highlighter
 *  instead. */

import { useRef, useState, type FC, type UIEvent } from "react";
import { useShikiHighlighter } from "react-shiki/core";
import type { HighlighterCore } from "shiki/core";
import {
  defaultCodeTheme,
  useEngineHighlighter,
} from "@/components/assistant-ui/elements/shiki-highlighter";
import { cn } from "@/lib/utils";
import { useFieldHistory } from "./field-history";

/** The highlighted tokens; mounted only once the engine's highlighter is
 *  ready so react-shiki/core never falls back to another engine. */
const HighlightedMirror: FC<{
  code: string;
  language: string;
  highlighter: HighlighterCore;
}> = ({ code, language, highlighter }) => {
  const highlighted = useShikiHighlighter(code, language, defaultCodeTheme, {
    defaultColor: "light-dark()",
    highlighter,
    delay: 150,
  });
  return <>{highlighted ?? code}</>;
};

/** Shiki's pre must inherit the field's metrics and lose its own chrome;
 *  wrapping matches the native control so tokens never drift off glyphs. */
const mirrorChrome = cn(
  "pointer-events-none absolute inset-0 overflow-hidden",
  "[&_pre]:m-0! [&_pre]:bg-transparent! [&_pre]:p-0!",
  "[&_pre]:font-[inherit] [&_pre]:whitespace-pre-wrap [&_pre]:break-words",
);

const plainMirror = "whitespace-pre-wrap break-words font-[inherit]";

export type CodeInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** A bundled Shiki language id, e.g. "typescript" or "regex". */
  language: string;
  /** Multiline renders a textarea; single line an input (Enter never inserts
   *  a newline, the native control keeps its form semantics). */
  multiline?: boolean;
  /** Applied to the control AND the mirror so their metrics stay identical. */
  className?: string;
  id?: string;
  "aria-label"?: string;
  placeholder?: string;
  spellCheck?: boolean;
  /** Locks the field (e.g. while an external editor owns the text). */
  readOnly?: boolean;
  /** Enables undo/redo under this field key (see field-history.ts). */
  historyKey?: string;
  "data-slot"?: string;
};

export const CodeInput: FC<CodeInputProps> = ({
  value,
  onChange,
  language,
  multiline = false,
  className,
  id,
  "aria-label": ariaLabel,
  placeholder,
  spellCheck = false,
  readOnly = false,
  historyKey,
  "data-slot": dataSlot,
}) => {
  const mirrorRef = useRef<HTMLDivElement>(null);
  // During IME composition the composing text must be visible: the control
  // paints it opaquely and the mirror steps out until composition ends.
  const [composing, setComposing] = useState(false);
  const history = useFieldHistory(historyKey ?? null, value, onChange);
  const highlighter = useEngineHighlighter("javascript", {
    code: value,
    language,
    theme: defaultCodeTheme,
    options: {},
  });

  const syncScroll = (
    event: UIEvent<HTMLTextAreaElement | HTMLInputElement>,
  ) => {
    const mirror = mirrorRef.current;
    if (!mirror) return;
    mirror.scrollTop = event.currentTarget.scrollTop;
    mirror.scrollLeft = event.currentTarget.scrollLeft;
  };

  const mirror = (
    <div
      ref={mirrorRef}
      aria-hidden
      className={cn(
        mirrorChrome,
        multiline ? "px-3 py-3" : "flex items-center px-3",
        className,
      )}
      style={composing ? { visibility: "hidden" } : undefined}
    >
      {highlighter ? (
        <HighlightedMirror
          code={value}
          language={language}
          highlighter={highlighter}
        />
      ) : (
        <pre className={cn(plainMirror, !multiline && "whitespace-pre")}>
          {value}
        </pre>
      )}
    </div>
  );

  const controlClass = cn(
    "bg-transparent text-transparent caret-foreground outline-none placeholder:text-muted-foreground",
    multiline ? "relative block w-full px-3 py-3" : "h-full w-full px-3",
    className,
  );
  const controlStyle = composing
    ? { color: "var(--color-foreground)" }
    : undefined;
  const composition = {
    onCompositionStart: () => {
      setComposing(true);
      history.onCompositionStart();
    },
    onCompositionEnd: (
      event: Parameters<typeof history.onCompositionEnd>[0],
    ) => {
      setComposing(false);
      history.onCompositionEnd(event);
    },
    onBlur: () => {
      setComposing(false);
      history.onBlur();
    },
  };

  if (multiline) {
    return (
      <div
        className={cn(
          "relative w-full rounded-2xl border border-transparent bg-input/50 transition-[color,box-shadow,background-color] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30",
          readOnly && "pointer-events-none opacity-60 grayscale",
        )}
        data-slot={dataSlot}
      >
        {mirror}
        <textarea
          id={id}
          aria-label={ariaLabel}
          placeholder={placeholder}
          spellCheck={spellCheck}
          readOnly={readOnly}
          disabled={readOnly}
          value={value}
          onChange={history.onChange}
          onKeyDown={history.onKeyDown}
          onScroll={syncScroll}
          className={controlClass}
          style={controlStyle}
          {...composition}
        />
      </div>
    );
  }

  return (
    <div
      className={cn(
        "relative min-w-0 flex-1 self-stretch",
        readOnly && "pointer-events-none opacity-60 grayscale",
      )}
      data-slot={dataSlot}
    >
      {mirror}
      {/* The group's focus ring keys off this slot, like InputGroupInput. */}
      <input
        id={id}
        data-slot="input-group-control"
        aria-label={ariaLabel}
        placeholder={placeholder}
        spellCheck={spellCheck}
        readOnly={readOnly}
        disabled={readOnly}
        value={value}
        onChange={history.onChange}
        onKeyDown={history.onKeyDown}
        onScroll={syncScroll}
        className={controlClass}
        style={controlStyle}
        {...composition}
      />
    </div>
  );
};
