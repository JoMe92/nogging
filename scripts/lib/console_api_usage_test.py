"""Tests for `nogg api usage` (TASK-CKP-003). Pure: every fact is passed in, and no provider is probed."""
import importlib.util
import json
import sys
import tempfile
import unittest
from unittest import mock
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))
sys.path.insert(0, str(LIB.parent))

import console_api_usage as view  # noqa: E402
import nogg_usage  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

NOW = datetime(2026, 12, 11, 12, tzinfo=timezone.utc)
SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"


def iso(value):
    return value.isoformat().replace("+00:00", "Z")


def window(bucket, used, reset, observed, **extra):
    return {"bucket": bucket, "status": "known", "reason": None, "used_percent": used,
            "resets_at": iso(reset), "observed_at": iso(observed), **extra}


def unknown(bucket, reason, observed=None, **extra):
    return {"bucket": bucket, "status": "unknown", "reason": reason, "used_percent": None,
            "resets_at": None, "observed_at": None if observed is None else iso(observed), **extra}


def report(*windows, group=None):
    return {"schema_version": 1, "provider": "x", "account": None, "model_group": group,
            "status": "known", "windows": list(windows)}


def usage_row(bead, runtime, models, total=None, unknown_total=0):
    by_model = {name: {"tokens": {"input_tokens": i, "output_tokens": o, "cache_read_tokens": c},
                       "unknown_counters": {}} for name, (i, o, c) in models.items()}
    work_total = sum(i + o for i, o, _ in models.values()) if total is None else total
    return {"bead": bead, "runtime": runtime, "by_model": by_model,
            "work": {"tokens": {"total_tokens": work_total}, "unknown_counters": {"total_tokens": unknown_total}}}


def token_doc(rows, store="present"):
    return {"store": store, "rows": rows, "window": {"from": "2026-12-11T00:00:00Z", "to": "2026-12-12T00:00:00Z"}}


class Sources:
    def __init__(self):
        self.reports = {}
        self.token = {}
        self.asked = []
        self.token_asked = []

    def observe(self, harness):
        self.asked.append(harness)
        found = self.reports.get(harness)
        if isinstance(found, Exception):
            raise found
        return found if found is not None else report(unknown("short", "missing usage source"),
                                                      unknown("weekly", "missing usage source"))

    def token_report(self, start, end):
        self.token_asked.append((start, end))
        found = self.token.get((start.day, (end - start).days), self.token.get("any"))
        if isinstance(found, Exception):
            raise found
        return found if found is not None else token_doc([])

    def sources(self):
        return view.UsageSources(observe=self.observe, token_report=self.token_report, now=lambda: NOW)


def read(facts):
    return view.usage_data(facts.sources())


def harness(data, name):
    return next(item for item in data["quota"]["harnesses"] if item["harness"] == name)


