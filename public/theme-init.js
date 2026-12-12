// Follow the OS until the app announces the user's choice through the
// katcpt:theme event; main.tsx dispatches it before the first render.
// A classic external script (not inline) so the CSP can keep script-src
// 'self'; it runs synchronously in <head>, before the first paint.
const mq = matchMedia("(prefers-color-scheme: dark)");
let pref = "system";

// WebKit keeps the pre-toggle color of text that shares a run with a COLR
// emoji glyph (webkit.org/b/281739). Dropping the emoji family for one layout
// pass makes it re-record the glyphs with the new theme color; fonts.ts leads
// the stacks with this family while the mode is twemoji.
const repaintEmojiRuns = () => {
  const root = document.documentElement;
  if (root.dataset.emojiMode !== "twemoji") return;
  const slots = ["sans", "mono", "serif", "latex"];
  const saved = slots.map((slot) =>
    root.style.getPropertyValue(`--font-${slot}`),
  );
  slots.forEach((slot, i) =>
    root.style.setProperty(
      `--font-${slot}`,
      saved[i].replace(/^"Twemoji Clean", /, ""),
    ),
  );
  void root.offsetHeight;
  slots.forEach((slot, i) =>
    root.style.setProperty(`--font-${slot}`, saved[i]),
  );
};

const apply = () => {
  document.documentElement.classList.toggle(
    "dark",
    pref === "dark" || (pref === "system" && mq.matches),
  );
  repaintEmojiRuns();
};
apply();
mq.addEventListener("change", apply);
addEventListener("katcpt:theme", (e) => {
  pref = e.detail;
  apply();
});

// The selection foreground misses the same COLR runs: selected text keeps
// its pre-selection color while the selection background paints under it.
// Re-record on every range change, in the event so the fix lands before the
// frame paints. Caret-only moves cannot change text color, so skip them.
let lastSel = null;
document.addEventListener("selectionchange", () => {
  const sel = getSelection();
  const prev = lastSel;
  lastSel = {
    collapsed: sel.isCollapsed,
    anchorNode: sel.anchorNode,
    anchorOffset: sel.anchorOffset,
    focusNode: sel.focusNode,
    focusOffset: sel.focusOffset,
  };
  if (prev && prev.collapsed && lastSel.collapsed) return;
  if (
    prev &&
    prev.collapsed === lastSel.collapsed &&
    prev.anchorNode === lastSel.anchorNode &&
    prev.anchorOffset === lastSel.anchorOffset &&
    prev.focusNode === lastSel.focusNode &&
    prev.focusOffset === lastSel.focusOffset
  )
    return;
  repaintEmojiRuns();
});
