/** A compact enumerated choice: the P0 agent/provider picker, shared by every
 * settings row instead of the stock Select. */

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export type Choice = { value: string; label: ReactNode };

export function ChoicePicker({
  value,
  items,
  onValueChange,
  label,
  id,
  className,
  dataSlot,
}: {
  value: string;
  items: readonly Choice[];
  onValueChange: (value: string) => void;
  label?: string;
  id?: string;
  className?: string;
  dataSlot?: string;
}) {
  const current = items.find((item) => item.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            id={id}
            aria-label={label}
            data-slot={dataSlot}
            className={cn("max-w-64", className)}
          />
        }
      >
        <span className="min-w-0 truncate">
          {current ? current.label : null}
        </span>
        <ChevronDown className="text-muted-foreground shrink-0" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => {
            if (next && next !== value) onValueChange(next);
          }}
        >
          {items.map((item) => (
            <DropdownMenuRadioItem
              key={item.value}
              value={item.value}
              closeOnClick
            >
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
