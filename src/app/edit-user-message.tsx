/** The normal editor for a user turn: plain text plus the message's attachments
 * and its single command. The raw source editor stays available from the More
 * menu for structural edits. */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FC,
} from "react";
import { useTranslation } from "react-i18next";
import {
  ComposerPrimitive,
  MessagePrimitive,
  useAui,
  useAuiState,
  type CreateAppendMessage,
} from "@assistant-ui/react";
import { TriangleAlertIcon } from "lucide-react";
import { LexicalComposerInput } from "@assistant-ui/react-lexical";
import {
  AttachmentPlugin,
  ClipboardPlugin,
  EditSubmitPlugin,
} from "./lexical-plugins";
import {
  ComposerAddAttachment,
  ComposerAttachments,
  AttachmentUI,
} from "@/components/assistant-ui/elements/attachment.aui";
import { Button } from "@/components/ui/button";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { attachmentsAdapter } from "./attachments";
import {
  COMMANDS,
  CommandGlyph,
  useComposerCommandController,
} from "./commands";
import { commandOf, type CommandRecord } from "./command-message";
import { CommandChip } from "./command-chip";
import { ComposerQuoteChip } from "./quote-ui";
import { registerEditQuoteTarget } from "./quote-target";
import {
  attachmentAccept,
  subscribeModelCapabilities,
} from "./model-capabilities";
import { copyTail, waitForHeadChange } from "./thread-wait";
import {
  buildUserEditPayload,
  commandAttachmentOf,
  hasUserEditContent,
  isCommandAttachment,
  prepareEditAttachments,
  userEditText,
} from "./user-edit";

const CommandMenuItems: FC<{ onChoose: (name: string) => void }> = ({
  onChoose,
}) => (
  <>
    {COMMANDS.map((command) => (
      <DropdownMenuItem
        key={command.name}
        onClick={() => onChoose(command.name)}
      >
        <CommandGlyph name={command.name} className="size-3.5" />
        <span>/{command.name}</span>
      </DropdownMenuItem>
    ))}
  </>
);

const EditAttachment: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const attachment = useAuiState((s) => s.attachment);
  const inputRef = useRef<HTMLInputElement>(null);
  // A model switch mid-edit must update the replace picker's accept list.
  const accept = useSyncExternalStore(
    subscribeModelCapabilities,
    attachmentAccept,
  );
  if (isCommandAttachment(attachment)) return null;

  const replace = async (file: File) => {
    try {
      await aui.composer.addAttachment(file);
      await aui.composer.attachment({ id: attachment.id }).remove();
    } catch (cause) {
      console.error("[edit-user-message] replace failed", cause);
    }
  };

  return (
    <>
      <AttachmentUI
        onReplace={() => inputRef.current?.click()}
        replaceLabel={t("attachment.replace", { name: attachment.name })}
      />
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void replace(file);
        }}
      />
    </>
  );
};

const shellClass = cn(
  "border-foreground/10 focus-within:border-foreground/25 data-[dragging=true]:border-ring flex w-full cursor-text flex-col gap-2 rounded-(--composer-radius) border bg-(--composer-bg) p-(--composer-padding) transition-[border-color]",
  "data-[dragging=true]:border-dashed data-[dragging=true]:bg-[color-mix(in_oklab,var(--color-accent)_50%,var(--color-background))]",
);

