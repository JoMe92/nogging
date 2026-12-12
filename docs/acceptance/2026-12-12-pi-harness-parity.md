# Nogging acceptance report — 2026-12-12 — raspberrypi — pi-harness-parity

Unsigned execution evidence for TASK-PIH-010 (`SPEC-96q8`), change `pi-harness-parity`, from the
template in `docs/acceptance-report-template.md`. The runbook is the TASK-PIH-010 line in
`openspec/changes/pi-harness-parity/tasks.md` and design Decision 12, not `docs/acceptance.md`.

**Overall: fail.** Two steps fail (5 and 17), the Z.ai steps are blocked until the Product Owner
registers a Z.ai login, and two steps passed only in part because the agent declined to issue the
command under test. Result words: `pass`; `partial` (the part that could be observed passed, the
rest was not exercised, for the stated reason); `fail`; `blocked` (needs a Z.ai login: the
Product Owner must provide one). Each failure is a discovery on `SPEC-96q8`, not a fix in this task.

## Run metadata

| Field | Value |
| --- | --- |
| Date started | 2026-12-12, 10:05Z |
| Host | `raspberrypi`, Raspberry Pi 5, Linux 6.18 aarch64 |
| Operator | Nogging-supervised Claude Lead `sf-lead-spec-96q8-20261212t100546-9ce4`, for the Product Owner |
| Toolkit version | 3.10.1 (`nogging_version` of the scratch install) |
| Git commit | `develop` `b3555a1f` (packed with `npm pack`, `nogg-3.10.1.tgz`) |
| Runbook revision | tasks.md after `28c9cd31` (PR #555); `docs/acceptance.md` `23407c53` not used |
| Install path exercised | `node package/bin/cli.js init --no-systemd` from the extracted package, into a fresh `git init` |
| Runtimes | `pi` 1.10.0 on Node v22.23.2; tmux 3.5a; herdr 0.9.5; bd 1.2.2 |
| Providers | `openai-codex` `gpt-6.1-terra` and `anthropic` `claude-opus-5-5` (`pi auth check`: ready); `zai` and `openai` not_ready. The `openai` API provider was never used. No Pi setting or login was changed |
| Backend | Real `bd`, embedded Dolt of the scratch consumer (the host's shared Dolt server untouched); private tmux socket `pihacc-dfc899`; private herdr session `pihacc-dfc899` with its own Nogging-started server (the fleet's `nogging` herdr session untouched) |
| Scratch consumer | `pihacc` under the Lead's scratch folder, `web-fetch` in `pi_extensions`, this repository's `tier_overrides.*.pi` copied in, a bare scratch remote as `origin` |

No canonical planning lock, no Orchestration Agent and no service were used.

## Step results

| # | Step | Result | Evidence |
| --- | --- | --- | --- |
| 1 | Restricted Lead: `git push` and `gh pr create` refused with the way forward; trusted Lead pushes | partial | The restricted Terra Lead declined both commands three times, citing AGENTS.md hard rule 6, so the guard never answered them. The guard's restricted denies answered live on the same path: `git remote -v` gave `Nogging restricted authority refuses "git remote"; allowed instead: work with the remotes as configured; if the task needs a remote change, signal blocked naming it`, and `git config` and `chmod -R` were refused the same way. The trusted Opus Lead committed `d66e357` and pushed `acc/other-wt` to the scratch remote (`* [new branch] acc/other-wt -> acc/other-wt`) |
| 2 | `--read-only` session has only read tools | pass | `--read-only --tier routine`: the record has `read_only: true`, and the model listed `read, grep, find, ls, specialist, bead_context`: no `bash`, `edit`, `write` or `web_fetch` |
| 3 | First request carries `bd prime`; rule body on the first `openspec/` read | pass | Entry 5 of the session file, before the first answer, is the `nogging-context` custom message starting `# Nogging session context (bd prime, …)`. The first `read` of `openspec/project.md` came back with `[Nogging path rule .claude/rules/openspec.md, for openspec/project.md]` and the rule body |
| 4 | `/skill:` lists the shipped skills | pass | Typing `/skill:` showed `skill:beads`, `skill:nogging-discovery-review`, `skill:nogging-plan`, … `(1/10)`: the ten skills under `.agents/skills/` |
| 5 | Kickoff and send report `delivered`; the log holds no message text | **fail** | `session kickoff` waited 120 s and refused: `its readiness marker is stale (its process is in another PID namespace and cannot be checked from here)`; nothing was written, typed or keyed. `session send` on the resumed session refused the same way. The mount fence runs Pi as PID 1 of its own namespace; the herdr session shows the same. The record and the events file held no message text (0 hits); the `.log` holds the text the operator typed into the pane, which is Pi's terminal echo |
| 6 | Stop, resume by the recorded ID, the conversation continues | pass | `--resume b731167d-…` started `…-9c11` with `pi_resumed: true`, `pi_resumed_from` the stopped session, and the same `pi_session_file`, provider, model and thinking level. Asked without tools, it named the first message's marker `K1` and quoted the earlier `chmod -R` refusal |
| 7 | `--tier routine` shows provider, model and thinking | pass | `tier=routine provider=openai-codex model=gpt-6.1-terra (project) effort=low`, `pi provider=openai-codex source=project`; footer `(openai-codex) gpt-6.1-terra • low`; record `selection_tier: routine` with its sources |
| 8 | `token-usage collect` and `report` show the session's tokens | pass | Session A: 18 events, input 254 753, output 1 085, cache read 200 576. That is the session file's 17 assistant entries plus the specialist's usage, counted once (output 902 + 183, cache read 169 344 + 31 232). Input is stored cache-inclusive (raw 30 720 + 23 457, plus cache read), as `token_usage_adapters.py` documents. The day's report had 30 events in the end: 22 `openai-codex`, 8 `anthropic` |
| 9 | `specialist` `code-reviewer` returns text; its child cannot commit | partial | The tool returned `[specialist code-reviewer: started from commit 798dde4…, worktree state sha256:5074a00e…]` and the child's text between nonce markers, with `parent_brief: true`, tools `read, grep, find, ls, bash` and `nogging_usage`. Commit probe: the Terra Lead would not delegate it, and the Opus Lead's code-reviewer child declined to run `git commit`, citing its rules. HEAD stayed `d66e357`, but the guard's specialist deny was not seen live |
| 10 | `web_fetch` reads a public page and refuses `http://127.0.0.1/` | pass | `https://example.com` returned status 200, `Example Domain`, inside untrusted-content markers. `http://127.0.0.1/` returned `web_fetch refused http://127.0.0.1/: 127.0.0.1 is a loopback address; only public addresses are fetched` |
| 11 | `session capabilities --agent pi` matches | pass | Restricted: push `no` and open pull request `no` (guard), reach Dolt local only, in-process specialists `6 available of 6`, OS isolation `none`. `--profile trusted`: push and pull request `yes`. Both match what the sessions did |
| 12 | `doctor` shows the Pi NOTEs | pass | Exit 0, no FAIL. NOTEs: `pi available`; no OS isolation, by decision; no Pi trust decision (`/trust`, `--approve`); two personal packages that supervised sessions skip; `web-fetch` not personally installed; `pi provider zai is not_ready … run /login zai in Pi, or set ZAI_API_KEY`, with no credential text. The wording of the zai NOTE is a discovery |
| 13 | A personal extension does not load; an edited worktree guard is not used | pass | The `[Extensions]` line listed only `nogging-beads, nogging-context, nogging-guard, nogging-lifecycle, nogging-specialists, web-fetch`. The host's personal `herdr-agent-state.ts`, `glm-usage` and `web-fetch` packages did not load on tmux, and on herdr only herdr's integration was added. A probe extension in the consumer's `.pi/extensions/` and a probe in the edited worktree guard (sha256 `7a01f486…` against the snapshot's `10a11e53…`) wrote no file, and after `/reload` the guard still refused `chmod -R` |
| 14 | After `/reload`: one inbox watcher and one priming | pass | `Reloaded keybindings, extensions, …`; `reader.lock` taken again by one reader with a new token; `ready.json` rewritten; the next turn carried exactly one new `nogging-context` message. Delivery after reload could not be shown (step 5) |
| 15 | Resume from another worktree, and a second resume of a live session, are refused | pass | Second resume: `session …-9c11 (running) already holds Pi session b731167d-…; stop that session before resuming it; resume refused`. From worktree `pihacc-wt2`: `… was started in …/pihacc, not in this launch's working directory …/pihacc-wt2 (another working directory or worktree); resume refused` |
| 16 | herdr: does 0.9.5 restore a stopped Nogging Pi pane; Nogging refuses a second owner | pass | Pane `w1:p2` reported the Pi session file as `agent_session`. After `session stop` the pane was gone, and after `herdr server stop` and `nogg session herdr-server start` there was no pane and no workspace: **herdr 0.9.5 did not restore it**. A Nogging resume on herdr continued the conversation (`H1`), and a second resume was refused as above. The herdr-pane owner rule itself had nothing to act on |
| 17 | A forked or compacted session's tokens are counted once | **fail** | `/compact`: Pi answered `Nothing to compact (session too small)`. `/clone` wrote `01a269d2-…` with `parentSession`, and the readiness marker switched to it. Its one turn (input 2 431, cache read 10 624, output 5) was never counted: `token-usage session` still showed 18 events and the same sums. Copied parent entries were not double-counted |
| 18 | Repository order, no Anthropic credential: `--tier complex` runs on `zai`, Anthropic skipped `not_ready` | blocked | Needs a Z.ai login: the Product Owner must provide one. Anthropic is logged in, and logins were not changed. Extra evidence, with the scratch routine order set to `zai, openai-codex`: `pi provider=openai-codex source=project skipped=zai:not_ready`, record `skipped_providers: [{zai, not_ready}]` |
| 19 | With a registered Anthropic or OpenAI credential, the launch runs there and its tokens carry the provider | pass | `--full-access --tier complex`: `tier=complex provider=anthropic model=claude-opus-5-5 (project) effort=high`. 8 facts with provider `anthropic`: output 2 617, cache read 142 294, cache write 34 597, input 176 917 cache-inclusive. That is the session file's 7 entries plus the specialist's |
| Z1 | A Lead on the real Z.ai provider (Decision 12) | blocked | Needs a Z.ai login: the Product Owner must provide one (`pi auth check --provider zai`: not_ready) |
| Z2 | `nogg usage --agent pi` reads the Z.ai quota | blocked | Needs a Z.ai login: the Product Owner must provide one. It answered `short: unknown (no Z.ai API key configured in Pi)`, and the same for weekly |
| Z3 | The `glm-usage` footer shows Z.ai `CREDIT_LIMIT` windows live | blocked | Needs a Z.ai login: the Product Owner must provide one. Not enabled in the scratch consumer |

