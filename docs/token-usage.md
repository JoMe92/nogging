# Token usage accounting

Nogging keeps a private, local record of the tokens each supervised session
consumed, and lets you query it by time window, model, task and complexity. It
counts tokens only: there is no price, no billing figure and no quota percent
here. Rate-limit observation and quota admission are a separate feature — see
the [usage limits guide](https://jome92.github.io/nogging/usage-limits/) and
the [launch usage
gate](https://jome92.github.io/nogging/running-work-in-sessions/#launch-usage-gate).

## What ships and where state lives

- **Helpers** are installed by `init`/`update` as `scripts/lib/token_usage_*.py`
  and are driven only through `scripts/nogg token-usage ...`. They are
  Nogging-owned and overwritten on update; `remove` deletes them.
- **State** is created lazily under `.nogging/state/token-usage/` of the
  canonical main checkout (shared by every linked worktree on the host):
  `database/` (a local Dolt repository, separate from Beads), `spool/` and
  `collector/`. Nothing is created by install, `update` or a read-only command
  such as `status`; the first collection or `import` creates it with
  owner-only (`0700`) directories. It is gitignored and never part of the
  source repository.
- **Requirements:** `dolt` on `PATH` (already required for Beads) and Python 3.
  No service or timer is installed; collection happens during supervised
  session activity and on explicit command.

## Commands

```bash
./scripts/nogg token-usage status [--json]     # store, pending spool, sync freshness
./scripts/nogg token-usage collect [--session NAME] [--json]   # explicit catch-up
./scripts/nogg token-usage report [--from T --to T] [--group-by hour|day|session|bead] \
    [--model M] [--task T] [--bead B] [--complexity C] [--runtime R] [--json]
./scripts/nogg token-usage session <name-or-segment> [--json]
./scripts/nogg token-usage export [--all] [--from T --to T] > usage.jsonl
./scripts/nogg token-usage import --file usage.jsonl
./scripts/nogg token-usage sync [--remote NAME]   # trusted operator only
```

Windows are UTC and half-open (`from` inclusive, `to` exclusive). Unknown
coverage (a runtime or source that reports no usage) is reported as unknown,
never as zero. Complexity is recorded only when supplied at launch; historical
sessions are never given a guessed complexity.

Every local Dolt query behind `report`, `session`, `export`, `import` and
`status` has a time limit, `token_usage_query_timeout_seconds` in
`.nogging/config.json` (default 30). A busy store (for example, one a collection
or sync is writing) or a very large store fails fast with
`local Dolt query timed out after 30s` and the remedy, instead of hanging.
`status` counts facts without loading them.

## The Pi source

A supervised Pi session is counted from its own session file and no other. The
file is the one the session record names (`pi_session_file`, which the session
reports at start); for an older record without it, Nogging looks the file up by
the recorded `pi_session_id` under Pi's session directory, never by which file
is newest. A Pi record without a session ID is reported as `unsupported_source`
and no file is read for it.

Every entry of the file that carries a `usage` object counts once, by session ID
and entry ID, so a second collection adds nothing:

- assistant messages, with the provider and the response model (else the model
  Pi asked for);
- `usage` entries of any `kind`, such as `cache_warm`;
- the usage of `compaction` and `branch_summary` entries, whose model stays
  unknown because the entry does not name one;
- entries on abandoned branches of the session tree: they were billed too.

A session forked from another (its header names `parentSession`) does not count
the entries it copied from the parent file.

A `/fork` or `/clone` inside a supervised session moves it into a new file, and
the session reports that file in its readiness marker. Nogging then follows the
file, and every file between it and the recorded one, when each one sits beside
the recorded file, carries its own session ID in its name and header, has the
session's working directory, and names the next file towards the recorded one
as `parentSession`. Each followed file counts under its own session ID and only
for the entries its parent lacks. The files are kept in the record as
`pi_followed_sessions`, and `session stop` records them before Pi quits and
removes its marker. A `/new` session names no parent and is not followed. A last
line Pi is still writing is
skipped and read on the next collection. A Pi Lead's in-process specialist runs
are counted once each, as usage of the Lead's session and Bead, from the
`details.nogging_usage` of the `specialist` tool result. Counters Pi does not
report, such as reasoning for some providers, stay unknown, and Pi's cost
figures are not stored.

## Tokens per Bead: the efficiency metric

`report --group-by bead` gives one row per Bead and runtime (agent). A Bead
worked by several runtimes also gets an `all` total line, and usage with no
Bead at launch is grouped under `-`. Each row shows:

| Column | Meaning |
| --- | --- |
| `FRESH_IN` | Input not served from the prompt cache: input minus cache read. |
| `CACHE_READ` | Input re-read from the prompt cache. |
| `CACHE_WRITE` | Input written to the cache (Claude, Pi). It is part of `FRESH_IN`. |
| `OUTPUT` | Output, including thinking and reasoning tokens. |
| `TOTAL` | All input (cached and fresh) plus output. |
| `COMMITS`, `PROD_LINES` | The Bead's commits and their production lines (see below). |
| `FRESH/LINE`, `OUT/LINE`, `TOTAL/LINE` | Those tokens divided by production lines. |
| `TESTS+`, `TESTS-`, `SKIPS+` | Tests added, tests deleted and skips added across the Bead's commits (see below). |
| `TEST_SECS(c/m/b/f)` | Seconds the Bead's `nogg test` runs took in the `changed`, `commit` (`m`), `bead` and `full` stages. |

`--json` carries the same fields: `work` for the tokens, plus `commits`,
`production_lines`, `test_lines` and `per_production_line`, and the test cost
fields `tests_added`, `tests_deleted`, `skips_added` and `stage_seconds` (an
object keyed by stage). A `beads` list holds the per-Bead totals.

**Fresh input per runtime.** The stored input always includes cache reads, so
fresh input is input minus cache read for every runtime:

- **Claude.** Stored input is uncached input + cache read + cache write.
  Fresh input is uncached input plus cache write, which is the new context
  the turn added.
- **Codex.** The provider's input already includes the cached input. Fresh
  input is input minus cached input. Codex reports no cache write.
- **Antigravity.** The provider's input excludes cache reads, and the store
  adds them back. Fresh input is the provider's own input.
- **Pi.** Pi's input excludes cache reads and cache writes (its `totalTokens`
  is input + output + cache read + cache write), and the store adds both back.
  Fresh input is Pi's own input plus cache write, as for Claude.

If a source can't prove the split (no cache-read counter, or a cache read
without a flag saying input includes it), the sum is marked `+?` and the value
is never guessed.

