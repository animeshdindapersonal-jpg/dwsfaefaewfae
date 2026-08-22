# -*- coding: utf-8 -*-
"""
ULTRAKINETIC SquadMind - the Python tactical brain (runs in PyScript/Pyodide).

Consumes gameplay snapshots as JSON, maintains an exponential-decay model of
the player, selects a counter-doctrine, and returns spawn/loot biases plus
telepathy lines that are GROUNDED in the decision that produced them.

Stdlib only (json/math) so the runtime downloads nothing extra. The bridge
(src/engine/AIBrain.ts) calls window.pyTick(snapshot_json) at 2 Hz and holds
an identical TypeScript LocalBrain as a zero-downtime fallback.
"""

import json
import math

try:
    from pyscript import window  # PyScript runtime
except Exception:  # pragma: no cover - plain pyodide / tests
    try:
        import js as _js

        class _W:
            localStorage = _js.window.localStorage

        window = _W
    except Exception:
        window = None

FEATURES_KEY = "ultrakinetic_brain_features_v1"
ALPHA = 0.15  # EWMA blend weight for fresh observations

DEFAULT_FEATURES = {
    "preferredRange": 12.0,
    "dashRate": 0.0,
    "aggression": 0.0,
    "fragility": 0.0,
    "weaponAffinity": {},
}


def _load_features():
    if window is None:
        return dict(DEFAULT_FEATURES)
    try:
        raw = window.localStorage.getItem(FEATURES_KEY)
        if raw:
            data = json.loads(raw)
            merged = dict(DEFAULT_FEATURES)
            merged.update({k: v for k, v in data.items() if k in merged})
            return merged
    except Exception:
        pass
    return dict(DEFAULT_FEATURES)


def _save_features(features):
    if window is None:
        return
    try:
        window.localStorage.setItem(FEATURES_KEY, json.dumps(features))
    except Exception:
        pass


