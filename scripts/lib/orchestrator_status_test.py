"""Small tests: the orchestrator status document against its schema and example, and the
honest reporting of authority, resume and usage (dual-runtime-orchestrator design
Decision 6). Everything is passed in; nothing here reads a file but the schema."""
import copy
import json
import os
import sys
import unittest
from pathlib import Path

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.dont_write_bytecode = True
import orchestrator_selection as sel
import orchestrator_status as st

SCHEMAS = Path(__file__).resolve().parents[2] / "schemas" / "orchestrator-status" / "v1"
SCHEMA = json.loads((SCHEMAS / "status.schema.json").read_text())
EXAMPLE = json.loads((SCHEMAS / "examples" / "status.json").read_text())


def valid(value, schema):
    """The subset of JSON Schema the status schema uses."""
    if "const" in schema and value != schema["const"]:
        return False
    if "enum" in schema and value not in schema["enum"]:
        return False
    kinds = schema.get("type")
    if kinds:
        kinds = [kinds] if isinstance(kinds, str) else kinds
        got = {"object": isinstance(value, dict), "array": isinstance(value, list),
               "string": isinstance(value, str), "integer": type(value) is int,
               "boolean": type(value) is bool, "null": value is None}
        if not any(got[k] for k in kinds):
            return False
    if isinstance(value, dict):
        props = schema.get("properties", {})
        if not set(schema.get("required", ())) <= value.keys():
            return False
        if schema.get("additionalProperties") is False and value.keys() - props.keys():
            return False
        return all(valid(v, props[k]) for k, v in value.items() if k in props)
    if isinstance(value, list) and "items" in schema:
        return all(valid(v, schema["items"]) for v in value)
    return True


def base(selection, trust=None, session=None, usage=None, exact=None, **over):
    kw = dict(selection=selection, source="saved", problem=None,
              service={"unit": "u.service", "enabled": "enabled", "active": "active", "linger": True},
              lock={"state": "free", "host": None, "pid": None, "created_at": None},
              trust=trust or sel.Trust("trusted", "config trusts it"), prerequisites=[],
              exact_resume=selection.agent == "claude" or selection.control == "native"
              if exact is None else exact, checkpoint=None, stop_unreconciled=None,
              session=session, usage=usage)
    kw.update(over)
    return st.build(**kw)


CODEX_HAPPIER = sel.Selection("codex", "happier")
CODEX_NATIVE = sel.Selection("codex", "native")
CLAUDE = sel.Selection("claude", "native")
VERIFIED_RULES = {"loaded": "verified"}


def session(agent, control="native", **record):
    rec = {"name": "nogg-orchestrator-x", "agent": agent, "control": control,
           "started_at": "2026-12-12T10:00:05Z", **record}
    return {"record": rec, "state": "running", "model": "m", "profile": "orchestrator", "conversation_id": "c-1",
            "remote_session_id": "r-1" if control == "happier" else None, "link": None,
            "readiness": {"process": "running", "backend": "ready", "remote": "reachable", "ready": True}}


class SchemaTest(unittest.TestCase):
    def test_the_example_matches_the_schema(self):
        self.assertTrue(valid(EXAMPLE, SCHEMA))

    def test_the_example_is_what_build_produces_for_it(self):
        got = base(CODEX_HAPPIER,
                   session=session("codex", "happier", authority={"host_access": True, "rules": VERIFIED_RULES}),
                   usage=st.usage_block("codex", "00000000-0000-4000-8000-000000000001"),
                   exact=False)
        self.assertEqual(sorted(got), sorted(EXAMPLE))
        self.assertEqual(got["authority"], EXAMPLE["authority"])
        self.assertEqual(got["resume"]["exact_verified"], EXAMPLE["resume"]["exact_verified"])
        self.assertEqual(got["usage"]["state"], EXAMPLE["usage"]["state"])
        self.assertTrue(valid(got, SCHEMA))

    def test_a_document_missing_a_key_or_with_an_extra_one_is_refused(self):
        for mutate in (lambda d: d.pop("authority"), lambda d: d.update(extra=1),
                       lambda d: d["selection"].update(agent="pi"),
                       lambda d: d.update(schema_version=2)):
            doc = copy.deepcopy(EXAMPLE)
            mutate(doc)
            self.assertFalse(valid(doc, SCHEMA))

    def test_every_selection_without_a_session_still_validates(self):
        for selection in (CLAUDE, CODEX_NATIVE, CODEX_HAPPIER):
            doc = base(selection)
            self.assertTrue(valid(doc, SCHEMA), selection)
            self.assertIsNone(doc["session"])
            self.assertIsNone(doc["ready"])


