/* oxlint-disable react/only-export-components -- The renderers ship beside their toolkit entries. */
/** Cards for the file tools. Read shows the line-numbered view the model saw;
 * write and edit show the unified diff; delete is a one-line receipt. The
 * editing logic lives in better-fs-tools, not here. */

import { useTranslation } from "react-i18next";
import type { ToolCallMessagePartProps, Toolkit } from "@assistant-ui/react";
import type { ReadResult } from "@better-fs-tools/read";
import type { MutationResult } from "@better-fs-tools/write";
import {
  FilePlus2Icon,
  FileTextIcon,
  PencilIcon,
  TrashIcon,
} from "lucide-react";
import {
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import type { DeleteFileArgs, DeleteFileResult } from "./files";
import { ToolCard } from "./tool-card";

type ReadArgs = { path?: string; offset?: number; limit?: number };
type WriteArgs = { path?: string; content?: string };
type EditArgs = {
  path?: string;
  old_string?: string;
  new_string?: string;
  replace_all?: boolean;
};

/** A failed tool call the AI SDK rejected before execute arrives as
 * `{ error: string }`, not as the package's status/error report. */
const toolError = (result: unknown): string | undefined => {
  if (typeof result !== "object" || result === null) return undefined;
  const error = (result as { error?: unknown }).error;
  return typeof error === "string" ? error : undefined;
};

const diffClass = (line: string): string | undefined =>
  line.startsWith("+")
    ? "text-foreground"
    : line.startsWith("-")
      ? "text-destructive"
      : undefined;

function Diff({ diff }: { diff: string }) {
  return (
    <pre
      className={cn(
        mono,
        "max-h-80 overflow-auto leading-relaxed whitespace-pre",
      )}
    >
      {diff.split("\n").map((line, index) => (
        <div key={index} className={diffClass(line)}>
          {line || "\u00a0"}
        </div>
      ))}
    </pre>
  );
}

function ReadToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<ReadArgs, ReadResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const runtimeError = toolError(result);
  const failed =
    !running && (result?.status === "error" || Boolean(runtimeError));
  const unsupported = !running && result?.status === "unsupported";
  const path = result?.file?.displayPath ?? args.path ?? "";
  const text =
    result?.status === "ok"
      ? result.view.lines
          .map((line) => `${String(line.number).padStart(4, " ")} ${line.text}`)
          .join("\n")
      : "";
  const lines = result?.status === "ok" ? result.view.lines.length : 0;
  const next =
    result?.status === "ok" && result.continuation.available
      ? result.continuation.next?.offset
      : undefined;

  return (
    <ToolCard
      slot="file-read-tool"
      icon={<FileTextIcon className="text-muted-foreground size-3 shrink-0" />}
      title={t("files.readTitle")}
      detail={path || undefined}
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("files.reading")}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t("files.failed")}
          </span>
        ) : unsupported ? (
          <span className="text-muted-foreground fade-in animate-in duration-300">
            {t("files.unsupported")}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t("files.lines", { count: lines })}
          </span>
        )
      }
      hasDetails={Boolean(text) || failed || unsupported}
      defaultOpen={Boolean(text)}
    >
      <div className="flex flex-col gap-2.5">
        {text ? (
          <pre
            className={cn(
              mono,
              "max-h-80 overflow-auto leading-relaxed whitespace-pre",
            )}
          >
            {text}
          </pre>
        ) : null}
        {next !== undefined ? (
          <p className="text-muted-foreground text-xs">
            {t("files.more", { offset: next })}
          </p>
        ) : null}
        {result?.status === "error" ? (
          <pre
            className={cn(
              mono,
              "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
            )}
          >
            {result.error.message}
          </pre>
        ) : runtimeError ? (
          <pre
            className={cn(
              mono,
              "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
            )}
          >
            {runtimeError}
          </pre>
        ) : null}
        {result?.status === "unsupported" ? (
          <pre
            className={cn(
              mono,
              "text-muted-foreground leading-relaxed whitespace-pre-wrap",
            )}
          >
            {result.code}
          </pre>
        ) : null}
      </div>
    </ToolCard>
  );
}

function MutationToolUI({
  kind,
  args,
  result,
  status,
}: ToolCallMessagePartProps<WriteArgs | EditArgs, MutationResult> & {
  kind: "write" | "edit";
}) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const runtimeError = toolError(result);
  const failed =
    !running && (result?.status === "error" || Boolean(runtimeError));
  const unchanged = !running && result?.status === "no-change";
  const change = result?.changes?.[0];
  const diff = change?.diff ?? "";
  const path = change?.path ?? args.path ?? "";

  return (
    <ToolCard
      slot={`file-${kind}-tool`}
      icon={
        kind === "write" ? (
          <FilePlus2Icon className="text-muted-foreground size-3 shrink-0" />
        ) : (
          <PencilIcon className="text-muted-foreground size-3 shrink-0" />
        )
      }
      title={kind === "write" ? t("files.writeTitle") : t("files.editTitle")}
      detail={path || undefined}
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("files.saving")}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t("files.failed")}
          </span>
        ) : unchanged ? (
          <span className="text-muted-foreground fade-in animate-in duration-300">
            {t("files.noChange")}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t("files.saved")}
          </span>
        )
      }
      hasDetails={Boolean(diff) || failed}
    >
      {result?.status === "error" ? (
        <pre
          className={cn(
            mono,
            "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
          )}
        >
          {result.error.message}
        </pre>
      ) : runtimeError ? (
        <pre
          className={cn(
            mono,
            "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
          )}
        >
          {runtimeError}
        </pre>
      ) : diff ? (
        <Diff diff={diff} />
      ) : null}
    </ToolCard>
  );
}

function WriteToolUI(
  props: ToolCallMessagePartProps<WriteArgs, MutationResult>,
) {
  return <MutationToolUI {...props} kind="write" />;
}

function EditToolUI(props: ToolCallMessagePartProps<EditArgs, MutationResult>) {
  return <MutationToolUI {...props} kind="edit" />;
}

function DeleteFileToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<DeleteFileArgs, DeleteFileResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const path = result?.path ?? args.path ?? "";

  return (
    <ToolCard
      slot="file-delete-tool"
      icon={<TrashIcon className="text-muted-foreground size-3 shrink-0" />}
      title={t("files.deleteTitle")}
      detail={path || undefined}
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("files.deleting")}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t("files.failed")}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t("files.deleted")}
          </span>
        )
      }
      hasDetails={failed}
    >
      {result?.error ? (
        <pre
          className={cn(
            mono,
            "text-destructive max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
          )}
        >
          {result.error}
        </pre>
      ) : null}
    </ToolCard>
  );
}

export const filesToolkit: Toolkit = {
  read: {
    type: "backend",
    display: "standalone",
    render: ReadToolUI,
  },
  write: {
    type: "backend",
    display: "standalone",
    render: WriteToolUI,
  },
  edit: {
    type: "backend",
    display: "standalone",
    render: EditToolUI,
  },
  delete_file: {
    type: "backend",
    display: "standalone",
    render: DeleteFileToolUI,
  },
};
