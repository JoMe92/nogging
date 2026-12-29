---
name: nogging-debugging
description: Find and fix a failure in order - reproduce first, read the whole error, one hypothesis at a time, fix the cause, keep the test - and stop after three failed fixes. Read it when a test, build or command fails and the cause is not obvious.
---

# Debugging: reproduce, then fix, then stop on time

For diagnosis only, explain findings within scope. Edits and Bead writes require the authorized Lead on a claimed Bead.

## Order

1. **Reproduce the failure before you change code.** Find the smallest command or test that fails,
   run it once, and note its exact output. A failure you cannot reproduce is not fixed by a guess:
   say so in a `progress:` breadcrumb and look for what differs (input, order, environment).
2. **Read the whole error**, from the first line to the last, and the lines before it. Note the
   file, the line and the first thing that went wrong, not only the last message.
3. **One hypothesis at a time.** Write down what you think is wrong and what you would see if you
   are right. Test it with the smallest change or the smallest probe, and undo what proved nothing.
4. **Fix the cause, not the symptom.** Do not silence an error, widen a timeout, skip a test or
   catch and ignore an exception. A test you weaken needs a `Test-Integrity: <reason>` trailer.
5. **Keep the reproducing test in the commit.** It fails without the fix and passes with it.
   Run `./scripts/nogg test changed` while working and `./scripts/nogg test commit` before the commit.
   Run a long command once and blocking: `./scripts/nogg run-quiet -- <command>`.

## Stop after three failed fixes

Count each change you made as a fix that did not turn the reproduction green. After the **third
failed fix**, stop changing code and:

1. Write a breadcrumb: `./scripts/nogg bead progress <id> "progress: three fixes failed: <what you
   tried, what each showed, what you still do not know>"`.
2. Record a discovery: `./scripts/nogg bead discovery <id> --blocking "<the failure, the three
   hypotheses and why each was wrong, what you would try next>"`.
3. Signal as `AGENTS.md` says: a session launched for one Bead ends with
   `./scripts/nogg session signal blocked "<why>"`.

Revert the failed attempts first, so the branch holds only commits that work.

## Done when

- The failure reproduced before the fix and no longer reproduces after it.
- The commit holds the reproducing test, and `./scripts/nogg test commit` passed.
- No test was skipped or weakened without a `Test-Integrity` trailer and a discovery note.
- The evidence note names the cause, the fix and the checks that ran:
  `bd update <id> --append-notes "<cause, fix, checks, anything open>"`.
