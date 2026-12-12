# Tasks

Use the dependency table in design.md. Each slice includes its operator guidance,
compatible payloads and focused tests. Keep all existing authorisation checks.

## 1. Current Console

- [x] TASK-WDT-001 [standard] [~490 loc] Show correct task progress for reopened, missing and ambiguous Beads.
  Follow design §1 and the exact-work requirement. Share an exact pair resolver, preserve ticks separately and expose incomplete mappings and stale reads on Roadmap and linked detail. Show one of three closed in the partial fixture. Keep PR, CI, acceptance and archive independent. Document diagnosis without modifying the tracker.
  Tests: small (reopen, empty, missing, duplicate, foreign, wrong labels, pending tick and closed before merge). Medium (shared roadmap and ticket snapshot, unavailable tracker and older payload). Check: scripts/lib/console_api_tickets_test.py, scripts/console-roadmap.test.sh, console/test/roadmap-frontier.test.js, console/test/ticket-view.test.js.

- [ ] TASK-WDT-002 [complex] [security] [~640 loc] Explain progress-only updates without weakening exact release confirmation.
  Follow design §2 and the changed-commit requirement. Compare both committed change trees with bounded reads, using the exact task parser. Give a clear reason and next action in ticket detail and confirmation. Preserve the plan commit, grants, audit, worker base, current authority and plan_changed refusal. Document unavailable history and reconfirmation.
  Tests: small (task tick, arbitrary checklist, criterion, file, dependency and mode changes, malformed input). Medium (temporary Git history, stale dialog, missing objects, permission change, denied launch and no writes). Check: scripts/lib/console_api_tickets_test.py, scripts/lib/console_ticket_test.py, scripts/console-tickets.test.sh, console/test/ticket-release.test.js.

- [ ] TASK-WDT-003 [standard] [~470 loc] Identify the loaded Console page, serving build and installed CLI in Settings.
  Follow design §3 and the build requirement. Reuse authenticated refreshes, startup asset identity and version information. Offer reload or operator guidance with explicit unknown and stale states. Cover installed files, offline use and older clients. Document diagnosis with no forced restart or external request.
  Tests: small (equal version with different assets, missing release, redaction and UI states). Medium (old browser versus new server, updated CLI versus old server, unauthenticated access and no Git metadata). Check: scripts/lib/console_api_test.py, console/test/server.test.js, console/test/settings-request.test.js, scripts/package-manifest.test.sh.

## 2. After workspace Reviews

- [ ] TASK-WDT-004 [complex] [~760 loc] Show which approved acceptance criteria have current evidence in Reviews.
  Follow design §4 and the criterion requirement after NCW-029. Extend its existing evidence and detail model with explicit criterion references, source, tested revision and gaps. Preserve unlinked historical records and manual decisions. Include one worked review checklist and a safe missing-evidence route.
  Tests: small (partial coverage, duplicate identity, conflicting checks, old revision, unsafe link and unlinked suite). Medium (two revisions in a temporary project and a manual decision with outstanding evidence). Check: scripts/lib/console_api_evidence_test.py, scripts/lib/console_ticket_evidence_test.py, console/test/ticket-review.test.js, console/test/ticket-results.test.js.
