/** The /compact command: summarize the conversation into one checkpoint and
 * append it at the command's position, leaving the whole transcript visible.
 * Future model runs start their history at the newest checkpoint, so only the
 * summary (plus later turns) reaches the model. With an existing checkpoint it
 * updates that checkpoint from the messages after it instead of summarizing
 * the raw history again. */

import { generateText } from "ai";
import type {
  AssistantClient,
  ThreadMessage,
  ThreadMessageLike,
} from "@assistant-ui/react";
import { contentMessages, isCommandMessage } from "./command-message";
import { errorMessage } from "./error-message";
import i18n from "./i18n";
import {
  modelFor,
  noReasoningOptions,
  resolveModel,
  type ModelRunConfig,
} from "./model-run";
import {
  readSessionMessages,
  readSessionMeta,
  stripLegacyCheckpointPrefix,
  writeSessionMessages,
  type SessionRepository,
} from "./user-data";
import { escapeUserText } from "./user-text";

/** Tool results can be whole pages; the summary only needs their gist. The
 * recall tool has the full copy for a detail that really matters. */
const CLIP = 2000;
/** Reasoning can be longer than the answer it led to; the summarizer needs the
 * gist, and the full thought stays in the stored transcript. */
const REASONING_CLIP = 1000;
/** Background summaries do not need the model's full output budget. */
const SUMMARY_MAX_OUTPUT_TOKENS = 8192;
/** Fragments are reduced in parallel, bounded so a long chat does not fan out
 * into a burst of concurrent provider calls. */
const FRAGMENT_CONCURRENCY = 3;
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

/** A compaction checkpoint is a user message carrying the marker. */
export const isCompactionCheckpoint = (message: ThreadMessage): boolean =>
  message.role === "user" && message.metadata?.custom?.compacted === true;

/** The summary a checkpoint carries: the stored copy first, then the message
 * text. New checkpoints store only the summary; older ones added a label. */
