"""The bench lock pins semver at the release that fixes the ReDoS advisory (Decision 5)."""

from __future__ import annotations

import tomllib

from conftest import BENCH

FIXED = (3, 1, 3)


def test_semver_is_not_pinned_below_the_fixed_release():
    lock = tomllib.loads((BENCH / "uv.lock").read_text(encoding="utf-8"))
    pins = [p["version"] for p in lock["package"] if p["name"] == "semver"]
    assert len(pins) == 1
    got = tuple(int(x) for x in pins[0].split(".")[:3])
    assert got >= FIXED, f"semver {pins[0]} is below 3.1.3"