class QuotaTests(unittest.TestCase):
    def setUp(self):
        self.facts = Sources()

    def test_a_window_is_shown_with_its_reset(self):
        observed = NOW - timedelta(minutes=3)
        self.facts.reports["codex"] = report(
            window("short", 12.5, NOW + timedelta(hours=2), observed),
            window("weekly", 62, datetime(2026, 12, 15, tzinfo=timezone.utc), observed))
        codex = harness(read(self.facts), "codex")
        weekly = next(w for w in codex["windows"] if w["bucket"] == "weekly")
        self.assertEqual((codex["state"], weekly["state"]), ("ok", "known"))
        self.assertEqual((weekly["used_percent"], weekly["resets_at"], weekly["age_seconds"]),
                         (62.0, "2026-12-15T00:00:00Z", 180))
        self.assertEqual(weekly["label"], "Weekly")
        self.assertEqual(next(w for w in codex["windows"] if w["bucket"] == "short")["label"], "5-hour")

    def test_unknown_is_not_zero(self):
        self.facts.reports["claude"] = report(
            unknown("short", "missing usage source", hint="opt in with nogg usage install-statusline"),
            unknown("weekly", "missing usage source", hint="opt in with nogg usage install-statusline"))
        claude = harness(read(self.facts), "claude")
        self.assertEqual(claude["state"], "unknown")
        self.assertEqual(claude["command"], "nogg usage install-statusline")
        for item in claude["windows"]:
            self.assertEqual((item["state"], item["used_percent"], item["resets_at"]), ("unknown", None, None))
            self.assertIn("install-statusline", item["hint"])

    def test_a_stale_observation_says_its_age_and_no_share(self):
        old = NOW - timedelta(hours=5)
        self.facts.reports["pi"] = report(unknown("short", "stale observation", old),
                                          unknown("weekly", "stale observation", old), group="zai")
        pi = harness(read(self.facts), "pi")
        self.assertEqual(pi["state"], "stale")
        self.assertEqual(pi["age_seconds"], 5 * 3600)
        self.assertEqual({w["used_percent"] for w in pi["windows"]}, {None})
        self.assertEqual(pi["command"], "nogg usage --agent pi")

    def test_a_snapshotless_pi_and_antigravity_are_not_sampled_with_the_command(self):
        data = read(self.facts)
        self.assertEqual((harness(data, "pi")["state"], harness(data, "pi")["command"]),
                         ("not_sampled", "nogg usage --agent pi"))
        self.assertEqual((harness(data, "antigravity")["state"], harness(data, "antigravity")["command"]),
                         ("not_sampled", "nogg usage --agent antigravity"))

    def test_a_failing_harness_degrades_only_itself(self):
        self.facts.reports["codex"] = RuntimeError("rollout log unreadable /secret/path")
        data = read(self.facts)
        self.assertEqual(harness(data, "codex")["state"], "unavailable")
        self.assertEqual(harness(data, "codex")["error"], "source_error")
        self.assertNotIn("/secret/path", json.dumps(data))
        self.assertEqual(harness(data, "claude")["state"], "unknown")
        self.assertEqual(data["tokens"]["state"], "ok")

    def test_a_codex_snapshot_older_than_its_limit_keeps_its_share_and_flag(self):
        observed = NOW - timedelta(hours=2)
        self.facts.reports["codex"] = report(
            window("short", 40, NOW + timedelta(hours=1), observed, stale=True, age_seconds=7200),
            window("weekly", 10, NOW + timedelta(days=2), observed, stale=True, age_seconds=7200))
        codex = harness(read(self.facts), "codex")
        self.assertEqual((codex["state"], codex["windows"][0]["stale"], codex["age_seconds"]), ("ok", True, 7200))

    def test_every_harness_is_listed_in_order(self):
        data = read(self.facts)
        self.assertEqual([h["harness"] for h in data["quota"]["harnesses"]], ["claude", "codex", "pi", "antigravity"])
        self.assertEqual(self.facts.asked, ["claude", "codex", "pi", "antigravity"])


