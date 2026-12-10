/** The one file-tool action better-fs-tools does not ship: a model-facing
 * delete. It uses the same writable backend as the package's read, write and
 * edit tools, so the read-before-write and path policy stay in one place. */

import type { AiSdkMutationTool, AiSdkReadTool } from "@better-fs-tools/ai-sdk";
import type { OpenFileInfo, WritableFileSystem } from "@better-fs-tools/fs";
import { binaryClassifier, utf8Classifier } from "@better-fs-tools/read";
import type { JsonObject } from "@better-fs-tools/read";
import { defaultReadSignature } from "@better-fs-tools/read/signature";
import type { ReadSignature } from "@better-fs-tools/read/signature";
import { defaultEditSignature } from "@better-fs-tools/write/signature";
import type { EditSignature } from "@better-fs-tools/write/signature";
import { jsonSchema, tool } from "ai";
import { errorMessage } from "./error-message";

export type DeleteFileArgs = { path: string };

export type DeleteFileResult = {
  path: string;
  deleted?: boolean;
  error?: string;
};

const DELETE_DESCRIPTION = `Delete one text file from this conversation's workspace. Pass a path under /workspace, for example /workspace/notes.md. Directories and binary files are refused. This cannot be undone.`;

const reasonText = (error: { reason: string; detail?: string }): string =>
  error.detail ?? error.reason;

const numericField = (description: string): JsonObject => ({
  type: ["integer", "string"],
  minimum: 1,
  maximum: Number.MAX_SAFE_INTEGER,
  description,
});

const flagField = (description: string): JsonObject => ({
  type: ["boolean", "string"],
  enum: [true, false, "true", "false"],
  description,
});

const numericValue = (value: unknown): unknown =>
  typeof value === "string" && /^[0-9]+$/.test(value) ? Number(value) : value;

const flagValue = (value: unknown): unknown =>
  value === "true" ? true : value === "false" ? false : value;

const baseReadSignature = defaultReadSignature({
  describe: {
    offset:
      "One-based source line to start reading at. A number or numeric string; omit it for line 1.",
    limit:
      "Maximum number of source lines. A number or numeric string; omit it for the default.",
  },
});

const baseEditSignature = defaultEditSignature({
  describe: {
    replace_all:
      'Boolean true to replace every match; false or omitted for one match. A boolean or the string "true"/"false" is accepted.',
  },
});

const propertiesOf = (schema: JsonObject): Record<string, JsonObject> =>
  (schema.properties ?? {}) as Record<string, JsonObject>;

/** The package marks optional fields as required-nullable for OpenAI strict
 * mode, so a model that fills every field tends to send numbers and booleans
 * as strings. Accept both and coerce before the package's parser sees them. */
export const fileReadSignature = (): ReadSignature => ({
  ...baseReadSignature,
  schema: {
    ...baseReadSignature.schema,
    properties: {
      ...propertiesOf(baseReadSignature.schema),
      offset: numericField(
        "One-based source line to start reading at. A number or numeric string; omit it for line 1.",
      ),
      limit: numericField(
        "Maximum number of source lines. A number or numeric string; omit it for the default.",
      ),
    },
  },
  toInput(input) {
    const record = input as Record<string, unknown>;
    return baseReadSignature.toInput({
      ...record,
      offset: numericValue(record.offset),
      limit: numericValue(record.limit),
    });
  },
});

export const fileEditSignature = (): EditSignature => ({
  ...baseEditSignature,
  schema: {
    ...baseEditSignature.schema,
    properties: {
      ...propertiesOf(baseEditSignature.schema),
      replace_all: flagField(
        'Boolean true to replace every match; false or omitted for one match. A boolean or the string "true"/"false" is accepted.',
      ),
    },
  },
  toInput(input) {
    const record = input as Record<string, unknown>;
    return baseEditSignature.toInput({
      ...record,
      replace_all: flagValue(record.replace_all),
    });
  },
});

const classifiers = [binaryClassifier(), utf8Classifier()];

/** Refuse a binary or non-UTF-8 file before the delete commits. The sample is
 * the file's first chunk; `complete` lets the UTF-8 check tolerate a split
 * multi-byte character at the end of a larger file. */
const textRefusal = (
  bytes: Uint8Array,
  info: OpenFileInfo,
  path: string,
): string | null => {
  const complete = info.size !== null && bytes.byteLength >= info.size;
  for (const classifier of classifiers) {
    const result = classifier.classify({
      bytes,
      complete,
      path,
      mimeType: info.mimeType,
    });
    if (result?.kind === "unsupported") return result.note.message;
  }
  return null;
};

/** The package's read-before-write guard returns NOT_READ when an edit or
 * overwrite follows a turn that only saw the file in chat history. Read the
 * current version once and retry, so the guard stays useful without costing
 * the model a round trip. A stale old_string still fails its match. */
export const readBeforeWrite = <T extends AiSdkMutationTool>(
  tool: T,
  read: AiSdkReadTool,
): T =>
  ({
    ...tool,
    execute: async (input, options) => {
      const first = await tool.execute(input, options);
      if (first.status !== "error" || first.error.code !== "NOT_READ") {
        return first;
      }
      const path = (input as { path?: unknown }).path;
      if (typeof path !== "string") return first;
      await read.execute({ path }, options);
      return tool.execute(input, options);
    },
  }) as T;

export const deleteFileTool = (fs: WritableFileSystem) =>
  tool({
    description: DELETE_DESCRIPTION,
    inputSchema: jsonSchema<DeleteFileArgs>({
      type: "object",
      properties: {
        path: {
          type: "string",
          description: "Workspace path under /workspace.",
        },
      },
      required: ["path"],
      additionalProperties: false,
    }),
    execute: async ({ path }): Promise<DeleteFileResult> => {
      try {
        const opened = await fs.open(path, {});
        if (!opened.ok) return { path, error: reasonText(opened.error) };
        let sample: Uint8Array = new Uint8Array();
        try {
          for await (const chunk of opened.file.bytes()) {
            sample = chunk;
            break;
          }
        } finally {
          await opened.file.close();
        }
        const refusal = textRefusal(sample, opened.file.info, path);
        if (refusal) return { path, error: refusal };
        if (!fs.remove)
          return { path, error: "This workspace cannot remove files." };
        const version = opened.file.info.version;
        const removed = await fs.remove(path, {
          precondition: version
            ? { kind: "version", version }
            : { kind: "any" },
        });
        if (!removed.ok) return { path, error: reasonText(removed.error) };
        return { path, deleted: true };
      } catch (cause) {
        return {
          path,
          error: errorMessage(cause),
        };
      }
    },
  });
