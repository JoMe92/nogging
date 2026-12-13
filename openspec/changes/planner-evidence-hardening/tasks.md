# Planner evidence hardening

- [ ] TASK-PEH-001 [security] [~120 loc: security fix] Preserve safe PDF evidence classification and scanning. Keep image dictionaries classified as images within the bounded lookup, and ensure active-name checks still run for unsupported non-Flate filter chains. Check: `console/test/planner-context.test.js`, `scripts/console-planner-context.test.sh`.
  Tests: small (long image dictionary remains excluded from text; non-Flate active filter is refused; benign unsupported filter remains bounded).

- [ ] TASK-PEH-002 [security] [~160 loc: security fix] Keep project source lookup and claim handling from exposing or misinterpreting sensitive text. Refuse credential-bearing filenames, match only scrubbed source lines, accept queries beginning with a dash, and remove control characters from claims before display. Check: `scripts/lib/planner_source_test.py`, `console/test/nogg-client.test.js`, `console/test/planner-context.test.js`, `console/test/planner-sources.test.js`, `scripts/console-planner-context.test.sh`.
  Tests: small (newly denied filenames, secret-prefix search, option-like query, and control characters in claim text).

- [ ] TASK-PEH-003 [security] [~90 loc: security fix] Bound concurrent freshness checks for project evidence. Keep per-source freshness results correct while limiting simultaneous subprocess work and continuing queued checks after a completion. Check: `console/test/planner-context.test.js`, `scripts/console-planner-context.test.sh`.
  Tests: small (many source attachments never exceed the concurrency cap and every source receives its current or stale result).
