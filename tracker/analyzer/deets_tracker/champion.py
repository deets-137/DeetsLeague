"""Per-champion config: champions/<name>.toml. The format is documented at the
top of champions/ornn.toml."""

from __future__ import annotations

import sys
import tomllib
from dataclasses import dataclass, field
from pathlib import Path

from .detect import Template

ROOT = Path(__file__).resolve().parent.parent


@dataclass
class Ability:
    name: str
    key: str
    cast_window: tuple[float, float]
    hit_window: tuple[float, float]
    recast_of: str | None = None
    recast_window: tuple[float, float] | None = None
    cast: list[Template] = field(default_factory=list)
    hit: list[Template] = field(default_factory=list)


@dataclass
class Champion:
    name: str
    cast_threshold: float
    hit_threshold: float
    abilities: list[Ability]
    missing: list[str]  # template files named in the config but not on disk


def _ms(pair) -> tuple[float, float]:
    return (pair[0] / 1000.0, pair[1] / 1000.0)


def load(slug: str, sr: int) -> Champion:
    path = ROOT / "champions" / f"{slug.lower()}.toml"
    if not path.is_file():
        raise SystemExit(f"no champion config at {path}")
    cfg = tomllib.loads(path.read_text(encoding="utf-8"))
    tdir = ROOT / "templates" / slug.lower()
    missing: list[str] = []

    def templates(names: list[str]) -> list[Template]:
        out = []
        for n in names:
            p = tdir / n
            if p.is_file():
                out.append(Template(p, sr))
            else:
                missing.append(n)
        return out

    abilities = [
        Ability(
            name=a["name"],
            key=a["key"],
            cast_window=_ms(a["cast_window_ms"]),
            hit_window=_ms(a["hit_window_ms"]),
            recast_of=a.get("recast_of"),
            recast_window=_ms(a["recast_window_ms"]) if "recast_window_ms" in a else None,
            cast=templates(a.get("cast_templates", [])),
            hit=templates(a.get("hit_templates", [])),
        )
        for a in cfg["ability"]
    ]
    if missing:
        print(f"[{cfg['champion']}] templates not found in {tdir}: {', '.join(missing)}", file=sys.stderr)
    return Champion(cfg["champion"], cfg["cast_threshold"], cfg["hit_threshold"], abilities, missing)
