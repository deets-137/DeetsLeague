// Skin switching. Mirror of theme.ts: one attribute on <html>, the token sheets (skin.css)
// do the rest. The choice persists under `deets.skin`, shared by name across the family.
// All five of DeetsMusic's skins are here; Vanilla is the base layer every skin builds on
// and is not offered in the menu (DeetsMusic doctrine), though a saved "vanilla" still applies.

import { defaultSkin, resolveSkin, type SkinName } from "./look-ids";

export type { SkinName };

const STORAGE_KEY = "deets.skin";
const listeners = new Set<(name: SkinName) => void>();

/** Subscribe to skin switches (ocean.ts paints only under Ocean). Returns an unsubscribe fn. */
export function onSkinChange(cb: (name: SkinName) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function currentSkin(): SkinName {
  return document.documentElement.dataset.skin as SkinName;
}

export function applySkin(name: SkinName): void {
  const changed = document.documentElement.dataset.skin !== name;
  document.documentElement.dataset.skin = name;
  if (changed) listeners.forEach((cb) => cb(name));
  try {
    localStorage.setItem(STORAGE_KEY, name);
  } catch {
    /* private mode / storage disabled — skin still applies for the session */
  }
  markActive(name);
}

export function initSkin(): void {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(STORAGE_KEY);
  } catch {
    /* storage disabled */
  }
  applySkin(resolveSkin(saved) ?? defaultSkin());
}

// Reflect the active skin onto the flyout's radio items.
function markActive(name: string): void {
  document.querySelectorAll<HTMLElement>("[data-skin-choice]").forEach((el) => {
    el.setAttribute("aria-checked", String(el.dataset.skinChoice === name));
  });
}
