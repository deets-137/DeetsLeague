---
status: sop
desk_test: none
sources: []
updated: 2026-10-13
---
# Open desk tests

> One runbook for every test that waits on the real game. Who can run each:
> **owner** (needs League and a person at the keyboard) or **agent** (from a
> session, on files the owner made). Record each result in the table at the end
> and in WORKLOG.md.

## Setup

1. Install the latest build from `tracker/installers/`.
2. In League › Settings › Sound: mute Music, Announcer and Voice.
3. Practice Tool, Ornn, one target dummy, nothing else on the map.

## T1. A session records (owner)

Start Practice Tool. **Expect:** within a second, the tray icon gets the red
dot and the menu says *● Recording since hh:mm*. Exit the game. **Expect:** the
dot goes; `tracker.log` has a `start (auto)` and a `stop (game exited)` line.

## T2. Audio is League's only (owner)

Play music in another app during T1. **Expect:** `audio.wav` holds game sounds
and no music. `gap-filled` in the log is small for a busy game.

## T3. Input is game-only, and Vanguard is quiet (owner)

During T1, cast Q W E R a few times, then alt-tab and type in Discord.
**Expect:** `events` lists the casts and none of the Discord typing. No Vanguard
warning or kick.

## T4. The analyzer on Ornn (owner, then agent)

1. Owner: cast Q at the dummy 20 times, pressing Num1 after each hit and Num2
   after each miss. Same for E and R.
2. Owner or agent: cut the templates (`analyzer/templates/README.md`).
3. Agent: `python -m deets_tracker analyze --champion ornn`, then tune windows
   with `champion set` until the label agreement stops rising. Record the
   values and the agreement.
4. Answer the questions in features/ORNN.md §2.

## T5. The tray (owner)

- Right-click: the menu matches features/TRAY.md §3 in each state.
- *Stop recording* mid-game: the dot goes and does not come back for that game.
  *Record this game* starts it again.
- Untick *Auto-record games*, restart the tracker: it stays unticked.
- After install, sign out and in: the tracker starts with Windows.
- Click *Stop recording* in the panel: the panel stays responsive while the
  session closes.

## T6. Themes and skins (owner)

- Title menu › Skin: Press, Ocean, Glass, Cyber each restyle the panel. Ocean
  shows a rolling sea, Cyber shows lightning, Press a halftone, Glass frosted
  panels.
- Title menu › Theme: each of the six recolors the panel, under every skin.
- Close and reopen the tracker: the choice holds, with no flash of another look.
- Hover a button with a hint (*Auto-record on*): a themed hint box, not the
  Windows tooltip.
- Hide the panel during a game under Ocean or Cyber: Task Manager shows the
  tracker's GPU use drop to about zero.

## Results

| Test | Date | Who | Result |
|---|---|---|---|
| T1 | | | |
| T2 | | | |
| T3 | | | |
| T4 | | | |
| T5 | | | |
| T6 | | | |
