// The splash screen (markup and styles in index.html, so it is on screen before the app's code has loaded).
const SEEN = 'splash:seen';
/** Long enough to be seen as a screen rather than a flicker, when the records open faster than that. */
const MIN_MS = 1100;

let going = false;
/** Take the splash away once there is something behind it. A reload in the same window doesn't wait. */
export function hideSplash() {
  const el = document.getElementById('splash');
  if (!el || going) return;
  going = true;
  let seen = false;
  try {
    seen = !!sessionStorage.getItem(SEEN);
    sessionStorage.setItem(SEEN, '1');
  } catch {
    /* private window */
  }
  setTimeout(() => {
    el.classList.add('out');
    setTimeout(() => el.remove(), 260);
  }, seen ? 0 : Math.max(0, MIN_MS - performance.now()));
}
