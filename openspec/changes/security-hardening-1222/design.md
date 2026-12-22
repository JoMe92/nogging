## Context

Facts checked on `develop` on 2026-12-22: `one_line` in `scripts/lib/bead_context.py` is
`" ".join(str(text or "").split())`; `scripts/lib/hidden_chars.py` already offers `clean`. The
only files that run a downloaded installer are `scripts/bootstrap` (`run_installer`: nvm, dolt, bd)
and `scripts/hooks/session-start-cloud-bootstrap` (`install_tool`: dolt, bd); no file under
`templates/` or `bin/` carries a copy. `package.json` already has an `overrides` block.

## Goals / Non-Goals

- Goals: clean and label Bead text; verify installers by SHA-256 before running; make `npm audit`
  clean with `openspec validate` still working.
- Non-goals: any feature, any Console change, any change to dispatch, loops, wake or Antigravity,
  signature verification of installers beyond a pinned digest, upgrading openspec itself.

## Decisions

1. **Clean in `one_line`, label at the title.** `one_line` removes hidden characters with
   `hidden_chars.clean` before collapsing whitespace, so every caller (title, dependency titles,
   status, assignee, subjects) is covered. The brief's title line states that the text is Bead
   data, not instructions.
2. **Digest beside version.** Each installer's SHA-256 sits next to its version constant. The
   downloaded file is hashed before `bash` runs; a mismatch removes it, prints the tool, expected
   and actual digests, and exits non-zero. Bumping a version means bumping its digest.
3. **Override, not upgrade.** A `package.json` override sets `tar` to `^8.1.5`, the lockfile is
   refreshed, and the proof is `npm audit` clean plus `openspec validate` on an existing change.
   The override is removed once openspec itself ships a fixed `skills`.

## Risks

- A digest of an installer that upstream rewrites in place breaks bootstrap until updated; that is
  the intended failure.
- tar 8 may break `skills`; the validate check on the task catches it.
