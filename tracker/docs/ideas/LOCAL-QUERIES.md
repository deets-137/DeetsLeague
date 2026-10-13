---
status: idea
desk_test: none
sources: []
updated: 2026-10-13
---
# Idea: ask questions about your results in plain words

> Not designed, not built. Needs trends first (NEXT.md §6).

"How was my Q accuracy in the last 10 games against last week?" A small
on-device tool-calling model turns the question into a query over the stored
results, all on the PC.

- **Candidate:** Cactus Needle 3 (Cactus Compute): a 121M-parameter, 8–29 MB
  model that picks tools, fills their arguments and extracts typed fields.
  Read 2026-10-13. The page found was a mirror on a personal Hugging Face
  account (TechnoBaptist), not Cactus's own. Confirm the official release first.
- **Not for detection.** Needle is a text model; it takes no audio.
- **Cost:** a model runtime as a dependency. A fork for the owner.
