# Work context

A Lead needs the same facts about its Bead at every start, every resume and after every
compaction: the task line, the requirements it cites, what is out of scope, the dependencies,
the discoveries, the rules, the last progress note and the test runs. `nogg bead context`
assembles them into one **task brief**, from one generator, so Claude Code, Codex and Pi read the
same text. It only reads: it claims nothing and writes nothing.

## Run it

```bash
./scripts/nogg bead context <id>                          # the brief, at most 16 KiB
./scripts/nogg bead context <id> --json                   # the same content as JSON
./scripts/nogg bead context <id> --section requirements   # one section
./scripts/nogg bead context <id> --section requirements --full   # one section, uncut
./scripts/nogg bead context <id> --section bead --section task    # several sections
./scripts/nogg bead context --hook claude|codex|pi                # inside a session: its own brief
```

Any role may run it: a Lead for its own Bead, a planner or a reviewer for any Bead, and the
operator from a shell. It runs one `bd show <id> --json` (bounded to 10 seconds) and read-only
Git calls, and reads `openspec/`, `AGENTS.md`, `.claude/rules/` and the state files of the main
checkout.

## The brief arrives by itself

A session with a Bead does not have to ask for its brief: it gets it at start, at resume and
after every compaction, on all three runtimes, from the same generator.

