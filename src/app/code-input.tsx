/** A settings code field, built on CodeMirror 6. The editor owns the text,
 *  so IME composition, selection and undo are native — no mirror overlay to
 *  keep in sync. Token colors read the `--katcpt-code-*` variables from
 *  `overrides.css`, so a theme switch is a CSS change, not a restyle. */

import { useEffect, useRef, type FC } from "react";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  LanguageSupport,
  StreamLanguage,
  syntaxHighlighting,
} from "@codemirror/language";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  keymap,
  placeholder as editorPlaceholder,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { regexStreamParser } from "./code-regex";
import { cn } from "@/lib/utils";

const languageExtensions = (language: string): Extension => {
  switch (language) {
    case "javascript":
      return javascript();
    case "typescript":
      return javascript({ typescript: true });
    case "regex":
      return new LanguageSupport(StreamLanguage.define(regexStreamParser));
    default:
      return [];
  }
};

/** A restrained palette for a settings field, not an IDE: identifiers and
 *  literals stay at the text color; structure carries the token hues. */
const codeTokens = HighlightStyle.define([
  { tag: [tags.keyword, tags.modifier], color: "var(--katcpt-code-keyword)" },
  { tag: [tags.string, tags.escape], color: "var(--katcpt-code-string)" },
  { tag: tags.number, color: "var(--katcpt-code-number)" },
  {
    tag: [tags.lineComment, tags.blockComment],
    color: "var(--katcpt-code-comment)",
  },
  {
    tag: [tags.operator, tags.punctuation, tags.bracket],
    color: "var(--katcpt-code-punctuation)",
  },
  {
    tag: [tags.className, tags.typeName, tags.tagName],
    color: "var(--katcpt-code-tag)",
  },
]);

/** Everything visual keys off app variables, so light/dark needs no second
 *  theme and the field chrome stays with the wrapper's Tailwind classes. */
const fieldTheme = EditorView.theme({
  "&": { height: "100%", backgroundColor: "transparent", color: "inherit" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "inherit", lineHeight: "inherit" },
  ".cm-content": { caretColor: "var(--color-foreground)", outline: "none" },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--color-foreground)",
  },
  ".cm-placeholder": { color: "var(--color-muted-foreground)" },
});

/** Multiline repeats the old textarea: wrap, and pad like `px-3 py-3`. */
const multilineTheme = EditorView.theme({
  ".cm-scroller": { padding: "0.75rem" },
});

/** Single line repeats the old input: no wrap, vertically centered (the
 *  base theme pins `flex-start !important`, so the override must pin too). */
const singleLineTheme = EditorView.theme({
  ".cm-scroller": { alignItems: "center !important" },
});

export type CodeInputProps = {
  value: string;
  onChange: (value: string) => void;
  /** The grammar to highlight: "typescript", "javascript" or "regex". */
  language: string;
  /** Multiline grows a wrapping editor; single line never takes a newline. */
  multiline?: boolean;
  /** Applied to the wrapper; the editor inherits its font and metrics. */
  className?: string;
  id?: string;
  "aria-label"?: string;
  placeholder?: string;
  spellCheck?: boolean;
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
  "data-slot": dataSlot,
}) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const latestValue = useRef(value);
  latestValue.current = value;
  const latestOnChange = useRef(onChange);
  latestOnChange.current = onChange;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const extensions: Extension[] = [
      history(),
      indentOnInput(),
      bracketMatching(),
      syntaxHighlighting(codeTokens),
      keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
      fieldTheme,
      languageExtensions(language),
      EditorView.contentAttributes.of({
        spellcheck: spellCheck ? "true" : "false",
        ...(id ? { id } : null),
        ...(ariaLabel ? { "aria-label": ariaLabel } : null),
        // The group's focus ring keys off this slot, like InputGroupInput.
        ...(multiline ? null : { "data-slot": "input-group-control" }),
      }),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          latestOnChange.current(update.state.doc.toString());
        }
      }),
    ];
    if (placeholder) extensions.push(editorPlaceholder(placeholder));
    extensions.push(
      multiline
        ? [EditorView.lineWrapping, multilineTheme]
        : [
            singleLineTheme,
            EditorView.domEventHandlers({
              keydown: (event) => {
                if (event.isComposing || event.key !== "Enter") return false;
                event.preventDefault();
                return true;
              },
            }),
          ],
    );
    const view = new EditorView({
      parent: host,
      state: EditorState.create({ doc: latestValue.current, extensions }),
    });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [multiline, language, id, ariaLabel, placeholder, spellCheck]);

  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const doc = view.state.doc;
    if (doc.toString() === value) return;
    view.dispatch({ changes: { from: 0, to: doc.length, insert: value } });
  }, [value]);

  // A label's native activation only forwards to form controls; the content
  // element is not labelable, so forward the click to the editor by hand.
  useEffect(() => {
    if (!id) return;
    const label = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (!label) return;
    const onClick = () => viewRef.current?.focus();
    label.addEventListener("click", onClick);
    return () => label.removeEventListener("click", onClick);
  }, [id]);

  if (multiline) {
    return (
      <div
        data-slot={dataSlot}
        className={cn(
          "relative w-full overflow-hidden rounded-2xl border border-transparent bg-input/50",
          "transition-[color,box-shadow,background-color]",
          "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30",
          className,
        )}
      >
        <div ref={hostRef} className="absolute inset-0" />
      </div>
    );
  }

  return (
    <div
      data-slot={dataSlot}
      className={cn("relative min-w-0 flex-1 self-stretch", className)}
    >
      <div ref={hostRef} className="absolute inset-0 overflow-hidden px-3" />
    </div>
  );
};
