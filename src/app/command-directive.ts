/** The native trigger wiring for slash commands: the directive formatter
 *  that maps an inline command chip to `/name` in the composer text, the
 *  matcher that opens the menu only on a leading token with matches, and the
 *  adapter that offers the command list. The draft parser itself lives with
 *  the command message format (`commandDraftOf`). */

import type {
  DirectiveFormatter,
  TriggerAdapter,
  TriggerItem,
  TriggerMatcher,
} from "@assistant-ui/react";
import { COMMANDS } from "./command-list";
import { commandDraftOf } from "./command-message";

const NAMES = COMMANDS.map((command) => command.name);

const ITEMS: readonly TriggerItem[] = COMMANDS.map((command) => ({
  id: command.name,
  type: "command",
  label: `/${command.name}`,
  description: command.description,
}));

/** A command chip serializes to its `/name` token, so the composer text —
 *  the source of truth the send path reads — keeps the command draft format.
 *  Parsing restores the chip when the runtime rebuilds the editor. */
export const commandFormatter: DirectiveFormatter = {
  serialize: (item) => `/${item.id}`,
  parse: (text) => {
    const draft = commandDraftOf(text, NAMES);
    if (!draft) return [{ kind: "text", text }];
    const token = `/${draft.name}`;
    const rest = text.slice(token.length);
    return [
      { kind: "mention", id: draft.name, type: "command", label: token },
      ...(rest ? [{ kind: "text" as const, text: rest }] : []),
    ];
  },
};

/** The menu opens only on a slash token at the draft start whose query still
 *  matches a command; a caret past the token (in the arguments) or a query
 *  without matches closes it, so Enter sends normally. */
export const slashMatcher: TriggerMatcher = (text, triggerChar, cursor) => {
  if (!text.startsWith(triggerChar)) return null;
  const whitespace = text.search(/\s/);
  const end = whitespace === -1 ? text.length : whitespace;
  if (cursor < triggerChar.length || cursor > end) return null;
  const query = text.slice(triggerChar.length, end);
  const lower = query.toLowerCase();
  if (!COMMANDS.some((command) => command.name.startsWith(lower))) return null;
  return { query, offset: 0, endOffset: end };
};

/** A flat command list: no categories, so the popover is always in search
 *  mode and the query filters by name prefix. */
export const slashAdapter: TriggerAdapter = {
  categories: () => [],
  categoryItems: () => [],
  search: (query) => {
    const lower = query.toLowerCase();
    return ITEMS.filter((item) => item.id.startsWith(lower));
  },
};
