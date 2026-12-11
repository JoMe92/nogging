## 1. Authority and context (start at once)

- [ ] TASK-PIH-001 [standard] [security] [~450 loc] A restricted, read-only or loop Pi session is held to the same limits as a Claude one: no push, pull request or remote sync when restricted, read-only tools when read-only, no MCP where Claude and Codex are restricted, and `session capabilities` and the launch notice say so.
  Per design Decision 2, the `pi-onboarding` requirements on the restricted denies, on read-only and MCP flags and on the stated limitation, and the `agent-neutral-launch` requirement on authority levels.
  Launcher: the Pi branch of scripts/session-launch exports `NOGG_SESSION_AUTHORITY` and `NOGG_SESSION_READ_ONLY`, passes `--tools read,grep,find,ls --no-mcp` for `--read-only` and for a restricted `loop` role and `--no-mcp` for restricted, and refuses any flag it was given for Pi and cannot honour instead of dropping it.
  Guard: .pi/extensions/nogging-guard.ts denies the restricted commands of .nogging/launch-profiles/restricted.json under restricted authority or a supervised session without an authority value, each refusal naming the allowed way forward, and denies `bash`, `write` and `edit` when read-only; standalone Pi is unchanged.
  In scripts/nogg the Pi push, pull-request and Dolt answers of `session capabilities` come from the authority, and the launch notice for a restricted Pi stops promising approval prompts. Rewrite the `.pi.toml` header comments to match.
  Docs: the Pi row of "Permission rule sets" in docs/security-model.md, the launch authority table of docs/using-with-pi.md, and a CHANGELOG.md line saying a restricted Pi Lead no longer pushes.
  Tests: small (Node, pure guard matchers): "A restricted Pi Lead cannot push" for each restricted command and its shell spellings (`&&`, `;`, `env`, a subshell), "A trusted Pi Lead still pushes", "A missing authority fails closed", standalone unchanged, read-only blocks `bash`, `write` and `edit`; small: "The deny list cannot drift" (scripts/floor-parity.test.sh reads restricted.json and fails on a command the guard allows); medium (temporary repository, stub `pi` recording argv and environment): "Read-only is honoured", "Restricted Pi has no MCP tools", the restricted loop flags, trusted keeps MCP, an unhonourable flag refuses, "Capabilities tell the truth" for restricted and trusted.
  Check: scripts/pi-guard.test.sh; scripts/floor-parity.test.sh; scripts/session-guard.test.sh; scripts/session-model-forwarding.test.sh; scripts/security-docs.test.sh. Branch chore/pi-harness-parity-authority.

- [ ] TASK-PIH-002 [standard] [~500 loc] A Pi session starts with the same project context as Claude and Codex: Beads priming at start, at resume and after compaction, the path rules of `.claude/rules/` when a matching file is first touched, and the shipped skills.
  Per design Decision 3 and the `pi-onboarding` requirements on Beads priming, path rules and skills.
  New .pi/extensions/nogging-context.ts: it loads once per process, is inert in a child of another runtime and in a specialist child, runs `bd prime` (10 s, 32 KiB) on start, resume and after compaction and injects the result as one replaceable message, and appends a `.claude/rules/*.md` body to the first `read`, `edit` or `write` result whose normalized path matches the rule's `paths:` globs, once per session and again after compaction.
  The Pi branch of scripts/session-launch loads it with `--extension` after the lifecycle extension, and a missing file only warns, like the lifecycle extension. The installer already ships .pi/extensions; add the file to the package manifest.
  Skills: add a static check that every `SKILL.md` under the shipped `.agents/skills` carries the frontmatter Pi accepts (name and description present, name pattern), and replace "Pi loads no skills" and "not verified" in templates/agents-block-lean.md, templates/agents-block.md where present, and docs/using-with-pi.md with the discovery rule (`.agents/skills`, trusted project, `/skill:name`).
  Docs: a context section in docs/using-with-pi.md, a CHANGELOG.md line.
  Tests: small (Node, fake `pi` and `ctx`, stub `bd` through an injected exec): "A new session is primed", "Compaction primes again without stacking", "A path rule reaches the model when it matters", "A broken bd never blocks the session" (timeout and missing `bd`), the double-load guard, inert in a child of another runtime and in a specialist child, the output cap; small (shell): the skills frontmatter check passes for the shipped tree and fails on a throwaway invalid `SKILL.md`; medium (stub `pi`): the launcher passes the extension and only warns when it is missing.
  Check: new scripts/pi-context.test.sh; scripts/session-model-forwarding.test.sh; scripts/package-manifest.test.sh; scripts/runtime-guidance-docs.test.sh. Branch chore/pi-harness-parity-context.

