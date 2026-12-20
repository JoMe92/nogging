#!/usr/bin/env python3
"""Small tests for TASK-CAI-001: the worktree image copy, its ignore file and its pruning."""
from __future__ import annotations

import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import console_chat_image_copy as copier  # noqa: E402

JPG = b"\xff\xd8\xffbody"
NOW = time.time()
DAY = 24 * 3600


class CopyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="nogg-image-copy-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.tree = self.root / "tree"
        self.tree.mkdir()
        self.store = self.root / "store"
        self.store.mkdir(mode=0o700)

    def stored(self, name="a" * 32 + ".jpg", data=JPG):
        path = self.store / name
        path.write_bytes(data)
        os.chmod(path, 0o600)
        return str(path), len(data)

    def images_dir(self):
        return self.tree / ".nogging" / "chat-images"

    def test_copy_is_private_exclusive_ignored_and_a_same_bytes_repeat_is_reused(self):
        source = self.stored()
        [(path, size)] = copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual((path, size), (str(self.images_dir() / ("a" * 32 + ".jpg")), len(JPG)))
        self.assertEqual(Path(path).read_bytes(), JPG)
        self.assertEqual(os.stat(path).st_mode & 0o777, 0o600)
        self.assertEqual(os.stat(self.images_dir()).st_mode & 0o777, 0o700)
        self.assertEqual((self.images_dir() / ".gitignore").read_bytes(), b"*\n")
        self.assertEqual(copier.copy_images(str(self.tree), [source], now=lambda: NOW), [(path, size)])
        Path(path).write_bytes(JPG + b"other")
        with self.assertRaises(copier.CopyRefused) as caught:
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual(caught.exception.code, "bad_image")

    def test_a_foreign_ignore_file_or_a_linked_copy_refuses(self):
        source = self.stored()
        self.images_dir().mkdir(parents=True)
        (self.images_dir() / ".gitignore").write_text("!*\n")
        with self.assertRaises(copier.CopyRefused):
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        (self.images_dir() / ".gitignore").write_bytes(b"*\n")
        os.chmod(self.images_dir() / ".gitignore", 0o600)
        target = self.root / "victim"
        target.write_bytes(b"keep")
        os.symlink(target, self.images_dir() / ("a" * 32 + ".jpg"))
        with self.assertRaises(copier.CopyRefused):
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual(target.read_bytes(), b"keep", "nothing is written through a link")

    def test_linked_directories_refuse_and_write_nothing(self):
        source = self.stored()
        outside = self.root / "outside"
        outside.mkdir()
        os.symlink(outside, self.tree / ".nogging")
        with self.assertRaises(copier.CopyRefused):
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual(list(outside.iterdir()), [])

    def test_prune_removes_old_then_oldest_beyond_fifty_and_nothing_else(self):
        folder = self.images_dir()
        folder.mkdir(parents=True)
        old = folder / ("0" * 32 + ".png")
        old.write_bytes(b"x")
        os.utime(old, (NOW - 15 * DAY, NOW - 15 * DAY))
        other = folder / "notes.txt"
        other.write_text("mine")
        os.utime(other, (NOW - 30 * DAY, NOW - 30 * DAY))
        names = []
        for index in range(52):
            name = f"{index + 1:032x}.jpg"
            path = folder / name
            path.write_bytes(b"x")
            os.utime(path, (NOW - DAY + index, NOW - DAY + index))
            names.append(name)
        fd = os.open(folder, os.O_RDONLY)
        try:
            removed = copier.prune(fd, NOW)
        finally:
            os.close(fd)
        self.assertEqual(sorted(removed), sorted([old.name, names[0], names[1]]))
        self.assertTrue(other.exists(), "a file not named like an image is never touched")
        self.assertEqual(len([n for n in os.listdir(folder) if copier.COPY_NAME.fullmatch(n)]), 50)

    def test_prune_makes_room_for_new_copies_and_a_failed_write_leaves_no_file(self):
        folder = self.images_dir()
        folder.mkdir(parents=True)
        for index in range(50):
            path = folder / f"{index + 1:032x}.jpg"
            path.write_bytes(b"x")
            os.utime(path, (NOW - DAY + index, NOW - DAY + index))
        source = self.stored()
        copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual(len([n for n in os.listdir(folder) if copier.COPY_NAME.fullmatch(n)]), 50)
        from unittest import mock
        other = self.stored("b" * 32 + ".jpg")
        with mock.patch.object(copier.os, "fsync", side_effect=OSError(28, "full")), \
                self.assertRaises(copier.CopyRefused) as caught:
            copier.copy_images(str(self.tree), [other], now=lambda: NOW)
        self.assertEqual(caught.exception.code, "bad_image")
        self.assertFalse((folder / ("b" * 32 + ".jpg")).exists(), "a half-written copy is removed")
        self.assertEqual(copier.copy_images(str(self.tree), [other], now=lambda: NOW)[0][1], len(JPG))

    def fake_fstat(self, closed):
        """fstat that reports another owner, and an os.close that records each closed descriptor."""
        real_fstat, real_close = os.fstat, os.close
        def fstat(fd):
            info = real_fstat(fd)
            values = list(info)
            values[4] = os.getuid() + 1
            return os.stat_result(values)
        def close(fd):
            closed.append(fd)
            real_close(fd)
        return fstat, close

    def test_a_foreign_owner_refuses_in_open_dir_and_read_regular_and_closes_the_descriptor(self):
        from unittest import mock
        self.images_dir().mkdir(parents=True)
        (self.images_dir() / "x").write_bytes(b"x")
        os.chmod(self.images_dir() / "x", 0o600)
        for call in (lambda: copier._open_dir(str(self.tree), None, create=False),
                     lambda: copier._read_regular("x", parent)):
            parent = os.open(self.images_dir(), os.O_RDONLY)
            try:
                closed = []
                fstat, close = self.fake_fstat(closed)
                opened = []
                real_open = os.open
                def spy(*args, **kwargs):
                    fd = real_open(*args, **kwargs)
                    opened.append(fd)
                    return fd
                with mock.patch.object(copier.os, "fstat", fstat), mock.patch.object(copier.os, "close", close), \
                        mock.patch.object(copier.os, "open", spy), self.assertRaises(copier.CopyRefused) as caught:
                    call()
                self.assertEqual(caught.exception.code, "bad_image")
                self.assertEqual(len(opened), 1)
                self.assertEqual(closed, opened, "the opened descriptor is closed")
            finally:
                os.close(parent)

    def test_a_copy_with_another_mode_or_a_second_link_refuses(self):
        source = self.stored()
        [(path, _)] = copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        os.chmod(path, 0o644)
        with self.assertRaises(copier.CopyRefused):
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        os.chmod(path, 0o600)
        os.link(path, self.root / "hard")
        with self.assertRaises(copier.CopyRefused) as caught:
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual(caught.exception.code, "bad_image")

    def test_a_file_in_place_of_the_folder_or_a_linked_worktree_refuses(self):
        source = self.stored()
        (self.tree / ".nogging").mkdir()
        (self.tree / ".nogging" / "chat-images").write_bytes(b"not a folder")
        with self.assertRaises(copier.CopyRefused) as caught:
            copier.copy_images(str(self.tree), [source], now=lambda: NOW)
        self.assertEqual(caught.exception.code, "bad_image")
        link = self.root / "linked"
        os.symlink(self.tree, link)
        with self.assertRaises(copier.CopyRefused) as caught:
            copier.open_image_dir(str(link))
        self.assertEqual(caught.exception.code, "bad_image")

    def test_a_source_deleted_or_resized_after_its_check_refuses(self):
        path, size = self.stored()
        os.unlink(path)
        with self.assertRaises(copier.CopyRefused) as caught:
            copier.copy_images(str(self.tree), [(path, size)], now=lambda: NOW)
        self.assertEqual(caught.exception.code, "missing_image")
        path, size = self.stored()
        Path(path).write_bytes(JPG + b"grown")
        with self.assertRaises(copier.CopyRefused) as caught:
            copier.copy_images(str(self.tree), [(path, size)], now=lambda: NOW)
        self.assertEqual(caught.exception.code, "bad_image")
        self.assertFalse((self.images_dir() / os.path.basename(path)).exists())

    def test_worktree_paths_skips_a_bare_entry(self):
        porcelain = "worktree /repo.git\nbare\n\nworktree /tree\nHEAD abc\nbranch refs/heads/x\n"
        self.assertEqual(copier.worktree_paths(porcelain), ["/tree"])

    def test_check_worktree_takes_only_listed_unlinked_absolute_paths(self):
        listed = copier.worktree_paths(f"worktree {self.tree}\nHEAD abc\n\nworktree /else\n")
        self.assertEqual(listed, [str(self.tree), "/else"])
        self.assertEqual(copier.check_worktree(str(self.tree), listed), str(self.tree))
        link = self.root / "link"
        os.symlink(self.tree, link)
        for bad in (None, "", "relative", str(self.root), str(link)):
            with self.subTest(bad=bad), self.assertRaises(copier.CopyRefused) as caught:
                copier.check_worktree(bad, listed + [str(link)])
            self.assertEqual(caught.exception.code, "images_not_allowed")


    def test_clear_copies_removes_only_copies_and_keeps_the_ignore_file(self):
        copier.copy_images(str(self.tree), [self.stored(), self.stored("b" * 32 + ".png")], now=lambda: NOW)
        folder = self.images_dir()
        (folder / "notes.txt").write_text("keep")
        (folder / ("c" * 32 + ".jpg")).mkdir()
        outside = self.root / "outside.jpg"
        outside.write_bytes(JPG)
        os.symlink(outside, folder / ("d" * 32 + ".jpg"))
        self.assertEqual(copier.clear_copies(str(self.tree), [str(self.tree)]), 2)
        self.assertEqual(sorted(p.name for p in folder.iterdir()),
                         sorted([".gitignore", "notes.txt", "c" * 32 + ".jpg", "d" * 32 + ".jpg"]))
        self.assertEqual(outside.read_bytes(), JPG)
        self.assertEqual(copier.clear_copies(str(self.tree), [str(self.tree)]), 0)

    def test_clear_copies_touches_nothing_through_a_link_or_outside_a_worktree(self):
        copier.copy_images(str(self.tree), [self.stored()], now=lambda: NOW)
        copy = self.images_dir() / ("a" * 32 + ".jpg")
        self.assertEqual(copier.clear_copies(str(self.tree), []), 0)
        link = self.root / "link"
        os.symlink(self.tree, link)
        self.assertEqual(copier.clear_copies(str(link), [str(link)]), 0)
        foreign = self.root / "foreign"
        (foreign / ".nogging").mkdir(parents=True)
        os.symlink(self.images_dir(), foreign / ".nogging" / "chat-images")
        self.assertEqual(copier.clear_copies(str(foreign), [str(foreign)]), 0)
        for bad in (None, "", "relative", str(self.root / "missing")):
            self.assertEqual(copier.clear_copies(bad, [str(self.tree)]), 0)
        self.assertTrue(copy.exists())
        other = self.root / "other"
        other.mkdir()
        self.assertEqual(copier.clear_copies(str(other), [str(other)]), 0)
        self.assertFalse((other / ".nogging").exists())

if __name__ == "__main__":
    unittest.main()
