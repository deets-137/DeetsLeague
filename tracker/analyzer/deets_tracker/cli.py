"""python -m deets_tracker <command>

  sessions                         list finished sessions
  events  [SESSION]                print the input timeline (find sounds to cut)
  clip    [SESSION] --at S --len S --out PATH
                                   cut a template clip out of a session
  analyze [SESSION] --champion ornn
                                   press → cast → hit, written to analysis.json

SESSION is a session folder, or `latest` (the default)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
from scipy.io import wavfile

from . import champion, session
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

    args = p.parse_args()
    args.fn(args)
