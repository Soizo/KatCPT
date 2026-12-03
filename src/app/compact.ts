/** The /compact command: summarize older turns into one checkpoint, keep the
 * last exchange verbatim, then make that the active branch. The summary is a
 * user message carrying `custom.compacted`, so the model sees the brief and
 * the thread renders it as a checkpoint card instead of a user bubble. */

import {
  ExportedMessageRepository,
  generateId,
  type AssistantClient,
  type ThreadMessage,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import i18n from "./i18n";
import { summarizeText, type ModelRunConfig } from "./runtime";
import { writeSessionMessages, type SessionRepository } from "./user-data";

/** How many of the newest messages stay untouched. */
export const COMPACT_KEEP = 2;

/** Tool results can be whole pages; the summary only needs their gist. */
const CLIP = 2000;
const MAX_TRANSCRIPT = 60_000;

const clip = (value: string, max = CLIP) =>
  value.length > max ? `${value.slice(0, max)}…` : value;

const stringify = (value: unknown): string => {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};

/** Flatten the messages being summarized into a prompt. Tool calls and their
 * results stay visible because they are often the context worth keeping. */
export const transcriptForSummary = (
  messages: readonly ThreadMessage[],
): string => {
  const blocks = messages.flatMap((message) => {
    if (message.role === "user") {
      const text = message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
      const attachments = (message.attachments ?? []).map(
        (attachment) => `[attachment: ${attachment.name ?? "file"}]`,
      );
      const body = [text, ...attachments].filter(Boolean).join("\n");
      return body ? [`User:\n${body}`] : [];
    }

    if (message.role === "assistant") {
      const lines = message.content.flatMap((part) => {
        if (part.type === "text") return [part.text];
        if (part.type === "reasoning") return [`[thinking] ${part.text}`];
        if (part.type === "tool-call") {
          const args = `[tool ${part.toolName}] ${clip(stringify(part.args))}`;
          const result =
            part.result === undefined
              ? ""
              : `\n[result] ${clip(stringify(part.result))}`;
          return [`${args}${result}`];
        }
        return [];
      });
      return lines.length ? [`Assistant:\n${lines.join("\n")}`] : [];
    }

    return [];
  });

  const transcript = blocks.join("\n\n");
  return transcript.length > MAX_TRANSCRIPT
    ? `[…earlier transcript truncated…]\n\n${transcript.slice(-MAX_TRANSCRIPT)}`
    : transcript;
};

/** Build the replacement branch: the newest messages followed by the
 * checkpoint, so the card lands where the command was issued. Every message
 * is a new append and the checkpoint is the head. */
export const buildCompactedRepository = (
  messages: readonly ThreadMessage[],
  summary: string,
) => {
  // The checkpoint and the kept messages are all new appends. Reusing the old
  // ids would make the summary the last append and the replay head the
  // summary, hiding the kept messages; new ids keep the compacted branch a
  // normal append-only chain and leave the old branch untouched.
  const kept = messages.slice(-COMPACT_KEEP).map((message) => ({
    ...message,
    id: generateId(),
  }));
  const summarized = messages.slice(0, -COMPACT_KEEP);
  const checkpoint: ThreadMessageLike = {
    id: generateId(),
    role: "user",
    createdAt: new Date(),
    content: [
      {
        type: "text",
        text: `Earlier conversation summary (compacted):\n\n${summary}`,
      },
    ],
    attachments: [],
    metadata: { custom: { compacted: true } },
  };

  const repository = ExportedMessageRepository.fromArray([...kept, checkpoint]);
  repository.headId = checkpoint.id ?? repository.messages.at(-1)?.message.id;
  return { summarizedCount: summarized.length, repository };
};

export type CompactResult =
  { ok: true; count: number } | { ok: false; message: string };

/** Run the command against the live thread. Every failure leaves the
 * conversation untouched; the command palette shows the returned receipt. */
export const compactConversation = async (
  aui: AssistantClient,
  instructions = "",
): Promise<CompactResult> => {
  const before = aui.thread.getState();
  if (before.isRunning)
    return {
      ok: false,
      message: i18n.t("commands.compact.running"),
    };

  const messages = before.messages;
  if (messages.length <= COMPACT_KEEP) return { ok: true, count: 0 };

  const head = messages.at(-1)?.id;
  const count = messages.length;
  const rawConfig = aui.modelContext.getModelContext().config as
    ModelRunConfig | undefined;
  const config: ModelRunConfig | undefined = rawConfig
    ? {
        providerId: rawConfig.providerId,
        modelId: rawConfig.modelId ?? rawConfig.modelName,
      }
    : undefined;

  try {
    const transcript = transcriptForSummary(messages.slice(0, -COMPACT_KEEP));
    const extra = instructions.trim()
      ? `\n\nAdditional instructions for the summary:\n${instructions.trim()}`
      : "";
    const summary = await summarizeText(
      `Conversation transcript:\n\n${transcript}${extra}`,
      config,
    );
    if (!summary)
      return {
        ok: false,
        message: i18n.t("commands.compact.emptySummary"),
      };

    const after = aui.thread.getState();
    if (
      after.isRunning ||
      after.messages.length !== count ||
      after.messages.at(-1)?.id !== head
    )
      return {
        ok: false,
        message: i18n.t("commands.compact.changed"),
      };

    const { repository, summarizedCount } = buildCompactedRepository(
      messages,
      summary,
    );
    const { remoteId } = await aui.threadListItem.initialize();
    await writeSessionMessages(
      remoteId,
      repository as unknown as SessionRepository,
    );
    aui.thread.import(repository);
    return { ok: true, count: summarizedCount };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};
