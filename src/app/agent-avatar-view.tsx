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
  return (
    <span
      data-slot="aui_agent-avatar"
      className={cn(
        "bg-muted flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-medium select-none",
        className,
      )}
    >
      {avatar ? (
        <img
          src={agentAvatarSrc(avatar)}
          alt=""
          className="size-full object-contain"
          draggable={false}
        />
      ) : (
        <span className="leading-none">{Array.from(name)[0] ?? "?"}</span>
      )}
    </span>
  );
}
