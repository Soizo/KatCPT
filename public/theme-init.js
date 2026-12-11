// Follow the OS until the app announces the user's choice through the
// katcpt:theme event; main.tsx dispatches it before the first render.
// A classic external script (not inline) so the CSP can keep script-src
// 'self'; it runs synchronously in <head>, before the first paint.
const mq = matchMedia("(prefers-color-scheme: dark)");
let pref = "system";

// WebKit keeps the previous paint of the text after a COLR emoji glyph when
// only the theme changes (webkit.org/b/281739). Prose isolates the glyph in its
// own element, but a textarea, input or contenteditable cannot. Re-shaping the
// field one time without the emoji font records its glyphs again with the
// current color. Only the custom-font emoji mode puts a COLR font in fields;
// Twemoji images and the platform font have no stale-paint bug, so the reshape
// stays off.
const repaintFields = () => {
  if (document.documentElement.dataset.emojiMode !== "font") return;
  for (const field of document.querySelectorAll(
    "textarea, input, [contenteditable='true']",
  )) {
    field.style.fontFamily = "var(--font-sans)";
    requestAnimationFrame(() => {
      field.style.fontFamily = "";
    });
  }
};

const apply = () => {
  document.documentElement.classList.toggle(
    "dark",
    pref === "dark" || (pref === "system" && mq.matches),
  );
  repaintFields();
};
apply();
mq.addEventListener("change", apply);
addEventListener("katcpt:theme", (e) => {
  pref = e.detail;
  apply();
});
