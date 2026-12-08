/** One workspace file as the assistant-ui File row shared by tool cards. */

import { File } from "@/components/assistant-ui/elements/file";
import { revealWorkspaceFile, type WorkspaceFile } from "./workspace";

export function WorkspaceFileRow({
  agent,
  session,
  file,
}: {
  agent: string;
  session: string;
  file: WorkspaceFile;
}) {
  return (
    <File.Root variant="outline" size="sm" className="w-full">
      <File.Icon mimeType={file.mime} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <File.Name>{file.path}</File.Name>
        <File.Size bytes={file.bytes} className="text-xs" />
      </div>
      <File.Reveal
        name={file.path}
        onReveal={() => {
          void revealWorkspaceFile(agent, session, file.path).catch(() => {});
        }}
      />
    </File.Root>
  );
}
