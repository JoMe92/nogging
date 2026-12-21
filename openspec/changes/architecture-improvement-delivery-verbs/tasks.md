# Tasks

## 1. The send contract is pinned across both languages

- [ ] TASK-AKJ-001 [standard] [security] [~40 loc: below the range, a fixture and two tests] One shared fixture holds today's chat-send limits, id shapes, command-prefix texts and image line; a Python test and a JavaScript test run it and give the same verdicts. No rule changes; see design Decision 1. Tests: small (fixture in Python; fixture in JavaScript). Check: `scripts/lib/console_chat_send_contract_test.py`, `console/test/chat-send-contract.test.js`, `console/test/chat-send.test.js`.

## 2. The retired dashboard refresher is gone

- [ ] TASK-AKJ-002 [routine] [~190 loc: deleted dead code, below the range] `dashboard_cache.py` keeps only `SourceError`, `Absent` and `REASONS`; the unused refresher goes and a small test pins the rest. Output unchanged; see design Decision 2. Tests: small (kind, `Absent`, exported names); medium (insights and work-record suites untouched). Check: `dashboard_cache_test.py`, `console_api_insights_test.py`, `console_api_work_record_test.py`.

## 3. The chat-send verb has a module of its own

- [x] TASK-AKJ-003 [standard] [security] [~130 loc: moved code, below the range] `nogg ticket chat-send` and the image-copy helpers run from `scripts/lib/console_send_cli.py` through the host object, with delegates left in `scripts/nogg`; behaviour unchanged; see design Decision 3. Tests: small (delegate equals module); medium (CLI suite untouched); large (packed install). Check: `console_chat_send_cli_test.py`, `console_chat_image_copy_test.py`, `package-manifest.test.sh`.

## 4. The answer and intervene verbs follow

- [ ] TASK-AKJ-004 [standard] [security] [~190 loc: moved code, below the range] `nogg ticket answer` and `intervene` run from the same module with delegates left in `scripts/nogg`; repeat outcomes and the stop receipt unchanged, docs no longer say these verbs stay in `scripts/nogg`; see design Decision 3. Tests: small (delegate equals module per verb); medium (answer and intervene paths untouched). Check: `console-decision.test.sh`, `console-api.test.sh`, `docs-site.test.sh`.

## Dependencies

- TASK-AKJ-004 follows TASK-AKJ-003 (both edit `scripts/lib/console_send_cli.py`, the delegate block of `scripts/nogg`, the module list in `docs/architecture.md` and the description at the top of `scripts/lib/ticket_cli.py`).
- TASK-AKJ-001 and TASK-AKJ-002 touch no file the others touch and may run at any time.
