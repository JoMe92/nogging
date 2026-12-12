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
```

Any role may run it: a Lead for its own Bead, a planner or a reviewer for any Bead, and the
operator from a shell. It runs one `bd show <id> --json` (bounded to 10 seconds) and read-only
Git calls, and reads `openspec/`, `AGENTS.md`, `.claude/rules/` and the state files of the main
checkout.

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
| 9 | `checks` | the newest `nogg test` run per stage for this Bead, and whether it ran on the current head | `.nogging/state/testing/runs.jsonl` |
| 10 | `next-step` | the hand-off's next step, else the progress line's, else "read the task line" | the hand-off, the progress line |

How the citations are found in a task block: a design Decision by its number (a range such as
"Decisions 3 to 5" counts each, and a backticked change name before it points at that change's
design); a requirement by its exact name, or by a quoted scenario name in the `Tests:` field
(the requirement that holds the scenario). A task that names requirements only by description
("the `capability` requirements on …") gets the list of that capability's requirement names, so
the Lead picks the right ones.

A note in the Bead is never a test run: the `checks` section shows only the run records
`nogg test` wrote.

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
