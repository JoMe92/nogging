# Design

## Context

The archived consumer-compat-fixes change covers GitHub #382 points 1 and 6.
At b68a4c8f, execution_log_entry still copies the raw note. The optional
pre-commit hook accepts a writer environment value. The shared branch checker
recognises change slugs, free chore branches and fast-lane rules, with no
dedicated task association. LCF-001 separately covers the exact mechanical
checkbox required to complete a mapped task.

## Goals / Non-Goals

Protect tracked evidence, enforce already documented writer boundaries and
support parallel work with provable branch identity. Preserve existing
OpenSpec, Beads and Git responsibilities. No rewrite of history or Bead
notes, new integration policy, branch renaming, runtime expansion or publishing.

## Decisions

### 1. New evidence at the publication boundary (#382 point 3)

Filter the note before execution_log_entry renders any note text. Reuse
the existing redaction routine and audit which privacy patterns are actually
available in this checkout. Extend shared, dependency-free matching for
sensitive assignments, private addresses and supported release-scan cases.
Do not assume a downstream scanner is installed. Keep documented nonsecret
examples, task IDs and commit references where safe. Use synthetic fixtures
only. Document what the filter recognises and its limits. A scanner cannot
guarantee the absence of arbitrary sensitive free text.

Protect the normal, retry and diagnostic paths. Fail closed on a redaction
error, withholding the note and reporting only the affected public identifier
and a safe reason. Ensure no partial unfiltered write reaches a temporary
tracked file or a log. Preserve the private source, note order, mapping and
existing idempotence. Never scan or publish real private notes in a test.
Previously committed material requires a separate owner-controlled audit.

### 2. Verify writers at commit time (#382 point 4)

Build on the verified tick path from TASK-LCF-001. The pre-commit decision
uses the current canonical checkout, role and lock state. A writer variable
or trailer alone cannot prove identity. Verify live planning owner, checkout,
freshness and sentinel against the same rules as plan-begin and plan-end,
including the documented unsupervised planning path. Do not equate lock
presence with delegation to another checkout. Reject ambiguous owner or
unknown context without touching the index.

For sync, bind the protected diff to an actual authorised sync operation,
the target checkout and the generated evidence paths and bytes. Preserve
the designated writer marker for history and the current lock order. Verify
the approved narrow completion case separately, without granting generic
plan access. Keep the existing commit-msg and CI audit responsibilities.
A local optional hook cannot prove historical live lock ownership in CI.
Document that distinction and the existing diagnostic when hooks are absent.
Cover an installed consumer, active planning and sync contention and a
read-only execution environment. Keep the repair compatible with rollback.

The report's request to delay every tick until integration conflicts with
the mapped-task commit protocol. Keep task closure, Git integration and
release distinct. The WDT-001 progress reader already addresses part of
this concern. Do not change the meaning of closure in this task.

### 3. Optional task branches (#382 point 2)

Use the modified branch-discipline requirement. Support a type followed by
a task slug such as feat/task-gar-003-request-layer for an exact TASK-GAR-003.
Keep the original numeric width. Parse complete task tokens with a proper
boundary using the established task grammar including compound areas. If
more than one interpretation or more than one live/archive row matches,
refuse. Ignore prose mentions, fenced examples, invalid paths and symlinks.
Existing change slugs take precedence. Keep exempt branches, free chore
topics and fast-mode policy intact.

Have local pre-push and CI reuse scripts/check-branch-name and repository
files only. No Dolt server, network or executable project prompt is required
for the mapping check. For new worktrees additionally require the supplied
Bead's exact live mapping before writing a reservation. Archiving after a
branch was opened preserves its name for push but never makes an archived
task available for a new allocation. Document both forms, the refusal and
safe correction. Update installed payloads, relevant tests and docs together.

## Dependencies and allocation

| Task | Requires | Reason |
| --- | --- | --- |
| TASK-CCW-001 | None | Existing evidence renderer |
| TASK-CCW-002 | TASK-LCF-001, TASK-CCW-001 | Preserve the mechanical tick and verify the final redacted evidence representation |
| TASK-CCW-003 | None | Existing repository task parser |

Check both prerequisite commits on the actual worker base before CCW-002.
Coordinate allocation changes with ORF-001. No other dependency follows
from a shared issue number.

## Risks / Trade-offs

Over-redaction can degrade evidence. Test useful references. Weak verification
can admit unrelated edits. Refuse ambiguous protected changes. Scanning many
archives can be expensive. Restrict reads to real task files and use exact
bounded matching.

## Migration Plan

Keep existing branches valid. Update installed guards through the ordinary
installer with preservation of local edits. No retroactive mutation or
automatic migration of downstream integration policy.
