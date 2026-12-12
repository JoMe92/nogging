"""Tests for `nogg api capabilities` (TASK-PPR-001). Small: the reader on fixture answers, the
published example against its schema."""
import importlib.util
import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_api_capabilities as capabilities  # noqa: E402

spec = importlib.util.spec_from_file_location("console_api_test_helpers", LIB / "console_api_test.py")
helpers = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helpers)

SCHEMAS = LIB.parents[1] / "schemas/console-api/v1"
SCHEMA = json.loads((SCHEMAS / "capabilities.schema.json").read_text())


def row(answer, reason, by, limited=None):
    out = {"answer": answer, "reason": reason, "enforced_by": by}
    if limited is not None:
        out["limited_by"] = limited
    return out


def pi_answer():
    """What `session capabilities --agent pi --profile restricted --json` prints."""
    table = {name: row("yes", "fine", "none") for name in capabilities.CAPABILITIES}
    table["push"] = row("no", "the guard denies git push under restricted authority", "guard")
    table["isolation"] = row("no", "Pi runs without OS isolation", "none", ["guard", "launch"])
    return {"schema_version": 2, "agent": "pi", "profile": "restricted", "capabilities": table,
            "effective_authority": {"profile": "restricted", "read_only": False, "command_floor": "on",
                                    "openspec_fence": "on", "authority": "restricted"},
            "os_isolation": "none: Pi runs without OS isolation"}


def derive_from(answers):
    def derive(agent):
        value = answers[agent]
        if isinstance(value, Exception):
            raise value
        return value
    return derive


def scrub(text):
    return text.replace("sk-secret", "[redacted]")


def document(data):
    return {"api_version": 1, "generated_at": "2026-12-12T09:00:00Z", "data": data}


class CapabilitiesData(unittest.TestCase):
    def read(self, answers, default_agent="claude"):
        return capabilities.capabilities_data(derive_from(answers), default_agent=default_agent,
                                              redact=lambda s: s, scrub_secrets=scrub, root="/srv/repo")

    def answers(self, **overrides):
        base = {agent: {**pi_answer(), "agent": agent} for agent in capabilities.AGENTS}
        base.update(overrides)
        return base

    def test_every_agent_in_the_fixed_order_with_the_same_answer_the_cli_prints(self):
        data = self.read(self.answers())
        self.assertEqual([entry["agent"] for entry in data["agents"]], list(capabilities.AGENTS))
        pi = data["agents"][2]
        self.assertEqual(pi["schema_version"], 2)
        self.assertEqual(pi["capabilities"]["push"], row("no", "the guard denies git push under restricted authority",
                                                         "guard"))
        self.assertEqual(pi["capabilities"]["isolation"]["limited_by"], ["guard", "launch"])
        self.assertEqual(pi["effective_authority"]["authority"], "restricted")
        self.assertTrue(pi["os_isolation"].startswith("none"))
        self.assertIsNone(pi["error"])
        self.assertTrue(helpers.validate_subset(document(data), SCHEMA, SCHEMA))

    def test_a_value_outside_the_contract_is_never_passed_through(self):
        odd = pi_answer()
        odd["capabilities"]["push"] = row("maybe", "x\x1b[31m", "magic", ["guard", "none", "root"])
        odd["capabilities"].pop("reach_dolt")
        odd["effective_authority"] = {"profile": "p", "read_only": "yes", "command_floor": "off",
                                      "openspec_fence": "maybe", "authority": "root"}
        data = self.read(self.answers(pi=odd))
        pi = data["agents"][2]
        self.assertEqual(pi["capabilities"]["push"], {"answer": "unknown", "reason": "x [31m",
                                                      "enforced_by": "none", "limited_by": ["guard"]})
        self.assertEqual(pi["capabilities"]["reach_dolt"], {"answer": "unknown", "reason": "not derived",
                                                            "enforced_by": "none"})
        self.assertEqual(pi["effective_authority"], {"profile": "p", "read_only": False, "command_floor": "on",
                                                     "openspec_fence": "on", "authority": None})
        self.assertTrue(helpers.validate_subset(document(data), SCHEMA, SCHEMA))

    def test_an_agent_that_cannot_be_derived_is_an_entry_with_its_error(self):
        broken = RuntimeError("Codex launch spec /srv/repo/.nogging/launch-profiles/restricted.codex.toml "
                              "is missing key(s): sandbox sk-secret")
        data = self.read(self.answers(codex=broken))
        codex = data["agents"][1]
        self.assertIsNone(codex["capabilities"])
        self.assertIsNone(codex["effective_authority"])
        self.assertIn("missing key(s)", codex["error"])
        self.assertIn(" .nogging/launch-profiles/restricted.codex.toml ", codex["error"])
        self.assertNotIn("/srv/repo", codex["error"])
        self.assertNotIn("sk-secret", json.dumps(data))
        self.assertIsNone(data["agents"][0]["error"], "the other agents are unaffected")
        self.assertTrue(helpers.validate_subset(document(data), SCHEMA, SCHEMA))

    def test_the_default_agent_is_one_of_the_agents(self):
        self.assertEqual(self.read(self.answers(), default_agent="pi")["default_agent"], "pi")
        self.assertEqual(self.read(self.answers(), default_agent="emacs")["default_agent"], "claude")


class PublishedContract(unittest.TestCase):
    def test_the_example_satisfies_its_schema(self):
        example = json.loads((SCHEMAS / "examples/capabilities.json").read_text())
        self.assertTrue(helpers.validate_subset(example, SCHEMA, SCHEMA))
        agents = example["data"]["agents"]
        pi = next(entry for entry in agents if entry["agent"] == "pi")
        self.assertEqual((pi["capabilities"]["isolation"]["answer"], pi["capabilities"]["isolation"]["enforced_by"]),
                         ("no", "none"))

    def test_the_schema_refuses_an_unnamed_control_and_a_missing_answer(self):
        example = json.loads((SCHEMAS / "examples/capabilities.json").read_text())
        example["data"]["agents"][0]["capabilities"]["push"]["enforced_by"] = "magic"
        self.assertFalse(helpers.validate_subset(example, SCHEMA, SCHEMA))
        example = json.loads((SCHEMAS / "examples/capabilities.json").read_text())
        del example["data"]["agents"][0]["capabilities"]["isolation"]
        self.assertFalse(helpers.validate_subset(example, SCHEMA, SCHEMA))

    def test_the_verb_is_listed(self):
        import console_api
        self.assertIn("capabilities", console_api.VERBS)


if __name__ == "__main__":
    unittest.main()
