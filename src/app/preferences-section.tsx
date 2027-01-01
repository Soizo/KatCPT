import type { ReactNode } from "react";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** One preferences section: the registry fieldset with its legend, plus an
 * optional control (typically a master Switch valve) in the legend row.
 * `card` groups form rows inside one soft outline card (never used around
 * entity `Item` lists, which already carry their own cards). */
export function PreferencesSection({
  title,
  action,
  card = false,
  children,
  className,
}: {
  title: ReactNode;
  action?: ReactNode;
  card?: boolean;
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
      {card ? (
        <div
          className="flex flex-col gap-3 rounded-2xl border border-border/60 p-4"
          data-slot="aui_preferences-section-card"
        >
          {children}
        </div>
      ) : (
        children
      )}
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
