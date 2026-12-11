/** A slash command that was sent as a transcript turn. The command is a data
 * part, the way a file is a part, and the text part is the message that came
 * with it. The person sees both in the conversation, but the model never reads
 * the turn: chat history, summaries and titles skip command turns. */

export type CommandRecord = {
  name: string;
  args: string;
};

type ContentLike = {
  type: string;
  name?: unknown;
  data?: unknown;
  text?: unknown;
};

type MessageLike = {
  role: string;
  content?: readonly ContentLike[] | undefined;
  metadata?: { custom?: Record<string, unknown> } | undefined;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readCommand = (value: unknown): CommandRecord | undefined => {
  if (!isRecord(value) || typeof value.name !== "string" || !value.name)
    return undefined;
  return {
    name: value.name,
    args: typeof value.args === "string" ? value.args : "",
  };
};

/** The command a user turn carries, or undefined for a normal message. The
 *  data part holds only the command name; its text body is the arguments, so
 *  editing the message edits what a resend runs. The metadata fallback keeps
 *  turns sent before the data part existed readable. */
export const commandOf = (message: MessageLike): CommandRecord | undefined => {
  if (message.role !== "user") return undefined;
  let name: string | undefined;
  for (const part of message.content ?? []) {
    if (part.type !== "data" || part.name !== "command") continue;
    if (
      isRecord(part.data) &&
      typeof part.data.name === "string" &&
      part.data.name
    ) {
      name = part.data.name;
      break;
    }
  }
  if (name !== undefined) {
    const args = (message.content ?? [])
      .flatMap((part) =>
        part.type === "text" && typeof part.text === "string"
          ? [part.text]
          : [],
      )
      .join("\n");
    return { name, args };
  }
  return readCommand(message.metadata?.custom?.command);
};

export const isCommandMessage = (message: MessageLike): boolean =>
  commandOf(message) !== undefined;

/** The line the person typed, rebuilt from the attached command and args. */
export const commandText = (command: CommandRecord): string =>
  command.args ? `/${command.name} ${command.args}` : `/${command.name}`;

/** The command a composer draft carries: a known `/name` token at the very
 *  start, the rest of the draft its arguments. The inline chip model only
 *  runs a leading command; a token mid-draft stays plain text. */
export const commandDraftOf = (
  text: string,
  names: readonly string[],
): CommandRecord | undefined => {
  const match = /^\/(\S+)(?=\s|$)/.exec(text);
  if (!match || !names.includes(match[1])) return undefined;
  const name = match[1];
  return { name, args: text.slice(name.length + 1).trim() };
};

/** The message a command turn carries: its text without the `/name` token,
 * so the chip and the message body can render apart. New turns store the body
 * alone; old ones still carry the full line. */
export const commandBodyText = (name: string, text: string): string => {
  const head = `/${name}`;
  if (text === head) return "";
  if (text.startsWith(`${head} `)) return text.slice(head.length + 1);
  return text;
};

/** The body of a command turn. A data part means the text is already the body;
 * the metadata-only turns still carry the full line and need the token cut. */
export const commandBodyOf = (message: MessageLike): string => {
  const command = commandOf(message);
  if (!command) return "";
  const text = message.content?.find((part) => part.type === "text")?.text;
  const body = typeof text === "string" ? text : "";
  const fromPart = (message.content ?? []).some(
    (part) =>
      part.type === "data" &&
      part.name === "command" &&
      readCommand(part.data) !== undefined,
  );
  return fromPart ? body : commandBodyText(command.name, body);
};

/** The messages a model may read; command turns are UI only. */
export const contentMessages = <T extends MessageLike>(
  messages: readonly T[],
): T[] => messages.filter((message) => !isCommandMessage(message));
