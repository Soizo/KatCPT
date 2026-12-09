/* oxlint-disable react/only-export-components -- The renderers ship beside their toolkit entries. */
/** Renderers for the Python and git tool calls. The Python card shows the
 * code, stdout, generated plots and generated files; every file row is the
 * assistant-ui File element, fed a blob URL read from the session workspace.
 * The git card folds the command's text under a summary line. */

import { useTranslation } from "react-i18next";
import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { Code2Icon, GitBranchIcon } from "lucide-react";
import { Image } from "@/components/assistant-ui/elements/image";
import {
  field,
  mono,
  ShimmerLabel,
} from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";
import type {
  GitArgs,
  GitToolResult,
  PythonArgs,
  PythonToolResult,
} from "./python";
import { isImage, type WorkspaceFile } from "./workspace";
import { ToolCard } from "./tool-card";
import { useWorkspaceBlob } from "./workspace-blob";
import { WorkspaceFileRow } from "./workspace-file-row";

function PythonFileImage({
  agent,
  session,
  file,
}: {
  agent: string;
  session: string;
  file: WorkspaceFile;
}) {
  const url = useWorkspaceBlob(agent, session, file.path, file.mime);
  if (!url) return null;
  return (
    <Image.Root size="full" className="w-fit max-w-full">
      <Image.Zoom src={url} alt={file.path}>
        <Image.Preview
          src={url}
          alt={file.path}
          className="max-h-96 w-auto max-w-full"
        />
      </Image.Zoom>
    </Image.Root>
  );
}

const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)}s`;

function PythonToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<PythonArgs, PythonToolResult>) {
  const { t } = useTranslation();
  const { propStatus } = useToolArgsStatus<PythonArgs>();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const files = result?.files ?? [];
  const images = files.filter(isImage);
  const code = args.code ?? "";
  const hasDetails =
    code.length > 0 ||
    Boolean(result?.stdout) ||
    Boolean(result?.stderr) ||
    Boolean(result?.result) ||
    Boolean(result?.error) ||
    files.length > 0 ||
    (result?.deleted.length ?? 0) > 0 ||
    (result?.skipped.length ?? 0) > 0;

  const statusLine = running ? (
    <ShimmerLabel className="relative inline-block leading-none">
      {t("python.running")}
    </ShimmerLabel>
  ) : failed ? (
    <span className="text-destructive fade-in animate-in duration-300">
      {t("python.failed")}
    </span>
  ) : (
    <span className="fade-in animate-in duration-300">
      {result ? t("python.ran", { duration: seconds(result.durationMs) }) : ""}
    </span>
  );

  return (
    <ToolCard
      key={images.length > 0 ? "images" : "code"}
      slot="python-tool"
      icon={<Code2Icon className="text-muted-foreground size-3 shrink-0" />}
      title={t("python.title")}
      status={statusLine}
      hasDetails={hasDetails}
      defaultOpen={images.length > 0}
    >
      <div className="flex flex-col gap-2.5">
        {code.length > 0 && (
          <pre
            className={cn(
              mono,
              field,
              "max-h-72 overflow-auto rounded-xl p-3 leading-relaxed whitespace-pre",
            )}
          >
            {propStatus.code === "streaming" ? `${code}\n…` : code}
          </pre>
        )}
        {result?.stdout ? (
          <pre
            className={cn(
              mono,
              "max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
            )}
          >
            {result.stdout}
          </pre>
        ) : null}
        {result?.stderr ? (
          <pre
            className={cn(
              mono,
              "text-muted-foreground max-h-72 overflow-auto leading-relaxed whitespace-pre-wrap",
            )}
          >
            {result.stderr}
          </pre>
        ) : null}
        {result?.result ? (
          <pre className={cn(mono, "text-foreground/80 whitespace-pre-wrap")}>
            {`→ ${result.result}`}
          </pre>
        ) : null}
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
        {images.length > 0 && (
          <div className="flex flex-col gap-2">
            {images.map((file) => (
              <PythonFileImage
                key={file.path}
                agent={result?.agent ?? ""}
                session={result?.session ?? ""}
                file={file}
              />
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {files.map((file) => (
              <WorkspaceFileRow
                key={file.path}
                agent={result?.agent ?? ""}
                session={result?.session ?? ""}
                file={file}
              />
            ))}
          </div>
        )}
        {(result?.deleted.length ?? 0) > 0 && (
          <p className="text-muted-foreground text-xs">
            {t("python.deleted", {
              paths: result?.deleted.join(", ") ?? "",
            })}
          </p>
        )}
        {(result?.skipped.length ?? 0) > 0 && (
          <p className="text-muted-foreground text-xs">
            {t("python.skipped", {
              paths: result?.skipped.join(", ") ?? "",
            })}
          </p>
        )}
        {!running &&
          !result?.stdout &&
          !result?.stderr &&
          !result?.result &&
          !result?.error &&
          files.length === 0 && (
            <p className="text-muted-foreground text-xs">
              {t("python.noOutput")}
            </p>
          )}
      </div>
    </ToolCard>
  );
}

function GitToolUI({
  args,
  result,
  status,
}: ToolCallMessagePartProps<GitArgs, GitToolResult>) {
  const { t } = useTranslation();
  if (status.type === "incomplete") return null;

  const running = status.type === "running";
  const failed = !running && Boolean(result?.error);
  const action = args.action ?? "";
  const output = result?.output ?? "";

  return (
    <ToolCard
      slot="git-tool"
      icon={<GitBranchIcon className="text-muted-foreground size-3 shrink-0" />}
      title={t("git.title")}
      detail={action || undefined}
      status={
        running ? (
          <ShimmerLabel className="relative inline-block leading-none">
            {t("git.running")}
          </ShimmerLabel>
        ) : failed ? (
          <span className="text-destructive fade-in animate-in duration-300">
            {t("git.failed")}
          </span>
        ) : (
          <span className="fade-in animate-in duration-300">
            {t("git.done")}
          </span>
        )
      }
      hasDetails={output.length > 0 || failed}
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
      ) : (
        <pre
          className={cn(
            mono,
            "max-h-80 overflow-auto leading-relaxed whitespace-pre",
          )}
        >
          {output.split("\n").map((line, index) => (
            <div
              key={index}
              className={cn(
                line.startsWith("+") && "text-foreground",
                line.startsWith("-") && "text-destructive",
                !line && "\u00a0",
              )}
            >
              {line}
            </div>
          ))}
        </pre>
      )}
    </ToolCard>
  );
}

export const pythonToolkit: Toolkit = {
  python: {
    type: "backend",
    display: "standalone",
    render: PythonToolUI,
  },
};

export const gitToolkit: Toolkit = {
  git: {
    type: "backend",
    display: "standalone",
    render: GitToolUI,
  },
};