export const checkpointSummary = (message: ThreadMessage): string => {
  const custom = message.metadata?.custom;
  if (typeof custom?.summary === "string") return custom.summary;
  const text = message.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  return stripLegacyCheckpointPrefix(text);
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
          return [
            `[thinking] ${escapeUserText(clip(part.text, REASONING_CLIP))}`,
          ];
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

const SUMMARY_TEMPLATE = `## Objective
- [one or two brief sentences describing what the user is trying to accomplish]

## Requirements
- [constraints, preferences, requirements, and scope boundaries stated by the user, or "(none)"]

## Decisions
- [decisions already made and why, or "(none)"]

## Work State
### Completed
- [goals that have been completed; otherwise "(none)"]

### Active
- [goals currently being worked on; otherwise "(none)"]

### Blocked
- [anything blocking progress, and why; otherwise "(none)"]

## Next Move
1. [ordered list of next actions, or "(none)"]

## Relevant Files
- \`[file or directory path]\`: [brief reason it matters]

## Important Context
- [facts the next reply cannot continue without and cannot easily recover; or "(none)"]`;

const SUMMARY_HEADINGS = [
  "## Objective",
  "## Requirements",
  "## Decisions",
  "## Work State",
  "## Next Move",
  "## Relevant Files",
  "## Important Context",
];

/** Whether a reply actually used the summary template. A chat model that
 * answers the transcript instead of summarizing it produces none of these. */
export const hasSummaryTemplate = (text: string): boolean => {
  const lower = text.toLowerCase();
  return SUMMARY_HEADINGS.some((heading) =>
    lower.includes(heading.toLowerCase()),
  );
};

const SUMMARY_RULES = `Rules:
- Do not continue the conversation, answer its last message, or call tools.
- Keep each section short and factual; omit sections that are not applicable.
- Preserve exact file paths, symbols, commands, error strings, URLs, and identifiers.
- Do not mention the summary process or that context was compacted.
- Return only the Markdown sections, with no preamble or commentary.`;

const SUMMARY_INSTRUCTION = `Summarize the conversation above into one continuation checkpoint that another assistant can resume from. Use this template:

${SUMMARY_TEMPLATE}

${SUMMARY_RULES}`;

const SUMMARY_UPDATE_INSTRUCTION = `Update the existing checkpoint above into one consolidated summary. Newer conversation always takes precedence over the old checkpoint: preserve prior information unless newer messages contradict, supersede, resolve, or make it stale, and move completed work out of Active. Use this template:

${SUMMARY_TEMPLATE}

${SUMMARY_RULES}
Do not repeat the <conversation-checkpoint> or <summary> tags.`;

const SUMMARY_NUDGE = `Your previous reply did not use the required summary template. Do not continue the conversation or answer its last message. Do not call tools. Return only the structured summary with the exact section headings.`;

const SUMMARY_SYSTEM = `You maintain a continuation checkpoint for a compacted conversation. You never continue the conversation, answer its last message, or call tools. Return only the structured summary requested below.`;

/** The instruction block that follows the transcript, so recency works for the
 * summary task instead of against it. */
export const summaryPrompt = (update: boolean): string =>
  update ? SUMMARY_UPDATE_INSTRUCTION : SUMMARY_INSTRUCTION;

/** One background generation against the session's chosen model. No tools,
 * no persona: the compact command owns the prompt and the output. A reply
 * that skips the template gets one reminder, then fails rather than storing a
 * conversational reply as the checkpoint. */
export const summarizeText = async (
  prompt: string,
  config: ModelRunConfig | undefined,
  signal?: AbortSignal,
): Promise<string> => {
  const { provider, modelId, key } = await resolveModel(config);
  const model = await modelFor(provider, modelId, key);
  const generate = (next: string) =>
    generateText({
      model,
      system: SUMMARY_SYSTEM,
      prompt: next,
      providerOptions: noReasoningOptions(provider),
      maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
      ...(signal ? { abortSignal: signal } : {}),
    });
  const first = (await generate(prompt)).text.trim();
  if (provider.format === "demo" || hasSummaryTemplate(first)) return first;
  const retried = (await generate(`${prompt}\n\n${SUMMARY_NUDGE}`)).text.trim();
  if (hasSummaryTemplate(retried)) return retried;
  throw new Error(i18n.t("commands.compact.invalidSummary"));
};

const FRAGMENT_SYSTEM = `You extract continuation notes from one part of a longer conversation. Keep facts, decisions, requirements, exact names, paths, identifiers, URLs, numbers and the user's own wording that later turns would need. Do not answer the conversation, continue it, or call tools. Return compact bullet notes only.`;

/** One chunk of a long transcript, reduced before the final template pass so
 * the beginning of a conversation is never clipped away. */
export const summarizeFragment = async (
  text: string,
  config: ModelRunConfig | undefined,
  signal?: AbortSignal,
): Promise<string> => {
  const { provider, modelId, key } = await resolveModel(config);
  const { text: reply } = await generateText({
    model: await modelFor(provider, modelId, key),
    system: FRAGMENT_SYSTEM,
    prompt: `Conversation part:\n\n<conversation-part>\n${text}\n</conversation-part>`,
    providerOptions: noReasoningOptions(provider),
    maxOutputTokens: SUMMARY_MAX_OUTPUT_TOKENS,
    ...(signal ? { abortSignal: signal } : {}),
  });
  const notes = reply.trim();
  if (!notes) throw new Error(i18n.t("commands.compact.emptySummary"));
  return notes;
};

/** The active branch of a stored repository, oldest first. */
export const repositoryMessages = (
  repository: SessionRepository,
): ThreadMessage[] => {
  const byId = new Map(
    repository.messages.map((item) => [String(item.message.id), item]),
  );
  const head =
    repository.headId != null && byId.has(repository.headId)
      ? repository.headId
      : (repository.messages.at(-1)?.message.id as string | undefined);
  if (head == null) return [];
  const chain: ThreadMessage[] = [];
  const seen = new Set<string>();
  let id: string | null | undefined = head;
  while (id != null && !seen.has(id)) {
    seen.add(id);
    const item = byId.get(id);
    if (!item) break;
    chain.push(item.message as unknown as ThreadMessage);
    id = item.parentId;
  }
  return chain.reverse();
};

/** Whether `ancestorId` is on the parent chain ending at `headId`. A summary
 * generated from an earlier head may still land, at the newer head, as long
 * as the conversation has only grown from it. */
export const isRepositoryAncestor = (
  repository: SessionRepository,
  ancestorId: string | undefined,
  headId: string | null | undefined,
): boolean => {
  if (ancestorId === undefined || headId == null) return false;
  const parents = new Map(
    repository.messages.map((item) => [String(item.message.id), item.parentId]),
  );
  let id: string | null | undefined = headId;
  for (let steps = 0; id != null && steps < 10_000; steps++) {
    if (id === ancestorId) return true;
    if (!parents.has(id)) return false;
    id = parents.get(id) ?? null;
  }
  return false;
};

/** The session the main thread is showing, or undefined before one exists. */
export const currentSessionIdOf = (
  aui: AssistantClient,
): string | undefined => {
  const item = (
    aui as unknown as {
      threadListItem?: {
        getState?: () => { remoteId?: string; id?: string };
      };
    }
  ).threadListItem;
  const state = item?.getState?.();
  return state?.remoteId ?? state?.id;
};

/** Whether the given session is the one the live thread shows. */
export const isMainSession = (
  aui: AssistantClient,
  sessionId: string | undefined,
): boolean => !sessionId || currentSessionIdOf(aui) === sessionId;

const compactModelConfig = (
  aui: AssistantClient,
  sessionId: string | undefined,
  main: boolean,
): ModelRunConfig | undefined => {
  if (main) {
    const raw = aui.modelContext.getModelContext().config as
      (ModelRunConfig & { modelName?: string }) | undefined;
    return raw
      ? {
          providerId: raw.providerId,
          modelId: raw.modelId ?? raw.modelName,
          ...(raw.reasoningEffort
            ? { reasoningEffort: raw.reasoningEffort }
            : {}),
        }
      : undefined;
  }
  const selection = sessionId ? readSessionMeta(sessionId)?.model : undefined;
  if (!selection) return undefined;
  const slash = selection.value.indexOf("/");
  if (slash <= 0) return undefined;
  return {
    providerId: selection.value.slice(0, slash),
    modelId: selection.value.slice(slash + 1),
    ...(selection.effort ? { reasoningEffort: selection.effort } : {}),
  };
};

/** Reduce chunks with bounded concurrency while keeping the original order.
 * Aborts cancel in-flight calls as well as work not yet started. */
export const summarizeChunks = async (
  chunks: readonly string[],
  config: ModelRunConfig | undefined,
  signal?: AbortSignal,
): Promise<string[]> => {
  const local = new AbortController();
  const onAbort = () => local.abort(signal?.reason);
  if (signal?.aborted) local.abort(signal.reason);
  else signal?.addEventListener("abort", onAbort, { once: true });
  const notes = new Array<string>(chunks.length);
  let next = 0;
  let failure: unknown;
  const worker = async () => {
    for (;;) {
      if (local.signal.aborted) return;
      const index = next++;
      if (index >= chunks.length) return;
      try {
        notes[index] = clip(
          await summarizeFragment(chunks[index]!, config, local.signal),
          MAX_FRAGMENT_NOTES_CHARS,
        );
      } catch (error) {
        if (failure === undefined) {
          failure = error;
          local.abort();
        }
        return;
      }
    }
  };
  try {
    const workers = Math.min(FRAGMENT_CONCURRENCY, chunks.length);
    await Promise.all(Array.from({ length: workers }, () => worker()));
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
  if (failure !== undefined) throw failure;
  return notes;
};

export type CompactResult =
  | { ok: true; count: number; changed: boolean }
  | { ok: false; message: string };

/** Run the command for a session. The live thread is read while that session
 * is displayed; otherwise the stored transcript is read, so compaction keeps
 * going across a session switch and lands at the head it finds on completion. */
export const compactConversation = async (
  aui: AssistantClient,
  sessionId: string | undefined,
  instructions = "",
  signal?: AbortSignal,
): Promise<CompactResult> => {
  const startedMain = isMainSession(aui, sessionId);
  let messages: readonly ThreadMessage[];
  if (startedMain) {
    const before = aui.thread.getState();
    if (before.isRunning)
      return {
        ok: false,
        message: i18n.t("commands.compact.running"),
      };
    messages = before.messages;
  } else {
    if (!sessionId) return { ok: true, count: 0, changed: false };
    const repository = await readSessionMessages(sessionId);
    messages = repository ? repositoryMessages(repository) : [];
  }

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
  const config = compactModelConfig(aui, sessionId, startedMain);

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
      const notes = await summarizeChunks(chunks, config, signal);
      if (signal?.aborted)
        return { ok: false, message: i18n.t("commands.compact.stopped") };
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

    const mainNow = isMainSession(aui, sessionId);
    if (mainNow) {
      const after = aui.thread.getState();
      if (
        !after.isRunning &&
        after.messages.length === messages.length &&
        after.messages.at(-1)?.id === head
      ) {
        aui.thread.append({
          role: "user",
          content: [{ type: "text", text: summary }],
          metadata: { custom: { compacted: true, summary } },
          startRun: false,
        });
        if (!sessionId)
          return { ok: false, message: i18n.t("commands.compact.changed") };
        // Persist the live append and fail loudly if disk refuses it: history
        // adapters may not have flushed yet, and a reported success must mean
        // the checkpoint actually landed on disk.
        const exported = aui.thread.export();
        await writeSessionMessages(
          sessionId,
          exported as unknown as SessionRepository,
        );
        return { ok: true, count, changed: true };
      }
      if (after.isRunning)
        return {
          ok: false,
          message: i18n.t("commands.compact.changed"),
        };
    }

    // The session is displayed elsewhere (or gained turns meanwhile). Re-read
    // the stored transcript and land the checkpoint at its current head if the
    // captured head is still on that branch.
    if (!sessionId || !head)
      return { ok: false, message: i18n.t("commands.compact.changed") };
    const repository = await readSessionMessages(sessionId);
    if (!repository)
      return { ok: false, message: i18n.t("commands.compact.changed") };
    const currentHeadId =
      repository.headId != null
        ? repository.headId
        : ((repository.messages.at(-1)?.message.id as string | undefined) ??
          null);
    if (!isRepositoryAncestor(repository, head, currentHeadId))
      return { ok: false, message: i18n.t("commands.compact.changed") };

    const checkpoint = compactCheckpoint(summary);
    const id = crypto.randomUUID();
    const item = {
      message: {
        ...checkpoint,
        id,
        createdAt: new Date(),
      } as unknown as Record<string, unknown>,
      parentId: currentHeadId,
    };
    await writeSessionMessages(sessionId, {
      ...repository,
      headId: id,
      messages: [...repository.messages, item],
    });
    if (isMainSession(aui, sessionId)) {
      const threads = (
        aui as unknown as {
          threads?: { reloadMainThread?: () => Promise<void> };
        }
      ).threads;
      await threads?.reloadMainThread?.().catch(() => {});
    }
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