**Production lines.** Nogging finds every non-merge commit whose subject
carries the literal `[<bead-id>]` token. It searches all local and
remote-tracking branches and tags, but not stash, notes or Beads'
`refs/dolt/*`. A rebased or cherry-picked copy (same author time and subject)
counts once. A commit naming several Beads counts for each of them.

Production lines are added plus deleted lines from `git --numstat`, with
renames detected and binary files counted as 0. Some files are left out:

- **Tests** (`test_lines` in `--json`): `test/`, `tests/`, `__tests__/`, `fixtures/` and
  `testdata/` directories, and `*.test.*`, `*.spec.*`, `*_test.py`,
  `*_test.go` and `test_*.py` files.
- **Generated and planning files**: `openspec/`, `.beads/` and lockfiles such
  as `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `Cargo.lock`,
  `poetry.lock`, `uv.lock` and `go.sum`.

Docs and all other files count as production lines, as in `task_sizing`
estimates.

The commits are not limited to the report window, so make `--from`/`--to`
cover the Bead's whole run. The git fields are null (`-` in text) when git is
unavailable or the Bead has no commits. The per-line fields are also null
when the Bead has no production lines, or when a row has no usage events.

**Test cost.** The test fields answer whether a Bead's tests were worth
their time. `tests_added`, `tests_deleted` and `skips_added` come from the
same analysis as the [test-integrity rule](test-control.md#integrity), run over
the diff of the Bead's commits as one range, so a test moved between files is
neither added nor deleted. `stage_seconds` sums the Bead's records in
`.nogging/state/testing/runs.jsonl`, which only `nogg test` writes; a stage the
Bead never ran is `null` (`-` in text). All four fields are `null` when
git is unavailable or the Bead has no commits, and they never change an existing
field. `nogg test report` lists the Beads whose test lines fall outside
`task_sizing.bead_test_lines`.

**Reading it.** Fresh input and output per production line are the cost of
the work itself. Cached input grows with every turn spent waiting or polling,
and with the size of the context being re-read, so a high `CACHE_READ` with
low `FRESH/LINE` points to idle or long-context sessions rather than to
expensive work. In a 208-Bead sample, Beads of 500–1000 production lines cost
the fewest tokens per line.

```bash
./scripts/nogg token-usage report --group-by bead --from 2026-10-01 --to 2026-11-01
./scripts/nogg token-usage report --group-by bead --bead SPEC-abc --from 2026-10-01 --to 2026-11-01 --json
```

## Reading transcripts: cursors

A Claude or Codex transcript is read through a cursor, one file per transcript
under `collector/cursors/` (owner-only, replaced atomically). A pass reads only
the complete lines appended since the last one, one line at a time, and
continues with what the adapter carried from earlier lines (Codex model,
effort and provider; Claude streaming revisions), so the facts are exactly
the ones a single full read of the file gives. A final line without a newline
is left for a later pass.

The cursor is saved only after the facts it covers are spooled and
acknowledged in the ledger, so a crash in between only replays lines whose
facts the ledger already holds. The file is read from the start when it was
replaced (another device or inode), was shortened below the cursor, begins
with different bytes, or when the segments sharing the transcript changed.

Deleting a cursor (or the whole `cursors/` directory) is safe: the next pass
reads the transcript once from the start, which for a very large transcript
takes seconds, and the ledger keeps already-acknowledged facts from being
spooled again. Pi and Antigravity sources are small and are still read whole.

## Update, remove and rollback

`update` and `remove` touch only the helper and doc files above. They never
read, rewrite or delete `.nogging/state/token-usage/`, your Beads data, your
OpenSpec files or unrelated hooks and settings. Rolling the payload back
leaves the store intact; an older reader refuses a newer schema rather than
guessing, so upgrade the payload to read it.

## Recovery and export

The store is the source of truth; the JSONL export is the recovery format.

1. Take an export periodically: `token-usage export --all > usage.jsonl`.
   Exports carry allowlisted fields only, no transcripts or prompts.
2. To recover after losing the database, reinstall, then
   `token-usage import --file usage.jsonl`. Import adopts the exported
   project identity and is idempotent: re-importing identical facts is a
   no-op.
3. The local Dolt repository can also be backed up as a directory while no
   collection runs; use `status` to see pending or quarantined batches first.

If `status` reports quarantined batches, the facts conflicted with already
stored history; they are kept for inspection, never silently dropped.

## Syncing between devices

Usage has its own optional remote, independent of the source repository and of
Beads. Set `token_usage_remote` in `.nogging/config.json` (default `origin`)
and run `token-usage sync` from a trusted operator or orchestrator session. It
makes a bounded number of fetch/merge/push attempts and reports conflicts; it
never force-pushes. Without a remote the store works fully offline.
