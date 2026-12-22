# The recover verb and the Console ticket readers behind the host object, one body rule, one test for caller authority

## Why

The sixty-first architecture review (standing order of 2026-12-15: plan architecture work when nothing can be started) read `scripts/nogg`, `scripts/lib` and `console/` for provable weaknesses the last change (`architecture-improvement-orchestrator-cli`, archived 2026-12-21) did not cover. Line numbers are from develop `608b31c5` plus the archive commit, 2026-12-21; `scripts/nogg` has 15,679 lines.

- **The `recover` verb is still inline.** `docs/architecture.md:96-124` lists the verb groups that live in library modules and "compile less" for every other command; `recover` is not among them. It is the code a Lead runs first on every resume (`AGENTS.md`, *Resuming a run*): `recover_scan` (`scripts/nogg:14255-14500`, 246 lines), `recover` and `launch_scope` (`:14501-14536`) and five helpers only it uses (`:14102-14138`, `:14139-14155`, `:14210-14254`), about 380 lines. `doctor_cli.py:951` already reaches the scan through the host object. Its tests are the large `scripts/nogg.test.sh` scenarios; no small test reads one section.
- **Console ticket readers and two verbs are still inline.** `console_ticket_sources` (`:6582`, 96 lines) builds the readers of the ticket, release and roadmap reads; with its pull-request, check and automation helpers (`:6569-6784`, `:6913-6935`, `:7301-7320`) it is about 250 lines that only `api_cli.py`, `ticket_cli.py` and `bead_cli.py` call, through the host. `nogg evidence add` (`:6785-6824`) and `nogg roadmap conflict` with the roadmap write lock the `ticket` verbs share (`:6825-6910`) are about 120 lines more. `docs/architecture.md:107-109` records that these "stay in `scripts/nogg`"; no rule needs it.
- **Six copies of one request rule in the Console.** `bodyOf` is spelled six times (`console/server/routes/pi-search.js:29`, `planner.js:97`, `planner-interview.js:30`, `planner-transfer.js:29`, `planner-artifacts.js:19`, `notifications.js:77`): an empty body is `{}`, a malformed or non-object body is null. Four are byte-identical. `console/server/body-doc.js` holds the stricter sibling and says it is "the JSON body rule shared by the Console's request parsers". Three routes also spell the same path-id reader (`diff.js:19`, `ticket.js:17`, `work-record.js:16`), identical but for the pattern and the name.
- **A security decision without a small test.** `ancestry_proven_records`, `_host_owned_file`, `refuse_fenced_orchestrator` and `require_host_operator` (`scripts/nogg:6321-6423`) decide who counts as the operator and whether a session record may vouch. No small test names any of them; they run only inside two shell suites (medium), and the fenced cases of `scripts/session-pause.test.sh` end early when the host allows no unprivileged PID namespace (`:70-73`).

## What changes

1. The Console reads a request body and a path Bead id through one rule each, with the refusals unchanged.
2. Small tests pin the four caller-authority decisions.
3. The `recover` verb moves to `scripts/lib/recover_cli.py` behind the existing host object, in two steps.
4. The Console ticket readers and the `evidence` and `roadmap` verbs move to `scripts/lib/console_sources_cli.py` and `scripts/lib/evidence_roadmap_cli.py`, in three steps.

`scripts/nogg` keeps thin delegates under the same names wherever another file reaches a moved name. Every refusal, message, exit code and file stays as it is.

## Non-goals

No change to dispatch, loops, session wake or the pane delivery code, and none of it moves. The question, answer and intervention helpers (`console_question`, `console_intervention_snapshot`, `_answer_reconciled`, `scripts/nogg:6944-7125`) read Codex and Pi delivery receipts and stay for that reason. No Researcher role, voice, routing or grant change. No merge of the three identical helper pairs in `scripts/lib` (`_metadata_of` in `console_ticket_review.py` and `console_ticket_settings.py`; `parse` in `console_api_work_record.py` and `console_api_insights.py`; `bead_context.parse_time` and `bead_handoff._parse`): each saves about eight lines, and the bead pair imports only the standard library on purpose.
