"""Press → cast → hit.

For every ability key press:
  1. cast   — does the ability's cast sound start within cast_window of the
              press? No: it was on cooldown, out of mana, or cancelled, and
              the press is `no_cast`. It is not counted as a miss.
  2. dedupe — a press whose cast sound is the one an earlier press already
              claimed is a `duplicate` (spamming Q while it flies).
  3. hit    — does a hit sound start within hit_window of the cast sound?
              `hit` or `miss`; `unknown` when there is no hit template.

Practice Tool labels (Numpad1/2/0) attach to the latest press that cast, up
to LABEL_REACH seconds before them, and are scored against the result."""

from __future__ import annotations

from collections import Counter

from .champion import Ability, Champion
from .detect import best
from .session import Session

LABEL_REACH = 5.0
SAME_CAST = 0.05  # two presses whose cast sounds start this close share one cast


def _ability_for(press_t: float, key: str, champ: Champion, last_cast: dict[str, float]) -> Ability | None:
    candidates = [a for a in champ.abilities if a.key == key]
    for a in candidates:  # a recast wins when its parent was just cast
        if a.recast_of and a.recast_window and a.recast_of in last_cast:
            dt = press_t - last_cast[a.recast_of]
            if a.recast_window[0] <= dt <= a.recast_window[1]:
                return a
    plain = [a for a in candidates if not a.recast_of]
    return plain[0] if plain else None


def analyze(s: Session, champ: Champion) -> dict:
    keys = {a.key for a in champ.abilities}
    attempts: list[dict] = []
    last_cast: dict[str, float] = {}

    for e in s.events:
        if e.kind != "key_down" or e.key not in keys:
            continue
        a = _ability_for(e.t, e.key, champ, last_cast)
        if a is None:
            continue
        att: dict = {"t": round(e.t, 3), "ability": a.name}
        attempts.append(att)

        if a.cast:
            score, at, _ = best(s, e.t + a.cast_window[0], e.t + a.cast_window[1], a.cast)
            att["cast_score"] = round(score, 3)
            if score < champ.cast_threshold or at is None:
                att["result"] = "no_cast"
                continue
            cast_t = at
        else:
            cast_t = e.t
            att["cast_verified"] = False

        prev = last_cast.get(a.name)
        if prev is not None and abs(cast_t - prev) <= SAME_CAST:
            att["result"] = "duplicate"
            continue
        last_cast[a.name] = cast_t
        att["cast_t"] = round(cast_t, 3)

        if not a.hit:
            att["result"] = "unknown"
            continue
        score, at, name = best(s, cast_t + a.hit_window[0], cast_t + a.hit_window[1], a.hit)
        att["hit_score"] = round(score, 3)
        if score >= champ.hit_threshold and at is not None:
            att["result"], att["hit_t"], att["hit_template"] = "hit", round(at, 3), name
        else:
            att["result"] = "miss"

    # Labels: each pins to the latest press before it that actually cast, so
    # spamming Q and then pressing Numpad1 labels the Q that flew.
    for e in s.events:
        if e.kind != "label":
            continue
        before = [x for x in attempts if x["t"] <= e.t and e.t - x["t"] <= LABEL_REACH]
        cast = [x for x in before if "cast_t" in x]
        if cast or before:
            (cast or before)[-1]["label"] = e.key

    return {"session": s.dir.name, "champion": champ.name, "missing_templates": champ.missing,
            "summary": summarize(attempts, champ), "labels": score_labels(attempts), "attempts": attempts}


def summarize(attempts: list[dict], champ: Champion) -> dict:
    out = {}
    for a in champ.abilities:
        c = Counter(x["result"] for x in attempts if x["ability"] == a.name)
        landed, missed = c["hit"], c["miss"]
        out[a.name] = {
            "presses": sum(c.values()),
            "casts": landed + missed + c["unknown"],
            "hits": landed,
            "misses": missed,
            "unknown": c["unknown"],
            "no_cast": c["no_cast"],
            "accuracy": round(landed / (landed + missed), 3) if landed + missed else None,
        }
    return out


def score_labels(attempts: list[dict]) -> dict:
    """How the detector did against your Practice Tool labels."""
    pairs = [(x["label"], x["result"]) for x in attempts if x.get("label") in ("hit", "miss")]
    if not pairs:
        return {}
    confusion = Counter(f"{lab}->{res}" for lab, res in pairs)
    agree = sum(1 for lab, res in pairs if lab == res)
    return {"labelled": len(pairs), "agree": agree, "agreement": round(agree / len(pairs), 3), "confusion": dict(confusion)}
