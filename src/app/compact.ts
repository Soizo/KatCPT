/** The /compact command: summarize the conversation into one checkpoint and
 * append it at the command's position, leaving the whole transcript visible.
 * Future model runs start their history at the newest checkpoint, so only the
 * summary (plus later turns) reaches the model. With an existing checkpoint it
 * updates that checkpoint from the messages after it instead of summarizing
 * the raw history again. */

import type {
  AssistantClient,
  ThreadMessage,
  ThreadMessageLike,
} from "@assistant-ui/react";
import { contentMessages, isCommandMessage } from "./command-message";
import { errorMessage } from "./error-message";
import i18n from "./i18n";
import {
  checkpointSummary,
  hasSummaryTemplate,
  isCompactionCheckpoint,
  summarizeFragment,
  summarizeText,
  summaryPrompt,
  type ModelRunConfig,
} from "./runtime";
import { escapeUserText } from "./user-text";

/** Tool results can be whole pages; the summary only needs their gist. The
 * recall tool has the full copy for a detail that really matters. */
const CLIP = 2000;
/** A transcript this large is reduced per chunk before the final template
 * pass, so a long conversation never loses its beginning to a tail clip. */
export const SUMMARY_CHUNK_CHARS = 40_000;
const MAX_FRAGMENT_NOTES_CHARS = 4_000;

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

/** Flatten every part of the messages being summarized into a prompt. Tool
 * calls and their results stay visible because they are often the context
 * worth keeping. */
export const transcriptForSummary = (
  messages: readonly ThreadMessage[],
): string => {
  const blocks = messages.flatMap((message) => {
    // A previous checkpoint is passed separately as the existing summary;
    // replaying its card text as a user turn confuses the summarizer.
    if (isCompactionCheckpoint(message)) return [];
    // Command turns are UI only; the summarizer sees the work they caused,
    // never the command line itself.
    if (isCommandMessage(message)) return [];
    if (message.role === "user") {
      const text = escapeUserText(
        message.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("\n"),
      );
      const attachments = (message.attachments ?? []).map(
        (attachment) =>
          `[attachment: ${escapeUserText(attachment.name ?? "file")}]`,
      );
      const body = [text, ...attachments].filter(Boolean).join("\n");
      return body ? [`User:\n${body}`] : [];
    }

    if (message.role === "assistant") {
      const lines = message.content.flatMap((part) => {
        if (part.type === "text") return [escapeUserText(part.text)];
        if (part.type === "reasoning")
          return [`[thinking] ${escapeUserText(part.text)}`];
        if (part.type === "tool-call") {
          const args = `[tool ${part.toolName}] ${escapeUserText(
            clip(stringify(part.args)),
          )}`;
          const result =
            part.result === undefined
              ? ""
              : `\n[result] ${escapeUserText(clip(stringify(part.result)))}`;
          return [`${args}${result}`];
        }
        return [];
      });
      return lines.length ? [`Assistant:\n${lines.join("\n")}`] : [];
    }

    return [];
  });

  return blocks.join("\n\n");
};

/** Split on a paragraph boundary near the requested size; a hard cut keeps
 * a single oversized block from becoming one giant chunk. */
export const splitTranscript = (
  transcript: string,
  maxChars = SUMMARY_CHUNK_CHARS,
): string[] => {
  const chunks: string[] = [];
  let rest = transcript;
  while (rest.length > maxChars) {
    let cut = rest.lastIndexOf("\n\n", maxChars);
    if (cut < maxChars / 2) cut = maxChars;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut).trimStart();
  }
  if (rest.length > 0) chunks.push(rest);
  return chunks;
};

/** The checkpoint keeps the model-written summary as data, not as a sentence
 * glued onto the transcript. The card renders the content; the run adapter
 * wraps it in the OpenCode-style `<conversation-checkpoint>` frame when the
 * summary is sent to the model. */
export const compactCheckpoint = (summary: string): ThreadMessageLike => ({
  role: "user",
  content: [{ type: "text", text: summary }],
  attachments: [],
  metadata: { custom: { compacted: true, summary } },
});

/** The newest checkpoint is the base, so only the messages after it are new.
 * A checkpoint that is not a real template summary (an older bad reply) is
 * ignored and the whole visible transcript is summarized instead. */
