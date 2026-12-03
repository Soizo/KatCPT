/* oxlint-disable react/only-export-components -- The renderers ship beside their toolkit entries. */
/** Renderers for the Python and git tool calls. The Python card shows the
 * code, stdout, generated plots and generated files; every file row is the
 * assistant-ui File element, fed a blob URL read from the session workspace.
 * The git card folds the command's text under a summary line. */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  useToolArgsStatus,
  type ToolCallMessagePartProps,
  type Toolkit,
} from "@assistant-ui/react";
import { ChevronDownIcon, Code2Icon, GitBranchIcon } from "lucide-react";
import { File } from "@/components/assistant-ui/elements/file";
import {
  CollapsibleContent,
  CollapsibleRoot,
  CollapsibleTrigger,
} from "@/components/assistant-ui/elements/collapsible-root";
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
import {
  decodeBase64,
  isImage,
  readWorkspaceFile,
  type WorkspaceFile,
} from "./workspace";

/** A blob URL for one workspace file, read on mount. The URL is revoked with
 * the card; a missing file leaves the row without a download. */
const useWorkspaceBlob = (
  agent: string,
  session: string,
  path: string,
  mime: string,
): string | undefined => {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    let alive = true;
    let current: string | undefined;
    void readWorkspaceFile(agent, session, path)
      .then((base64) => {
        if (!alive || !base64) return;
        current = URL.createObjectURL(
          new Blob([decodeBase64(base64)], { type: mime }),
        );
        setUrl(current);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (current) URL.revokeObjectURL(current);
    };
  }, [agent, session, path, mime]);
  return url;
};

function WorkspaceImage({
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
    <img
      src={url}
      alt={file.path}
      loading="lazy"
      className="border-border/60 bg-muted/30 max-h-96 w-auto max-w-full rounded-xl border object-contain"
    />
  );
}

function WorkspaceFileRow({
  agent,
  session,
  file,
}: {
  agent: string;
  session: string;
  file: WorkspaceFile;
}) {
  const url = useWorkspaceBlob(agent, session, file.path, file.mime);
  return (
    <File.Root variant="outline" size="sm" className="w-full">
      <File.Icon mimeType={file.mime} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <File.Name>{file.path}</File.Name>
        <File.Size bytes={file.bytes} className="text-xs" />
      </div>
      {url && (
        <File.Download
          data={url}
          mimeType={file.mime}
          filename={file.path}
          sourceType="url"
        />
      )}
    </File.Root>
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
    <CollapsibleRoot
      key={images.length > 0 ? "images" : "code"}
      data-slot="python-tool"
      defaultOpen={images.length > 0}
      className="my-2 flex w-full max-w-none flex-col gap-2.5"
    >
      <CollapsibleTrigger className="group/trigger flex w-full items-start gap-2.5 text-start">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <span
            className={cn(
              field,
              "text-foreground/80 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs",
            )}
          >
            <Code2Icon className="text-muted-foreground size-3 shrink-0" />
            {t("python.title")}
          </span>
          <div className="text-muted-foreground text-xs">{statusLine}</div>
        </div>
        {hasDetails && (
          <ChevronDownIcon
            className={cn(
              "text-muted-foreground mt-2 size-3.5 shrink-0",
              "transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
              "-rotate-90",
              "group-data-open/trigger:rotate-0",
              "group-data-panel-open/trigger:rotate-0",
            )}
          />
        )}
      </CollapsibleTrigger>

      <CollapsibleContent
        className={cn(
          "-mx-2.5 px-2.5",
          "relative overflow-hidden text-sm outline-none",
          "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none",
          "data-closed:animate-collapsible-up",
          "data-open:animate-collapsible-down",
          "data-closed:fill-mode-forwards",
          "data-closed:pointer-events-none",
          "[--tw-duration:200ms]",
        )}
      >
        <div className="flex flex-col gap-2.5">
          {code.length > 0 && (
            <pre
              className={cn(
                mono,
                "bg-muted/40 max-h-72 overflow-auto rounded-lg p-3 leading-relaxed whitespace-pre",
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
                <WorkspaceImage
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
      </CollapsibleContent>
    </CollapsibleRoot>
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
    <CollapsibleRoot
      data-slot="git-tool"
      className="my-2 flex w-full max-w-none flex-col gap-2.5"
    >
      <CollapsibleTrigger className="group/trigger flex w-full items-start gap-2.5 text-start">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
          <span
            className={cn(
              field,
              "text-foreground/80 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs",
            )}
          >
            <GitBranchIcon className="text-muted-foreground size-3 shrink-0" />
            {t("git.title")}
            {action && (
              <span className={cn(mono, "text-muted-foreground")}>
                {action}
              </span>
            )}
          </span>
          <div className="text-muted-foreground text-xs">
            {running ? (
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
            )}
          </div>
        </div>
        {(output.length > 0 || failed) && (
          <ChevronDownIcon
            className={cn(
              "text-muted-foreground mt-2 size-3.5 shrink-0",
              "transition-transform duration-200 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none",
              "-rotate-90",
              "group-data-open/trigger:rotate-0",
              "group-data-panel-open/trigger:rotate-0",
            )}
          />
        )}
      </CollapsibleTrigger>
      <CollapsibleContent
        className={cn(
          "-mx-2.5 px-2.5",
          "relative overflow-hidden text-sm outline-none",
          "ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:animate-none",
          "data-closed:animate-collapsible-up",
          "data-open:animate-collapsible-down",
          "data-closed:fill-mode-forwards",
          "data-closed:pointer-events-none",
          "[--tw-duration:200ms]",
        )}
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
      </CollapsibleContent>
    </CollapsibleRoot>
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
