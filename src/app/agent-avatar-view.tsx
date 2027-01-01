import { cn } from "@/lib/utils";
import { agentAvatarSrc } from "./agent-avatar";

/** Avatar thumbnail shared by Agent and Profile rows/previews. */
export function AgentAvatar({
  avatar,
  className,
  dataSlot = "aui_agent-avatar",
}: {
  avatar?: string;
  name?: string;
  className?: string;
  dataSlot?: string;
}) {
  // Without an avatar nothing renders (no letter/placeholder stand-in), and
  // images use object-contain without masking so they never get cropped.
  if (!avatar) return null;
  return (
    <span
      data-slot={dataSlot}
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