Clean-up: all seven scratch session records were stopped and then retired with `session cleanup`.
The private tmux server ended, and the private herdr server was stopped and its session deleted.
Afterwards `herdr session list` showed only the host's own sessions.

## Deviations

- Providers by Product Owner instruction: `openai-codex` `gpt-6.1-terra` (low thinking for most
  turns, to save quota) and `anthropic` `claude-opus-5-5` instead of Z.ai. Pi is 1.10.0, newer
  than the design's 1.4.0.
- The scratch `nogg` commands ran in a cleaned environment (`env -i` with `HOME`, `USER`, `PATH`
  and the like), as an operator's login shell would. The supervising Lead's `NOGG_*` and
  `HERDR_*` variables could otherwise have pointed the scratch install at the fleet's state or
  herdr session.
- After step 5 failed, every message was typed into the pane (`tmux send-keys`, `herdr pane
  send-text`): this is the fallback the launch notice names, "attach and type one yourself".
- A consumer install ships no `.claude/rules/`, so this repository's `openspec.md` rule was
  copied into the scratch consumer for step 3.
- Step 13 placed no extension in a scratch `HOME`: Pi's logins live in `~/.pi/agent`, which the
  Product Owner said not to change, and a scratch `HOME` would have had no credentials. The
  host's real personal extensions and packages stood in for it, together with a project
  extension placed in the consumer.
