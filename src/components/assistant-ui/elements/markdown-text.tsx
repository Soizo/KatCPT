"use client";

import { useTranslation } from "react-i18next";

import "@assistant-ui/react-markdown/styles/dot.css";
import "katex/dist/katex.min.css";

import {
  type CodeHeaderProps,
  MarkdownTextPrimitive,
  type MarkdownTextPrimitiveProps,
  memoizeMarkdownComponents,
  useIsMarkdownCodeBlock,
} from "@assistant-ui/react-markdown";
import {
  type ComponentProps,
  type FC,
  type ReactNode,
  memo,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { TextMessagePartProps } from "@assistant-ui/react";
import { CheckIcon, CopyIcon } from "lucide-react";

import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
} from "@/app/markdown-plugins";
import { getEmojiMode, subscribeEmojiMode } from "@/app/emoji-mode";
import { EmojiImage } from "@/app/emoji-image";
import { WorkspaceImage } from "@/app/workspace-image";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { MermaidDiagram } from "@/components/assistant-ui/elements/mermaid-diagram.aui";
import { SyntaxHighlighter } from "@/components/assistant-ui/elements/shiki-highlighter.aui";
import { Checkbox } from "@/components/ui/checkbox";
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard";
import { cn } from "@/lib/utils";

type MarkdownTextProps = Partial<TextMessagePartProps> & {
  components?: Parameters<typeof memoizeMarkdownComponents>[0];
  componentsByLanguage?: MarkdownTextPrimitiveProps["componentsByLanguage"];
};

const isShallowEqual = (
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
) =>
  a !== undefined &&
  b !== undefined &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(b).every((key) => a[key] === b[key]);

const useShallowStable = <T extends Record<string, unknown> | undefined>(
  value: T,
): T => {
  const [stable, setStable] = useState(value);
  if (value !== stable && !isShallowEqual(stable, value)) {
    setStable(value);
    return value;
  }
  return stable;
};

const MarkdownTextImpl: FC<MarkdownTextProps> = ({
  components,
  componentsByLanguage,
}) => {
  // An emoji mode change re-parses: the rehype pass reads the mode store, so
  // the primitive remounts on the rare settings switch.
  const emojiMode = useSyncExternalStore(subscribeEmojiMode, getEmojiMode);
  const stableComponents = useShallowStable(components);
  const stableComponentsByLanguage = useShallowStable(componentsByLanguage);
  const markdownComponents = useMemo(() => {
    if (!stableComponents) return defaultComponents;
    return {
      ...defaultComponents,
      ...memoizeMarkdownComponents(stableComponents),
    };
  }, [stableComponents]);
  const markdownComponentsByLanguage = useMemo(
    () => ({
      mermaid: { SyntaxHighlighter: MermaidDiagram },
      ...stableComponentsByLanguage,
    }),
    [stableComponentsByLanguage],
  );

  return (
    <MarkdownTextPrimitive
      key={emojiMode}
      remarkPlugins={markdownRemarkPlugins}
      rehypePlugins={markdownRehypePlugins}
      className="aui-md"
      components={markdownComponents}
      componentsByLanguage={markdownComponentsByLanguage}
      defer
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const { t } = useTranslation();
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    if (!code || isCopied) return;
    copyToClipboard(code);
  };

  return (
    <div className="aui-code-header-root border-border/50 bg-muted/50 mt-3 flex items-center justify-between rounded-t-xl border border-b-0 px-3.5 py-1.5 text-xs">
      <span className="aui-code-header-language text-muted-foreground font-medium lowercase">
        {language}
      </span>
      <TooltipIconButton tooltip={t("action.copy")} onClick={onCopy}>
        {!isCopied && (
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        )}
        {isCopied && (
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        )}
      </TooltipIconButton>
    </div>
  );
};

const CopyBlockButton: FC<{ value: string; label: string }> = ({
  value,
  label,
}) => {
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  return (
    <span className="absolute end-2 top-2 opacity-0 transition-opacity group-hover/block:opacity-100 focus-within:opacity-100">
      <TooltipIconButton tooltip={label} onClick={() => copyToClipboard(value)}>
        {!isCopied && (
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        )}
        {isCopied && (
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        )}
      </TooltipIconButton>
    </span>
  );
};

const LatexBlock: FC<{
  source: string;
  className?: string;
  children?: ReactNode;
}> = ({ source, className, children }) => {
  const { t } = useTranslation();
  return (
    <span
      className={cn("aui-latex-block group/block relative my-3 block", className)}
    >
      {children}
      <CopyBlockButton value={source} label={t("action.copyLatex")} />
    </span>
  );
};

const MarkdownSpan: FC<ComponentProps<"span">> = ({
  className,
  children,
  ...props
}) => {
  const {
    "data-latex": source,
    ...rest
  } = props as ComponentProps<"span"> & { "data-latex"?: string };
  if (typeof source !== "string") {
    return (
      <span className={className} {...rest}>
        {children}
      </span>
    );
  }
  return (
    <LatexBlock source={source} className={className}>
      {children}
    </LatexBlock>
  );
};

