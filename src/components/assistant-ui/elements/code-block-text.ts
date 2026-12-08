/**
 * Text a markdown fenced code block should display. The parser already drops
 * the fence's own line breaks, so only trailing whitespace a partially streamed
 * fence may leave is removed. Leading spaces and tabs are part of the code and
 * must survive.
 */
export const codeBlockText = (code: string) => code.trimEnd();
