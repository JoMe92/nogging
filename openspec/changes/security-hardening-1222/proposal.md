## Why

A read-only security assessment of 2026-12-22 confirmed three low-risk findings. All three are bug
fixes; none adds a feature, and none touches the Console or the frozen dispatch, loop, wake and
Antigravity areas.

## What Changes

- **Bead text reaches the terminal raw.** The task brief collapses only whitespace in a Bead's
  title, dependency titles, status and assignee, so control characters (ESC/OSC sequences, bidi
  overrides) reach the terminal and the session-start hook, and the title is not marked as data.
- **Downloaded installers run on a tag alone.** `scripts/bootstrap` (nvm, dolt, bd) and
  `scripts/hooks/session-start-cloud-bootstrap` (dolt, bd) execute a downloaded installer pinned
  only by a version tag, which a moved tag or a hijacked host defeats.
- **A vulnerable dev dependency.** `@fission-ai/openspec` 2.4.1 pulls `skills` 1.9.1 and `tar`
  7.5.24 (npm audit: high; link-escape and denial-of-service advisories, fixed in tar >= 8.0.2).
  openspec 2.4.2 still pins skills 1.10.1; skills 1.12.2 uses tar ^8.1.5.

## Impact

Affected: `scripts/lib/bead_context.py`, `scripts/bootstrap`,
`scripts/hooks/session-start-cloud-bootstrap`, `package.json`, `package-lock.json`. The three
tasks do not overlap and need no dependencies between them.
