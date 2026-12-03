/** The /compact command: summarize every message before the command into one
 * checkpoint, append that checkpoint at the command's position, and leave the
 * whole transcript visible. Future model runs start their history at the
 * newest checkpoint, so only the summary (plus later turns) reaches the model. */

import type {
  AssistantClient,
  ThreadMessage,
  ThreadMessageLike,
} from "@assistant-ui/react";
import i18n from "./i18n";
import { summarizeText, type ModelRunConfig } from "./runtime";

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

/** Flatten every part of the messages being summarized into a prompt. Tool
 * calls and their results stay visible because they are often the context
 * worth keeping. */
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

/** The checkpoint keeps the model-written summary as data, not as a sentence
 * glued onto the transcript. The card renders the content; the run adapter
 * wraps it in the conventional continuation preamble when the summary is sent
 * to the model. Older checkpoints only carry the marker and keep their
 * prewrapped text, so they still read correctly. */
export const compactCheckpoint = (summary: string): ThreadMessageLike => ({
  role: "user",
  content: [{ type: "text", text: summary }],
  attachments: [],
  metadata: { custom: { compacted: true, summary } },
});

export type CompactResult =
  { ok: true; count: number } | { ok: false; message: string };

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
  if (messages.length === 0) return { ok: true, count: 0 };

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
    const transcript = transcriptForSummary(messages);
    const extra = instructions.trim()
      ? `\n\nAdditional instructions for the summary:\n${instructions.trim()}`
      : "";
    const summary = await summarizeText(
      `Conversation transcript:\n\n${transcript}${extra}`,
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
      after.messages.length !== count ||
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
    return { ok: true, count };
  } catch (error) {
    if (signal?.aborted)
      return {
        ok: false,
        message: i18n.t("commands.compact.stopped"),
      };
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    };
  }
};
