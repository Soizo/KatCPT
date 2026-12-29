import type { ReactNode } from "react";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { cn } from "@/lib/utils";

/** Trailing row actions sit quiet until the row itself is engaged: every
 * edit/remove button in a list row reveals together on hover or focus, while
 * state controls (Switch) stay always visible. */
export const rowActionReveal =
  "opacity-60 transition-opacity duration-150 group-hover/item:opacity-100 group-focus-within/item:opacity-100 focus-visible:opacity-100";

/** One preferences section: the registry fieldset with its legend, plus an
 * optional control that belongs to the legend row. */
export function PreferencesSection({
  title,
  action,
  children,
  className,
}: {
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <FieldSet className={cn("min-w-0 gap-3", className)}>
      <FieldLegend
        className={cn(action && "flex items-center justify-between gap-2")}
      >
        {title}
        {action}
      </FieldLegend>
      {children}
    </FieldSet>
  );
}
