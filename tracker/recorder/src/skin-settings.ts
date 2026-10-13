// Skin-only settings, published as attributes on <html> for skin.css to read. Other skins
// ignore them. DeetsPics' copy, cut down: the Glass sliders keep skin.css's own fallbacks
// (the locked Fancy-off values) because there is no slider UI yet.
//   oceanEdges → data-ocean-edges (soft | sand)
//   glassFancy → data-glass-fancy (on | off): on runs the live aurora drift
// DeetsMusic's Press record player and fancy scrubbers are music parts and did not come across.

import { setting, onSettingsChange } from "./settings-store";

export function initSkinSettings(): void {
  const root = document.documentElement;
  const apply = () => {
    root.dataset.oceanEdges = setting("oceanEdges");
    root.dataset.glassFancy = setting("glassFancy") ? "on" : "off";
  };
  root.dataset.fancyScrub = "off";
  apply();
  onSettingsChange((k) => {
    if (k === "oceanEdges" || k === "glassFancy") apply();
  });
}
