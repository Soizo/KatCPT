/* oxlint-disable react/only-export-components -- The renderer ships beside its toolkit entry. */
/** Rich Gmail tool cards: thread lists, readable message/draft bodies, label
 * chips and filter summaries with Open in Gmail links. Uses the pure parser
 * in gmail-card-data.ts and still renders legacy `{ output: string }` results. */

import { ExternalLink, Paperclip } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import { Button } from "@/components/ui/button";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemHeader,
  ItemTitle,
} from "@/components/ui/item";
import {
  ShimmerLabel,
  field,
  mono,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import { ToolCard } from "./tool-card";
import { GmailIcon } from "./gmail-icon";
import { openExternal } from "./external-link";
import type { GmailAccountInfo, GmailArgs, GmailToolResult } from "./gmail";
import {
  parseGmailCardModel,
  shortMailDate,
  type AttachmentSummary,
  type DraftSummary,
  type GmailCardModel,
  type MessageSummary,
} from "./gmail-card-data";

const ACTION_LABEL_KEYS: Record<GmailArgs["action"], string> = {
  search_threads: "gmail.actionSearch",
  get_thread: "gmail.actionThread",
  get_message: "gmail.actionMessage",
  list_labels: "gmail.actionLabels",
  list_drafts: "gmail.actionDrafts",
  get_draft: "gmail.actionDraft",
  list_filters: "gmail.actionFilters",
};

function OpenInGmail({ url }: { url?: string }) {
  const { t } = useTranslation();
  if (!url) return null;
  return (
    <Button
      variant="ghost"
      size="xs"
      onClick={() => openExternal(url)}
      className="shrink-0"
    >
      {t("gmail.openInGmail")}
      <ExternalLink />
    </Button>
  );
}

function UnreadBadge() {
  const { t } = useTranslation();
  return (
    <span
      className={cn(
        field,
        "text-muted-foreground rounded-full px-1.5 py-0.5 text-[11px] font-normal",
      )}
    >
      {t("gmail.unread")}
    </span>
  );
}

function AttachmentChips({
  attachments,
  attachmentCount,
}: {
  attachments: AttachmentSummary[];
  attachmentCount: number;
}) {
  const { t } = useTranslation();
  if (attachmentCount === 0) return null;
  const names =
    attachments.length > 0
      ? attachments.map((a) => a.filename || t("gmail.attachment"))
      : Array.from({ length: attachmentCount }, () => t("gmail.attachment"));
  return (
    <div className="flex flex-wrap gap-1.5 pt-1">
      {names.map((name, index) => (
        <span
          key={`${name}-${index}`}
          title={attachments[index]?.mimeType}
          className={cn(
            field,
            "text-muted-foreground inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs",
          )}
        >
          <Paperclip className="size-3 shrink-0" />
          <span className="max-w-64 truncate">{name}</span>
        </span>
      ))}
    </div>
  );
}

function MessageCard({
  message,
  fallbackUrl,
}: {
  message: MessageSummary;
  fallbackUrl?: string;
}) {
  const { t } = useTranslation();
  return (
    <Item
      role="listitem"
      variant="muted"
      size="sm"
      className="items-start"
      data-slot="aui_gmail-message-item"
    >
      <ItemContent className="min-w-0 gap-1.5">
        <ItemHeader>
          <ItemTitle className="min-w-0 flex-1 line-clamp-2">
            {message.unread && <UnreadBadge />}
            {message.subject || t("gmail.noSubject")}
          </ItemTitle>
          <span className="text-muted-foreground shrink-0 text-xs">
            {shortMailDate(message.date)}
          </span>
        </ItemHeader>
        {message.sender && (
          <ItemDescription className="line-clamp-1 text-xs">
            {t("gmail.fromPrefix", { value: message.sender })}
          </ItemDescription>
        )}
        {message.to.length > 0 && (
          <ItemDescription className="line-clamp-1 text-xs">
            {t("gmail.toPrefix", { value: message.to.join(", ") })}
          </ItemDescription>
        )}
        {message.body && (
          <div className="text-foreground/90 max-h-80 overflow-auto pt-1 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {message.body}
          </div>
        )}
        <AttachmentChips
          attachments={message.attachments}
          attachmentCount={message.attachmentCount}
        />
      </ItemContent>
      <ItemActions className="self-end">
        <OpenInGmail url={message.viewUrl ?? fallbackUrl} />
      </ItemActions>
    </Item>
  );
}

function DraftCard({ draft }: { draft: DraftSummary }) {
  const { t } = useTranslation();
  return (
    <Item
      role="listitem"
      variant="muted"
      size="sm"
      className="items-start"
      data-slot="aui_gmail-draft-item"
    >
      <ItemContent className="min-w-0 gap-1">
        <ItemHeader>
          <ItemTitle className="min-w-0 flex-1">
            <span
              className={cn(
                field,
                "text-muted-foreground rounded-full px-1.5 py-0.5 text-[11px] font-normal",
              )}
            >
              {t("gmail.draftTag")}
            </span>
            {draft.subject || t("gmail.noSubject")}
          </ItemTitle>
          <span className="text-muted-foreground shrink-0 text-xs">
            {shortMailDate(draft.date)}
          </span>
        </ItemHeader>
        {draft.to.length > 0 && (
          <ItemDescription className="line-clamp-1 text-xs">
            {t("gmail.toPrefix", { value: draft.to.join(", ") })}
          </ItemDescription>
        )}
        {draft.body && (
          <div className="text-foreground/90 line-clamp-4 pt-0.5 text-sm leading-relaxed break-words whitespace-pre-wrap">
            {draft.body}
          </div>
        )}
      </ItemContent>
      {draft.viewUrl && (
        <ItemActions className="self-end">
          <OpenInGmail url={draft.viewUrl} />
        </ItemActions>
      )}
    </Item>
  );
}

function ModelBody({ model }: { model: GmailCardModel }) {
  const { t } = useTranslation();
  switch (model.kind) {
    case "threads":
      if (model.items.length === 0) {
        return (
          <p className="text-muted-foreground py-1 text-sm">
            {t("gmail.emptyResults")}
          </p>
        );
      }
      return (
        <>
          <ItemGroup className="gap-2" data-slot="aui_gmail-thread-list">
            {model.items.map((thread, index) => (
              <Item
                key={thread.id || index}
                role="listitem"
                variant="muted"
                size="sm"
                data-slot="aui_gmail-thread-item"
              >
                <ItemContent className="min-w-0">
                  <ItemHeader>
                    <ItemTitle className="min-w-0 flex-1 truncate">
                      {thread.subject || t("gmail.noSubject")}
                    </ItemTitle>
                    <span className="text-muted-foreground flex shrink-0 items-center gap-2 text-xs">
                      {thread.hasAttachments && (
                        <Paperclip className="size-3" aria-hidden="true" />
                      )}
                      {thread.messageCount !== undefined &&
                        thread.messageCount > 1 && (
                          <span>
                            {t("gmail.messagesShort", {
                              count: thread.messageCount,
                            })}
                          </span>
                        )}
                      <span>{shortMailDate(thread.date)}</span>
                    </span>
                  </ItemHeader>
                  <div className="flex min-w-0 items-center gap-2">
                    {thread.unread && <UnreadBadge />}
                    {thread.sender && (
                      <ItemDescription className="line-clamp-1 text-xs">
                        {thread.sender}
                      </ItemDescription>
                    )}
                  </div>
                  {thread.snippet && (
                    <ItemDescription className="text-xs">
                      {thread.snippet}
                    </ItemDescription>
                  )}
                </ItemContent>
                <ItemActions>
                  <OpenInGmail url={thread.viewUrl} />
                </ItemActions>
              </Item>
            ))}
          </ItemGroup>
          {(model.nextPageToken || model.truncated) && (
            <p className="text-muted-foreground text-xs">
              {t("gmail.moreResults")}
            </p>
          )}
        </>
      );

    case "thread":
      return (
        <div className="flex flex-col gap-2" data-slot="aui_gmail-thread-body">
          {model.items.length === 0 ? (
            <p className="text-muted-foreground py-1 text-sm">
              {t("gmail.emptyResults")}
            </p>
          ) : (
            <ItemGroup className="gap-2">
              {model.items.map((message, index) => (
                <MessageCard
                  key={message.id || index}
                  message={message}
                  fallbackUrl={model.viewUrl}
                />
              ))}
            </ItemGroup>
          )}
          {model.items.length === 0 && model.viewUrl && (
            <div className="flex justify-end">
              <OpenInGmail url={model.viewUrl} />
            </div>
          )}
        </div>
      );

    case "message":
      return (
        <ItemGroup className="gap-2" data-slot="aui_gmail-message-body">
          <MessageCard message={model.item} />
        </ItemGroup>
      );

    case "labels": {
      if (model.items.length === 0)
        return (
          <p className="text-muted-foreground py-1 text-sm">
            {t("gmail.emptyResults")}
          </p>
        );
      const shown = model.items.slice(0, 100);
      return (
        <div
          className="flex flex-wrap gap-1.5"
          data-slot="aui_gmail-label-list"
        >
          {shown.map((label) => (
            <span
              key={label.labelId || label.name}
              className={cn(
                field,
                "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs",
              )}
            >
              <span>{label.name}</span>
              {label.unread !== undefined && label.unread > 0 && (
                <span className="text-muted-foreground">({label.unread})</span>
              )}
            </span>
          ))}
          {model.items.length > shown.length && (
            <span className="text-muted-foreground px-1 text-xs">
              +{model.items.length - shown.length}
            </span>
          )}
        </div>
      );
    }

    case "drafts":
      return (
        <div className="flex flex-col gap-2" data-slot="aui_gmail-draft-list">
          {model.items.length === 0 ? (
            <p className="text-muted-foreground py-1 text-sm">
              {t("gmail.emptyResults")}
            </p>
          ) : (
            <ItemGroup className="gap-2">
              {model.items.map((draft, index) => (
                <DraftCard key={draft.id || index} draft={draft} />
              ))}
            </ItemGroup>
          )}
          {model.nextPageToken && (
            <p className="text-muted-foreground text-xs">
              {t("gmail.moreResults")}
            </p>
          )}
        </div>
      );

    case "draft":
      return (
        <ItemGroup className="gap-2" data-slot="aui_gmail-draft-body">
          <DraftCard draft={model.item} />
        </ItemGroup>
      );

    case "filters":
      return model.items.length === 0 ? (
        <p className="text-muted-foreground py-1 text-sm">
          {t("gmail.emptyResults")}
        </p>
      ) : (
        <ItemGroup className="gap-2" data-slot="aui_gmail-filter-list">
          {model.items.map((filter, index) => (
            <Item
              key={filter.id || index}
              role="listitem"
              variant="muted"
              size="sm"
            >
              <ItemContent className="min-w-0 gap-1">
                <div className="text-xs break-words">
                  <span className="text-muted-foreground me-2">
                    {t("gmail.filterCriteria")}
                  </span>
                  <span className={cn(mono, "text-xs")}>{filter.criteria}</span>
                </div>
                <div className="text-xs break-words">
                  <span className="text-muted-foreground me-2">
                    {t("gmail.filterAction")}
                  </span>
                  <span className={cn(mono, "text-xs")}>{filter.action}</span>
                </div>
              </ItemContent>
            </Item>
          ))}
        </ItemGroup>
      );

    case "raw":
      return (
        <pre
          className={cn(
            mono,
            "max-h-80 overflow-auto text-xs leading-relaxed whitespace-pre-wrap",
          )}
        >
          {model.text}
        </pre>
      );
  }
}

function GmailResultCard({
  action,
  args,
  data,
  output,
  error,
  account,
  running,
  hasResult,
}: {
  action: GmailArgs["action"] | undefined;
  args: GmailArgs;
  data?: unknown;
  output?: string;
  error?: string;
  account?: GmailAccountInfo;
  running: boolean;
  hasResult: boolean;
}) {
  const { t } = useTranslation();
  const failed = !running && Boolean(error);
  const rawPayload = data !== undefined ? data : output;
  const hasPayload = rawPayload !== undefined && rawPayload !== null;
  const model =
    !failed && action
      ? parseGmailCardModel(
          action,
          hasPayload ? rawPayload : null,
          account?.email,
        )
      : null;

  const baseDetail =
    (action === "search_threads" || action === "list_drafts") &&
    args?.query?.trim()
      ? args.query.trim()
      : t((action && ACTION_LABEL_KEYS[action]) || "gmail.title");
  const detail = [account?.label, baseDetail].filter(Boolean).join(" · ");

  const doneSummary = () => {
    if (!model) return t("gmail.done");
    switch (model.kind) {
      case "threads":
        return t("gmail.threadsCount", { count: model.items.length });
      case "thread":
        return t("gmail.messagesCount", { count: model.items.length });
      case "labels":
        return t("gmail.labelsCount", { count: model.items.length });
      case "drafts":
        return t("gmail.draftsCount", { count: model.items.length });
      case "filters":
        return t("gmail.filtersCount", { count: model.items.length });
      default:
        return t("gmail.done");
    }
  };

  return (
    <ToolCard
      slot="gmail-tool"
      icon={<GmailIcon className="text-muted-foreground size-3 shrink-0" />}
      title={t("gmail.title")}
      detail={detail}
      defaultOpen={
        !running &&
        !failed &&
        (action === "get_thread" ||
          action === "get_message" ||
          action === "get_draft")
      }
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("gmail.running")}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t("gmail.failed")}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {doneSummary()}
          </span>
        )
      }
      hasDetails={!running && hasResult}
    >
      {failed ? (
        <pre
          className={cn(
            mono,
            "text-destructive max-h-72 overflow-auto text-xs leading-relaxed whitespace-pre-wrap",
          )}
        >
          {error}
        </pre>
      ) : model ? (
        <ModelBody model={model} />
      ) : null}
    </ToolCard>
  );
}

function GmailToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<GmailArgs, GmailToolResult>) {
  if (status.type === "incomplete") return null;
  const running = status.type === "running";
  const action = args?.action;

  if (result?.accounts) {
    return (
      <div className="flex flex-col gap-2" data-slot="aui_gmail-tool-accounts">
        {result.accounts.map((entry) => (
          <GmailResultCard
            key={entry.account.id}
            action={action}
            args={args}
            data={entry.data}
            error={entry.error}
            account={entry.account}
            running={running}
            hasResult
          />
        ))}
      </div>
    );
  }

  return (
    <GmailResultCard
      action={action}
      args={args}
      data={result?.data}
      output={result?.output}
      error={result?.error}
      account={result?.account}
      running={running}
      hasResult={Boolean(result)}
    />
  );
}

export const gmailToolkit: Toolkit = {
  gmail: {
    type: "backend",
    display: "standalone",
    render: GmailToolUI,
  },
};
