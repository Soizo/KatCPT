import { cn } from "@/lib/utils";
import { agentAvatarSrc } from "./agent-avatar";

export function AgentAvatar({
  avatar,
  name,
  className,
}: {
  avatar?: string;
  name: string;
  className?: string;
}) {
  // Images render with object-contain and no overflow clipping, so a custom
  // PNG or SVG is never masked into a circle or cropped at its edges.
  if (avatar) {
    return (
      <span
        data-slot="aui_agent-avatar"
        className={cn(
          "flex size-6 shrink-0 items-center justify-center select-none",
          className,
        )}
      >
        <img
          src={agentAvatarSrc(avatar)}
          alt=""
          className="size-full object-contain"
          draggable={false}
        />
      </span>
    );
  }
  return (
    <span
      data-slot="aui_agent-avatar"
      className={cn(
        "bg-muted flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-medium select-none",
        className,
      )}
    >
      <span className="leading-none">{Array.from(name)[0] ?? "?"}</span>
    </span>
  );
}
