import { cn } from "@/lib/utils";
import { agentAvatarSrc } from "./agent-avatar";

export function AgentAvatar({
  avatar,
  className,
}: {
  avatar?: string;
  name?: string;
  className?: string;
}) {
  // Without an avatar nothing renders (no letter/placeholder stand-in), and
  // images use object-contain without masking so they never get cropped.
  if (!avatar) return null;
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
