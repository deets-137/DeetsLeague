// Theme switching. The whole mechanism is one attribute on <html>; the token sheets
// (themes.css) do the rest. The choice persists in localStorage under `deets.theme`, the key
// shared by name across the Deets family. Ids, retired ids and the first-launch default
// come from look-ids.ts (DeetsMusic's, copied whole); public/prepaint.js holds the same.

import { defaultTheme, resolveTheme, type ThemeName } from "./look-ids";

export type { ThemeName };

const STORAGE_KEY = "deets.theme";

export function applyTheme(name: ThemeName): void {
  document.documentElement.dataset.theme = name;
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    /* private mode / storage disabled — theme still applies for the session */
  }
  markActive(name);
  syncWindowBackground();
}

/**
 * Paint the NATIVE window in the theme's canvas color, so a show or a resize never flashes
 * white for a frame. Reads the body's computed background so the role resolves.
 */
function syncWindowBackground(): void {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/.exec(getComputedStyle(document.body).backgroundColor);
  if (!m) return;
  import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => getCurrentWindow().setBackgroundColor([Number(m[1]), Number(m[2]), Number(m[3])]))
    .catch(() => { /* not in a Tauri window (a browser tab) — nothing to paint */ });
}

export function initTheme(): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* storage disabled */
  }
  // Write back through applyTheme so a migrated id is PERSISTED, not re-resolved each launch.
  applyTheme(resolveTheme(saved) ?? defaultTheme());
}

// Reflect the active theme onto the flyout's radio items.
function markActive(name: string): void {
  document.querySelectorAll<HTMLElement>("[data-theme-choice]").forEach((el) => {
    el.setAttribute("aria-checked", String(el.dataset.themeChoice === name));
  });
}
