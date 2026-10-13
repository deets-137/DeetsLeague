---
status: idea
desk_test: none
sources: []
updated: 2026-10-13
---
# Idea: a small audio classifier

> Not designed, not built. Only if template matching fails the desk tests
> (NEXT.md §7).

- **Backbone:** a general-audio model trained on AudioSet (BEATs or PANNs):
  impacts, explosions and clangs are in its training data.
- **Not a speech model.** Cactus Whistle (Cactus Compute's 17 MB speech-to-text
  model, 2026-10-02) has speech embeddings, tuned to tell words apart, not rock
  from metal. Its encoder could be fine-tuned, but against its training.
- **Data:** the labelled Practice Tool clips from T4 (ops/DESK-TESTS.md).
- **Runs:** locally on CPU; trains in minutes on that scale.
- **Cost:** a new dependency (a runtime for the model). A fork for the owner
  (LESSONS.md §3.8).
