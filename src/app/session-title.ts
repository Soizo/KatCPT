/** Session titles: the Namer service names a conversation from its first
 * exchange. The adapter asks this module when a run finishes; the sidebar's
 * Auto Rename calls it directly, so a background session can be renamed
 * without opening it. */

import { createAssistantStream, type AssistantStream } from "assistant-stream";
import type { ThreadMessage } from "@assistant-ui/react";
import { isCommandMessage } from "./command-message";
import { generateSessionTitle } from "./runtime";
import {
  readPrefs,
  readSessionMessages,
  readSessionMeta,
  writeSessionMeta,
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

/** One title: the Namer's model when configured, the first user message
 * otherwise. A failed run also falls back, so a session is never left
 * nameless because a provider was down. */
const titleFor = async (
  messages: readonly ThreadMessage[],
): Promise<string> => {
  const model = readPrefs().services.namer.model;
  if (!model) return fallbackSessionTitle(messages);
  try {
    return await generateSessionTitle(model, messages);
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
