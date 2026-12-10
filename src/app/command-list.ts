/** The commands the composer offers, and the glyph a sent command keeps. */

import { createElement, type FC } from "react";
import { Minimize2Icon, SlashIcon, type LucideIcon } from "lucide-react";
import type { ComposerCommand } from "@/components/assistant-ui/elements/composer";

export const COMMANDS: ComposerCommand[] = [
  { name: "compact", description: "", icon: Minimize2Icon },
];

/** The icon a sent command keeps when it leaves the composer. */
const commandIcon = (name: string): LucideIcon =>
  COMMANDS.find((command) => command.name === name)?.icon ?? SlashIcon;

export const CommandGlyph: FC<{ name: string; className?: string }> = ({
  name,
  className,
}) => createElement(commandIcon(name), { className });
