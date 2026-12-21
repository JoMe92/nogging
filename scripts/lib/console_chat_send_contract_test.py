"""TASK-AKJ-001: the shared chat-send fixture run through console_chat_send; the Console's
console/test/chat-send-contract.test.js runs the same cases and must give the same verdicts."""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

sys.dont_write_bytecode = True
LIB = Path(__file__).resolve().parent
sys.path.insert(0, str(LIB))

import console_chat_send as cs  # noqa: E402

FIXTURE = json.loads((LIB.parent / "fixtures" / "chat-send-contract" / "cases.json").read_text(encoding="utf-8"))
FIELD = {"session": "session", "conversation": "conversation", "idempotency_key": "key"}


def fields(text: str = "hello", **over) -> dict:
    base = {"session": "nogg-orchestrator-demo", "agent": "claude", "conversation": "conv-1",
            "key": FIXTURE["fields"]["idempotency_key"]["accepted"][0], "images": []}
    base.update(over)
    base.update(text=text, length=len(text.encode("utf-8")), digest=cs.text_digest(text))
    return base


def accepted(**kw) -> bool:
    try:
        cs.check_fields(fields(**kw))
    except cs.Refused:
        return False
    return True


class Contract(unittest.TestCase):
    def test_limits(self):
        limits = FIXTURE["limits"]
        self.assertEqual((cs.TEXT_MAX_BYTES, cs.IMAGE_MAX_BYTES, cs.IMAGES_PER_MESSAGE),
                         (limits["text_max_bytes"], limits["image_max_bytes"], limits["images_per_message"]))

    def test_field_shapes(self):
        for name, cases in FIXTURE["fields"].items():
            for verdict in ("accepted", "refused"):
                for value in cases[verdict]:
                    kw = {"images": [value]} if name == "image_id" else {FIELD[name]: value}
                    with self.subTest(field=name, value=value):
                        self.assertEqual(accepted(**kw), verdict == "accepted")

    def test_texts(self):
        for case in FIXTURE["texts"]:
            with self.subTest(text=case["text"][:20]):
                self.assertEqual(accepted(text=case["text"]), case["accepted"])

    def test_image_line(self):
        line = FIXTURE["image_line"]
        self.assertEqual(cs.IMAGE_LINE.format(path=line["path"]), line["line"])


if __name__ == "__main__":
    unittest.main()
