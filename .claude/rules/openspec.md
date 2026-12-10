---
paths:
  - "openspec/**"
---

# Working under `openspec/`

- `openspec/` is **planning-only**. It is writable only in a planning session that holds the
  canonical `.nogging/locks/planning.lock` (`./scripts/nogg plan-begin` … `plan-end`). The
  `PreToolUse` hook `scripts/hooks/pre-tool-use-openspec-guard` rejects an `Edit` or `Write` here
  otherwise. Execution agents never edit it; record a needed change as a discovery on the Bead
  instead (`bd update <id> --add-label discovery --append-notes "<prose>"`).
- Commit a planning change as the `planning` writer (`Nogging-Writer: planning` trailer), and commit
  it **before** `./scripts/nogg materialize <change>`.
- Validate with the named commands, never a bare `openspec validate`:
  - `./scripts/nogg validate`
  - `openspec validate <change> --strict --no-interactive`
- The full planning sequence is `docs/operating-model.md` *Planning only*.
