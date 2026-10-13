---
status: built
desk_test: open
sources: [analyzer/deets_tracker/config.py, analyzer/deets_tracker/cli.py, analyzer/deets_tracker/champion.py, analyzer/champions/ornn.toml, analyzer/templates/README.md]
updated: 2026-10-13
---
# Champion configs

> Each tracked champion is one file, `analyzer/champions/<slug>.toml`: which
> abilities to track, their keys, their windows, and their template clips. The
> CLI creates and edits it (built 2026-10-13, the owner's options 1, 2 and 4).
> Option 3, `champion tune`, waits for real labels (NEXT.md).

## 1. The format

```toml
champion = "Ornn"
cast_threshold = 0.6        # score a cast template must reach
hit_threshold = 0.55        # score a hit template must reach

[[ability]]
name = "Q"
key = "Q"                   # a key the recorder logs
cast_templates = ["q_cast.wav"]
cast_window_ms = [0, 300]   # from the press
hit_templates = ["q_hit_champion.wav"]
hit_window_ms = [80, 800]   # from the cast sound

[[ability]]
name = "R2"
key = "R"
recast_of = "R1"            # a second cast on R1's key
recast_window_ms = [300, 4500]
...
```

Windows bound where a sound's **onset** may fall, not how long it plays. A
missing template is not an error (ANALYZER.md §5).

## 2. Validation

Every CLI edit is validated before it is written, and `analyze` refuses an
invalid config. The rules:
- `champion`, `cast_threshold`, `hit_threshold` present; thresholds 0 to 1.
- Each ability has `name`, `key`, `cast_window_ms`, `hit_window_ms`; names are unique.
- `key` is one the recorder logs (`RECORDED_KEYS`, kept in step with `input.rs`).
- Windows are `[start, end]` with `0 ≤ start ≤ end`.
- Templates are lists of `.wav` names.
- `recast_of` names another ability here, and needs `recast_window_ms`.
- Two abilities share a key only as a cast and its recast.
- No unknown keys, so a typo is caught.

## 3. The commands

From `tracker/analyzer`, each prefixed `python -m deets_tracker champion`:

| Command | Does |
|---|---|
| `new kaisa --display "Kai'Sa"` | Q W E R with placeholder windows, plus `templates/kaisa/` |
| `set ornn Q.hit_window_ms 100 900` | one value; several words make a list |
| `set ornn hit_threshold 0.5` | a top-level value |
| `add ornn R2 --key R --recast-of R1` | an ability with placeholder windows |
| `remove kaisa W` | the ability and the comment paragraph above it |
| `check [name]` | validate one config or all; list missing templates; exit 1 on an error |

**Edits are line-level.** The comments that carry the calibration notes survive.
Files are written LF, so a one-value edit is a one-line diff. One limit: a value
must sit on one line (a multi-line array would not be edited correctly).

## 4. Templates

See `analyzer/templates/README.md`: record Practice Tool, find the press with
`events`, cut with `clip`. Clips are gitignored: they are Riot's audio.
