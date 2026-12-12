// Follow the OS until the app announces the user's choice through the
// katcpt:theme event; main.tsx dispatches it before the first render.
// A classic external script (not inline) so the CSP can keep script-src
// 'self'; it runs synchronously in <head>, before the first paint.
const mq = matchMedia("(prefers-color-scheme: dark)");
let pref = "system";

const apply = () => {
  document.documentElement.classList.toggle(
    "dark",
    pref === "dark" || (pref === "system" && mq.matches),
  );
};
apply();
mq.addEventListener("change", apply);
addEventListener("katcpt:theme", (e) => {
  pref = e.detail;
  apply();
});