export const compactSource = (
  messages: readonly ThreadMessage[],
): { previousSummary?: string; messages: readonly ThreadMessage[] } => {
  const content = contentMessages(messages);
  let index = -1;
  for (let i = content.length - 1; i >= 0; i--) {
    if (isCompactionCheckpoint(content[i])) {
      index = i;
      break;
    }
  }
  if (index < 0) return { messages: content };
  const previousSummary = checkpointSummary(content[index]);
  if (!hasSummaryTemplate(previousSummary)) return { messages: content };
  return { previousSummary, messages: content.slice(index + 1) };
};

/** A checkpoint at the end already covers the conversation; only explicit
 * instructions or an old checkpoint that is not a template summary justify
 * another pass (the latter repairs the bad checkpoint). */
export const shouldCompact = (
  messages: readonly ThreadMessage[],
  instructions: string,
): boolean => {
  if (instructions.trim()) return true;
  const last = contentMessages(messages).at(-1);
  if (!last || !isCompactionCheckpoint(last)) return true;
  return !hasSummaryTemplate(checkpointSummary(last));
};

export type CompactResult =
  | { ok: true; count: number; changed: boolean }
  | { ok: false; message: string };

/** Run the command against the live thread. Every failure leaves the
 * conversation untouched; the command palette shows the returned receipt. */
export const compactConversation = async (
  aui: AssistantClient,
  instructions = "",
  signal?: AbortSignal,
): Promise<CompactResult> => {
  const before = aui.thread.getState();
  if (before.isRunning)
    return {
      ok: false,
      message: i18n.t("commands.compact.running"),
    };

  const messages = before.messages;
  const content = contentMessages(messages);
  if (content.length === 0) return { ok: true, count: 0, changed: false };

  const source = compactSource(content);
  const extra = instructions.trim();
  // The newest checkpoint already covers everything and nothing was said
  // since; another card would just duplicate it.
  if (!shouldCompact(content, instructions))
    return { ok: true, count: 0, changed: false };

  const head = messages.at(-1)?.id;
  const count = content.length;
  const rawConfig = aui.modelContext.getModelContext().config as
    ModelRunConfig | undefined;
  const config: ModelRunConfig | undefined = rawConfig
    ? {
        providerId: rawConfig.providerId,
        modelId: rawConfig.modelId ?? rawConfig.modelName,
      }
    : undefined;

  try {
    const transcript = transcriptForSummary(source.messages);
    const previous = source.previousSummary
      ? `<existing-checkpoint>\n<summary>\n${escapeUserText(
          source.previousSummary,
        )}\n</summary>\n</existing-checkpoint>\n\n`
      : "";
    const extraBlock = extra
      ? `\n\nAdditional instructions for the summary:\n${escapeUserText(extra)}`
      : "";

    const chunks = splitTranscript(transcript);
    let contextBlock: string;
    let reduced = "";
    if (chunks.length <= 1) {
      contextBlock = `<conversation>\n${transcript}\n</conversation>`;
    } else {
      const notes: string[] = [];
      for (const chunk of chunks) {
        if (signal?.aborted)
          return { ok: false, message: i18n.t("commands.compact.stopped") };
        notes.push(
          clip(
            await summarizeFragment(chunk, config, signal),
            MAX_FRAGMENT_NOTES_CHARS,
          ),
        );
      }
      contextBlock = `<conversation-fragments>\n${notes.join(
        "\n\n---\n\n",
      )}\n</conversation-fragments>`;
      reduced =
        "\n\nThe conversation above was reduced in order into fragment notes; merge them without dropping facts, names or identifiers.";
    }

    // The instruction goes after the transcript so recency works for the
    // summary task instead of making the model answer the last turn.
    const summary = await summarizeText(
      `${previous}${contextBlock}\n\n${summaryPrompt(source.previousSummary !== undefined)}${reduced}${extraBlock}`,
      config,
      signal,
    );
    if (signal?.aborted)
      return {
        ok: false,
        message: i18n.t("commands.compact.stopped"),
      };
    if (!summary)
      return {
        ok: false,
        message: i18n.t("commands.compact.emptySummary"),
      };

    const after = aui.thread.getState();
    if (
      after.isRunning ||
      after.messages.length !== messages.length ||
      after.messages.at(-1)?.id !== head
    )
      return {
        ok: false,
        message: i18n.t("commands.compact.changed"),
      };

    aui.thread.append({
      role: "user",
      content: [{ type: "text", text: summary }],
      metadata: { custom: { compacted: true, summary } },
      startRun: false,
    });
    return { ok: true, count, changed: true };
  } catch (error) {
    if (signal?.aborted)
      return {
        ok: false,
        message: i18n.t("commands.compact.stopped"),
      };
    return {
      ok: false,
      message: errorMessage(error),
    };
  }
};
