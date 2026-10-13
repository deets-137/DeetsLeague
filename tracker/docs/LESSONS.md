---
status: sop
desk_test: none
sources: []
updated: 2026-10-13
---
# LESSONS: what the owner tends to want in the tracker

> A record of taste and of lessons already paid for. It shapes the option you
> RECOMMEND. It never closes a fork: the owner does. The general lessons are
> carried over from DeetsMusic's LESSONS.md (2026-10-13); its evidence stays
> there. Tracker evidence is added here as it happens.

## 0. How to use this doc

1. Check §2. If a stop rule applies, stop and ask.
2. Check the feature's own doc for a decision already made. Never re-open it.
3. For anything else he has not chosen, **bring him the fork**: short options,
   the real ones only, your recommendation first. §3 and §4 tell you which one
   to recommend. They do not pick it for you.

Inside a fork he HAS chosen, build the full, polished thing without asking
again. At hand-off, list what you decided inside his choice.

## 1. The mission

Give a League player an honest number for how often their abilities land, from
their own play, without breaking Riot's rules or anyone's privacy. We are good
stewards of the user, of Riot, and of the people the user plays with.

## 2. Stop rules: ask first

1. **Riot's terms and Vanguard.** Never open, read, inject into or draw over the
   game process. No memory reads, no screen capture, no simulated input. Never
   skirt an API limit. A new data source gets checked against Riot's
   third-party policy first, and the owner decides.
2. **Privacy.** Never widen what the input hooks log, never log outside a
   game-focused window, never send a session off this PC. Template clips are
   Riot's audio: never commit or upload them.
3. **Ship and deploy.** Commit, push, merge, release, and anything that touches
   the live DeetsLeague worker (`api.deets.solutions`) or its D1 database.
4. **Loss of user data.** Deleting sessions, a destructive change to the session
   format, a reset of settings.

A stop rule is never overtaken by a good reason.

## 3. The lessons

### 3.1 Fix the cause, not the symptom
Start from evidence (the log, a probe, the recording), name the cause, then
design. Say plainly when a change only explains a failure.
- *Evidence:* the first template match scored an exact copy at 0.5. The cause
  was not the threshold. Near-silent mel bands dominated the log, so the
  matcher compared silence. A floor fixed it (2026-10-13, ANALYZER.md §3).

### 3.2 Trust the ruler before the number
Check the tool, then measure, then claim. A detector that "agrees with the
labels" on five casts has not been measured.
- *Apply:* before you quote an accuracy, name the session, the label count and
  the config values it ran with.

### 3.3 Be a good steward of Riot
Keep Riot API calls low and go through the DeetsLeague worker's budget, never
around it. Follow Riot's guidance. When the terms block a feature, drop it and
keep the record.

### 3.4 Be a good steward of users
- A user never needs File Explorer to recover or to learn what happened. The
  tray and the panel say it.
- One message per failure, in plain words.
- Privacy by structure, not by a setting (§2.2).

### 3.5 Polish and fine detail are the default
Build the finished version, not the minimum. Look for the detail a user would
feel but never report, and fix it in the same pass.
- *Evidence:* a one-value config edit first showed as a whole-file diff (CRLF).
  The CLI now writes LF (2026-10-13).

### 3.6 Don't fear complexity; give users power
Build the full feature, then make it easy to find and understand. The champion
config CLI exists because hand-editing TOML was the only way in.

### 3.7 Fewer surfaces, deterministic behavior
Extend a tool before adding one. A control lives in one place. The tray menu
and the panel show the same verbs because they are the same commands.

### 3.8 Hand-rolled and permanent tooling
Prefer our own small code over a new package when the job is bounded (the
log-mel and the WAV writer are hand-rolled). Ask before any new dependency.

### 3.9 Anything is possible; it can need a new perspective
Never write "impossible" as a verdict. Write what blocks this path, then at
least two other angles.
- *Evidence:* Riot exposes no per-cast hit data, and memory reads are banned.
  The tracker hears the hits instead: key presses plus the game's own audio.

## 4. Tie-breakers

| Question | Recommend |
|---|---|
| Nobody chose a default | The value he would want in daily use, and ask. |
| The polished version costs about twice the plain one | The polished one. |
| An existing primitive fits most of the need | Extend it. Read the whole primitive and its callers first. |
| A fork between catching every hit and fewer false hits | Fewer false hits: a number that flatters him is worse than one that is low. *Proposed by Claude 2026-10-13, not yet confirmed by the owner. Ask once, then fix or delete this row.* |