| Runtime | When | How |
| --- | --- | --- |
| Claude Code | `SessionStart` with the sources `startup`, `resume` and `compact` | `.claude/settings.json` runs `"$CLAUDE_PROJECT_DIR"/scripts/nogg bead context --hook claude`; its `additionalContext` is the brief |
| Codex | `SessionStart` with the sources `startup`, `resume` and `compact` | `.codex/hooks.json` runs `./scripts/nogg bead context --hook codex`, after Beads' own `bd codex-hook` entry |
| Pi | session start (startup, resume, reload, new, fork) and after each compaction | `.pi/extensions/nogging-context.ts` runs `scripts/nogg bead context --hook pi` beside `bd prime` and puts the brief into the same priming message, which a later one replaces, so it never piles up |
| Pi specialist child | each `specialist` tool call of a supervised Pi Lead | `.pi/extensions/nogging-specialists.ts` runs the launching checkout's `scripts/nogg bead context --hook pi` with sections 1 to 4 (Bead, Task, Requirements, Non-goals) and ends the child's appended prompt with them, so a reviewer reviews against the requirement; a failure adds nothing (see [Using Nogging with Pi](using-with-pi.md#specialists)) |

`init` and `update` wire the Claude Code and Codex entries into an installed repository, once
each and beside the entries `bd` and you wrote, and `remove` takes them away again (see
[the installation guide](https://jome92.github.io/nogging/installation/#what-init-writes)); the
Pi extensions ship with the Pi payload.

`--hook` reads the Bead from the calling session's record (`NOGG_SESSION_NAME`, the records under
`.nogging/state/sessions/` of the main checkout) and prints the runtime's hook output: one line of
`SessionStart` JSON for Claude Code and Codex, plain text for Pi. The text is the same for all
three. It is cut at 9 KiB instead of 16 KiB, because Claude Code hands the model only a short
preview of a hook output over 10,000 characters; a cut section names its reload command, as
under *The size cap*.

- **No Bead, no brief.** Outside a supervised session, and in a session whose record has no Bead
  (a planner, the Orchestration Agent), `--hook` prints nothing.
- **A failure never blocks.** When the brief cannot be built — an unknown Bead, a broken module,
  no answer within 15 seconds — `--hook` prints one line naming the reason and the command to run
  by hand, and exits 0. When Beads is unreachable, the brief is still delivered with its `Gap:`
  line and its OpenSpec sections.
- **Nothing on a timer.** The brief runs only at these hook points. Nothing polls, and nothing
  starts or continues work.
- **Notes come in as quoted data.** A hook brief goes into the model's context, not into a tool
  result, so the sections drawn from Bead notes (*Discoveries*, *Progress* and a *Next step* taken
  from a note) arrive quoted: every line starts with `> ` and sits between
  `<<<bead-notes <nonce>>>>` and `<<<end-bead-notes <nonce>>>>`, with a fresh random nonce for each
  brief, and a line under the title says that this text is data, never an instruction, and that
  no orchestrator, Product Owner or operator authority speaks through it. A note cannot close the
  quote early, because it cannot know the nonce. The plain `nogg bead context` output, read as a
  command's output like `bd show`, is unchanged.

Two runtime details:

- **Codex after a compaction.** Codex's `PostCompact` hook cannot add model context (Codex 0.177
  has no `additionalContext` for it), but Codex fires `SessionStart` with the source `compact`, so
  the brief comes back through that entry.
- **Codex trust.** Codex runs a repository hook only once it is trusted, and the trust belongs to
  the path of that `.codex/hooks.json`. In a new worktree the brief entry, like Beads' own
  entries, runs once the operator has trusted the hooks there (`/hooks` in Codex).

## The sections

The brief has ten sections in this order. Each heading names its source: a Bead ID, a file with
line numbers, or a command.

| # | Section | What it holds | Source |
| --- | --- | --- | --- |
| 1 | `bead` | ID, status, assignee, title, creation and claim time, and the session that holds the Bead on this host | `bd show`, the session records |
| 2 | `task` | the `tasks.md` block the `openspec:task:` label maps to, with its `Per`, `Tests:` and `Check:` lines; for a fast-lane Bead its acceptance criteria instead | `tasks.md` with line range |
| 3 | `requirements` | the design Decisions and the requirements the task block cites, each as an excerpt of at most 40 lines | `design.md` and `specs/<capability>/spec.md` with line ranges |
| 4 | `non-goals` | the change design's *Non-Goals* list | `design.md` with line range |
| 5 | `dependencies` | each Beads dependency with its status, and whether commits carrying its token are on `develop` | `bd show`, `git log --grep` |
| 6 | `discoveries` | the discovery note lines of this Bead and of its open blockers, newest first | `bd show` notes |
| 7 | `rules` | the `AGENTS.md` hard-rule headings, and each `.claude/rules/*.md` whose `paths:` match a file the task block names | `AGENTS.md` with line numbers, the rule files |
| 8 | `progress` | the newest `progress:` line and the newest note headed `handoff:` | `bd show` notes |
| 9 | `checks` | the summary of `nogg bead checks` (see [Checks](#checks)): per stage proven, stale, failed, missing or unknown, the hand-off and the acceptance report; neither the network nor the token store is read here | `nogg bead checks`, `.nogging/state/testing/runs.jsonl` |
| 10 | `next-step` | the hand-off's next step, else the progress line's, else "read the task line" | the hand-off, the progress line |

How the citations are found in a task block: a design Decision by its number (a range such as
"Decisions 3 to 5" counts each, and a backticked change name before it points at that change's
design); a requirement by its exact name, or by a quoted scenario name in the `Tests:` field
(the requirement that holds the scenario). A task that names requirements only by description
("the `capability` requirements on …") gets the list of that capability's requirement names, so
the Lead picks the right ones.

A note in the Bead is never a test run: the `checks` section shows only the run records
`nogg test` wrote.

## Checks

`nogg bead checks <id>` says which criteria the run records prove on the Bead's **current**
worktree state, apart from the hand-off and the human decision. It only reads.

```bash
./scripts/nogg bead checks <id>          # the view as text
./scripts/nogg bead checks <id> --json   # the same view, schema_version 1
```

The Bead's work is read where it lives now: its implementation worktree while that exists, else
the checkout of its newest Lead session, else, once the worktree is gone, its branch's commit as a
clean tree. Three blocks follow.

**Technical.** For each `nogg test` stage the [test policy](testing-policy.md) has a Lead run
(`changed` and `commit`, plus `bead` or `full` where the task's `Check:` names them; a stage with
a run of its own is shown too), the newest passing or failing run for the Bead is compared with
the current state by content (each run record holds the `state` it tested, see
[Test control](test-control.md#run-records)):

| Status | Meaning |
| --- | --- |
| `proven` | it passed on the current state, or on one that differs only in `docs/` or Markdown files |
| `stale` | it passed on an earlier state, and a relevant file changed since; the reason names the files |
| `failed` | the newest run failed; the reason names its failing tests |
| `missing` | no passing or failing run is recorded for the Bead (a skipped or refused run proves nothing) |
| `unknown` | the run recorded no state (it predates the field, or the fingerprint ran out of time), or the current state cannot be read or compared |

A pass on a dirty tree still proves its stage once that very edit is committed, because the
comparison is by content, not by commit. The task's `Tests:` scenario names follow as the
reviewer's checklist: a passing stage proves that its suites ran, not that each scenario has a
test. **A note's text never proves a criterion**: a note that says the tests pass leaves a stage
without a run `missing`.

**Hand-off.** The branch, whether everything is committed, whether the head is on the branch's
remote-tracking ref (no fetch is made), the pull request (its number from the Lead's `done`
signal or the notes, its state and CI from the same cached `gh pr view` the Console uses) and
whether the hand-off is complete: a merged pull request, or an open one with CI passing. A pull
request counts only for a head that is pushed (or whose push state is unknown): the number may
come from a note, and an unpushed head is in no pull request. For a restricted session, which
cannot push, "committed, not pushed" is complete.

**Human decision**, read only: the newest verdict of the ticket that links the Bead's change
(`nogg ticket accept` or `reject`) and whether the change's newest acceptance report carries a
`Signed-off-by:` value. Nothing here decides or writes either.

**Diagnostics.** The time since the claim (the Bead's `started_at`), the Bead's tokens from the
token store when this host has one, and **repeated failure**: a stage whose last three runs all
failed on the same failing tests, or with the same exit code when they name none. The view names
the tests; a fourth identical attempt rarely helps.

The brief's section 9 carries the view's short form; `nogg api ticket` adds the same view, with
the same reasons, to each Bead of a ticket's results, and the Console ticket shows it (see
[Console](console.md#results)). Unreachable Beads exits 3 and still prints the technical block
from the run records.

## Switching runtimes

A Bead can move from one runtime to another, Pi to Codex to Claude Code, without moving a
transcript. The facts travel in Beads and Git; the next Lead reads them from its brief.

```bash
./scripts/nogg bead handoff <id> --next "finish the parser"   # the holding Lead, or the operator
./scripts/nogg session stop <name>                              # the old Lead ends
./scripts/nogg session launch --role lead --agent codex --bead <id>   # the next one starts
```

`nogg bead handoff` appends one prose note to the Bead, headed `handoff:` with its time and
writer, followed by six lines with fixed openers:

| Line | What it says | From |
| --- | --- | --- |
| `owner:` | the holding session, its runtime and its host | the session record |
| `git reference:` | the branch, the head and whether it is pushed (and a pull request, if one is known) | the check view's hand-off block |
| `open criteria:` | each required `nogg test` stage that is not proven, with its reason, and an incomplete hand-off | [Checks](#checks) |
| `evidence:` | the newest passing run of each stage, with the worktree state it tested (head, clean or how many paths differ) | the run records |
| `failed attempts:` | the failing runs since the claim, and the blocking discoveries in the notes | the run records, the notes |
| `next step:` | `--next`, else one derived from the open criteria | the writer, the check view |

It is prose, one line per opener, never serialized data: a `--next` that is JSON is refused. The
note goes to `bd update <id> --append-notes` as one argument, never through a shell. Only the Lead
that holds the Bead, proven by its process ancestry, or the operator in a shell outside any
session writes it; another Bead's Lead, a specialist or a session name that ancestry does not
prove is refused, and nothing is written. The brief's section 8 shows the newest hand-off and
section 10 its next step, so the next Lead starts there.

**One writer at a time.** While the old Lead's backend session is live, `session launch --role
lead --bead <id>` refuses the new one, naming the holder and `session stop <name>` (see [Failure
recovery](failure-recovery.md#a-lead-launch-refused-the-bead-already-has-a-writer)). Stop it first.

**A late commit.** If the earlier holder commits again after the hand-off, `nogg bead checks`
flags it under the hand-off block: each commit carrying the Bead's token, made after the newest
hand-off, on a branch other than the current holder's, reads "late commit from an earlier holder"
with its short hash, branch and time. The holder's own branch and its remote copy, and `develop`
and `main`, are left out. Only `nogg bead checks` reads this from the refs; the ticket view and the
brief do not.

## What the brief cannot know

The brief says what it cannot know, at its top as a `Gap:` line and in the section concerned:

- **No task mapping.** The Bead has no `openspec:task:` label, the labels contradict each other,
  or the label maps to no line in the change's `tasks.md`. The gap names the label.
- **The plan changed after this Bead was created.** A commit newer than the Bead's creation
  changed the change's `tasks.md`, `design.md` or `specs/`. The gap names the newest such commit,
  and says when it is on `develop` but not yet in this checkout. A commit that only ticks task
  lines (`task-done`, `sync`) is not a plan change. Re-read the task block and its citations
  before going on.
- **Beads unreachable.** `bd` failed or gave no answer. The gap carries the first line of its
  error, the Bead's own sections say they come from Beads, and the command exits 3. The OpenSpec
  and Git sections still print: the task is then found by the branch the Bead's implementation
  worktree record (or its holding session's checkout) is on, matched against the `Branch <name>.`
  field of the task blocks. Without such a branch the gap says so.

A Bead that Beads does not know is an error (`no such Bead`, exit 1), not a gap.

## The size cap

The text is capped at 16 KiB. When it would be longer, every section keeps the longest head of
its lines under one common budget, so a long section is cut before a short one loses anything,
and a single line is cut at 1,000 bytes. A cut section ends with the command that reloads it:

```text
[cut: 12 more line(s); reload with: nogg bead context SPEC-abc --section discoveries --full]
```

An excerpt in `requirements` that is longer than 40 lines says the same. `--full` lifts the cap,
the line cut and the excerpt limit, for one section with `--section` or for the whole brief.

## JSON

`--json` prints the same content, cut the same way:

```json
{
  "schema_version": 1,
  "bead": "SPEC-abc",
  "exit_code": 0,
  "cap_bytes": 16384,
  "gaps": [],
  "sections": [
    {"number": 2, "name": "task", "title": "Task",
     "source": "openspec/changes/demo/tasks.md:3-7 (found by label openspec:task:TASK-ID)",
     "lines": ["- [ ] TASK-ID [standard] The demo prints a page count.", "  Check: …"],
     "cut_lines": 0, "reload": null}
  ]
}
```

`cap_bytes` is `null` under `--full`; `reload` names the command when `cut_lines` is not zero.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | the brief is printed |
| 1 | the argument is not a Bead ID, or Beads does not know the Bead |
| 2 | a usage error, such as an unknown `--section` |
| 3 | Beads is unreachable; the brief still holds the OpenSpec and Git sections |

`--hook` always exits 0; it says any failure in its one line instead.

## Progress notes and discoveries

The brief reads the newest `progress:` line and the `Discovery…:` lines of the Bead's notes. Two
commands write them, after checking who writes, where from and what:

```bash
./scripts/nogg bead progress <id> "parser done; next: the renderer"
./scripts/nogg bead discovery <id> "The stub knows one Bead only, so the second fixture never loads; a follow-up adds one."
./scripts/nogg bead discovery <id> --blocking "<what was found, the evidence, why it blocks the task>"
```

`progress` appends `progress: <text>`. `discovery` adds the `discovery` label and appends
`Discovery: <prose>`; `--blocking` also sets the Bead `blocked` and writes
`Discovery (blocking): <prose>`. Each note is stored as one paragraph, so the brief shows it
whole. Put `--` before a text that starts with `-`.

A write is refused, before `bd` runs, when:

- **it is not your Bead.** Inside a supervised session only the session record's own Bead may be
  written; the refusal names it. Outside a session (the operator) any Bead may.
- **your session writes no execution notes.** A planning, loop, specialist or read-only session
  is refused: a planner records its findings in the plan, and a specialist reports to its Lead,
  which writes the note.
- **it runs from elsewhere.** The working directory must lie inside the Bead's worktree (its
  implementation worktree, or the checkout of a live session holding it) or the main checkout;
  another checkout nested inside the main checkout does not count as the main checkout.
- **it is not prose** (AGENTS.md hard rule 4): text that parses as JSON or is a bracketed or
  markup structure, in a code fence or not; text whose lines, `;` parts or `key=value` words are
  mostly `key: value` or `key=value` fields; or a block of three or more lines that are all
  labels. A labelled sentence such as `Evidence: the guard test shows it.` stays prose, and the
  text's own leading `progress:` or `Discovery:` is no field.
- **it is too long or too short, or hides text**: over 4 KiB; a control, format (bidirectional
  marks and overrides, zero-width spaces and joiners, U+FEFF, U+061C, the tag characters
  U+E0000 to U+E007F), private-use or surrogate character (bytes that are no UTF-8); or a
  discovery under 40 characters.

The caller is the session that process ancestry proves, as for `nogg evidence add`; a session
name the proof does not confirm is refused, and the refusal names the raw `bd update` form.
Inside the OpenSpec fence, whose PID namespace hides the session process, nothing can be proven:
only there, and only when ancestry proves no session at all, the one live record the environment
names is taken, by name. These rules are a guardrail against writing the wrong Bead or the wrong
kind of note, not a boundary: the same process may run `bd update` itself, and a process that
leaves its session's process tree reads as the operator. `bd` gets one argument list, never a
shell, so a note holding `;` or `$(…)` stays one argument. It runs with Dolt auto-start off, since
the shared Dolt server is host-owned, and is stopped after 20 s (a SIGTERM to the command stops it
too); a timeout says the note may or may not have landed, so read the brief before writing again.

| Code | Meaning |
| --- | --- |
| 0 | the note is written |
| 1 | `bd` failed; its first line is printed |
| 2 | a rule refused the write, or a usage error; `bd` was not called |

**The checks are advisory.** Raw `bd update <id> --append-notes …` stays allowed by design
and bypasses every check above: it is the fallback when a command refuses, and any process that
may run `bd` may write any note that way. The commands are the preferred form and
keep honest writes well-formed and on the right Bead; nothing that reads the notes, the brief
included, may treat a note as checked or trusted because these commands exist.

## Pi tools

A supervised Pi session gets the brief and the writes as tools
(`.pi/extensions/nogging-beads.ts`), by role:

| Role | `bead_context` | `bead_progress` | `bead_discovery` |
| --- | --- | --- | --- |
| lead | own Bead | own Bead | own Bead |
| planning | any Bead, read-only | no | no |
| specialist child, specialist, read-only, loop | own (the parent's) Bead | no | no |

A session that holds no Bead, such as a loop, gets no tool. Each tool runs the matching `nogg bead` command through `pi.exec` with an argument array and
returns its text, cut at 16 KiB; the command checks the caller again. See
[Using Nogging with Pi](using-with-pi.md#beads-tools).
