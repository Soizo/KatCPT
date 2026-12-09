/** Read-only output panel: a mono micro-label over a quiet field surface.
 * Test previews and tool echoes share this so rendered script text never
 * invents its own fill or radius. */

import { type FC, type ReactNode } from "react";
import { field, mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";

export const PreviewBlock: FC<{ label: string; children: ReactNode }> = ({
  label,
  children,
}) => (
  <div className="flex flex-col gap-1">
    <span className={cn(mono, "text-muted-foreground")}>{label}</span>
    <pre
      className={cn(
        mono,
        field,
        "font-mono! max-h-48 overflow-auto rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap",
      )}
    >
      {children}
    </pre>
  </div>
);
