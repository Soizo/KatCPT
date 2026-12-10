/** Session titles: the Namer service names a conversation from its first
 * exchange. The adapter asks this module when a run finishes; the sidebar's
 * Auto Rename calls it directly, so a background session can be renamed
 * without opening it. */

import { generateText } from "ai";
import { createAssistantStream, type AssistantStream } from "assistant-stream";
import type { ThreadMessage } from "@assistant-ui/react";
import { isCommandMessage } from "./command-message";
import i18n from "./i18n";
import { modelFor, resolveModel } from "./model-run";
// Calls through the runtime's public entry, which re-exports this module's copy.
import { generateSessionTitle as runtimeGenerateSessionTitle } from "./runtime";
import { escapeUserText } from "./user-text";
import {
  readPrefs,
  readSessionMessages,
  readSessionMeta,
  writeSessionMeta,
  type ModelSelection,
} from "./user-data";

/** The pre-Namer behaviour: the first user message, shortened, no model. */
export const fallbackSessionTitle = (
  messages: readonly ThreadMessage[],
): string => {
  for (const message of messages) {
    if (isCommandMessage(message)) continue;
    if (message.role !== "user") continue;
    const text = message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join(" ")
      .trim();
    if (!text) continue;
    return text.length > 50 ? `${text.slice(0, 47)}...` : text;
  }
  return "";
};

const NAMER_SYSTEM = `You name chat sessions. Reply with only a short title for the conversation.
Rules:
- 2 to 6 words, in Title Case.
- Use the language the conversation is written in.
- Capture the concrete topic, not a generic label like "Conversation" or "Help".
- No quotes, no markdown, no trailing punctuation.`;

/** The namer's transcript: text only, opening exchange first, capped so a
 * long chat does not send its whole history just to be named. */
export const sessionTitleTranscript = (
  messages: readonly ThreadMessage[],
  limit = 4000,
): string => {
  const blocks: string[] = [];
  let used = 0;
  for (const message of messages) {
    if (isCommandMessage(message)) continue;
    if (message.role !== "user" && message.role !== "assistant") continue;
    const text = message.content
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n")
      .trim();
    if (!text) continue;
    const body = message.role === "user" ? escapeUserText(text) : text;
    const block = `${message.role === "user" ? "User" : "Assistant"}: ${body}`;
    if (used + block.length > limit) {
      const room = Math.max(0, limit - used);
      if (room) blocks.push(block.slice(0, room));
      break;
    }
    blocks.push(block);
    used += block.length + 2;
  }
  return blocks.join("\n\n").trim();
};

/** Models wrap titles in quotes, add a label, or end a sentence; the sidebar
 * wants one bare line. */
export const cleanSessionTitle = (raw: string): string => {
  let title = raw.trim().replace(/^#+\s*/, "");
  title = title.replace(/^(?:session\s+title|title)\s*:\s*/i, "");
  title = title.replace(/^["'`“‘]+|["'`”’]+$/g, "").trim();
  title = title
    .replace(/\s+/g, " ")
    .replace(/[.!?;:,]+$/, "")
    .trim();
  if (title.length > 64)
    title =
      title
        .slice(0, 64)
        .replace(/\s+\S*$/, "")
        .trim() || title.slice(0, 64);
  return title;
};

/** One Namer run against its own model, independent of the chat model. */
export const generateSessionTitle = async (
  selection: ModelSelection,
  messages: readonly ThreadMessage[],
  signal?: AbortSignal,
): Promise<string> => {
  const slash = selection.value.indexOf("/");
  const { provider, modelId, key } = await resolveModel({
    providerId: selection.value.slice(0, slash),
    modelId: selection.value.slice(slash + 1),
    ...(selection.effort ? { reasoningEffort: selection.effort } : {}),
  });
  const { text } = await generateText({
    model: modelFor(provider, modelId, key),
    system: NAMER_SYSTEM,
    prompt: `Conversation:\n\n${sessionTitleTranscript(messages)}\n\nTitle:`,
    ...(signal ? { abortSignal: signal } : {}),
  });
  const title = cleanSessionTitle(text);
  if (!title) throw new Error(i18n.t("session.titleEmpty"));
  return title;
};

/** One title: the Namer's model when configured, the first user message
 * otherwise. A failed run also falls back, so a session is never left
 * nameless because a provider was down. */
const titleFor = async (
  messages: readonly ThreadMessage[],
): Promise<string> => {
  const model = readPrefs().services.namer.model;
  if (!model) return fallbackSessionTitle(messages);
  try {
    return await runtimeGenerateSessionTitle(model, messages);
  } catch (error) {
    console.error("session title generation failed", error);
    return fallbackSessionTitle(messages);
  }
};

/** Persist and stream a title for the adapter's automatic generation. */
export const generateThreadTitle = async (
  sessionId: string,
  messages: readonly ThreadMessage[],
): Promise<AssistantStream> => {
  if (!readPrefs().services.namer.auto) return createAssistantStream(() => {});
  const title = await titleFor(messages);
  if (!title) return createAssistantStream(() => {});

  const meta = readSessionMeta(sessionId);
  if (meta) await writeSessionMeta({ ...meta, title });
  return createAssistantStream((controller) => {
    controller.appendText(title);
  });
};

/** Name a session from its stored transcript, so it works whether or not the
 * session is open. `rename` is the runtime's own item rename. */
export const autoRenameSession = async (
  sessionId: string,
  rename: (title: string) => Promise<void>,
): Promise<void> => {
  const repository = await readSessionMessages(sessionId);
  if (!repository?.messages.length) return;
  // Stored messages carry the same role/content shape the transcript reads.
  const messages = repository.messages.map(
    (item) => item.message,
  ) as unknown as ThreadMessage[];
  const title = await titleFor(messages);
  if (!title) return;
  const meta = readSessionMeta(sessionId);
  if (meta) await writeSessionMeta({ ...meta, title });
  await rename(title);
};
