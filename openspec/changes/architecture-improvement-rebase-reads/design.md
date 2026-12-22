## Evidence and scope

`scripts/nogg task-sizing` reports 400-1000 production lines per Bead; the Product Owner's standing order asks for small tasks. Each task here is one fix or one test file with its own reason in the size tag (production lines; tests excluded). Behaviour is unchanged except the one fix of Decision 1. The four tasks share no file and have no dependency.

## Decision 1 (TASK-ARD-001): the journal is replaced, never rewritten

In `scripts/lib/worktree_cli.py` one small function writes the rebase journal: it writes `<journal>.tmp` next to it and `os.replace`s it onto the journal, exactly the two lines of `:451-453`. All six writes (`:452`, `:480`, `:486`, `:490`, `:498`, `:513`) call it and the `tmp` variable goes. The journal's content, its phases and every message stay. The proven fix: a `--continue` whose post-rebase check fails raises `post-rebase verification failed; inspect <journal> and backup <ref>` and leaves `"phase": "verification-failed"`, as `start` does.

Tests. Medium, red first, in `scripts/worktree-rebase-conflict.test.sh`: a new scenario at the end of the file, in its own third worktree (the existing scenarios and their journals stay as they are): conflict, resolve and stage, leave an untracked file, `--continue` exits non-zero with `post-rebase verification failed`, names the journal path and a backup ref, and the journal says `verification-failed`. Small, in `scripts/lib/worktree_cli_test.py`: when the replace fails, the earlier journal is unchanged and no `.tmp` file is left.

## Decision 2 (TASK-ARD-002): one handler for a bounded read of one id

New `console/server/routes/id-read.js` builds a route from `{name, path, param, idOf, verb, unavailable, busy, failed, notFound}`. It answers, in the order of today's four files: an id that is not well formed is 404 with the route's own body; no `nogg` source is 503 `unavailable`; HEAD is 200 `{}` without a read; four reads in flight is 429 `busy` with `Retry-After: 1`; else it calls the source once with the verb and the id and answers 200 `{fetched_at, data}`; a source error is mapped by the route's `notFound` rule (404 with its body) or is 502 `source_error` with the route's `failed` sentence; the in-flight count is released in every case. The count is per route, as today. `ticket.js`, `diff.js`, `work-record.js` and `plan.js` keep their exports (`MAX_IN_FLIGHT`, the id readers, `BEAD_ID`, `CHANGE_NAME`) and their default export's `name`, `auth`, `methods` and `match` result keys (`id`, `bead`, `id`, `change`); `ticket.js` keeps its known-error table (`ERROR_TEXT`) and its mapping of any known code.

The table test comes first and is green on the old code: `console/test/id-read-route.test.js` drives the four routes through the same cases (malformed id, no source, HEAD, five busy, a success body, the mapped not-found, an unmapped error, the count freed after an error) and pins each route's status, code and sentence. It stays unchanged through the refactor. Tests that already read these routes (`ticket-results`, `tickets`, `ticket-view`, `bead-id`) stay unchanged.

## Decision 3 (TASK-ARD-003): the Tailscale refusals are tested, not changed [security]

Tests only, in a new `console/test/tailscale-serve-refusals.test.js`. The status reader is pure: four documents (TCP or Web missing or not objects, an AllowFunnel value that is not boolean, a Web entry without Handlers, a root handler without a Proxy string) each give `ok: false` with their reason. `tailscaleEnable`, `tailscaleStatus` and `tailscaleDisable` take their gate, CLI, `systemctl`, output and clock as a context, so the rest runs in-process with a temporary state directory and the record the service writes: a CLI that throws is refused as unavailable; an operator-class caller without a terminal is refused before any CLI call; a record that is missing or bound to anything but loopback is refused with no CLI call; `tailscaleStatus` with an unreadable Funnel answer reports `publicFunnel: true` and `enabled: false`; `tailscaleDisable` with no recorded host removes nothing, and with a failing restart reports that the mapping was removed but the restart failed. No production line changes; a wrong assumption found goes to a discovery, not into the code.

## Decision 4 (TASK-ARD-004): the fail-closed answers of four routes are tested [security]

Tests only, in a new `console/test/route-unavailable.test.js`, with the context shapes `chat-send.test.js` and `session-control.test.js` already use. `csrf` without a secret answers 503 `actions_unavailable`; `chat-unread` without a source answers 503 `unavailable`, and a source that throws before returning a promise answers as a read error and frees the bound; `chat-send` and `session-control` without a state directory answer 503 with `Cache-Control: no-store` before any owner check; the capability check of `session-control` treats a source that throws as "not ready". No production line changes.

## Verification

Tasks 1 to 4 run in any order. Each passes the suites it names. `./scripts/nogg test commit` before each commit; no task needs a live session, a network or a Tailscale install.