const MarkdownTable: FC<ComponentProps<"table">> = ({
  className,
  children,
  ...props
}) => {
  const { t } = useTranslation();
  const {
    "data-markdown": markdown,
    ...rest
  } = props as ComponentProps<"table"> & { "data-markdown"?: string };
  return (
    <div className="aui-md-table-block group/block relative my-3">
      <div className="aui-md-table-wrapper">
        <table
          className={cn(
            "aui-md-table w-full border-separate border-spacing-0",
            className,
          )}
          {...rest}
        >
          {children}
        </table>
      </div>
      {typeof markdown === "string" && markdown.length > 0 && (
        <CopyBlockButton value={markdown} label={t("action.copyTable")} />
      )}
    </div>
  );
};

const defaultComponents = memoizeMarkdownComponents({
  SyntaxHighlighter,
  h1: ({ className, ...props }) => (
    <h1
      className={cn(
        "aui-md-h1 mt-5 mb-2 scroll-m-20 text-xl font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h2
      className={cn(
        "aui-md-h2 mt-5 mb-2 scroll-m-20 text-lg font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h3
      className={cn(
        "aui-md-h3 mt-4 mb-1.5 scroll-m-20 text-base font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h4
      className={cn(
        "aui-md-h4 mt-3.5 mb-1 scroll-m-20 text-base font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }) => (
    <h5
      className={cn(
        "aui-md-h5 mt-3 mb-1 text-sm font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }) => (
    <h6
      className={cn(
        "aui-md-h6 mt-3 mb-1 text-sm font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }) => (
    <p
      className={cn(
        "aui-md-p my-3 leading-relaxed first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  a: ({ className, ...props }) => (
    <a
      className={cn(
        "aui-md-a text-primary hover:text-primary/80 underline underline-offset-2",
        className,
      )}
      {...props}
    />
  ),
  blockquote: ({ className, ...props }) => (
    <blockquote
      className={cn(
        "aui-md-blockquote border-muted-foreground/30 text-muted-foreground my-3 border-s-2 ps-4",
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        "aui-md-ul marker:text-muted-foreground my-3 ms-5 list-disc [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        "aui-md-ol marker:text-muted-foreground my-3 ms-5 list-decimal [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr
      className={cn("aui-md-hr border-muted-foreground/20 my-3", className)}
      {...props}
    />
  ),
  table: MarkdownTable,
  span: MarkdownSpan,
  th: ({ className, ...props }) => (
    <th
      className={cn(
        "aui-md-th bg-muted px-3 py-1.5 text-start font-medium first:rounded-ss-lg last:rounded-se-lg [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      className={cn(
        "aui-md-td border-muted-foreground/20 border-s border-b px-3 py-1.5 text-start last:border-e [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }) => (
    <tr
      className={cn(
        "aui-md-tr m-0 border-b p-0 first:border-t [&:last-child>td:first-child]:rounded-es-lg [&:last-child>td:last-child]:rounded-ee-lg",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }) => (
    <li
      className={cn(
        "aui-md-li leading-relaxed",
        // GFM task lists carry their own checkbox; drop the list marker.
        className?.includes("task-list-item") && "list-none",
        className,
      )}
      {...props}
    />
  ),
  input: ({ className, type, checked, disabled, ...props }) =>
    type === "checkbox" ? (
      <Checkbox
        checked={checked}
        disabled={disabled}
        className={cn(
          "task-list-item-checkbox mr-2 inline-flex align-middle disabled:opacity-100",
          className,
        )}
      />
    ) : (
      <input
        type={type}
        checked={checked}
        disabled={disabled}
        className={className}
        {...props}
      />
    ),
  img: (props) => {
    const { "data-char": char, ...rest } = props as ComponentProps<"img"> & {
      "data-char"?: string;
    };
    return typeof char === "string" ? (
      <EmojiImage char={char} />
    ) : (
      <WorkspaceImage {...rest} />
    );
  },
  del: ({ className, ...props }) => (
    <del
      className={cn("aui-md-del text-muted-foreground line-through", className)}
      {...props}
    />
  ),
  strong: ({ className, ...props }) => (
    <strong
      className={cn("aui-md-strong font-semibold", className)}
      {...props}
    />
  ),
  sup: ({ className, ...props }) => (
    <sup
      className={cn("aui-md-sup [&>a]:text-xs [&>a]:no-underline", className)}
      {...props}
    />
  ),
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        "aui-md-pre border-border/50 bg-muted/30 overflow-x-auto rounded-t-none rounded-b-xl border border-t-0 p-3.5 text-[13px] leading-relaxed",
        className,
      )}
      {...props}
    />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsMarkdownCodeBlock();
    return (
      <code
        className={cn(
          !isCodeBlock &&
            "aui-md-inline-code bg-muted rounded-md px-1.5 py-0.5 font-mono text-[0.85em]",
          className,
        )}
        {...props}
      />
    );
  },
  CodeHeader,
});
