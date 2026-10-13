---
status: sop
desk_test: none
sources: []
updated: 2026-10-13
---
# Tracker: docs organization

> How the tracker's docs are organized. Taken from DeetsMusic's DOCS-ORG.md on
> 2026-10-13 (the owner's ask) and cut to the size of this project. When this
> doc and DeetsMusic's disagree, this doc wins for the tracker.

## 1. Terms

- A **doc** is one `.md` file under `tracker/docs/`.
- A **desk test** is the owner running the real app (or the analyzer on a real
  session) and trying the change.
- A **fork** is a choice between two or more ways to build something. The owner
  decides every fork (`LESSONS.md` §0).

## 2. The tree

| Folder | Holds |
|---|---|
| `docs/` | `HANDOFF.md` what is true now · `WORKLOG.md` each sitting · `LESSONS.md` what the owner wants · `DESIGN.md` product intent · `NEXT.md` the backlog · this file |
| `docs/architecture/` | the engine: the session format, the recorder, the analyzer |
| `docs/features/` | one feature or one champion each |
| `docs/ops/` | build, ship, diagnose, the open desk tests |
| `docs/ideas/` | not designed, not built. Never tell anyone the tracker does these. |

A doc lives in the folder of its **area**, never of its status. A status
changes; an area does not, so a link to the doc stays good.

`CLAUDE.md` lists every doc in one line. It holds no state: the state of a doc
is in its own front matter.

## 3. Front matter

Every doc starts with this block, above the `#` title:

```yaml
---
status: shipped | built | designed | project | parked | idea | foundation | sop | guide
shipped_in: 0.1.0            # only when status is shipped
desk_test: passed 2026-10-20 | open | none
sources: [recorder/src-tauri/src/audio.rs, analyzer/deets_tracker/detect.py]
updated: 2026-10-13
---
```

| status | meaning |
|---|---|
| `shipped` | in an installer the owner installed and uses |
| `built` | in the tree, not yet in daily use |
| `designed` | every fork closed, no code |
| `project` | started, not complete: forks open, or a build begun |
| `parked` | designed and stopped on purpose; kept as a record |
| `idea` | not designed. Everything in `ideas/` |
| `foundation` | the engine the features run on |
| `sop` | how the work is done |
| `guide` | written for a user |

`sources` names the files the doc describes. When you change one of those
files, read the doc and correct it in the same commit.

## 4. Part markers

A doc with a built part and an unbuilt part gives the state of the working part
in front matter. Each other part carries one line directly under its heading:

```
## 6. Champion auto-detect
> **Part:** designed · 2026-10-20
```

## 5. "As built" sections

A design doc that gets built gains an **As built** section at its end. Read it
first. Where it disagrees with the design above it, the as-built section is the
code. Do not rewrite the design to match: the design is the record of what was
decided and why.

## 6. HANDOFF and WORKLOG

- `HANDOFF.md` holds what is still true: run, ship, **Open now**, gotchas, the
  file map. Correct it in place.
- `WORKLOG.md` holds what happened: one dated `##` per sitting, newest first,
  with what was built, what was decided, and the desk-test script. Never
  correct an old entry. A later entry says what changed.
- An item in **Open now** points to the worklog entry or the doc that has the
  detail.

## 7. Style

Write in ASD-STE100 (Simplified Technical English): short sentences, active
voice, one idea per sentence, no metaphor. Name the exact control ("the tray
icon's right-click menu", "the panel's Record this game button"). Define a term
once, at the start of the doc.

## 8. Not built yet

DeetsMusic has `npm run docs:check` (links, front matter, sources). The tracker
does not. When the docs pass about 25 files, bring the owner the fork.
