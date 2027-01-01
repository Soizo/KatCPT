/** Official assistant-ui quote surfaces styled in KatCPT's Luma tokens:
 *  - QuoteSelectionToolbar: SelectionToolbarPrimitive floating button above a
 *    single message's selection; sets composer quote via official primitive.
 *  - ComposerQuoteChip: ComposerPrimitive.Quote card above the input with
 *    official QuoteText and QuoteDismiss.
 *  - MessageQuoteBlock: MessagePrimitive.Quote card on sent user messages with
 *    expand/collapse for long quotes and jump-to-source when available.
 *  All read/write QuoteInfo { text, messageId } — never composer draft text. */

import { useState, type FC } from "react";
import {
  ComposerPrimitive,
  MessagePrimitive,
  SelectionToolbarPrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import { useTranslation } from "react-i18next";
import {
  ArrowUpRightIcon,
  ChevronDownIcon,
  QuoteIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button";
import { requestRevealQuote } from "./reveal-message";
import { focusComposerSoon, messageIdOfNode, quoteDisplayText } from "./quote";
import { writeQuote } from "./quote-target";

export const QuoteSelectionToolbar: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  return (
    <SelectionToolbarPrimitive.Root
      data-slot="aui_app-selection-toolbar"
      className="bg-popover text-popover-foreground flex items-center rounded-full border border-border/60 p-0.5 shadow-lg dark:bg-popover"
    >
      <SelectionToolbarPrimitive.Quote
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-slot="aui_app-selection-quote"
          />
        }
        onClick={(event) => {
          // Root prevents mousedown default, so the DOM selection is intact;
          // preventDefault stops upstream Quote's thread-composer-only write.
          event.preventDefault();
          const selection = window.getSelection();
          const text = selection?.toString().trim() ?? "";
          if (!text) return;
          const target = writeQuote({
            text,
            messageId: messageIdOfNode(selection?.anchorNode ?? null),
            setThreadQuote: (quote) => aui.thread.composer().setQuote(quote),
          });
          selection?.removeAllRanges();
          focusComposerSoon(target);
        }}
      >
        <QuoteIcon />
        {t("contextMenu.quote")}
      </SelectionToolbarPrimitive.Quote>
    </SelectionToolbarPrimitive.Root>
  );
};

export const ComposerQuoteChip: FC<{ dataSlot?: string }> = ({
  dataSlot = "aui_composer-quote",
}) => {
  const { t } = useTranslation();
  const rawText = useAuiState((s) => s.composer.quote?.text ?? "");
  return (
    <ComposerPrimitive.Quote
      data-slot={dataSlot}
      data-aui-quote-selectable="false"
      className="border-border/60 bg-background flex items-start gap-2 rounded-xl border px-3 py-2 text-xs shadow-xs select-none"
    >
      <QuoteIcon className="text-muted-foreground mt-0.5 size-3.5 shrink-0" />
      <ComposerPrimitive.QuoteText className="text-foreground/85 line-clamp-3 min-w-0 flex-1 break-words">
        {quoteDisplayText(rawText)}
      </ComposerPrimitive.QuoteText>
      <ComposerPrimitive.QuoteDismiss
        render={
          <TooltipIconButton
            tooltip={t("contextMenu.removeQuote")}
            aria-label={t("contextMenu.removeQuote")}
            className="text-muted-foreground -mt-1 -me-1 shrink-0"
          />
        }
      >
        <XIcon className="size-3.5" />
      </ComposerPrimitive.QuoteDismiss>
    </ComposerPrimitive.Quote>
  );
};

const LONG_QUOTE_CHARS = 240;

const MessageQuoteCard: FC<{ text: string; messageId: string }> = ({
  text,
  messageId,
}) => {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const displayText = quoteDisplayText(text);
  const long = displayText.length > LONG_QUOTE_CHARS;
  const sessionId = useAuiState(
    (s) => s.threadListItem?.remoteId ?? s.threadListItem?.id,
  );
  const canReveal = useAuiState(
    (s) =>
      messageId.length > 0 &&
      sessionId !== undefined &&
      s.thread.messages.some((m) => m.id === messageId),
  );
  const reveal = () => {
    if (canReveal && sessionId) requestRevealQuote(sessionId, messageId, text);
  };

  return (
    <div
      data-slot="aui_user-message-quote"
      data-aui-quote-selectable="false"
      className="bg-muted/40 text-muted-foreground flex w-fit max-w-full items-start gap-2 rounded-xl border border-border/50 py-1.5 ps-3 pe-1.5 text-xs select-none"
    >
      <QuoteIcon className="mt-0.5 size-3 shrink-0 opacity-70" />
      <div
        className={
          expanded ? "min-w-0 break-words" : "line-clamp-3 min-w-0 break-words"
        }
      >
        {displayText}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {canReveal && (
          <TooltipIconButton
            tooltip={t("contextMenu.quoteSource")}
            aria-label={t("contextMenu.quoteSource")}
            className="size-5"
            onClick={reveal}
          >
            <ArrowUpRightIcon className="size-3" />
          </TooltipIconButton>
        )}
        {long && (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={
              expanded
                ? t("contextMenu.collapseQuote")
                : t("contextMenu.expandQuote")
            }
            aria-expanded={expanded}
            className="size-5"
            onClick={() => setExpanded((value) => !value)}
          >
            <ChevronDownIcon
              className={
                expanded ? "size-3 rotate-180 transition-transform" : "size-3"
              }
            />
          </Button>
        )}
      </div>
    </div>
  );
};

export const MessageQuoteBlock: FC = () => (
  <MessagePrimitive.Quote>
    {({ text, messageId }) => (
      <MessageQuoteCard text={text} messageId={messageId ?? ""} />
    )}
  </MessagePrimitive.Quote>
);
