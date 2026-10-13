// Ambient pause (DeetsPics' copy of DeetsMusic's). The skins' endless decorative loops
// (Ocean swell, Glass aurora, Cyber storm) hold still while the panel cannot be seen. CSS
// does the pausing (`:root[data-ambient="paused"]` → animation-play-state, styles.css); this
// module only sets the attribute.
//
// It matters more here than in any sibling: the tracker's panel is hidden almost all the
// time, and League is running when it matters. A loop that kept compositing behind a hidden
// window would spend GPU the game wants.
//
// Why not `visibilitychange`: WebView2 keeps the page "visible" when the window is hidden or
// minimized (DeetsMusic, measured 2026-09-13). The window itself is asked instead, on every
// event that can change the answer: a focus change (a tray show focuses; a release-build blur
// hides) and a resize. `pauseNow()` covers the hides that come from the panel itself.
//
// It also applies "Animate backgrounds" (`backgroundMotion`) as `data-bg-motion` on <html>:
// reduced lowers --ambient-fps (skin.css), off holds the loops still and hides the storm.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { setting, onSettingsChange } from "./settings-store";

const root = document.documentElement;

/** Hold the loops still now: the panel is about to hide itself. */
export function pauseNow(): void {
  root.dataset.ambient = "paused";
}

export function initAmbient(): void {
  const win = getCurrentWindow();

  const applyMotion = () => {
    root.dataset.bgMotion = setting("backgroundMotion");
  };
  applyMotion();
  onSettingsChange((k) => {
    if (k === "backgroundMotion") applyMotion();
  });

  let seq = 0; // only the newest check may write — events can arrive in a burst
  const check = async () => {
    const mine = ++seq;
    let seen = true; // on any failure, keep the loops running
    try {
      const [visible, minimized] = await Promise.all([win.isVisible(), win.isMinimized()]);
      seen = visible && !minimized;
    } catch (e) {
      console.error("[ambient]", e);
    }
    if (mine !== seq) return;
    if (seen) delete root.dataset.ambient;
    else root.dataset.ambient = "paused";
  };

  void win.onResized(check);
  void win.onFocusChanged(check);
  void check();
}