class SquadMind:
    """Stateful tactical model of one player. Persists across sessions."""

    def __init__(self):
        self.features = _load_features()
        self.last_kills = 0
        self.last_damage_taken = 0
        self.last_dashes = 0
        self.last_tick_time = 0.0
        self.last_doctrine = ""
        self.ticks = 0

    # ------------------------------------------------------------------ #

    def observe(self, snap):
        """Fold one snapshot into the player model (EWMA)."""
        dt = max(0.25, (snap.get("timeAlive", 0.0) - self.last_tick_time) or 1.0)

        f = self.features
        f["preferredRange"] = f["preferredRange"] * (1 - ALPHA) + float(
            snap.get("engagementDistance", 12.0)
        ) * ALPHA
        f["dashRate"] = f["dashRate"] * (1 - ALPHA) + (
            (snap.get("dashCount", 0) - self.last_dashes) / dt
        ) * ALPHA
        f["aggression"] = f["aggression"] * (1 - ALPHA) + (
            (snap.get("killsTotal", 0) - self.last_kills) / dt
        ) * ALPHA
        f["fragility"] = f["fragility"] * (1 - ALPHA) + (
            (snap.get("damageTakenEvents", 0) - self.last_damage_taken) / dt
        ) * ALPHA

        shots = snap.get("shotsByWeapon", {}) or {}
        total = float(sum(shots.values())) or 1.0
        aff = f["weaponAffinity"]
        for weapon, count in shots.items():
            aff[weapon] = aff.get(weapon, 0.0) + (count / total) * 0.1

        self.last_kills = snap.get("killsTotal", 0)
        self.last_damage_taken = snap.get("damageTakenEvents", 0)
        self.last_dashes = snap.get("dashCount", 0)
        self.last_tick_time = snap.get("timeAlive", 0.0)
        _save_features(f)

    # ------------------------------------------------------------------ #

    def decide(self, snap):
        """Pick the counter-doctrine. Every branch carries its reason string;
        the HUD renders exactly these strings - nothing here is random."""
        f = self.features
        spawn_bias = {
            "RUSHER": 1.0, "MARKSMAN": 1.0, "SAPPER": 1.0,
            "FLYER": 1.0, "BRUTE": 1.0, "QUEEN": 1.0,
        }
        loot_bias = {}

        if f["dashRate"] > 0.45:
            doctrine = "AERIAL DENIAL"
            reason = "player evades %.2f dashes/s -> sappers + crossfire" % f["dashRate"]
            spawn_bias["SAPPER"] = 2.4
            spawn_bias["MARKSMAN"] = 1.6
            spawn_bias["RUSHER"] = 0.7
        elif f["preferredRange"] > 16:
            doctrine = "CLOSING VECTOR"
            reason = "engagement range %.1fm -> rushers + flyers close the gap" % f["preferredRange"]
            spawn_bias["RUSHER"] = 2.0
            spawn_bias["FLYER"] = 1.7
            spawn_bias["MARKSMAN"] = 0.5
        elif f["preferredRange"] < 6:
            doctrine = "KILLBOX"
            reason = "player brawls at %.1fm -> kiting marksmen + brutes" % f["preferredRange"]
            spawn_bias["MARKSMAN"] = 2.0
            spawn_bias["BRUTE"] = 1.5
            spawn_bias["RUSHER"] = 0.8
        elif f["fragility"] > 0.35:
            doctrine = "BLOOD FRENZY"
            reason = "player bleeds %.2f hits/s -> overwhelm while wounded" % f["fragility"]
            spawn_bias["RUSHER"] = 1.7
            spawn_bias["FLYER"] = 1.4
            loot_bias["MEDKIT"] = 1.8
        elif f["aggression"] > 1.1:
            doctrine = "TERROR RESPONSE"
            reason = "kill tempo %.2f/s -> queens feed bodies to the grinder" % f["aggression"]
            spawn_bias["QUEEN"] = 2.2
            spawn_bias["BRUTE"] = 1.4
        else:
            doctrine = "BALANCED PRESSURE"
            reason = "baseline observation"

        aff = f["weaponAffinity"]
        if aff.get("CORE_SHOTGUN", 0.0) > 0.45:
            loot_bias["PULSE_RPG"] = 1.5
            loot_bias["PLASMA_GRENADE"] = 1.4
        if snap.get("playerHp", 100) < 35:
            loot_bias["MEDKIT"] = 2.2

        telepathy = []
        if doctrine != self.last_doctrine:
            self.last_doctrine = doctrine
            telepathy.append(
                {"message": "DOCTRINE SHIFT: %s - %s" % (doctrine, reason.upper())}
            )
        if snap.get("monstersAlive", 0) == 0 and snap.get("wave", 1) > 1:
            telepathy.append({"message": "HIVEMIND: SECTOR EMPTY - REDEPLOYING BROOD"})

        # pressure scalar drives music intensity + simultaneous spawn pressure
        aggression = max(0.25, min(1.0, f["aggression"] * 0.5 + snap.get("killsLast10s", 0) * 0.1))

        return {
            "doctrine": doctrine,
            "reason": reason,
            "spawnBias": spawn_bias,
            "lootBias": loot_bias,
            "aggression": round(aggression, 3),
            "telepathy": telepathy,
            "engine": "python",
        }

    def tick(self, snapshot_json):
        self.ticks += 1
        try:
            snap = json.loads(snapshot_json)
        except Exception:
            snap = {}
        self.observe(snap)
        order = self.decide(snap)
        if window is not None and hasattr(window, "__uk_log"):
            try:
                window.__uk_log("pytick #%d -> %s" % (self.ticks, order["doctrine"]))
            except Exception:
                pass
        return json.dumps(order)


MIND = SquadMind()


def py_tick(snapshot_json):
    """Entry point the TypeScript bridge calls."""
    return MIND.tick(snapshot_json)


# Expose to JS land
if window is not None:
    try:
        window.pyTick = py_tick
    except Exception:
        pass

# Boot log line so the bridge (and tests) can confirm genuine Python booted.
_BOOT = "[brain.py] SquadMind online - python tactical core ready"
try:
    if window is not None and hasattr(window, "console"):
        window.console.log(_BOOT)
except Exception:
    pass
