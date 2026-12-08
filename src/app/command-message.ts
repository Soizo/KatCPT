/** A slash command that was sent as a transcript turn. The person sees the
 * command in the conversation, but the model never reads it: chat history,
 * summaries and titles skip command turns. */

export type CommandRecord = {
  name: string;
  args: string;
};

type MessageLike = {
  role: string;
  metadata?: { custom?: Record<string, unknown> } | undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The command a user turn carries, or undefined for a normal message. */
export const commandOf = (message: MessageLike): CommandRecord | undefined => {
  if (message.role !== "user") return undefined;
  const value = message.metadata?.custom?.command;
  if (!isRecord(value) || typeof value.name !== "string" || !value.name)
    return undefined;
  return {
    name: value.name,
    args: typeof value.args === "string" ? value.args : "",
  };
};

export const isCommandMessage = (message: MessageLike): boolean =>
  commandOf(message) !== undefined;

/** The line the person typed, rebuilt from the attached command and args. */
export const commandText = (command: CommandRecord): string =>
  command.args ? `/${command.name} ${command.args}` : `/${command.name}`;

/** The messages a model may read; command turns are UI only. */
export const contentMessages = <T extends MessageLike>(
  messages: readonly T[],
): T[] => messages.filter((message) => !isCommandMessage(message));
