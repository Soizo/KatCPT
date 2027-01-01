import {
  Brain,
  Code2,
  FilePen,
  FileText,
  GitBranch,
  Globe,
  Image,
  Link2,
  MessageCircleQuestion,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import type { ToolId } from "./tool-registry";

export const TOOL_ICONS: Record<ToolId, LucideIcon> = {
  websearch: Globe,
  fetch: Link2,
  python: Code2,
  git: GitBranch,
  filesRead: FileText,
  filesWrite: FilePen,
  filesDelete: Trash2,
  recall: Brain,
  media: Image,
  question: MessageCircleQuestion,
};