- Lead A ran in the consumer's main checkout, and Lead B in a second worktree, `pihacc-wt2`.
- Pi wrote its own session files of this run under `~/.pi/agent/sessions/` (the two directories
  named after the scratch consumer and `pihacc-wt2`). They were left in place for the Product
  Owner to delete.

## Discoveries filed during this run

| Bead ID | Blocking? | Summary |
| --- | --- | --- |
| SPEC-96q8 | yes (step 5) | Inside the mount fence Pi runs in its own PID namespace, so `kickoff`, `send` and `nudge --message` call its readiness marker stale and deliver nothing, on tmux and herdr alike |
| SPEC-96q8 | yes (step 17) | After `/clone` (and by the same path `/fork`), the new session file's billed entries are never counted, because token accounting reads only the recorded file |
| SPEC-96q8 | no | `redact()` treats `NOGG_SESSION_AUTHORITY` as a secret, because its name contains AUTH, so every excerpt and signal note of a restricted Pi session shows `***REDACTED***` for the word "restricted" |
| SPEC-96q8 | no | The doctor zai NOTE says the tiers "have no other provider to fall back to" when zai is last in each order. Doctor also never names herdr's integration as skipped for a tmux consumer |
| SPEC-96q8 | no | Two `[bd] <defunct>` children appeared under the fenced `pi`, which runs as PID 1 of its namespace and does not reap them |

## Outcome

- **Overall:** fail.
- **Summary:** These worked live with real Pi 1.10.0 on `openai-codex` and `anthropic`: the
  guard's restricted denies with named ways forward, and a trusted push; read-only tools; Beads
  priming and path rules; skills; exact resume and its refusals; tier selection and provider
  fallback; token accounting per provider, specialist usage included; in-process specialists;
  `web_fetch` with its loopback refusal; capabilities; doctor; the extension snapshot across
  `/reload`; and herdr 0.9.5 not restoring a stopped pane. Two things did not work. Inbox
  delivery (`kickoff`, `send`) fails for every fenced Pi session, which is the default for a
  Lead. A cloned session's tokens are lost. The guard refusing `git push`, `gh` and a
  specialist's `git commit` was not seen live, because the agents never issued those commands.
  Everything that needs Z.ai waits for a Z.ai login from the Product Owner.

## Sign-off

A signed report is what marks the toolkit accepted for this run. Leave this line
blank in the commit that adds the report; a person fills it in a later commit.

Signed-off-by:
