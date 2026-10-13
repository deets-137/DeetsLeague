"""Champion config files (champions/<slug>.toml): create, edit, validate.

Edits are made line by line, not by re-serializing, so the comments that
carry the calibration notes survive. Every edit is validated before it is
written, so a bad value never reaches disk. Values are one line each (the
format ornn.toml uses); a multi-line array would not be edited correctly.
"""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CHAMPIONS = ROOT / "champions"
TEMPLATES = ROOT / "templates"

# The keys the recorder logs (recorder/src-tauri/src/input.rs `key_name`).
# An ability bound to anything else can never see a press.
RECORDED_KEYS = {"Q", "W", "E", "R", "D", "F", "1", "2", "3", "4", "5", "6", "7"}

TOP_LEVEL = {"champion", "cast_threshold", "hit_threshold"}
ABILITY_KEYS = {
    "name", "key", "cast_templates", "cast_window_ms", "hit_templates", "hit_window_ms",
    "recast_of", "recast_window_ms",
}

HEADER = re.compile(r"^\s*\[\[ability\]\]\s*(#.*)?$")


def slug(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "", name.lower())
    if not s:
        raise SystemExit(f"not a usable champion name: {name!r}")
    return s


def path_for(name: str) -> Path:
    return CHAMPIONS / f"{slug(name)}.toml"


def read(name: str) -> tuple[Path, str]:
    p = path_for(name)
    if not p.is_file():
        raise SystemExit(f"no champion config at {p} (make one: champion new {name})")
    return p, p.read_text(encoding="utf-8")


# ── validation ────────────────────────────────────────────────────────────


def _window(v) -> bool:
    return (
        isinstance(v, list) and len(v) == 2
        and all(isinstance(x, (int, float)) and not isinstance(x, bool) for x in v)
        and 0 <= v[0] <= v[1]
    )


def validate(cfg: dict) -> list[str]:
    """Everything wrong with a parsed config, as readable lines. Empty = fine."""
    errs: list[str] = []
    for k in TOP_LEVEL - cfg.keys():
        errs.append(f"missing top-level `{k}`")
    for k in cfg.keys() - TOP_LEVEL - {"ability"}:
        errs.append(f"unknown top-level `{k}`")
    for k in ("cast_threshold", "hit_threshold"):
        v = cfg.get(k)
        if k in cfg and not (isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= 1):
            errs.append(f"`{k}` must be a number from 0 to 1 (got {v!r})")

    abilities = cfg.get("ability", [])
    if not abilities:
        errs.append("no [[ability]] blocks")
    names = [a.get("name") for a in abilities]
    for a in abilities:
        n = a.get("name", "?")
        where = f"ability {n}"
        for k in a.keys() - ABILITY_KEYS:
            errs.append(f"{where}: unknown key `{k}`")
        for k in ("name", "key", "cast_window_ms", "hit_window_ms"):
            if k not in a:
                errs.append(f"{where}: missing `{k}`")
        if names.count(n) > 1:
            errs.append(f"{where}: name used more than once")
        if "key" in a and a["key"] not in RECORDED_KEYS:
            errs.append(f"{where}: key {a['key']!r} is not one the recorder logs ({' '.join(sorted(RECORDED_KEYS))})")
        for k in ("cast_window_ms", "hit_window_ms", "recast_window_ms"):
            if k in a and not _window(a[k]):
                errs.append(f"{where}: `{k}` must be [start, end] with 0 <= start <= end (got {a[k]!r})")
        for k in ("cast_templates", "hit_templates"):
            v = a.get(k, [])
            if not (isinstance(v, list) and all(isinstance(x, str) and x.endswith(".wav") for x in v)):
                errs.append(f"{where}: `{k}` must be a list of .wav file names (got {v!r})")
        parent = a.get("recast_of")
        if parent is not None:
            if parent not in names or parent == n:
                errs.append(f"{where}: recast_of {parent!r} is not another ability here")
            if "recast_window_ms" not in a:
                errs.append(f"{where}: recast_of needs a `recast_window_ms`")
        elif "recast_window_ms" in a:
            errs.append(f"{where}: `recast_window_ms` without `recast_of`")

    # Two abilities on one key only work as a cast + its recast.
    by_key: dict[str, list[dict]] = {}
    for a in abilities:
        by_key.setdefault(a.get("key"), []).append(a)
    for k, group in by_key.items():
        plain = [a.get("name") for a in group if not a.get("recast_of")]
        if len(plain) > 1:
            errs.append(f"key {k!r} is bound to {', '.join(plain)}; only one of them can lack `recast_of`")
    return errs


def parse(text: str, label: str) -> dict:
    try:
        return tomllib.loads(text)
    except tomllib.TOMLDecodeError as e:
        raise SystemExit(f"{label}: not valid TOML: {e}")


def write_checked(p: Path, text: str) -> dict:
    """Write `text` to `p` only if it parses and validates."""
    cfg = parse(text, p.name)
    errs = validate(cfg)
    if errs:
        raise SystemExit(f"not saved, {p.name} would be invalid:\n  " + "\n  ".join(errs))
    # LF, always: text mode on Windows would turn every line into CRLF and
    # make each one-value edit a whole-file diff.
    p.write_text(text, encoding="utf-8", newline="\n")
    return cfg


# ── line-level editing ────────────────────────────────────────────────────


