"""Per-champion config: champions/<name>.toml, loaded with its templates for
analysis. The format is documented at the top of champions/ornn.toml;
creating, editing and checking configs lives in config.py."""

from __future__ import annotations

import sys
from dataclasses import dataclass, field

from . import config
from .detect import Template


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


def load(name: str, sr: int) -> Champion:
    path, text = config.read(name)
    cfg = config.parse(text, path.name)
    errs = config.validate(cfg)
    if errs:
        raise SystemExit(f"{path.name} is invalid (see `champion check {name}`):\n  " + "\n  ".join(errs))
    tdir = config.TEMPLATES / config.slug(name)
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
