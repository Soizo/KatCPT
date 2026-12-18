/** The SVG wrapper around a search-source mark; the symbol resolution and
 * the icon data live in search-provider-icons.ts. Branded kinds paint their
 * sprite symbol; custom sources fall back to lucide's generic marks. */

import { Globe, Plug, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import sprite from "./search-icons/sprite.svg";
import {
  searchProviderIconId,
  type SearchGenericKind,
} from "./search-provider-icons";
import type { SearchProviderId } from "./user-data-schema";

/** The custom kinds' stand-ins, mirroring the old settings list icons. */
const GENERIC_ICONS: Record<SearchGenericKind, LucideIcon> = {
  http: Globe,
  mcp: Plug,
};

export function SearchProviderIcon({
  kind,
  className,
}: {
  kind: SearchProviderId;
  className?: string;
}) {
  const symbol = searchProviderIconId(kind);
  if (!symbol) {
    const Icon = GENERIC_ICONS[kind as SearchGenericKind];
    return (
      <Icon
        aria-hidden
        data-slot="aui_search-provider-icon"
        className={cn("shrink-0", className)}
      />
    );
  }
  return (
    <svg
      aria-hidden
      data-slot="aui_search-provider-icon"
      data-search-provider={kind}
      className={cn("size-4 shrink-0", className)}
    >
      <use href={`${sprite}#${symbol}`} />
    </svg>
  );
}
