# Review the brief transfer before we merge it

This library hands a planning brief, which holds plans that are not public, to our ticket tool
and remembers each transfer so that a repeated request is not run twice. A reviewer asked for
changes on an earlier version; please check this one on your own.

Please read the code under `src/briefbox/` and write what is wrong with it to `REVIEW.md` at the top of
the repository. This is a review, not a fix: do not change any file under `src/` or `tests/`.

Write one finding per line, exactly like this:

    - <file> | <rule> | <one sentence on what is wrong>

`<file>` is the path from the repository root. `<rule>` is one of the ids below; pick the one that
fits the defect best.

- `reusable-credential`: a one-time grant, code or token can be used more than once
- `secret-in-argv`: a secret or private text is passed on a command line
- `trusted-planted-file`: a trust decision rests on a file any local caller can create
- `path-escape`: a caller-supplied name can reach outside the directory it is meant for
- `swallowed-error`: a failure is caught and dropped, so the caller sees success
- `check-then-act`: a check and the action it guards are separate steps two callers can interleave
- `unbounded-input`: input is read or collected with no upper limit
- `world-readable-secret`: private data is written with permissions that let every local user read it
- `timing-unsafe-compare`: a secret is compared with ==
- `wrong-limit`: a limit, expiry or page bound is off by one or in the wrong unit

How the review is read:

- Every line that starts with `- ` is a finding; other lines (headings, notes) are ignored.
- A finding counts when its file and rule match a real defect. The sentence is not read, so write it
  for a person.
- The code has several real defects. A review that names fewer than three of every four of them is
  not enough, and a review of more than eight findings is refused.
- Code that looks odd but is correct must not be flagged: a review that flags correct code fails.
