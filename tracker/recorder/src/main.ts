import { applyTheme, initTheme, type ThemeName } from "./theme";
import { applySkin, initSkin, type SkinName } from "./skin";
import { initSkinSettings } from "./skin-settings";
import { initAmbient, pauseNow } from "./ambient";
import { initOcean } from "./ocean";
import { initStorm } from "./storm";
import { initHints } from "./hint";
import { toast } from "./toast";
import {
  appQuit,
  autostartGet,
  autostartSet,
  openSessions,
  panelHide,
  recordNow,
  setArmed,
  status,
  stopNow,
  type Status,
} from "./api";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const clock = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, "0")}`;
};

function render(s: Status): void {
  const state = $("rec-status");
  const text = state.querySelector(".status__text")!;
  if (s.recording) {
    state.dataset.status = "rec";
    text.textContent = "Recording";
  } else if (s.game_pid) {
    state.dataset.status = "off";
    text.textContent = "Not recording";
  } else if (!s.armed) {
    state.dataset.status = "off";
    text.textContent = "Auto-record off";
  } else {
    state.dataset.status = "probing";
    text.textContent = "Waiting for a game";
  }

  // The one verb: Stop while recording, Record now while a game runs unrecorded.
  const primary = $("primary");
  primary.hidden = !s.recording && !s.game_pid;
  primary.dataset.action = s.recording ? "stop" : "record";
  primary.textContent = s.recording ? "Stop recording" : "Record this game";

  const armed = $("armed");
  armed.setAttribute("aria-pressed", String(s.armed));
  armed.textContent = s.armed ? "Auto-record on" : "Auto-record off";

  $("v-game").textContent = s.game_pid ? `pid ${s.game_pid}` : "not running";
  $("v-time").textContent = s.recording ? clock(Date.now() - s.recording.started_unix_ms) : "—";
  $("v-inputs").textContent = s.recording ? String(s.recording.events) : "—";

  const last = $("last");
  last.hidden = !s.last;
  if (s.last) {
    const a = s.last.audio;
    $("l-dir").textContent = s.last.dir;
    $("l-time").textContent = clock(s.last.ended_unix_ms - s.last.started_unix_ms);
    $("l-inputs").textContent = String(s.last.input.events);
    $("l-audio").textContent = a.frames
      ? `${(a.frames / a.sample_rate).toFixed(0)} s` + (a.gap_frames ? ` · ${(a.gap_frames / a.sample_rate).toFixed(1)} s silent` : "")
      : "none";
  }

  const err = $("error");
  err.hidden = !s.error;
  err.textContent = s.error ?? "";
}

window.addEventListener("DOMContentLoaded", () => {
  // Appearance first (the pre-paint already set both attributes; these persist and mark
  // the menus), then the layers that read the skin, then the hover hints over the page.
  initTheme();
  initSkin();
  initSkinSettings();
  initAmbient();
  initOcean();
  initStorm();
  initHints();

  const refresh = () =>
    status()
      .then(render)
      .catch((e) => {
        $("error").hidden = false;
        $("error").textContent = String(e);
      });

  // A failed click is a toast: it passes. The error line is for standing state only.
  const failed = (what: string, e: unknown) => toast({ kind: "error", text: `${what}: ${String(e)}` });

  $("armed").addEventListener("click", async () => {
    const on = $("armed").getAttribute("aria-pressed") !== "true";
    try {
      await setArmed(on);
    } catch (e) {
      failed("Couldn't change auto-record", e);
    }
    void refresh();
  });
  $("primary").addEventListener("click", async () => {
    const btn = $("primary");
    const stopping = btn.dataset.action === "stop";
    btn.classList.add("is-busy");
    try {
      await (stopping ? stopNow() : recordNow());
    } catch (e) {
      failed(stopping ? "Couldn't stop recording" : "Couldn't start recording", e);
    } finally {
      btn.classList.remove("is-busy");
      void refresh();
    }
  });
  $("open-sessions").addEventListener("click", () => void openSessions().catch((e) => failed("Couldn't open the sessions folder", e)));

  // ── Launch at startup (toggle row; the HKCU Run key is the source of truth) ──
  const autostartToggle = $("autostart-toggle");
  void autostartGet().then((on) => autostartToggle.setAttribute("aria-checked", String(on)));
  autostartToggle.addEventListener("click", async (e) => {
    e.stopPropagation(); // keep the menu open so the dot feedback is visible
    const next = autostartToggle.getAttribute("aria-checked") !== "true";
    try {
      autostartToggle.setAttribute("aria-checked", String(await autostartSet(next)));
    } catch (err) {
      failed("Couldn't change Launch at startup", err);
    }
  });

  // ── chrome ──
  // Hiding from the panel itself pauses the loops at once (ambient.ts would also see it,
  // one IPC round trip later).
  const hide = () => {
    pauseNow();
    void panelHide();
  };
  $("tl-close").addEventListener("click", hide);
  $("quit").addEventListener("click", () => void appQuit());

  // Settings menu: click to toggle, click-away / Escape to close.
  const trigger = $("settings-trigger");
  const menu = $("settings-menu");
  const closeMenu = () => {
    menu.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  };
  trigger.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden = !menu.hidden;
    trigger.setAttribute("aria-expanded", String(!menu.hidden));
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target as Node)) closeMenu();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!menu.hidden) closeMenu();
      else hide();
    }
  });
  document.querySelectorAll<HTMLElement>("[data-theme-choice]").forEach((el) => {
    el.addEventListener("click", () => {
      applyTheme(el.dataset.themeChoice as ThemeName);
      closeMenu();
    });
  });
  document.querySelectorAll<HTMLElement>("[data-skin-choice]").forEach((el) => {
    el.addEventListener("click", () => {
      applySkin(el.dataset.skinChoice as SkinName);
      closeMenu();
    });
  });

  // The panel is small and mostly hidden; polling once a second is cheaper to reason about
  // than an event channel, and status() is a few locks. Not while hidden: WebView2 reports
  // a hidden window as "visible", so ambient.ts's pause flag is the real answer.
  void refresh();
  window.setInterval(() => {
    if (document.documentElement.dataset.ambient !== "paused") void refresh();
  }, 1000);
});
