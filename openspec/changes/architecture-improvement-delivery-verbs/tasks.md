# Tasks

## 1. The send contract is pinned across both languages

- [ ] TASK-AKJ-001 [standard] [security] [~40 loc: below the range, a fixture and two tests; no production line changes] A shared fixture `scripts/fixtures/chat-send-contract/cases.json` holds today's send limits, accepted and refused session names, conversations, idempotency keys and image ids, command-prefix texts and the image line; a Python test runs it through `console_chat_send` and a JavaScript test through `parseSendBody` and the shared rules, and both give the same verdicts, including a refusal of the characters on which the two prefix patterns differ. Behaviour is unchanged; see design Decision 1. Tests: small (the fixture in Python; the fixture in JavaScript). Check: `scripts/lib/console_chat_send_contract_test.py`, `console/test/chat-send-contract.test.js`, `scripts/lib/console_chat_send_test.py`, `console/test/chat-send.test.js`, `console/test/chat-text-rules.test.js`.

## 2. The retired dashboard refresher is gone

- [ ] TASK-AKJ-002 [routine] [~190 loc: deleted dead code, below the range] `scripts/lib/dashboard_cache.py` keeps only `SourceError`, `Absent` and `REASONS`, the names the insights and work-record readers use; the refresher and its tables, which nothing calls and no test covers, are removed after a repository search per name, and a small test pins what is left. Output of `nogg api insights` and the work record is unchanged; see design Decision 2. Tests: small (kind normalisation, `Absent`, the exported names); medium (insights and work-record suites untouched). Check: `scripts/lib/dashboard_cache_test.py`, `scripts/lib/console_api_insights_test.py`, `scripts/lib/console_api_work_record_test.py`.

## 3. The chat-send verb has a module of its own

- [ ] TASK-AKJ-003 [standard] [security] [~130 loc: moved code, below the range] `nogg ticket chat-send` and the two image-copy helpers run from `scripts/lib/console_send_cli.py` through the host object, with one-line delegates of the same names left in `scripts/nogg`; every refusal, receipt, exit code and audit line is byte for byte as before, a missing module fails only these verbs and names itself, and the package ships the module; `docs/architecture.md` lists it. Behaviour is unchanged; see design Decision 3. Tests: small (delegate equals module on a refusal; a missing module names itself); medium (the existing chat-send CLI suite, including the unverified outcome and the image copies, untouched); large (a packed install ships the module). Check: `scripts/lib/console_chat_send_cli_test.py`, `scripts/lib/console_chat_send_test.py`, `scripts/lib/console_chat_image_copy_test.py`, `scripts/package-manifest.test.sh`, `scripts/docs-site.test.sh`.

## 4. The answer and intervene verbs follow

- [ ] TASK-AKJ-004 [standard] [security] [~190 loc: moved code, below the range] `nogg ticket answer` and `nogg ticket intervene` run from the same module with delegates left in `scripts/nogg`; one answer per question, the recorded outcome of a repeat, the stop receipt and the unknown outcome after a failed send are unchanged, and the architecture page and the `ticket_cli.py` description no longer say these verbs stay in `scripts/nogg`. Behaviour is unchanged; see design Decision 3. Tests: small (delegate equals module on a refusal for each verb); medium (the answer and intervene paths of `console-decision.test.sh` and `console-api.test.sh`, untouched). Check: `scripts/console-decision.test.sh`, `scripts/console-api.test.sh`, `scripts/lib/console_api_capabilities_test.py`, `scripts/docs-site.test.sh`.

## Dependencies

- TASK-AKJ-004 follows TASK-AKJ-003 (both create and edit `scripts/lib/console_send_cli.py` and the delegate block of `scripts/nogg`, and both edit the module list in `docs/architecture.md` and the description at the top of `scripts/lib/ticket_cli.py`).
- TASK-AKJ-001 and TASK-AKJ-002 touch no file the others touch and may run at any time.
