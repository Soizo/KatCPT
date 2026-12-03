/** The SVG wrapper around a sprite symbol; the id resolution and the icon
 * data live in provider-icons.ts. */

import { cn } from "@/lib/utils";
import { providerIconId } from "./provider-icons";
import sprite from "./provider-icons/sprite.svg";

export function ProviderIcon({
  id,
  className,
}: {
  id: string;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      data-slot="aui_provider-icon"
      data-provider={id}
      className={cn("size-4 shrink-0", className)}
    >
      <use href={`${sprite}#${providerIconId(id)}`} />
    </svg>
  );
}
