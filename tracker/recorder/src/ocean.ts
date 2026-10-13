// The Ocean sea, cut from DeetsMusic's ocean.ts (docs/features/OCEAN.md there). CSS moves
// the layers; this module gives them something to show: a worker (ocean-worker.ts) paints
// three depth bands at the sea's height in the theme's water and ink (ocean-texture.ts), and
// each lands as a plain background. A theme change, a new sea height or a new display scale
// repaints them. After that nothing is painted again; the compositor carries every frame.
//
// Left out on purpose, because they are driven by music: the heave (loudness), ripples
// (a play or a drop), the album-colored glow and the album light. With none of them the
// sea is DeetsMusic's calm sea exactly. ocean-texture.ts and ocean-worker.ts are copied
// whole; re-port them as files.

import { onSkinChange, currentSkin } from "./skin";
import { BANDS, seaRows } from "./ocean-texture";
import type { LayerJob } from "./ocean-worker";
import type { LayerSpec } from "./ocean-texture";
import * as diag from "./diag";

type RGB = [number, number, number];

/** A height change smaller than this keeps the painted bands (they stretch a little). */
const REPAINT_PX = 24;

let sea: HTMLElement | null = null;
let worker: Worker | null = null;
let jobSeq = 0;
const pending = new Map<number, (b: Blob | null) => void>();
/** Blob URLs in use, per box, so a replaced one is released. */
const urls = new WeakMap<HTMLElement, string>();

const active = () => currentSkin() === "ocean" && !!sea;

// ── colors ──────────────────────────────────────────────────────────────────────
// Any CSS color (color-mix, oklch, var) → sRGB, through a 1×1 canvas.
const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
swatch.canvas.width = swatch.canvas.height = 1;
function toRGB(css: string): RGB | null {
  swatch.clearRect(0, 0, 1, 1);
  swatch.fillStyle = "#000";
  swatch.fillStyle = css;
  swatch.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = swatch.getImageData(0, 0, 1, 1).data;
  return a ? [r / 255, g / 255, b / 255] : null;
}
let probe: HTMLElement | null = null;
/** A token resolved inside the sea (so skin and theme both apply) to sRGB. */
function resolve(expr: string): RGB | null {
  if (!sea) return null;
  if (!probe) {
    probe = document.createElement("span");
    probe.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
    sea.appendChild(probe);
  }
  probe.style.color = "";
  probe.style.color = expr;
  return toRGB(getComputedStyle(probe).color);
}
const to255 = (c: RGB): RGB => c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)) as RGB;

/** OKLab lightness of an sRGB color (0–1). DeetsMusic reads it from album-slots' toOKLCH;
 *  the sea only needs L, so this is that formula's first row. */
function lightness([r, g, b]: RGB): number {
  const lin = (u: number) => (u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
}
const isDark = (c: RGB) => lightness(c) < 0.55;

// ── the bands ───────────────────────────────────────────────────────────────────
function draw(spec: LayerSpec): Promise<Blob | null> {
  worker ??= (() => {
    const w = new Worker(new URL("./ocean-worker.ts", import.meta.url), { type: "module" });
    w.onmessage = (e: MessageEvent<{ id: number; blob: Blob | null; err?: string }>) => {
      if (e.data.err) diag.warn("ocean:paint", { err: e.data.err });
      pending.get(e.data.id)?.(e.data.blob);
      pending.delete(e.data.id);
    };
    return w;
  })();
  const id = ++jobSeq;
  return new Promise((res) => {
    pending.set(id, res);
    worker!.postMessage({ id, spec } satisfies LayerJob);
  });
}

/** Put a blob on a box as its background, once decoded (no half-drawn frame), and release
 *  the box's old one. */
async function setImage(el: HTMLElement, blob: Blob, size: string): Promise<void> {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  await img.decode().catch(() => {});
  const old = urls.get(el);
  el.style.backgroundImage = `url("${url}")`;
  el.style.backgroundSize = size;
  urls.set(el, url);
  if (old) URL.revokeObjectURL(old);
}

let paintSeq = 0;
let paintedHeight = 0;

async function paintSwell(): Promise<void> {
  if (!active()) return;
  const height = sea!.clientHeight;
  if (height < 40) return; // not laid out yet
  const mine = ++paintSeq;
  paintedHeight = height;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const top = resolve("var(--ocean-water-top)") ?? [0, 0, 0];
  const bottom = resolve("var(--ocean-water-bottom)") ?? top;
  const ink = resolve("var(--ocean-swell-ink)") ?? [0.5, 0.5, 0.5];
  const css = getComputedStyle(sea!);
  const shade = parseFloat(css.getPropertyValue(isDark(bottom) ? "--ocean-trough" : "--ocean-trough-light")) || 0.2;
  const rows = seaRows(height);
  await Promise.all(
    BANDS.map(async (band, i) => {
      const blob = await draw({
        w: Math.round(band.tile * dpr),
        h: Math.round(height * dpr),
        px: dpr,
        rows: rows[band.name],
        ink: to255(ink),
        top: to255(top),
        bottom: to255(bottom),
        shade,
        seed: 3 + i * 8,
      });
      const el = sea?.querySelector<HTMLElement>(`.ocean__train--${band.name}`);
      if (!blob || !el || mine !== paintSeq) return;
      el.style.setProperty("--tw", `${band.tile}px`);
      await setImage(el, blob, `${band.tile}px 100%`);
      el.toggleAttribute("data-on", true);
    }),
  );
}

export function initOcean(): void {
  sea = document.querySelector<HTMLElement>(".ocean");
  if (!sea) return;
  const root = document.documentElement;
  // after the skin's tokens apply, so the sea has its size and colors
  const enter = () => requestAnimationFrame(() => void paintSwell());
  if (currentSkin() === "ocean") enter();
  onSkinChange((name) => {
    if (name === "ocean") enter();
  });
  // A theme changes the water and the ink: repaint.
  new MutationObserver(enter).observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  // The rows are laid out for the sea's height: a new height repaints them once it settles.
  // The panel is hidden (height 0) most of the time; paintSwell skips until it is laid out.
  let resizeTimer: number | undefined;
  new ResizeObserver(() => {
    if (!active() || Math.abs(sea!.clientHeight - paintedHeight) < REPAINT_PX) return;
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => void paintSwell(), 300);
  }).observe(sea);
  // A move to a display with another scale: repaint at its pixel density.
  const watchDpr = () => {
    window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
      "change",
      () => {
        if (active()) void paintSwell();
        watchDpr();
      },
      { once: true },
    );
  };
  watchDpr();
}
