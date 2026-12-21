# Verb groups behind the host object, one Bead id rule, no dead dashboard views

## Why

The fifty-fifth architecture review (standing order of 2026-12-15: plan architecture work when nothing can be started) looked for provable weaknesses in `scripts/nogg`, `scripts/lib` and `console/` that the last change (`architecture-improvement-delivery-verbs`, archived 2026-12-21) did not cover. Every finding below is read from develop `cdacf774` plus the planning archive commit `35b6ed60`, on 2026-12-21.

- **Five verb groups are still inline in a 17,769-line file.** `scripts/nogg` has 887 top-level functions. Its own architecture page (`docs/architecture.md:84-112`) says a command that lives in a library module "compiles less" for every other command, and `worktree_cli`, `testing_cli`, `ceremony_cli`, `doctor_cli`, `ticket_cli`, `console_send_cli` and `api_cli` already do. Still inline, each a cohesive group with no caller outside `scripts/nogg` except the few named in the design:
  - the discoveries verbs with the acknowledgement ledger (`scripts/nogg:889-1068`, about 175 lines: locking, backups, atomic replacement, the merge of the legacy ledger);
  - the Planner chat set-up: the three host builders and the two login probes (`:8023-8188`, about 165 lines) and the `planner` verb with `source` and `web-search` (`:8189-8335`, about 140 lines);
  - the `bead` verbs: `context` and the start hook (`:2406-2461`), `progress` and `discovery` (`:2463-2597`), `checks` (`:2599-2792`) and `handoff` (`:2794-2873`), about 460 lines in all, whose own modules (`bead_context.py`, `bead_writes.py`, `bead_checks.py`, `bead_handoff.py`) hold only the pure rules.
- **A security decision with no test.** `codex_auth_facts` (`:8141-8161`) decides whether a Codex login file may be copied into a planning turn: a regular file, owned by the caller, with no group or world bit. `claude_auth_facts` (`:8089-8107`) reduces `claude auth status` to four facts. No test in `scripts/`, `console/test/` or the `*_test.py` files names either function (`planner_codex_test.py:23` and `:60-88` pass `auth_file` as a literal, so a broken file check would pass every suite).
- **The Bead id rule is spelled five times in Python.** `[A-Za-z0-9][A-Za-z0-9._-]*` appears as `BEAD_ID_RE` at `scripts/nogg:2404`, as three inline literals (`:632`, `:2766`, `:2834`) and as `BEAD_ID_RE` at `scripts/lib/bead_writes.py:37`. The JavaScript side already has one shared rule (`console/web/bead-id.js`, from `architecture-improvements-53`); the Python CLI side has none, so an edit to one spelling leaves the other four.
- **About 330 lines of production code run nowhere.** `scripts/lib/dashboard_model.py` (368 lines) serves the Console insights with five names only: `BEAD_ID`, `scrub`, `utc_iso`, `allow_session` and `allow_test_record` (`console_api_insights.py:22`, `console_api_insights_sources.py:19`, `api_cli.py:274-283`). `allow_bead`, `allow_dependency`, `stage_seconds`, `bead_list`, `bead_facets`, `change_list`, `bead_detail` and the helpers they alone use (lines 136-170 and 197-368) have no caller outside `dashboard_model_test.py`; they are what the retired dashboard once served. Five more functions have no reference anywhere, tests included: `bead_exists` (`scripts/nogg:4190`), `unknown_sessions` (`:3952`), `happier_status_lines` (`:15424`), `console_api_insights._series_floor` (`:233`) and `console_queue.queue_json` (`:326`).

## What changes

1. Dead code out: the unreferenced functions, then the retired dashboard views of `dashboard_model.py` with the tests that only they have.
2. One Python Bead id rule in `scripts/lib/bead_id.py`, used by the four sites in `scripts/nogg` and by `bead_writes.py`.
3. The discoveries verbs and ledger move into `scripts/lib/discoveries_cli.py` behind the existing host object.
4. The Planner set-up and the `planner` verb move into `scripts/lib/console_planner_cli.py`; the two login probes gain direct tests.
5. The four `bead` verbs move into `scripts/lib/bead_cli.py`, in three steps.

`scripts/nogg` keeps thin delegates under the same names wherever another file reaches a moved name. Every refusal, message, exit code, receipt and file layout stays as it is.

## Non-goals

No change to dispatch, loops, session wake or the pane delivery code (`_pane_input_pending`, `pending_input_text` and `loop_cli._timestamp` are also unreferenced and stay: they sit in the frozen area). No Researcher role, voice, routing or grant change. No merge of the atomic-write helpers (`os.replace` appears in more than thirty places in `scripts/`): they differ in directory sync, mode and rotation, so one helper would change behaviour. `scripts/lib/planner_research.py` (173 lines, imported by nothing, not in `package.json`) belongs to the Researcher work and stays for its owner. The Console's bounded Bead id (`console_ids.BEAD_ID`, 64 characters) is a different, stricter rule and stays.
