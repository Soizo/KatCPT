import type { ReactNode } from "react";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { cn } from "@/lib/utils";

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
