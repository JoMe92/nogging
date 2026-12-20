# Tasks

## 1. The orchestrator model switch

- [x] TASK-CHF-001 [standard] [security] [~60 loc: review follow-up below the range] The model switch delays termination signals in its own process during the restart window, and the programs it starts begin with normal signal handling. Tests: medium (a stub program started in the window shows an empty blocked set; a signal in the window ends the run after the restart). Check: `scripts/orchestrator-recovery.test.sh`.
- [ ] TASK-CHF-002 [standard] [security] [~90 loc: review follow-up below the range] The model switch answers and the choices read carry no nogg error text; a failed restart after a recorded choice gets a fixed notice; every refusal reason is pinned. Tests: small (each refusal reason and the generic one; no restart or table error text in either answer). Check: `console/test/orchestrator-model.test.js`.

## 2. Image hygiene

- [x] TASK-CHF-003 [standard] [security] [~80 loc: review follow-up below the range] Reading the PO's own image tidies the store at most once a minute and refuses an expired image at once; `console/test/policy.test.js` keeps only the header-merge assertion. Tests: small (many reads, one scan; expiry between tidies). Check: `console/test/chat-images.test.js`, `console/test/policy.test.js`.
- [x] TASK-CHF-004 [standard] [security] [~90 loc: review follow-up below the range] A tidy removes stale temporary index files and a failed index save is logged without ids or paths. Tests: small (old and fresh temporary file; failed save logs one safe line). Check: `console/test/chat-images.test.js`, `console/test/chat.test.js`.
- [ ] TASK-CHF-005 [standard] [security] [~110 loc: review follow-up below the range] `nogg session stop` removes the stopped session's image copies from its own worktree and never fails the stop; docs say so. Tests: small (copies removed, ignore file kept, link and foreign folder untouched); medium (a stopped Lead in a temporary repository). Check: `scripts/lib/console_chat_image_copy_test.py`, `scripts/session.test.sh`.

## 3. Chat hub gaps

- [x] TASK-CHF-006 [routine] [~70 loc: accessibility fix below the range] The conversation switcher entry, the model sheet choice and the phone map/list toggle show the chosen option filled and bordered. Tests: small (the layout and touch-target scans stay green; the toggle and switcher mark exactly one chosen item). Check: `console/test/design.test.js`, `console/test/touch-targets.test.js`, `console/test/chat.test.js`.
- [ ] TASK-CHF-007 [routine] [~40 loc: accessibility fix below the range] The chat follows a new or sent message at once when the system asks for reduced motion, smoothly otherwise; `docs/console.md` says so. Tests: small (both settings, for a received and a sent message). Check: `console/test/chat.test.js`, `console/test/chat-pace.test.js`.

## Dependencies

- TASK-CHF-004 follows TASK-CHF-003 (same store file and test file).
- TASK-CHF-005 follows TASK-CHF-001 (both change `scripts/nogg`).
- TASK-CHF-007 follows TASK-CHF-005 (both change `docs/console.md`).
- TASK-CHF-002 and TASK-CHF-006 are independent of the rest.
- Nothing here changes dispatch, loops or session wake. Each [security] task needs a read-only security review before merge.
