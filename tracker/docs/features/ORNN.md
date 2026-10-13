---
status: project
desk_test: open
sources: [analyzer/champions/ornn.toml]
updated: 2026-10-13
---
# Ornn

> The first champion (the owner's pick, 2026-10-13). The config exists with
> placeholder windows; no template is cut and no real session is analyzed.

## 1. Why Ornn

Few, loud, distinct sounds, and the skillshots carry the result:
- **Q, Volcanic Rupture:** the skillshot. A fissure, then a pillar.
- **E, Searing Charge:** a dash that connects or does not.
- **R, Call of the Forge God:** two chances. R1, the elemental walking in; R2,
  the headbutt that sends it back (`recast_of = "R1"`).
- **W, Bellows Breath** is not tracked: a short cone that almost always lands.

## 2. Open questions (answer in the first Practice Tool session)

1. Does Q on a minion sound like Q on a champion? If yes, a Q hit needs a second
   signal, or the number counts minions.
2. Is E into terrain or a pillar (the shockwave) separable from E into a champion?
3. Is the R1 elemental audible when it is far off screen?
4. Are the placeholder windows near the truth? Calibrate with labels.

## 3. Later

- The Brittle proc (W and the passive) has a sharp clang. It could count a
  "CC follow-up landed" signal (NEXT.md).
