---
status: built
desk_test: open
sources: [recorder/src-tauri/src/lib.rs, recorder/src/main.ts, recorder/src/api.ts, recorder/index.html, recorder/src/styles.css]
updated: 2026-10-13
---
# The tray and the panel

> How the owner starts, stops and watches the recorder. Built 2026-10-13 on his
> ask ("start the recorder more intuitively, akin to DeetsRGB and
> DeetsAirplay"). Desk test: `ops/DESK-TESTS.md` T5.

## 1. Install and startup

- The installer is per-user (NSIS, no admin): `ops/RELEASE.md`.
- The first run of an installed build adds the HKCU Run key once, so the
  tracker starts with Windows. The title menu's *Launch at startup* toggle owns
  it from then on. Dev builds never touch the key.

## 2. The tray icon

- A **red dot** in the icon's bottom-right corner while recording. It is drawn
  at startup from the app icon, so there is no second icon file.
- The **tooltip** repeats the status line (§3).
- **Left-click** opens the panel at the tray. It hides when it loses focus
  (release builds only: DevTools steals focus in dev).

## 3. The right-click menu

| Row | Shown when |
|---|---|
| Status line (disabled): *● Recording since 19:04* · *League is running · not recording* · *Waiting for a game* · *Auto-record is off* | always |
| **Stop recording** | recording |
| **Record this game** | the game runs and is not recording |
| **Auto-record games** (check) | always |
| **Open last session** | a session finished since launch |
| **Open sessions folder** · **Open tracker** · **Quit tracker** | always |

The menu, icon and tooltip are rebuilt on every state change (a start, a stop,
the arm switch, the game appearing or leaving), never on a timer. Rebuilding a
menu while it is open closes it.

## 4. The panel

- The status pill, then one full-width verb: **Record this game** or a red
  **Stop recording**. It is hidden when there is no game.
- Game · Time · Inputs facts, live once a second while the panel is visible.
- **Sessions** opens the sessions folder. **Auto-record on / off** is the same
  switch as the menu's check.
- **Last session**: the folder, length, inputs, audio seconds and seconds of
  silence inserted.
- The label key hint: Num1 hit · Num2 miss · Num0 skip.
- An error line when the last start or capture failed (standing state). A
  failed click shows a toast instead.
- The title menu: **Theme**, **Skin**, *Launch at startup*, *Quit tracker*.
  Every skin's ambient layer runs behind the panels and pauses while the panel
  is hidden (architecture/UI.md).

## 5. Behaviour decided inside his ask (2026-10-13, for his review)

These were Claude's calls inside "make it intuitive". Each one is a fork he has
not seen:
1. Auto-record defaults to **on**, and the choice survives a restart.
2. **Stop recording** also skips that game for auto-record until it exits.
3. The panel's verb is hidden, not disabled, when no game runs.
4. The status line shows the start time, not a running timer (a live timer
   would rebuild the open menu).