def _is_key_line(line: str, key: str | None = None) -> bool:
    m = re.match(r"^\s*([A-Za-z0-9_]+)\s*=", line)
    return bool(m) and (key is None or m.group(1) == key)


def _blocks(lines: list[str]) -> list[tuple[int, int, str | None]]:
    """(header line, end line exclusive, ability name) for each [[ability]].
    A block ends after its last key line, so a comment paragraph that
    follows it stays where it is."""
    heads = [i for i, l in enumerate(lines) if HEADER.match(l)]
    out = []
    for j, h in enumerate(heads):
        stop = heads[j + 1] if j + 1 < len(heads) else len(lines)
        end, name = h + 1, None
        for i in range(h + 1, stop):
            if _is_key_line(lines[i]):
                end = i + 1
                if _is_key_line(lines[i], "name"):
                    name = tomllib.loads(lines[i]).get("name")
        out.append((h, end, name))
    return out


def _render(key: str, value) -> str:
    # JSON's strings, numbers, booleans and flat arrays are valid TOML.
    return f"{key} = {json.dumps(value)}\n"


def parse_value(raw: list[str]):
    """CLI words → a TOML value. One word: number, bool or quoted string as
    TOML reads it, else a bare string. Several words: a list of those."""
    def one(w: str):
        try:
            return tomllib.loads(f"v = {w}")["v"]
        except tomllib.TOMLDecodeError:
            return w
    vals = [one(w) for w in raw]
    return vals[0] if len(vals) == 1 else vals


def set_value(text: str, ability: str | None, key: str, value) -> str:
    lines = text.splitlines(keepends=True)
    if lines and not lines[-1].endswith("\n"):
        lines[-1] += "\n"
    blocks = _blocks(lines)
    if ability is None:
        if key not in TOP_LEVEL:
            raise SystemExit(f"unknown top-level key `{key}` ({', '.join(sorted(TOP_LEVEL))})")
        lo, hi = 0, blocks[0][0] if blocks else len(lines)
        last = max((i for i in range(lo, hi) if _is_key_line(lines[i])), default=-1)
        insert_at = last + 1
    else:
        if key not in ABILITY_KEYS:
            raise SystemExit(f"unknown ability key `{key}` ({', '.join(sorted(ABILITY_KEYS))})")
        match = [b for b in blocks if b[2] == ability]
        if not match:
            raise SystemExit(f"no ability named {ability!r} (have: {', '.join(str(b[2]) for b in blocks)})")
        lo, hi, _ = match[0]
        insert_at = hi
    for i in range(lo, hi):
        if _is_key_line(lines[i], key):
            # keep a trailing comment, if the line has one
            m = re.match(r"^\s*[A-Za-z0-9_]+\s*=\s*[^#]*?(\s+#.*)?$", lines[i].rstrip("\n"))
            tail = m.group(1) if m and m.group(1) else ""
            lines[i] = _render(key, value).rstrip("\n") + tail + "\n"
            return "".join(lines)
    lines.insert(insert_at, _render(key, value))
    return "".join(lines)


def ability_block(name: str, key: str, recast_of: str | None = None, note: str | None = None) -> str:
    stem = name.lower()
    out = [f"# {note}\n"] if note else []
    out += ["[[ability]]\n", _render("name", name), _render("key", key)]
    if recast_of:
        out += [_render("recast_of", recast_of), _render("recast_window_ms", [300, 4000])]
    out += [
        _render("cast_templates", [f"{stem}_cast.wav"]),
        _render("cast_window_ms", [0, 300]),
        _render("hit_templates", [f"{stem}_hit_champion.wav"]),
        _render("hit_window_ms", [80, 800]),
    ]
    return "".join(out)


def add_ability(text: str, name: str, key: str, recast_of: str | None) -> str:
    lines = text.splitlines(keepends=True)
    if lines and not lines[-1].endswith("\n"):
        lines[-1] += "\n"
    if any(b[2] == name for b in _blocks(lines)):
        raise SystemExit(f"ability {name!r} already exists")
    blocks = _blocks(lines)
    at = blocks[-1][1] if blocks else len(lines)
    lines.insert(at, "\n" + ability_block(name, key.upper(), recast_of, note="placeholder windows; calibrate"))
    return "".join(lines)


def remove_ability(text: str, name: str) -> str:
    lines = text.splitlines(keepends=True)
    match = [b for b in _blocks(lines) if b[2] == name]
    if not match:
        raise SystemExit(f"no ability named {name!r}")
    head, end, _ = match[0]
    start = head
    while start > 0 and lines[start - 1].lstrip().startswith("#"):
        start -= 1  # the comment paragraph directly above belongs to it
    if start > 0 and not lines[start - 1].strip():
        start -= 1  # and the blank line that separated it
    return "".join(lines[:start] + lines[end:])


def new_config(display: str) -> str:
    """A fresh config: Q W E R with placeholder windows."""
    out = [
        f"# {display}. EVERY NUMBER HERE IS A PLACEHOLDER: calibrate in Practice Tool\n",
        "# (tracker/docs/ops/DESK-TESTS.md). Cut templates into templates/"
        f"{slug(display)}/ with `python -m deets_tracker clip`.\n",
        "# Remove abilities that aren't skillshots: `champion remove`.\n",
        "\n",
        _render("champion", display),
        _render("cast_threshold", 0.6),
        _render("hit_threshold", 0.55),
    ]
    for k in "QWER":
        out += ["\n", ability_block(k, k)]
    return "".join(out)