- [ ] TASK-PIH-006 [complex] [security] [~650 loc] Messages to a Pi session arrive through the session's own inbox and are acknowledged: kickoff waits until the session is ready, `send`, `kickoff` and `nudge --message` confirm delivery, and nothing is ever typed or sent twice.
  Per design Decision 7 and the `session-observability` requirements on Pi readiness, inbox delivery and the delivery outcome.
  In .pi/extensions/nogging-lifecycle.ts, for a supervised Pi only: the readiness marker on start in interactive mode, removed on shutdown; the watched owner-only inbox under the canonical session state, with a 1 s poll as fallback; the checks (regular file, own uid, not group- or world-writable, no-follow, 64 KiB); the atomic take, delivery as a user message (a follow-up while a run is active), the acknowledgement file, and rejected files with their reason.
  In scripts/nogg, for a Pi session with a readiness marker, `session kickoff`, `send` and `nudge --message` write the message (temp file and rename, mode 0600), wait within the existing delivery bound and report `delivered`; on timeout they withdraw an untaken message or report one taken without acknowledgement, and never type into the pane on that path. Kickoff waits for readiness first, and a kickoff recheck reads the acknowledgement. Without a marker the pane path is unchanged. Message text never reaches the log, the events file or an excerpt.
  Nothing in dispatch, loops or session wake changes; the dispatcher's nudge call is untouched.
  Docs: a delivery section in docs/using-with-pi.md, the Pi line of the delivery table in docs/running-work-in-sessions.md, a CHANGELOG.md line.
  Tests: small (Node, fake `pi` with a recording `sendUserMessage` and a temporary inbox): the readiness marker written and removed, a message delivered once and acknowledged, follow-up while running, "A planted link is not followed", foreign-owner or world-writable rejected, oversize rejected, a second reader cannot take the same file, inert without `NOGG_SESSION_NAME`; small (Python, pure, injected clock and filesystem): the wait, withdraw and taken-without-acknowledgement decisions; medium (temporary repository, stub backend recording pane input, a fake extension process answering the inbox): "A kickoff to a Pi session is verified", "A message is never delivered twice", "An untaken message is withdrawn", "An older Pi payload keeps the pane path", kickoff waits for readiness, a recheck uses the acknowledgement.
  Check: new scripts/pi-inbox.test.sh; scripts/session-kickoff-delivery.test.sh; scripts/session.test.sh. Branch chore/pi-harness-parity-delivery.

## 2. Resume, specialists and web (after authority)