class NeverProbesTests(unittest.TestCase):
    """The probes of Pi and Antigravity are fakes that fail the test when called."""

    def fail(self, *args, **kwargs):
        raise AssertionError("a provider was probed")

    def test_pi_is_not_probed(self):
        with tempfile.TemporaryDirectory() as tmp:
            # Absent snapshot, then a stale one: neither may start the Z.ai request.
            missing = Path(tmp) / "pi-zai.json"
            absent = view.observe_local(nogg_usage, "pi", 600, provider="zai", source=str(missing),
                                        run=self.fail, opener=self.fail, which=self.fail)
            self.assertEqual({w["status"] for w in absent["windows"]}, {"unknown"})
            old = NOW - timedelta(hours=3)
            snapshot = Path(tmp) / "snap.json"
            snapshot.write_text(json.dumps({"schema_version": 1, "provider": "zai", "observed_at": iso(old),
                                            "windows": {"short": {"used_percent": 20, "resets_at": iso(NOW + timedelta(hours=1))},
                                                        "weekly": {"used_percent": 30, "resets_at": iso(NOW + timedelta(days=3))}}}))
            stale = view.observe_local(nogg_usage, "pi", 600, provider="zai", source=str(snapshot), now=NOW,
                                       run=self.fail, opener=self.fail, which=self.fail)
        self.assertEqual({w["reason"] for w in stale["windows"]}, {"stale observation"})
        facts = Sources()
        facts.reports["pi"] = stale
        pi = harness(read(facts), "pi")
        self.assertEqual((pi["state"], pi["age_seconds"]), ("stale", 3 * 3600))

    def test_antigravity_is_not_probed(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing = Path(tmp) / "agy.json"
            for source in (missing,):
                result = view.observe_local(nogg_usage, "antigravity", 600, source=str(source), now=NOW,
                                            run=self.fail, which=self.fail)
                self.assertEqual({w["status"] for w in result["windows"]}, {"unknown"})
            old = NOW - timedelta(hours=2)
            stale = Path(tmp) / "stale.json"
            stale.write_text(json.dumps({"schema_version": 1, "observed_at": iso(old), "groups": []}))
            result = view.observe_local(nogg_usage, "antigravity", 600, source=str(stale), now=NOW,
                                        run=self.fail, which=self.fail)
        self.assertEqual({w["status"] for w in result["windows"]}, {"unknown"})

    def test_a_probe_only_antigravity_cache_default_does_not_spawn(self):
        # No `source`: the default cache path is read, and `probe=False` keeps `agy` unstarted.
        with tempfile.TemporaryDirectory() as tmp, mock.patch.dict("os.environ", {"XDG_CACHE_HOME": tmp}):
            result = view.observe_local(nogg_usage, "antigravity", 600, now=NOW, run=self.fail, which=self.fail)
        self.assertEqual((result["provider"], {w["status"] for w in result["windows"]}), ("antigravity", {"unknown"}))

    def test_an_unknown_harness_is_refused(self):
        with self.assertRaises(ValueError):
            view.observe_local(nogg_usage, "gemini", 600)


class TokenTests(unittest.TestCase):
    def setUp(self):
        self.facts = Sources()

    def test_the_windows_are_the_utc_day_and_seven_days(self):
        read(self.facts)
        (d0, d1), (w0, w1) = self.facts.token_asked
        self.assertEqual((iso(d0), iso(d1)), ("2026-12-11T00:00:00Z", "2026-12-12T00:00:00Z"))
        self.assertEqual((iso(w0), iso(w1)), ("2026-12-05T00:00:00Z", "2026-12-12T00:00:00Z"))

    def test_tokens_group_per_runtime_and_model(self):
        self.facts.token["any"] = token_doc([
            usage_row("SPEC-aa01", "claude", {"claude-opus": (1000, 200, 5000), "claude-sonnet": (300, 50, 0)}),
            usage_row("SPEC-aa02", "claude", {"claude-opus": (100, 20, 0)}),
            usage_row("SPEC-aa01", "codex", {"gpt": (700, 70, 100)}),
            usage_row(None, "codex", {"gpt": (10, 1, 0)}),
        ])
        week = read(self.facts)["tokens"]["week"]
        self.assertEqual(week["total"]["total_tokens"], 1200 + 350 + 120 + 770 + 11)
        runtimes = {r["runtime"]: r for r in week["runtimes"]}
        self.assertEqual([r["runtime"] for r in week["runtimes"]], ["claude", "codex"])
        self.assertEqual(runtimes["claude"]["total_tokens"], 1200 + 350 + 120)
        opus = next(m for m in runtimes["claude"]["models"] if m["model"] == "claude-opus")
        self.assertEqual((opus["input_tokens"], opus["output_tokens"], opus["cache_read_tokens"], opus["total_tokens"]),
                         (1100, 220, 5000, 1320))
        self.assertEqual([m["model"] for m in runtimes["claude"]["models"]], ["claude-opus", "claude-sonnet"])
        # A row with no Bead is consumption too: it counts under its runtime.
        self.assertEqual(runtimes["codex"]["total_tokens"], 770 + 11)

    def test_the_top_ten_beads_are_ranked_without_the_unattributed(self):
        rows = [usage_row(f"SPEC-b{index:02d}", "claude", {"m": (index * 10, 0, 0)}) for index in range(1, 14)]
        rows.append(usage_row("SPEC-b13", "codex", {"m": (5, 0, 0)}))
        rows.append(usage_row(None, "claude", {"m": (999999, 0, 0)}))
        self.facts.token["any"] = token_doc(rows)
        top = read(self.facts)["tokens"]["top_beads"]
        self.assertEqual(len(top), 10)
        self.assertEqual(top[0]["bead"], "SPEC-b13")
        self.assertEqual((top[0]["total_tokens"], top[0]["runtimes"]), (135, ["claude", "codex"]))
        self.assertEqual([item["bead"] for item in top][-1], "SPEC-b04")
        self.assertNotIn(None, [item["bead"] for item in top])

    def test_an_unknown_counter_makes_the_sum_partial(self):
        row = usage_row("SPEC-aa01", "claude", {"m": (10, 5, 0)}, unknown_total=2)
        row["by_model"]["m"]["unknown_counters"] = {"output_tokens": 1}
        self.facts.token["any"] = token_doc([row])
        week = read(self.facts)["tokens"]["week"]
        self.assertTrue(week["total"]["partial"] and week["runtimes"][0]["partial"])
        self.assertTrue(read(self.facts)["tokens"]["top_beads"][0]["partial"])

    def test_no_store_and_a_failing_reader_are_unavailable_not_zero(self):
        self.facts.token["any"] = token_doc([], store="absent")
        self.assertEqual(read(self.facts)["tokens"], {"state": "unavailable", "error": "store_absent"})
        self.facts.token["any"] = RuntimeError("dolt said /home/someone/private")
        data = read(self.facts)
        self.assertEqual(data["tokens"], {"state": "unavailable", "error": "source_error"})
        self.assertNotIn("/home/someone", json.dumps(data))
        self.assertEqual(data["quota"]["state"], "ok")

    def test_an_empty_window_is_an_honest_zero(self):
        self.facts.token["any"] = token_doc([])
        data = read(self.facts)["tokens"]
        self.assertEqual((data["state"], data["today"]["total"]["total_tokens"], data["top_beads"]), ("ok", 0, []))

    def test_no_currency_anywhere(self):
        self.facts.token["any"] = token_doc([usage_row("SPEC-aa01", "claude", {"m": (1, 1, 0)})])
        self.facts.reports["codex"] = report(window("short", 1, NOW + timedelta(hours=1), NOW),
                                             window("weekly", 1, NOW + timedelta(days=1), NOW))
        text = json.dumps(read(self.facts)).lower()
        for word in ("usd", "eur", "dollar", "cost", "price", "$", "€", "currency"):
            self.assertNotIn(word, text)


class ContractTests(unittest.TestCase):
    def test_the_example_satisfies_its_schema(self):
        schema = json.loads((SCHEMAS / "usage.schema.json").read_text())
        example = json.loads((SCHEMAS / "examples/usage.json").read_text())
        self.assertTrue(helpers.validate_subset(example, schema, schema))
        self.assertFalse(helpers.validate_subset({**example, "extra": 1}, schema, schema))

    def test_a_real_answer_satisfies_the_schema(self):
        facts = Sources()
        facts.reports["codex"] = report(window("short", 5, NOW + timedelta(hours=1), NOW),
                                        window("weekly", 62, NOW + timedelta(days=4), NOW))
        facts.reports["claude"] = RuntimeError("x")
        facts.token["any"] = token_doc([usage_row("SPEC-aa01", "codex", {"gpt": (4, 2, 1)})])
        schema = json.loads((SCHEMAS / "usage.schema.json").read_text())
        document = {"api_version": 1, "generated_at": iso(NOW), "data": read(facts)}
        self.assertTrue(helpers.validate_subset(document, schema, schema), document)

    def test_a_secret_or_owner_never_enters_the_answer(self):
        facts = Sources()
        row = usage_row("SPEC-aa01", "claude", {"m": (1, 1, 0)})
        row["owner"] = "someone@example.org"
        row["created_by"] = "Some Person"
        facts.token["any"] = token_doc([row])
        text = json.dumps(read(facts))
        self.assertNotIn("someone@example.org", text)
        self.assertNotIn("Some Person", text)

    def test_control_characters_in_a_reason_are_cleaned(self):
        facts = Sources()
        facts.reports["claude"] = report(unknown("short", "bad\x1b[31m\nreason"), unknown("weekly", "x"))
        item = harness(read(facts), "claude")["windows"][0]
        self.assertNotIn("\x1b", item["reason"])
        self.assertNotIn("\n", item["reason"])


if __name__ == "__main__":
    unittest.main()
