/** Escape user-authored text at the model boundary. The stored message, the
 * UI and the clipboard keep the original; only the prompt copy loses structural
 * markup. Attachments are already data or text from a file and stay as-is. */

const INVALID_XML_TEXT = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g;

export const escapeUserText = (text: string): string =>
  text
    .replace(INVALID_XML_TEXT, "\uFFFD")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