export const UserEditMessage: FC = () => {
  const { t } = useTranslation();
  const aui = useAui();
  const commands = useComposerCommandController();
  const message = useAuiState((s) => s.message);
  const canSend = useAuiState((s) => s.composer.canSend);
  const text = useAuiState((s) => s.composer.text);
  const attachments = useAuiState((s) => s.composer.attachments);
  const [command, setCommand] = useState<CommandRecord | null>(() => {
    return (
      commandOf(message) ??
      commandAttachmentOf(aui.composer.getState().attachments)?.command ??
      null
    );
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const initializedFor = useRef<string | null>(null);
  const submitAbort = useRef<AbortController | null>(null);

  // Route selection/context-menu Quote actions into this edit composer rather
  // than the bottom thread composer while this editor is open.
  useEffect(
    () =>
      registerEditQuoteTarget({
        setQuote: (quote) => aui.composer.setQuote(quote),
      }),
    [aui],
  );

  // A save can be waiting on attachments when the editor closes; abort it so
  // the edit cannot land after Cancel or a message switch.
  useEffect(() => () => submitAbort.current?.abort(), []);

  // The edit runtime already made the plain text; command turns still need the
  // legacy `/name` prefix removed. Command data parts become local state so the
  // attachment row only shows real files.
  useLayoutEffect(() => {
    if (initializedFor.current === message.id) return;
    initializedFor.current = message.id;
    if (command) aui.composer.setText(userEditText(message, command));
    for (const attachment of aui.composer.getState().attachments) {
      if (isCommandAttachment(attachment))
        void aui.composer
          .attachment({ id: attachment.id })
          .remove()
          .catch(() => {});
    }
  }, [aui, command, message]);

  // Typing clears the attachment error, the old input's onChange behavior.
  // Keyed on the draft only: the error lands without a text change and stays
  // until the next keystroke.
  useEffect(() => {
    if (error) setError(null);
  }, [text]);

  const canSubmit =
    !busy &&
    (canSend ||
      (command !== null && hasUserEditContent(text, attachments, command)));
  const canUpdate = !command || commands !== null;

  const submit = async (startRun: boolean) => {
    if (!canSubmit) return;
    const controller = new AbortController();
    submitAbort.current?.abort();
    submitAbort.current = controller;
    setBusy(true);
    setError(null);
    try {
      const state = aui.composer.getState();
      const prepared = await prepareEditAttachments(
        state.attachments,
        attachmentsAdapter,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      const messages = aui.thread.getState().messages;
      const at = messages.findIndex((item) => item.id === message.id);
      const previousHead = messages.at(-1)?.id;
      const payload = buildUserEditPayload({
        text: state.text,
        command,
        attachments: prepared,
        custom: message.metadata.custom ?? {},
        quote: state.quote,
      });
      const tail = startRun || at === -1 ? [] : messages.slice(at + 1);
      const landed = startRun ? null : waitForHeadChange(aui, previousHead);

      // Editing forks the branch the run is writing to; stop that run first.
      aui.thread.cancelRun();
      aui.composer.cancel();
      const append = aui.thread.append({
        parentId: message.parentId,
        role: "user",
        content: payload.content,
        attachments: payload.attachments,
        metadata: {
          custom: payload.custom,
          ...(message.metadata.modality
            ? { modality: message.metadata.modality }
            : {}),
        },
        startRun,
      } as CreateAppendMessage);
      void Promise.resolve(append).catch(() => {});

      if (startRun && command && commands) {
        commands.resend(command, previousHead);
        return;
      }
      if (!landed) return;
      await landed;
      await copyTail(aui, tail);
    } catch (cause) {
      if (controller.signal.aborted) return;
      console.error("[edit-user-message] submit failed", cause);
      setBusy(false);
      setError(t("editor.error.attachment"));
    }
  };

  return (
    <MessagePrimitive.Root
      data-slot="aui_edit-composer-wrapper"
      className="flex flex-col px-2"
    >
      <ComposerPrimitive.Root
        onSubmit={(event) => {
          event.preventDefault();
          void submit(canUpdate);
        }}
        className="aui-edit-composer-root ms-auto flex w-full max-w-[85%] cursor-text flex-col"
      >
        <ComposerPrimitive.AttachmentDropzone
          render={
            <div data-slot="aui_edit-composer-shell" className={shellClass} />
          }
        >
          <ComposerQuoteChip dataSlot="aui_edit-composer-quote" />
          <div className="flex w-full flex-wrap items-center gap-2 empty:hidden">
            {command && (
              <CommandChip
                name={command.name}
                menu={
                  <CommandMenuItems
                    onChoose={(name) => setCommand({ name, args: "" })}
                  />
                }
                onRemove={() => setCommand(null)}
                removeLabel={t("attachment.removeCommand")}
                replaceLabel={t("attachment.replaceCommand")}
              />
            )}
            <ComposerAttachments renderAttachment={() => <EditAttachment />} />
          </div>
          <LexicalComposerInput
            submitMode="none"
            autoFocus
            data-slot="aui_edit-composer-input"
            aria-label={t("thread.input")}
            formatter={null}
            className="aui-edit-composer-input relative max-h-[72vh] min-h-14 w-full"
          >
            <ClipboardPlugin />
            <AttachmentPlugin />
            <EditSubmitPlugin onSubmit={() => void submit(canUpdate)} />
          </LexicalComposerInput>
        </ComposerPrimitive.AttachmentDropzone>
        {error && (
          <p
            role="alert"
            className="text-destructive mx-2.5 mt-1 flex items-start gap-1.5 text-xs"
          >
            <TriangleAlertIcon className="mt-0.5 size-3.5 shrink-0" />
            <span>{error}</span>
          </p>
        )}
        <div className="aui-edit-composer-footer mx-2.5 mt-2 mb-2.5 flex items-center gap-1.5 self-stretch">
          <ComposerAddAttachment>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={command !== null}>
                <CommandGlyph name="compact" className="size-3.5" />
                {t("attachment.addCommand")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <CommandMenuItems
                  onChoose={(name) => setCommand({ name, args: "" })}
                />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          </ComposerAddAttachment>
          <div className="ms-auto flex items-center gap-1.5">
            <ComposerPrimitive.Cancel
              render={<Button variant="ghost" size="sm" className="h-8 px-3" />}
            >
              {t("action.cancel")}
            </ComposerPrimitive.Cancel>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-3"
              disabled={!canSubmit}
              onClick={() => void submit(false)}
            >
              {t("action.save")}
            </Button>
            {canUpdate && (
              <Button
                type="button"
                size="sm"
                className="h-8 px-3"
                disabled={!canSubmit}
                onClick={() => void submit(true)}
              >
                {t("action.update")}
              </Button>
            )}
          </div>
        </div>
      </ComposerPrimitive.Root>
    </MessagePrimitive.Root>
  );
};
