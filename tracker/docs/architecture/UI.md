---
status: foundation
desk_test: open
sources: [recorder/src/styles.css, recorder/src/styles/, recorder/src/look-ids.ts, recorder/src/theme.ts, recorder/src/skin.ts, recorder/src/skin-settings.ts, recorder/src/ambient.ts, recorder/src/ocean.ts, recorder/src/ocean-texture.ts, recorder/src/ocean-worker.ts, recorder/src/storm.ts, recorder/src/hint.ts, recorder/src/toast.ts, recorder/src/settings-store.ts, recorder/src/diag.ts, recorder/public/prepaint.js, recorder/index.html]
updated: 2026-10-13
---
# The UI system: themes, skins, primitives

> The tracker's panel carries the Deets family's whole look: all six themes and
> all of DeetsMusic's user skins, so it stays consistent with the other apps and
> is ready for more UI later (the owner's ask, 2026-10-13). Cards were not
> ported. Desk test: `ops/DESK-TESTS.md` T6.

## 1. Terms

- **Theme:** the colors. One attribute, `data-theme` on `<html>`. Six:
  Lilac, Green, Sepia, Moonlight, Black & Yellow, Black & Red.
- **Skin:** everything else: type, geometry, spacing, motion, the canvas and
  its ambient layer. One attribute, `data-skin`. Press, Ocean, Glass, Cyber, and
  Vanilla, the base every skin builds on (never offered in the menu).
- **Tiers:** palette (raw colors) → theme (roles) → skin (tokens). A component
  rule names a role or a token, never a raw value.
- **Ambient layer:** a decorative loop behind the panels: Ocean's sea, Glass's
  aurora, Cyber's storm. Press paints a static halftone instead.

## 2. What came from where

| File(s) | Source | Rule |
|---|---|---|
| `styles/palette.css`, `themes.css`, `skin.css`, `fonts.css`, `fonts/` | DeetsMusic `src/styles/`, **byte-identical** | Re-port by copying. Never edit. |
| `styles/ambient.css`, `styles/panel.css` | DeetsMusic `src/styles.css` §Ocean / §Aurora / §Storm layer and §Panel primitive / §Sand edges, verbatim | Re-port by copying the sections. Never edit. |
| `look-ids.ts`, `ocean-texture.ts`, `ocean-worker.ts` | DeetsMusic, whole | Re-port by copying. |
| `hint.ts`, `toast.ts`, `storm.ts`, `styles/hint.css`, `styles/toast.css` | DeetsPics (the small-app copies of DeetsMusic's) | Re-port by copying. |
| `theme.ts`, `skin.ts`, `skin-settings.ts`, `ambient.ts`, `ocean.ts`, `public/prepaint.js` | adapted from DeetsPics / DeetsMusic; each file's header says what changed | Edit here. |
| `settings-store.ts`, `diag.ts` | the siblings' API, the tracker's own small body | Edit here. |
| `styles/tracker-skin.css` | the tracker's own skin tokens (`--status-dot`, `--row-label-w`) | Edit here. |
| `styles.css` | chrome (via DeetsRGB) + the tracker's own rows | Edit here. |

**Why byte-identical.** Unused tokens cost nothing. A file that matches its
source makes the next re-port a copy and a diff, not a merge. DeetsRGB pruned its
copy; that is why it fell behind.

## 3. Defaults and stored choices

- First launch follows the OS: **Press × Lilac** on light, **Cyber × Black &
  Red** on dark (DeetsMusic's pairs, `look-ids.ts`).
- The choice is stored under `deets.theme` and `deets.skin` in localStorage,
  the keys shared by name with the family. Retired ids migrate (`look-ids.ts`).
- `public/prepaint.js` applies both before the stylesheet, so no launch flashes
  the wrong look. It holds the same maps as `look-ids.ts`: keep them in step.
- The title menu has **Theme** and **Skin** flyouts.

## 4. The ambient layers

- **Ocean:** `ocean.ts` paints three swell bands in a Web Worker, once per theme,
  height and display scale; CSS rolls and bobs them. DeetsMusic's music parts
  (the heave, ripples, the album glow and light) are left out; their markup and
  CSS stay, inert.
- **Glass:** the aurora drifts only with Fancy Glass on. The default is off (the
  painted frost; DeetsMusic, the owner's call 2026-09-16).
- **Cyber:** two lightning strikes; `storm.ts` re-rolls where each lands.
- **Paused while hidden.** `ambient.ts` sets `data-ambient="paused"` whenever the
  panel is hidden or minimized, and the CSS holds every loop. The panel is hidden
  nearly all the time, often while League runs, so this keeps the tracker off the
  GPU. The status poll also stops while paused.

## 5. Primitives

- **Hover hints** (`hint.ts`): every `title` becomes a themed hint box. Write
  `title="…"` as usual. Settings: `hoverHints`, `hoverHintDelay`.
- **Toasts** (`toast.ts`): `toast({ kind, text, sticky, actions })`. A failed
  click is a toast. Standing state (the last start failed) stays on the panel's
  error line. Setting: `toasts` (`all` by default).
- **Settings store** (`settings-store.ts`): `setting`, `setSetting`,
  `onSettingsChange`, the siblings' API. UI preferences only; the recorder's own
  settings are in Rust. No Settings UI yet: `__settings.set(key, value)` from the
  DevTools console.

## 6. Not ported

- The cards and the card engine (the owner's call).
- The appearance transition (the launch-cover fade on a theme or skin change):
  it needs the boot cover. The switch is a snap.
- Glass sliders, the Ocean sand slider, Album light, the Press record player,
  the fancy scrubbers, the wallpaper layer, the surfaces (mini / midi / max).
- A Settings card. Bring the fork when the first UI setting needs a row.
