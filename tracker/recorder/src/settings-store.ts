// The settings store: one typed object under `deets.settings` in localStorage, the single
// source for every UI preference. The same API as DeetsMusic and DeetsPics (`setting`,
// `setSetting`, `onSettingsChange`), so the primitives ported from them (hint.ts, toast.ts,
// ambient.ts) run unchanged. DeetsMusic's SETTINGS.md is the design.
//
// UI preferences only. What the recorder itself does (auto-record, launch at startup) lives
// in Rust (settings.json, lib.rs), because it must work with the panel closed.
//
// Theme and skin are NOT here: they keep their own `deets.theme` / `deets.skin` keys, shared
// by name with the rest of the family (theme.ts, skin.ts).
//
// The defaults are DeetsMusic's (2026-10-13). There is no Settings UI yet; a key changes
// from the console (`__settings.set("toasts", "failures")`) until one is designed.

export interface Settings {
  /** "Animate backgrounds": reduced lowers --ambient-fps, off holds the loops still. */
  backgroundMotion: "on" | "reduced" | "off";
  /** Glass › Fancy Glass: the live aurora drift. Off = the painted frost (DeetsMusic default). */
  glassFancy: boolean;
  /** Ocean › card edges: soft (default) or sand. */
  oceanEdges: "sand" | "soft";
  /** Hover hints on every `title`. */
  hoverHints: boolean;
  hoverHintDelay: "quick" | "normal" | "slow";
  /** Which toasts show: failures = warn + error + notices; all = every kind. */
  toasts: "failures" | "all";
}

export const DEFAULTS: Settings = {
  backgroundMotion: "on",
  glassFancy: false, // DeetsMusic, the owner's call 2026-09-16
  oceanEdges: "soft", // DeetsMusic, the owner's call 2026-09-15
  hoverHints: true,
  hoverHintDelay: "normal",
  toasts: "all", // DeetsMusic, the owner's call 2026-09-13
};

const KEY = "deets.settings";
const listeners = new Set<(changed: keyof Settings) => void>();

/** Field by field: one unreadable value falls back to its default, not the whole object. */
function load(): Settings {
  let raw: Record<string, unknown> = {};
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? "{}") ?? {};
  } catch {
    /* unreadable: every field takes its default */
  }
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS) as (keyof Settings)[]) {
    if (typeof raw[k] === typeof DEFAULTS[k]) (out as Record<string, unknown>)[k] = raw[k];
  }
  return out;
}

const store: Settings = load();

export function setting<K extends keyof Settings>(key: K): Settings[K] {
  return store[key];
}

export function setSetting<K extends keyof Settings>(key: K, value: Settings[K]): void {
  if (store[key] === value) return;
  store[key] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    /* storage disabled: the value holds for this session */
  }
  listeners.forEach((cb) => cb(key));
}

export function onSettingsChange(cb: (changed: keyof Settings) => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

declare global {
  interface Window {
    __settings?: { get: typeof setting; set: typeof setSetting; all: () => Settings };
  }
}
window.__settings = { get: setting, set: setSetting, all: () => ({ ...store }) };
