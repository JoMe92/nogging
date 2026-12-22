## 1. Security hardening

- [ ] TASK-SH-001 [standard] [security] [~40 loc: security fix] The task brief prints a Bead's title, dependency titles, status and assignee without control or bidi characters, and labels the title as Bead data, not instructions.
  Per the `bead-context-sanitizing` requirement.
  `one_line` in scripts/lib/bead_context.py removes hidden characters with `hidden_chars.clean` before collapsing whitespace; the brief's title line says the title is Bead data and not an instruction. Bug fix only; no new section or command.
  Docs: a CHANGELOG.md line.
  Tests: small (Python, pure, fixture Bead JSON): "Terminal control characters are removed" (ESC and OSC in title, dependency title, status, assignee), "Bidirectional characters are removed", "The title is marked as data", ordinary text and spacing unchanged.
  Check: scripts/lib/bead_context_test.py; scripts/lib/hidden_chars_test.py; scripts/bead-context-hooks.test.sh. Branch fix/security-bead-context-clean.

- [ ] TASK-SH-002 [standard] [security] [~90 loc: security fix] The bootstrap script and the cloud session-start hook refuse a downloaded nvm, dolt or bd installer whose SHA-256 differs from the digest pinned beside its version.
  Per the `installer-pinning` requirement.
  scripts/bootstrap (nvm, dolt, bd) and scripts/hooks/session-start-cloud-bootstrap (dolt, bd) hold each digest next to its version constant, hash the downloaded file before `bash` runs it, and on a mismatch delete it, print the tool and both digests and exit non-zero. No other file under templates/ or bin/ carries a copy (checked at planning time; re-check and update any that do). Bumping a version bumps its digest.
  Docs: a note on updating digests with a version bump in docs/compatibility.md, a CHANGELOG.md line.
  Tests: medium (stub `curl` serving local fixture installers, no network): "A matching installer runs", "A changed installer is refused" for each tool in both scripts, the refused file never executes.
  Check: scripts/hooks/session-start-cloud-bootstrap.test.sh; scripts/bootstrap-installers.test.sh. Branch fix/security-installer-digests.

- [x] TASK-SH-003 [standard] [security] [~15 loc: security fix] `npm audit` reports no high-severity finding on the dev dependency tree and `openspec validate` still works.
  Per the `dev-dependency-audit` requirement and design Decision 3.
  package.json `overrides` pins `tar` to `^8.1.5`; package-lock.json is refreshed with npm; evidence is a clean `npm audit` and a passing `openspec validate <existing change> --strict --no-interactive`. Record the override's removal condition in the Bead note.
  Docs: a CHANGELOG.md line.
  Tests: none (dependency metadata; proof is `npm audit` and `openspec validate` run once, noted on the Bead).
  Check: scripts/package-manifest.test.sh. Branch fix/security-tar-override.
