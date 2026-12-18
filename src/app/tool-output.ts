/** Converts a tool's raw result into the AI SDK's model-facing tool output.
 * Shared by live tool execution (`toModelOutput`) and stored transcript
 * replay so both send the same shape and never JSON-stringify image data. */

import type { JSONValue, ToolResultPart } from "ai";

export type ToolResultOutput = ToolResultPart["output"];
export type ToolResultContentPart = Extract<
  ToolResultOutput,
  { type: "content" }
>["value"][number];

const TOOL_IMAGE_DATA_URL = /^data:([^;,]+)?(?:;[^,]*)?;base64,(.*)$/is;

/** The file tools return a report plus the exact text the model should see.
 * Replaying the report would duplicate the file (the view and the content), so
 * a text `content` block becomes the tool result and the report stays in the
 * transcript for its card. A content block carrying image parts also keeps
 * them as multimodal tool-result file parts, so the model sees the image in
 * the tool loop instead of only the text line beside it. */
export const toolResultValue = (result: unknown): ToolResultOutput => {
  if (typeof result === "object" && result !== null && !Array.isArray(result)) {
    const content = (result as { content?: unknown }).content;
    if (Array.isArray(content)) {
      const parts: ToolResultContentPart[] = [];
      for (const part of content) {
        if (typeof part !== "object" || part === null) continue;
        const record = part as {
          type?: unknown;
          text?: unknown;
          image?: unknown;
          mediaType?: unknown;
        };
        if (record.type === "text" && typeof record.text === "string")
          parts.push({ type: "text", text: record.text });
        else if (record.type === "image" && typeof record.image === "string") {
          const match = TOOL_IMAGE_DATA_URL.exec(record.image);
          const mediaType =
            typeof record.mediaType === "string" && record.mediaType
              ? record.mediaType
              : (match?.[1] ?? "image/png");
          parts.push({
            type: "file",
            mediaType,
            data: { type: "data", data: match?.[2] ?? record.image },
          });
        }
      }
      if (parts.some((part) => part.type === "file"))
        return { type: "content", value: parts };
      const text = parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n");
      if (text) return { type: "text", value: text };
    }
  }
  return { type: "json", value: result as JSONValue };
};
