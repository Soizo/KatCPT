/** A settings code field: the stock input/textarea stays the source of
 * truth (selection, IME, native undo, form semantics) while a Shiki mirror
 * behind it paints the tokens using markdown's shared code themes. */

import { useRef, useState, type FC, type UIEvent } from "react";
import { useShikiHighlighter } from "react-shiki/core";
import type { HighlighterCore } from "shiki/core";
import {
  defaultCodeTheme,
  useEngineHighlighter,
} from "@/components/assistant-ui/elements/shiki-highlighter";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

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

const mirrorChrome = cn(
  "pointer-events-none absolute inset-0 overflow-hidden",
  "[&_pre]:m-0! [&_pre]:bg-transparent! [&_pre]:p-0!",
  "[&_pre]:font-[inherit] [&_pre]:whitespace-pre-wrap [&_pre]:break-words",
);

const plainMirror = "whitespace-pre-wrap break-words font-[inherit]";

export type CodeInputProps = {
  value: string;
  onChange: (value: string) => void;
  language: string;
  multiline?: boolean;
  className?: string;
  id?: string;
  "aria-label"?: string;
  placeholder?: string;
  spellCheck?: boolean;
  readOnly?: boolean;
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
  "data-slot": dataSlot,
}) => {
  const mirrorRef = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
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
    if (mirror) mirror.scrollTop = event.currentTarget.scrollTop;
    if (mirror) mirror.scrollLeft = event.currentTarget.scrollLeft;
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
    "rounded-none! border-0! bg-transparent! text-transparent shadow-none focus-visible:border-0! focus-visible:ring-0! placeholder:text-muted-foreground",
    multiline
      ? "field-sizing-fixed relative block w-full px-3 py-3"
      : "h-full w-full px-3",
    className,
  );

  const shared = {
    id,
    "aria-label": ariaLabel,
    placeholder,
    spellCheck,
    readOnly,
    disabled: readOnly,
    value,
    onChange: (
      event: React.ChangeEvent<HTMLTextAreaElement | HTMLInputElement>,
    ) => onChange(event.currentTarget.value),
    onScroll: syncScroll,
    className: controlClass,
    onCompositionStart: () => setComposing(true),
    onCompositionEnd: () => setComposing(false),
    onBlur: () => setComposing(false),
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
        <Textarea {...shared} />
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
      <Input {...shared} data-slot="input-group-control" />
    </div>
  );
};
