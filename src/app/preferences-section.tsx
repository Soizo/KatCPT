import type { ReactNode } from "react";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** One preferences section: the registry fieldset with its legend, plus an
 * optional control (typically a master Switch valve) in the legend row. */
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

/** Explicitly labeled list-row enable switch, placed before Edit/Remove icon
 *  buttons so toggles never sit directly against destructive actions. */
export function EnabledSwitch({
  checked,
  onCheckedChange,
  label,
  dataSlot,
}: {
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
  label: string;
  dataSlot: string;
}) {
  return (
    <div className="flex items-center gap-1.5" data-slot={`${dataSlot}-group`}>
      <span className="text-muted-foreground text-xs">{label}</span>
      <Switch
        checked={checked}
        onCheckedChange={onCheckedChange}
        aria-label={label}
        data-slot={dataSlot}
      />
    </div>
  );
}
