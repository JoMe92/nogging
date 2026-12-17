"""Tests for the extracted chat question module (TASK-AJB-001)."""
from __future__ import annotations

import unittest

import console_api_chat as chat
import console_chat_questions as cq


def block(questions, tool_id="t1", name=cq.QUESTION_TOOL):
    return {"type": "tool_use", "name": name, "id": tool_id, "input": {"questions": questions}}


def answer(target="t1", text=cq.ANSWER_PREFIX + " yes", **extra):
    return {"type": "tool_result", "tool_use_id": target, "content": text, **extra}


def read_answer(content):
    return cq.claude_answer(content, content_text=chat._content_text, shown=chat._shown)


class QuestionsTest(unittest.TestCase):
    def test_existing_seams_are_the_extracted_ones(self):
        self.assertIs(chat.pair_questions, cq.pair_questions)
        self.assertIs(chat._claude_question, cq.claude_question)
        self.assertEqual(chat.MAX_QUESTIONS, cq.MAX_QUESTIONS)
        self.assertIs(chat.TOOL_ID, cq.TOOL_ID)

    def test_invalid_tool_ids_are_refused(self):
        for bad in ("", "a b", "x" * 129, "../t", None, 5):
            self.assertIsNone(cq.claude_question([block([{"question": "Q?"}], tool_id=bad)]))
            self.assertIsNone(read_answer([answer(target=bad)]))

    def test_other_tools_and_errors_are_hidden(self):
        self.assertIsNone(cq.claude_question([block([{"question": "Q?"}], name="Bash")]))
        self.assertIsNone(read_answer([answer(is_error=True)]))
        self.assertIsNone(read_answer([answer(text="something else")]))
        self.assertIsNone(cq.claude_question("text"))
        self.assertIsNone(read_answer({"type": "tool_result"}))

    def test_malformed_choices_are_skipped(self):
        text = cq.question_text(block([
            "not a dict", {"question": ""}, {"question": "Pick?", "options": [
                "x", {"label": ""}, {"label": 3}, {"label": "A", "description": "first"}, {"label": "B"}]}]))
        self.assertEqual(text, "Pick?\n- A \u2014 first\n- B")
        self.assertIsNone(cq.claude_question([block([{"question": None}])]))

    def test_hidden_metadata_does_not_make_an_answer(self):
        self.assertIsNone(read_answer([answer(text="\u200b[nogg x] " + cq.ANSWER_PREFIX)]))
        self.assertEqual(read_answer([answer(text="\u200b" + cq.ANSWER_PREFIX + " ok")])["answer_to"], "t1")

    def test_pairing_drops_unmatched_and_repeated_answers_and_ids(self):
        rows = [{"text": "a", "answer_to": "t0"}, {"text": "q", "question_id": "t1"},
                {"text": "a1", "answer_to": "t1"}, {"text": "a2", "answer_to": "t1"}]
        out = cq.pair_questions(rows)
        self.assertEqual(out, [{"text": "q"}, {"text": "a1"}])
        self.assertNotIn("t1", repr(out))

    def test_earlier_page_question_keeps_its_answer(self):
        rows = [{"text": "a", "answer_to": "t9"}]
        self.assertEqual(cq.pair_questions(rows, lambda tid: tid == "t9"), [{"text": "a"}])
        self.assertEqual(cq.pair_questions(rows, lambda tid: False), [])


if __name__ == "__main__":
    unittest.main()