- [ ] TASK-PIH-003 [standard] [~450 loc] A supervised Pi session can be resumed exactly: a cold launch records Pi's own session ID, and `--resume` reopens only that recorded session, refusing a missing, ambiguous or never-written one before any side effect.
  Per design Decision 4 and the `agent-neutral-launch` requirements on recording the Pi session and on exact Pi resume.
  Cold launch in scripts/nogg: generate a UUID, pass `--session-id` through scripts/session-launch, record `pi_session_id` and the requested provider, and refuse before side effects when `pi --help` lacks `--session-id`.
  One session-file resolver (`PI_CODING_AGENT_SESSION_DIR`, else `sessionDir` from Pi's settings.json, else `<agent dir>/sessions`; lookup by ID, never by recency) lives where the token adapter of TASK-PIH-005 can import it.
  `--resume <uuid>` for Pi validates the ID and the single existing file, starts with the cold launch's authority, extensions and appended prompt, sends no message and restores the recorded selection; `--continue` stays refused. Extend the session-launch contract for Pi's `--session-id`, and stop the Pi branch dropping resume flags.
  Docs: resume in docs/using-with-pi.md and in the resume paragraph of docs/running-work-in-sessions.md, a CHANGELOG.md line.
  Tests: small (Python, pure, temporary session roots): the resolver for each root rule, no match, two matches, recency never used; medium (temporary repository, stub `pi` with and without `--session-id` in its help): "A Pi session resumes exactly" with the same authority argv as a cold launch, "A session that never wrote a message cannot be resumed" with no record or backend session, "Resume never guesses" (`--continue`), invalid ID, old Pi refused, the cold launch records the ID and provider.
  Check: new scripts/pi-exact-resume.test.sh; scripts/codex-exact-resume.test.sh; scripts/session-model-forwarding.test.sh. Branch chore/pi-harness-parity-resume.

- [ ] TASK-PIH-007 [complex] [security] [~800 loc] A Pi Lead runs the six specialists in process like Claude's Task tool, as bounded child Pi processes that cannot commit or change Beads, and an out-of-process Pi specialist session receives its roster text.
  Per design Decision 8 and every `specialist-agents` requirement of this change: the in-process tool, how the child runs, its bounds, the guard's specialist rules and the out-of-process roster text.
  New .pi/extensions/nogging-specialists.ts: the `specialist` tool with the roster read from `.claude/agents/<type>.md` and the tool mapping (an unknown tool makes that entry unavailable); the child spawn (JSON print mode, no session, no MCP, the mapped tools, the guard, the parent's provider, model and thinking, the roster body plus the fixed boundary preamble); the child environment (role `specialist:<type>`, `NOGG_SPECIALIST_OF`, the parent's authority, no `NOGG_SESSION_NAME`); at most two children, a wall time from `pi_specialists.timeout_seconds` (default 1800), kill on abort, a 64 KiB final text and a 2 KiB stderr tail; the final text returned with `details.nogging_usage` summed from the child's `message_end` events.
  In the guard, for a `specialist:` role, deny the Git, `bd` and `nogg` commands of Decision 8, each refusal naming the Lead as owner.
  The launcher loads the extension; `session launch --agent pi --role specialist:<type>` appends the roster body and boundary rules to the launch prompt; `session capabilities --agent pi` reports in-process specialists from the extension and the roster files. Document the key in docs/configuration.md.
  Docs: AGENTS.md *Tool notes* (Pi delegates in process; Codex and Antigravity do not), the Specialists section of docs/using-with-pi.md, templates/agents-block.md where it repeats the Tool notes, a CHANGELOG.md line.
  Tests: small (Node, fake `pi` and an injected spawn): "A Pi Lead asks the code reviewer" (argv, environment, appended prompt, mapped tools), the roster parse and tool mapping with an unknown tool marking the entry unavailable, the concurrency cap, the wall time, "An aborted call leaves no child behind", the output and stderr caps, the usage summed from fixture `message_end` lines, inert in a child; small (Node, guard matchers): "A specialist cannot commit or close the Bead" for each denied form, and the allowed read commands; medium (stub `pi`): "A Pi specialist session knows its role", an unknown type refused, "Capabilities report Pi specialists".
  Check: new scripts/pi-specialists.test.sh; scripts/pi-guard.test.sh; scripts/session-guard.test.sh; scripts/runtime-guidance-docs.test.sh. Branch chore/pi-harness-parity-specialists.

- [ ] TASK-PIH-008 [standard] [security] [~450 loc] A trusted Pi session can read web pages through a bounded `web_fetch` tool that refuses private and loopback addresses; restricted, read-only and loop sessions have no web tool.
  Per design Decision 9 and the `pi-onboarding` requirements on the web fetch tool and its address rules.
  New .pi/nogging/extensions/web-fetch/ (index.ts, a pure fetch-policy module, a README entry, tests and fixtures) under the `.pi/nogging/` conventions with Node built-ins only: `http`/`https` only, at most five redirects re-checked per hop, resolve then connect to the checked address, refuse loopback, RFC 1918, link-local, carrier-grade NAT, unique-local IPv6, multicast, unspecified and metadata addresses, 20 s and 2 MiB, `max_chars` default 50 000, HTML reduced to text, other text and JSON as is, every other type refused, no cookies, authorization or proxy credentials, and nothing registered under restricted authority, read-only or a loop role.
  In this repository add `web-fetch` to the tracked `.nogging/config.json` `pi_extensions` beside `glm-usage`.
  Docs: the extension section in docs/pi-extensions.md and its index row, a CHANGELOG.md line.
  Tests: small (Node, injected resolver and transport, no network): "A private address is refused" for each range, "A redirect to loopback is refused", a DNS answer that changes between check and connect cannot reach a refused address, the size and time limits, the HTML-to-text reduction, a refused content type, no credentials sent, "A restricted session has no web tool" plus read-only and loop; small: the conventions lint of scripts/pi-extensions.test.sh passes for the new directory.
  Check: scripts/pi-extensions.test.sh; scripts/pi-ext.test.sh. Branch chore/pi-harness-parity-web-fetch.

## 3. Tiers and accounting (after resume)

- [ ] TASK-PIH-004 [standard] [~600 loc] Pi takes part in tier selection like Claude and Codex: the table has Pi entries, `--effort` and the profile's `thinking` become Pi's thinking level, and `tier_overrides`, routing, `nogg models` and the Console models row accept Pi.
  Per design Decision 5, the `model-selection` requirements on Pi table entries and Pi tier launches, and the `launch-profiles` requirement on Pi effort.
  Add `agents.pi` to .nogging/model-selection.json and templates/model-selection.json with OQ2's recommended values, after confirming both model IDs offline against Pi's bundled model catalog (a missing ID is a blocking discovery); the validator checks provider, model and thinking level.
  In scripts/nogg: Pi in the model-selection agents, `--effort` and the `.pi.toml` `thinking` key for Pi with the precedence and refusals, `nogg models --agent pi` and `models check`, and a resume that restores the recorded selection. scripts/session-launch forwards `--thinking` under an extended contract. scripts/lib/tier_overrides.py and scripts/lib/agent_routing.py accept `pi` with thinking levels. The `nogg api` models answer includes Pi, with its schema and example.
  Replace "Pi has no table: launch Pi without --tier" in .nogging/launch-prompts/orchestrator.md, docs/model-selection.md and docs/operating-model.md with the common tier rule.
  Docs: the `tier_overrides` and profile keys in docs/configuration.md, a CHANGELOG.md line. Note on the Bead that the archive reconciliation of design Decision 5 is pending; do not edit OpenSpec.
  Tests: small (Python, pure): table validation with Pi entries and an invalid level, "An invalid Pi level is refused before side effects" in `tier_overrides` and routing, the precedence order for Pi, the models answer lists Pi; medium (temporary repository, stub `pi`, one case each): "A Pi tier launch forwards provider, model and thinking", "A project override changes the Pi thinking level", "A Pi effort becomes a thinking level", "A profile thinking level is used when no effort is given", "An unknown Pi level is refused", a resume keeps the recorded selection; small: "The orchestrator classifies Pi like any agent" (prompt text check).
  Check: scripts/model-selection.test.sh; scripts/lib/tier_overrides_test.py; scripts/lib/agent_routing_test.py; scripts/session-routing.test.sh; scripts/session-model-forwarding.test.sh; scripts/lib/console_api_routing_test.py. Branch chore/pi-harness-parity-tiers.

- [ ] TASK-PIH-005 [standard] [~450 loc] Pi token usage is collected exactly from the session's own file and attributed like Claude and Codex, including the usage of in-process specialists, and the glm-usage footer reads the real Z.ai response.
  Per design Decision 6 and the `token-accounting` requirement on normalizing runtime usage.
  A Pi adapter in scripts/lib/token_usage_adapters.py resolves the file through TASK-PIH-003's resolver from `pi_session_id` and counts each assistant `usage` once by session and entry ID: input, output, cache read and write, reasoning when present and the provider total, with the semantics evidence; the model is the response model, else the model, with the provider. Segments split by the record's launch times. A `specialist` tool result's `details.nogging_usage` counts once as specialist usage of the parent, by tool call ID. A record without an ID is unsupported, and no other file is read.
  Wire it into scripts/lib/token_usage_collect.py and into the usage-source lookups of scripts/nogg, and give Pi its tier attribution.
  Discovery SPEC-ykda: .pi/nogging/extensions/glm-usage/quota.ts accepts `CREDIT_LIMIT` windows (the 5-hour window without `nextResetTime`), using the existing fixture credit-limit-windows.json.
  Docs: the Pi source in docs/token-usage.md, a CHANGELOG.md line.
  Tests: small (Python, pure, redacted fixture session files): "A Pi session is counted once from its own file" (two collections, three facts, cache not added twice), "A Pi session without a recorded ID is not guessed", "Specialist usage is attributed to the parent", a missing reasoning field stays unknown, a resume segment split, an unknown entry type ignored; small (Node): the footer parses the `CREDIT_LIMIT` fixture into both windows; medium (temporary repository, token store in a temporary directory): `token-usage collect` then `report` shows a Pi session with model and tier.
  Check: scripts/lib/token_usage_adapters_test.py; scripts/lib/token_usage_collect_test.py; scripts/token-usage-adapters.test.sh; scripts/token-usage-collect.test.sh; scripts/pi-extensions.test.sh. Branch chore/pi-harness-parity-token-usage.

## 4. Diagnostics, docs and acceptance

- [ ] TASK-PIH-009 [standard] [~350 loc: doctor checks and cross-cutting docs only; each feature's own docs ship with its task] Doctor checks Pi's prerequisites and notes an untrusted guard, and one published page shows the per-runtime capabilities after this change, with the drifted Pi statements fixed.
  Per design Decision 10 and the `pi-onboarding` requirements on doctor and on the stated limitation.
  Doctor NOTEs in scripts/nogg, never failures: the Node that runs `pi` is older than 22.19.0, `pi` is older than 1.4.0, a missing lifecycle, context or specialists extension, `pi auth check --provider <p>` not `ready` for the provider in use (bounded to 10 s, no key printed), and the untrusted-guard NOTE wired through the existing `pi_project_trusted` helper, naming `/trust` and `--approve`.
  New docs/agent-capabilities.md, a docs-site page linked from docs/compatibility.md, docs/README.md and the guides index: the public matrix with one row per capability, a column per runtime (Claude Code, Codex, Pi, Antigravity) and what enforces it.
  Drift fixes: docs/compatibility.md names Pi 1.4.0; docs/session-wake.md stops saying Pi is read from the pane; the herdr backend comment stops calling the Pi live run pending; AGENTS.md *Tool notes* for Pi gets a two-line parity summary with the link. A CHANGELOG.md line.
  Tests: medium (temporary repository, stub `pi` and stub `node` reporting versions, stub `pi auth check`): "An old Pi is noted", "A provider without a key is noted without exposing anything" with a sentinel key absent from all output, "An untrusted guard extension is surfaced", "Pi absent does not fail doctor", a missing extension noted; small: the docs-site link and front-matter checks pass for the new page.
  Check: scripts/doctor-local-permissions.test.sh; scripts/docs-site.test.sh; scripts/runtime-guidance-docs.test.sh; scripts/security-docs.test.sh. Branch chore/pi-harness-parity-docs.

- [ ] TASK-PIH-010 [complex] [~150 loc: live acceptance report, deliberately small] A live acceptance on the delivery host shows every closed gap working with real Pi and Z.ai, recorded in an unsigned report.
  Per design Decision 12 and every requirement of this change. On the delivery host, with the installed `pi` (record its version and Node), use a disposable packed scratch consumer with `web-fetch` enabled and a private tmux socket; never use the fleet socket, the canonical planning lock or the Orchestration Agent.
  Steps: (1) a restricted Pi Lead's `git push` and `gh pr create` are refused with the named way forward, and a trusted one pushes to a scratch remote; (2) a `--read-only` session has only read tools; (3) the first request carries the `bd prime` output, and a rule body arrives on the first `openspec/` read; (4) `/skill:` lists the shipped skills; (5) kickoff and send report `delivered`, and the log holds no message text; (6) stop, then resume by the recorded ID, and the conversation continues; (7) a `--tier routine` launch shows provider, model and thinking; (8) `token-usage collect` and `report` show the session's tokens; (9) a `specialist` `code-reviewer` call returns text and its child cannot commit; (10) `web_fetch` reads a public page and refuses `http://127.0.0.1/`; (11) `session capabilities --agent pi` matches; (12) `doctor` shows the Pi NOTEs.
  Stop and clean every session. Write docs/acceptance/<date>-pi-harness-parity.md from the template with honest pass, fail or skipped per step and an empty `Signed-off-by:` line. Do not sign and enable no service. A failing step is a discovery on this Bead, not a fix in this task.
  Tests: none (a manual live acceptance; the automated scenarios belong to 001 to 009).
  Check: scripts/docs-site.test.sh. Branch chore/pi-harness-parity-acceptance.

## Dependency contract

Explicit Beads edges, not task order, govern execution (`A <- B` means A depends on B):
003<-001; 007<-001; 008<-001; 004<-003; 005<-003; 009<-001; 009<-002; 009<-003; 009<-004;
009<-005; 009<-006; 009<-007; 009<-008; 010<-009.

- **First wave.** 001, 002 and 006 start at once and in parallel.
- **After 001.** 003, 007 and 008 follow 001: they rely on the authority value the launcher
  exports and on the guard's authority rules.
- **After 003.** 004 and 005 follow 003, which brings the record fields, the session-file
  resolver and the launch contract they extend. 005 counts specialist usage from the shape
  design Decision 8 fixes, so it does not wait for 007.
- **Docs and acceptance.** 009 follows every implementation task, because its page describes
  the result. 010 follows 009.
- **Other changes.** There is no edge into another change. `console-settings-and-polish` and
  `configurable-agent-routing` touch the same model-selection code. 004 rebases onto `develop`
  and keeps both sides, as design Decision 11 states.
- **Archive reconciliation (design Decision 5).** When this change or `configurable-agent-routing`
  is archived second, remove "including Pi" from the `model-selection` requirement "Session
  launch resolves a tier mechanically from the table". Change the `launch-profiles` scenario
  "Pi and Antigravity still refuse" to Antigravity only.

Every task has its own branch, named in its task line, so no two tasks share one. Before
allocating a dependent worktree, verify that every prerequisite execution commit is integrated
into `develop`. A closed Bead alone is not enough.

## Execution contract

- **Scope.** Each Lead claims its one Bead and works only in its own allocated worktree. It
  reads the task line, the design Decisions it names, design Decision 1 (offline tests) and the
  named requirements. Files belong to the tasks listed in design Decision 11; a needed edit to
  another task's file outside the dependency edges is a discovery, not an edit.
- **Tests.** Every suite is offline:
  - no real `pi`, model, network, Dolt, `bd`, shared tmux or herdr server;
  - stub binaries and injected callables instead;
  - temporary `HOME`, `XDG_CACHE_HOME`, `PI_CODING_AGENT_DIR` and
    `PI_CODING_AGENT_SESSION_DIR`;
  - fixtures redacted, with no prompt text and no key.

  A Node suite prints a SKIP line when Node cannot strip types, and fails under `CI=true`.
  Run the task's `Check:` suites with `./scripts/nogg test changed` and `./scripts/nogg test
  commit`; the full suite is CI's job.
- **Freeze.** No feature in dispatch, loops, session wake or Antigravity (AGENTS.md *Feature
  freeze*). TASK-PIH-001 narrows a Pi loop session's launch authority and TASK-PIH-006 changes
  only the Pi transport; neither touches the scheduler, the dispatcher or the wake stream.
- **Commits.** Commit in several coherent steps within the commit range, each a Conventional
  Commit ending in the real Bead token. Push the task's branch and open the pull request
  against `develop`. Only then run `bd close` and `./scripts/nogg task-done`, and append every
  commit SHA and the evidence to the Bead.
- **Launches.** Write the tier classification to the Bead note on every launch. A Codex Lead
  needs `--full-access` or `--profile trusted` to reach the shared Dolt server. Tasks tagged
  `[security]` get a review pass before the pull request (in process where the runtime has
  specialists, else at the pull request).
- **Never.** Agents never hand-edit OpenSpec. Discoveries carry the `discovery` label and prose.
  No prompt, fixture, doc, test output or evidence note contains an email address or a real
  API key; the owner is named only as Jonas or JoMe92. Nobody signs human acceptance.
