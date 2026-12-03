/** Preferences layout: sidebar group → page → section → control. Each
 * section is one lowercase micro-label over one bordered card; rows touch
 * and separate with hairlines instead of gaps, so a page stays short.
 * Rows keep the label in a fixed column and the control on one line. */

import type { ComponentProps, ReactNode } from "react";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
} from "@/components/ui/item";
import { mono } from "@/components/assistant-ui/elements/surfaces";
import { cn } from "@/lib/utils";

export function SettingsSection({
  title,
  action,
  children,
  className,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      data-slot="aui_preferences-section"
      className={cn("flex flex-col gap-1.5", className)}
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          data-slot="aui_preferences-section-title"
          className={cn(mono, "text-muted-foreground text-xs lowercase")}
        >
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function SettingsCard({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      role="list"
      data-slot="aui_preferences-card"
      className={cn(
        "flex w-full flex-col overflow-hidden rounded-2xl border",
        "[&>*+*]:border-t [&>*+*]:border-border",
        className,
      )}
      {...props}
    />
  );
}

export function SettingsRow({
  label,
  description,
  children,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Item
      variant="default"
      size="sm"
      data-slot="aui_preferences-row"
      className={cn("min-h-[48px] py-2", className)}
    >
      <ItemContent className="w-36 flex-none">
        <ItemTitle>{label}</ItemTitle>
        {description ? <ItemDescription>{description}</ItemDescription> : null}
      </ItemContent>
      <ItemActions
        data-slot="aui_preferences-control"
        className="min-w-0 flex-1 justify-end gap-2"
      >
        {children}
      </ItemActions>
    </Item>
  );
}
