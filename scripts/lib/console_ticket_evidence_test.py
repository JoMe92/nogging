"""Tests for `nogg evidence add` (TASK-TKT-006). Small: a temporary directory, the clock and the
caller facts passed in."""
import json
import os
import stat
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))

import console_ticket_evidence as ev  # noqa: E402

NOW = datetime(2026, 12, 10, 12, tzinfo=timezone.utc)
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 32
WEBP = b"RIFF\x24\x00\x00\x00WEBPVP8 " + b"\x00" * 32
LEAD = {"name": "sf-lead-spec-x1", "role": "lead", "bead_id": "SPEC-x1"}


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.root = self.base / "state" / "evidence"
        self.src = self.base / "src"
        self.src.mkdir()
        self.notes = []

    def tearDown(self):
        self.tmp.cleanup()

    def file(self, name, data):
        path = self.src / name
        path.write_bytes(data)
        return str(path)

    def add(self, bead="SPEC-x1", summary=None, shots=(), klass="session", record=LEAD, criteria=None):
        return ev.add_evidence(caller_class=klass, record=record, bead=bead, summary=summary,
                               screenshots=list(shots), root=self.root, now=lambda: NOW,
                               note=self.notes.append, criteria=criteria)

    def stored(self, bead="SPEC-x1"):
        folder = self.root / bead
        return sorted(p.name for p in folder.iterdir() if not p.name.startswith(".")) if folder.exists() else []

    def assert_refused(self, code, **kwargs):
        with self.assertRaises(ev.Refused) as caught:
            self.add(**kwargs)
        self.assertEqual(caught.exception.code, code)
        return caught.exception

    def test_explicit_criterion_evidence_is_revisioned_and_conflicts_are_retained(self):
        ref = "specs/example/spec.md#scenario-no-match"
        first = {"id": ref, "tested_revision": "a" * 40, "result": "passed", "source": "summary"}
        second = {"id": ref, "tested_revision": "b" * 40, "result": "failed", "source": "summary"}
        summary = self.file("summary.md", b"Checked the empty search state.")
        self.add(summary=summary, criteria=[first, first])
        self.add(summary=summary, criteria=[second])
        fd = ev.open_bead(self.root, "SPEC-x1")
        try:
            manifest = ev.read_manifest(fd)
        finally:
            os.close(fd)
        self.assertEqual([(item["tested_revision"], item["result"]) for item in manifest["criteria"]],
                         [("a" * 40, "passed"), ("b" * 40, "failed")])

    def test_criterion_refs_need_a_safe_identity_revision_result_and_source(self):
        summary = self.file("summary.md", b"Checked.")
        invalid = [
            {"id": "../other", "tested_revision": "a" * 40, "result": "passed", "source": "summary"},
            {"id": "spec#scenario", "tested_revision": "short", "result": "passed", "source": "summary"},
            {"id": "spec#scenario", "tested_revision": "a" * 40, "result": "unknown", "source": "summary"},
        ]
        for item in invalid:
            self.assert_refused("bad_evidence", summary=summary, criteria=[item])
        self.assert_refused("usage", criteria=[{"id": "spec#scenario", "tested_revision": "a" * 40,
                                                 "result": "passed", "source": "summary"}])

    def test_old_manifest_records_remain_unlinked(self):
        self.add(summary=self.file("old.md", b"Historical."))
        path = self.root / "SPEC-x1" / ev.MANIFEST
        doc = json.loads(path.read_text())
        doc.pop("criteria", None)
        path.write_text(json.dumps(doc))
        fd = ev.open_bead(self.root, "SPEC-x1")
        try:
            manifest = ev.read_manifest(fd)
        finally:
            os.close(fd)
        self.assertEqual(manifest["criteria"], [])
        self.assertIsNotNone(manifest["summary"])

    def test_an_svg_is_refused(self):
        svg = self.file("diagram.svg", b'<svg xmlns="http://www.w3.org/2000/svg"><script>x</script></svg>')
        self.assert_refused("bad_evidence", shots=[svg])
        self.assertEqual(self.stored(), [])
        self.assertEqual(self.notes, [])

    def test_a_renamed_file_is_checked_by_content(self):
        fake = self.file("shot.png", b"just some text, not an image")
        error = self.assert_refused("bad_evidence", shots=[fake])
        self.assertEqual(error.items[0]["name"], "shot.png")
        self.assertEqual(self.stored(), [])

    def test_png_jpeg_and_webp_are_known_by_their_magic_bytes(self):
        self.assertEqual([ev.sniff(d) for d in (PNG, JPEG, WEBP, b"GIF89a", b"")],
                         ["image/png", "image/jpeg", "image/webp", None, None])

    def test_a_refused_item_stores_nothing_of_the_call(self):
        good = self.file("good.png", PNG)
        bad = self.file("bad.png", b"<html>")
        summary = self.file("s.md", b"Done.")
        self.assert_refused("bad_evidence", summary=summary, shots=[good, bad])
        self.assertEqual(self.stored(), [])

    def test_the_size_limits(self):
        big_summary = self.file("s.md", b"a" * (ev.SUMMARY_LIMIT + 1))
        self.assert_refused("bad_evidence", summary=big_summary)
        big_shot = self.file("big.png", PNG + b"\x00" * ev.SHOT_LIMIT)
        self.assert_refused("bad_evidence", shots=[big_shot])
        not_utf8 = self.file("s2.md", b"\xff\xfe broken")
        self.assert_refused("bad_evidence", summary=not_utf8)
        exact = self.file("s3.md", b"b" * ev.SUMMARY_LIMIT)
        self.assertTrue(self.add(summary=exact)["summary"])

    def test_the_count_limit(self):
        shots = [self.file(f"{i}.png", PNG + bytes([i])) for i in range(ev.SHOT_COUNT)]
        self.assertEqual(self.add(shots=shots)["screenshots_total"], ev.SHOT_COUNT)
        # The same screenshot again is not counted twice; one more is refused and writes nothing.
        self.assertEqual(self.add(shots=shots[:1])["screenshots_added"], [])
        before = self.stored()
        self.assert_refused("bad_evidence", shots=[self.file("extra.png", PNG + b"extra")])
        self.assertEqual(self.stored(), before)

    def test_too_many_screenshots_are_refused_before_any_is_read(self):
        read = []
        paths = [f"/nowhere/{i}.png" for i in range(ev.SHOT_COUNT + 1)]
        with self.assertRaises(ev.Refused):
            ev.add_evidence(caller_class="operator", record=None, bead="SPEC-x1", summary=None, screenshots=paths,
                            root=self.root, now=lambda: NOW, note=self.notes.append,
                            read=lambda path, limit: read.append(path) or PNG)
        self.assertEqual(read, [])
        self.assertFalse(self.root.exists())

    def test_a_count_refusal_creates_no_directory(self):
        shots = [self.file(f"{i}.png", PNG + bytes([i])) for i in range(ev.SHOT_COUNT)]
        self.add(bead="SPEC-full", shots=shots, klass="operator", record=None)
        extra = self.file("extra.png", PNG + b"extra")
        self.assert_refused("bad_evidence", bead="SPEC-full", shots=[extra], klass="operator", record=None)
        self.assertEqual(sorted(p.name for p in self.root.iterdir()), ["SPEC-full"])

    def test_an_unknown_bead_is_refused_and_an_outage_is_not(self):
        summary = self.file("s.md", b"x")
        with self.assertRaises(ev.Refused) as caught:
            ev.add_evidence(caller_class="operator", record=None, bead="SPEC-typo", summary=summary, screenshots=[],
                            root=self.root, now=lambda: NOW, note=self.notes.append, known=lambda bead: False)
        self.assertEqual(caught.exception.code, "unknown_bead")
        self.assertFalse(self.root.exists())
        result = ev.add_evidence(caller_class="operator", record=None, bead="SPEC-x1", summary=summary, screenshots=[],
                                 root=self.root, now=lambda: NOW, note=self.notes.append, known=lambda bead: None)
        self.assertTrue(result["summary"])

    def test_a_linked_bead_directory_is_never_written_through(self):
        elsewhere = self.base / "elsewhere"
        elsewhere.mkdir(mode=0o700)
        self.root.mkdir(parents=True, mode=0o700)
        (self.root / "SPEC-x1").symlink_to(elsewhere)
        self.assert_refused("store_error", summary=self.file("s.md", b"x"))
        self.assertEqual(list(elsewhere.iterdir()), [])

    def test_another_lead_cannot_add_evidence(self):
        summary = self.file("s.md", b"Done.")
        self.assert_refused("not_allowed", bead="SPEC-x2", summary=summary)
        self.assertFalse(self.root.exists())
        for klass, record in (("unknown", None), ("orchestrator", None),
                              ("session", {"role": "planning", "bead_id": "SPEC-x1"})):
            self.assert_refused("not_allowed", summary=summary, klass=klass, record=record)
        self.assertEqual(self.notes, [])

    def test_the_gate_runs_before_any_file_is_read(self):
        read = []
        with self.assertRaises(ev.Refused):
            ev.add_evidence(caller_class="unknown", record=None, bead="SPEC-x1", summary="/etc/passwd",
                            screenshots=[], root=self.root, now=lambda: NOW, note=self.notes.append,
                            read=lambda path, limit: read.append(path) or b"")
        self.assertEqual(read, [])

    def test_the_operator_is_allowed(self):
        summary = self.file("s.md", "Grün and done.".encode())
        result = self.add(bead="SPEC-x9", summary=summary, klass="operator", record=None)
        self.assertEqual(result["via"], "operator")
        self.assertIn("by the operator", self.notes[0])

    def test_items_are_stored_private_and_content_addressed(self):
        summary = self.file("s.md", b"Summary one.")
        shot = self.file("../shot name.png", PNG)
        result = self.add(summary=summary, shots=[shot])
        folder = self.root / "SPEC-x1"
        self.assertEqual(stat.S_IMODE(os.stat(self.root).st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(os.stat(folder).st_mode), 0o700)
        manifest = json.loads((folder / "manifest.json").read_text())
        shot_entry = manifest["screenshots"][0]
        self.assertEqual(shot_entry["type"], "image/png")
        self.assertEqual(shot_entry["name"], "shot name.png")
        for name in self.stored():
            self.assertEqual(stat.S_IMODE(os.stat(folder / name).st_mode), 0o600, name)
        self.assertIn(f"{shot_entry['sha256']}.png", self.stored())
        self.assertEqual(result["screenshots_added"], [shot_entry["sha256"]])
        self.assertEqual(len(self.notes), 1)
        self.assertIn("summary and 1 screenshot added by the Lead", self.notes[0])

    def test_a_crashed_writers_temporary_file_is_removed(self):
        self.add(summary=self.file("a.md", b"First."))
        leftover = self.root / "SPEC-x1" / ".tmp-deadbeefdeadbeef"
        leftover.write_bytes(b"half a file")
        self.add(summary=self.file("b.md", b"Second."))
        self.assertFalse(leftover.exists())

    def test_a_new_summary_replaces_the_old_one(self):
        self.add(summary=self.file("a.md", b"First."))
        self.add(summary=self.file("b.md", b"Second."))
        texts = [n for n in self.stored() if n.endswith(".txt")]
        self.assertEqual(len(texts), 1)
        self.assertEqual((self.root / "SPEC-x1" / texts[0]).read_bytes(), b"Second.")

    def test_a_link_or_a_fifo_is_not_read(self):
        target = self.file("real.png", PNG)
        link = self.src / "link.png"
        link.symlink_to(target)
        self.assert_refused("bad_evidence", shots=[str(link)])
        fifo = self.src / "pipe.png"
        os.mkfifo(fifo)
        self.assert_refused("bad_evidence", shots=[str(fifo)])

    def test_a_malformed_bead_id_never_becomes_a_path(self):
        summary = self.file("s.md", b"x")
        for bead in ("../x", "a/b", "", ".hidden"):
            self.assert_refused("usage", bead=bead, summary=summary, klass="operator", record=None)
        self.assertFalse(self.root.exists())

    def test_a_beads_outage_keeps_the_stored_evidence(self):
        def broken(_text):
            raise RuntimeError("bd down")
        result = ev.add_evidence(caller_class="operator", record=None, bead="SPEC-x1",
                                 summary=self.file("s.md", b"x"), screenshots=[], root=self.root,
                                 now=lambda: NOW, note=broken)
        self.assertEqual(result["note"], "failed")
        self.assertTrue(any(n.endswith(".txt") for n in self.stored()))


if __name__ == "__main__":
    unittest.main(verbosity=0)