class AuthorityTest(unittest.TestCase):
    def test_the_floor_state_comes_from_the_record_not_the_selection(self):
        self.assertEqual(st.floor_state(None), "none")
        self.assertEqual(st.floor_state({"agent": "claude", "floor_lifted": True}), "lifted")
        self.assertEqual(st.floor_state({"agent": "codex", "floor_lifted": True}), "none")
        self.assertEqual(st.floor_state({"agent": "codex", "authority": {
            "host_access": True, "rules": VERIFIED_RULES}}), "retained")
        self.assertEqual(st.floor_state({"agent": "codex", "authority": {
            "host_access": True, "rules": {"loaded": "unverified"}}}), "unverified")
        self.assertEqual(st.floor_state({"agent": "codex", "authority": {"host_access": True}}), "unverified")

    def test_a_selection_without_a_session_names_only_the_designed_authority(self):
        doc = base(CODEX_NATIVE)
        self.assertIsNone(doc["authority"]["label"])
        self.assertEqual(doc["authority"]["floor"], "none")
        self.assertEqual(doc["authority"]["expected"], st.EXPECTED_AUTHORITY["codex"])
        self.assertIn("(designed: HOST-ACCESS (command floor retained))", "\n".join(st.lines(doc)))

    def test_a_claude_record_is_full_access_with_the_floor_lifted(self):
        doc = base(CLAUDE, session=session("claude", floor_lifted=True))
        self.assertEqual((doc["authority"]["label"], doc["authority"]["floor"]), ("FULL-ACCESS", "lifted"))

    def test_a_codex_record_never_reads_as_full_access(self):
        doc = base(CODEX_NATIVE, session=session("codex", floor_lifted=True,
                                                 authority={"host_access": True, "rules": VERIFIED_RULES}))
        self.assertTrue(doc["authority"]["label"].startswith("HOST-ACCESS"))
        self.assertEqual(doc["authority"]["floor"], "retained")


class ResumeTest(unittest.TestCase):
    def test_exact_resume_is_stated_per_selection(self):
        verified = base(CODEX_NATIVE)
        self.assertIn("  exact resume: verified", st.lines(verified))
        unverified = base(CODEX_HAPPIER)
        text = "\n".join(st.lines(unverified))
        self.assertIn("exact resume: not verified for codex/happier", text)
        self.assertIn("TASK-DRO-009", text)
        self.assertIn("exact resume not verified for codex/happier", st.summary(unverified))
        self.assertIn("exact resume verified", st.summary(base(CLAUDE)))


class UsageTest(unittest.TestCase):
    def test_missing_usage_evidence_is_unknown_never_zero_or_borrowed(self):
        usage = st.usage_block("codex", None)
        self.assertEqual(usage["state"], "unknown")
        self.assertEqual(usage["reason"], st.NO_SOURCE)
        self.assertNotIn("source_id", usage)
        for forbidden in ("tokens", "total", "input", "output"):
            self.assertNotIn(forbidden, usage)
        doc = base(CODEX_HAPPIER, session=session("codex", "happier"), usage=usage)
        self.assertTrue(valid(doc, SCHEMA))
        self.assertIn("  usage:   unknown (no attributable usage source)", st.lines(doc))
        self.assertTrue(st.summary(doc).endswith("usage unknown"))

    def test_an_exact_source_is_named_and_a_default_document_is_unknown(self):
        usage = st.usage_block("claude", "abc")
        self.assertEqual((usage["state"], usage["source_id"]), ("attributed", "abc"))
        self.assertEqual(base(CLAUDE)["usage"]["state"], "unknown")


class TextTest(unittest.TestCase):
    def test_the_live_codex_happier_lines_carry_ids_readiness_and_exit_reason(self):
        live = session("codex", "happier", exit_reason="stopped by operator",
                       authority={"host_access": True, "rules": VERIFIED_RULES})
        doc = base(CODEX_HAPPIER, session=live)
        text = "\n".join(st.session_lines(doc))
        for part in ("c-1", "r-1", "(ready)", "stopped by operator", "HOST-ACCESS (command floor retained)"):
            self.assertIn(part, text)
        line = st.summary(doc)
        for part in ("codex/happier", "trust trusted", "floor retained", "ready yes",
                     "conversation c-1", "remote r-1"):
            self.assertIn(part, line)

    def test_an_unusable_state_and_unmet_prerequisites_are_shown(self):
        doc = base(CLAUDE, source="unusable", problem="state.json is corrupt",
                   prerequisites=["codex is not on PATH"], trust=sel.Trust("missing", "no entry"))
        text = "\n".join(st.lines(doc))
        self.assertIn("unusable state (state.json is corrupt)", text)
        self.assertIn("NOT met", text)
        self.assertIn("- codex is not on PATH", text)
        self.assertTrue(valid(doc, SCHEMA))


if __name__ == "__main__":
    unittest.main()
