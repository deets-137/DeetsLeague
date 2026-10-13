# Templates

One folder per champion (`ornn/`), one short WAV per sound, named as the
champion's config (`champions/ornn.toml`) expects. **The WAVs are gitignored**:
they are Riot's audio and stay on this machine.

## Cutting one

1. Record a Practice Tool session. Cast the ability a few times, slowly, with
   nothing else going on (no minions, no music: in League's sound settings,
   mute Music, Announcer and Voice).
2. Find the presses: `python -m deets_tracker events`. The sound starts a
   little after the press.
3. Open the session's `audio.wav` in Audacity or similar to find the onset
   precisely, then cut it:
   `python -m deets_tracker clip --at 12.34 --len 0.3 --out templates/ornn/q_cast.wav`
4. Keep clips short (0.2–0.5 s). A template should hold only the onset that
   makes the sound recognisable, not its whole tail.

Cutting from your own recordings, not extracting from the game files, is
deliberate: the clip then carries the in-game mix — your volume settings,
League's processing — exactly as the matcher will hear it.
