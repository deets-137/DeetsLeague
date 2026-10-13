"""python -m deets_tracker <command>

  sessions                         list finished sessions
  events  [SESSION]                print the input timeline (find sounds to cut)
  clip    [SESSION] --at S --len S --out PATH
                                   cut a template clip out of a session
  analyze [SESSION] --champion ornn
                                   press → cast → hit, written to analysis.json
  champion new NAME                create champions/NAME.toml (Q W E R placeholders)
  champion set NAME FIELD VALUE..  e.g. set ornn Q.hit_window_ms 100 900
  champion add NAME ABILITY --key K [--recast-of A]
  champion remove NAME ABILITY
  champion check [NAME]            validate; list missing templates

SESSION is a session folder, or `latest` (the default)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

from . import champion, config, session
from .analyze import analyze


def cmd_sessions(_: argparse.Namespace) -> None:
    for d in session.finished():
        meta = json.loads((d / "session.json").read_text(encoding="utf-8"))
        a = meta["audio"]
        secs = a["frames"] / a["sample_rate"] if a.get("sample_rate") else 0
        print(f"{d.name}  {secs / 60:5.1f} min  {meta['input']['events']:6d} inputs  {d}")


def cmd_events(args: argparse.Namespace) -> None:
    s = session.Session(session.resolve(args.session))
    print(f"{s.dir.name}: {s.duration:.1f} s of audio, {len(s.events)} events (t = seconds into audio.wav)")
    for e in s.events:
        if e.kind in ("key_down", "label") or (args.mouse and e.kind == "mouse_down"):
            where = f"  @{e.x},{e.y}" if e.x is not None else ""
            print(f"{e.t:9.3f}  {e.kind:10s} {e.key}{where}")


def cmd_clip(args: argparse.Namespace) -> None:
    s = session.Session(session.resolve(args.session))
    x = s.clip(args.at, args.at + args.len)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    wavfile.write(out, s.sr, (np.clip(x, -1, 1) * 32767).astype(np.int16))
    print(f"wrote {out} ({args.len * 1000:.0f} ms from {args.at:.3f} s)")


def cmd_analyze(args: argparse.Namespace) -> None:
    s = session.Session(session.resolve(args.session))
    champ = champion.load(args.champion, s.sr)
    result = analyze(s, champ)
    (s.dir / "analysis.json").write_text(json.dumps(result, indent=2), encoding="utf-8")

    print(f"{s.dir.name} · {champ.name} · {s.duration / 60:.1f} min")
    print(f"{'':4s} {'press':>6s} {'cast':>5s} {'hit':>5s} {'miss':>5s} {'?':>4s} {'acc':>6s}")
    for name, r in result["summary"].items():
        acc = f"{r['accuracy'] * 100:5.0f}%" if r["accuracy"] is not None else "     —"
        print(f"{name:4s} {r['presses']:6d} {r['casts']:5d} {r['hits']:5d} {r['misses']:5d} {r['unknown']:4d} {acc}")
    if result["labels"]:
        L = result["labels"]
        print(f"labels: {L['agree']}/{L['labelled']} agree ({L['agreement'] * 100:.0f}%) · {L['confusion']}")
    print(f"→ {s.dir / 'analysis.json'}")


# ── champion configs ──────────────────────────────────────────────────────


def cmd_champ_new(args: argparse.Namespace) -> None:
    p = config.path_for(args.name)
    if p.exists():
        raise SystemExit(f"{p} already exists")
    display = args.display or args.name.strip().title()
    config.write_checked(p, config.new_config(display))
    (config.TEMPLATES / config.slug(args.name)).mkdir(parents=True, exist_ok=True)
    print(f"created {p} (Q W E R, placeholder windows)")
    print(f"templates go in {config.TEMPLATES / config.slug(args.name)}")


def cmd_champ_set(args: argparse.Namespace) -> None:
    p, text = config.read(args.name)
    ability, _, key = args.field.rpartition(".")
    value = config.parse_value(args.value)
    config.write_checked(p, config.set_value(text, ability or None, key, value))
    print(f"{p.name}: {args.field} = {json.dumps(value)}")


def cmd_champ_add(args: argparse.Namespace) -> None:
    p, text = config.read(args.name)
    config.write_checked(p, config.add_ability(text, args.ability, args.key, args.recast_of))
    print(f"{p.name}: added {args.ability} on {args.key.upper()}" + (f" (recast of {args.recast_of})" if args.recast_of else ""))


def cmd_champ_remove(args: argparse.Namespace) -> None:
    p, text = config.read(args.name)
    config.write_checked(p, config.remove_ability(text, args.ability))
    print(f"{p.name}: removed {args.ability}")


def cmd_champ_check(args: argparse.Namespace) -> None:
    names = [args.name] if args.name else [p.stem for p in sorted(config.CHAMPIONS.glob("*.toml"))]
    failed = False
    for name in names:
        p, text = config.read(name)
        cfg = config.parse(text, p.name)
        errs = config.validate(cfg)
        tdir = config.TEMPLATES / config.slug(name)
        print(f"{p.name}: {cfg.get('champion', '?')} · cast ≥ {cfg.get('cast_threshold')} · hit ≥ {cfg.get('hit_threshold')}")
        for a in cfg.get("ability", []):
            files = [(f, (tdir / f).is_file()) for f in a.get("cast_templates", []) + a.get("hit_templates", [])]
            have = sum(ok for _, ok in files)
            recast = f" recast of {a['recast_of']}" if a.get("recast_of") else ""
            print(f"  {a.get('name', '?'):4s} key {a.get('key', '?')}{recast}  templates {have}/{len(files)}")
            for f, ok in files:
                if not ok:
                    print(f"         missing {tdir / f}")
        for e in errs:
            print(f"  ERROR {e}")
        failed |= bool(errs)
    if failed:
        raise SystemExit(1)


def main() -> None:
    # Windows consoles default to cp1252, which has no "→".
    sys.stdout.reconfigure(encoding="utf-8")
    p =argparse.ArgumentParser(prog="deets_tracker", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = p.add_subparsers(dest="cmd", required=True)

    sub.add_parser("sessions").set_defaults(fn=cmd_sessions)

    e = sub.add_parser("events")
    e.add_argument("session", nargs="?", default="latest")
    e.add_argument("--mouse", action="store_true", help="include mouse clicks")
    e.set_defaults(fn=cmd_events)

    c = sub.add_parser("clip")
    c.add_argument("session", nargs="?", default="latest")
    c.add_argument("--at", type=float, required=True, help="start, seconds into audio.wav")
    c.add_argument("--len", type=float, default=0.4, help="length in seconds (default 0.4)")
    c.add_argument("--out", required=True, help="e.g. templates/ornn/q_cast.wav")
    c.set_defaults(fn=cmd_clip)

    a = sub.add_parser("analyze")
    a.add_argument("session", nargs="?", default="latest")
    a.add_argument("--champion", default="ornn")
    a.set_defaults(fn=cmd_analyze)

    ch = sub.add_parser("champion", help="create, edit and check champion configs")
    chs = ch.add_subparsers(dest="champ_cmd", required=True)

    n = chs.add_parser("new", help="create champions/<name>.toml with Q W E R placeholders")
    n.add_argument("name")
    n.add_argument("--display", help="display name, e.g. \"Kai'Sa\" (default: the name, title-cased)")
    n.set_defaults(fn=cmd_champ_new)

    s = chs.add_parser("set", help="set one value, e.g. `set ornn Q.hit_window_ms 100 900`")
    s.add_argument("name")
    s.add_argument("field", help="ABILITY.key (Q.hit_window_ms) or a top-level key (hit_threshold)")
    s.add_argument("value", nargs="+", help="one word = a value, several = a list")
    s.set_defaults(fn=cmd_champ_set)

    ad = chs.add_parser("add", help="add an ability with placeholder windows")
    ad.add_argument("name")
    ad.add_argument("ability", help="its name, e.g. Q or R2")
    ad.add_argument("--key", required=True, help="the key it is cast with")
    ad.add_argument("--recast-of", help="for a second cast on the same key, e.g. R1")
    ad.set_defaults(fn=cmd_champ_add)

    rm = chs.add_parser("remove", help="remove an ability and its comment")
    rm.add_argument("name")
    rm.add_argument("ability")
    rm.set_defaults(fn=cmd_champ_remove)

    ck = chs.add_parser("check", help="validate a config (or all) and list missing templates")
    ck.add_argument("name", nargs="?")
    ck.set_defaults(fn=cmd_champ_check)

    args = p.parse_args()
    args.fn(args)
