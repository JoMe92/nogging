# Testing policy

A short, framework-neutral rule set for what to test, how, and how much. It
applies to every repository Nogging is installed in and to the agents that
write its tests. The aim is a suite that stays fast enough to run while you
work, because a suite nobody runs protects nothing.

## Always test

- **Spec scenarios.** Every scenario of a requirement you implement gets a test
  that would fail without your change.
- **One red-first regression test per bug fix.** Write the test, watch it fail
  for the reason in the report, then fix the code.
- **Error paths.** A refusal, a bad input or an unreachable dependency is
  behaviour. Show what the caller sees.
- **Contracts at module and API boundaries.** What a module accepts, returns
  and refuses is worth pinning. How it does it is not.

## Do not test

- **Framework or library behaviour.** The language, the web framework or the
  database driver has its own tests.
- **Trivia.** A getter, a constant, a pass-through call.
- **Source text.** Do not assert that a file contains a string or that a
  function is named a certain way. Run the behaviour instead. The exception is
  a document or prompt whose wording is itself the contract.
- **The same behaviour at several levels.** Test it once, at the lowest level
  that can show it.
- **Impossible cases.** Do not test a state the types, the schema or the caller
  already rule out.

## Pick the level per change

- **Small.** In-process, no subprocess, under one second each. Pure functions,
  parsers and decisions with facts passed in. This is the default.
- **Medium.** Local processes and temporary repositories or databases, seconds
  each. Use it where the behaviour is the interaction: a command line, a file
  layout, a query.
- **Large.** A packed install or a real multi-process flow. Use it only where a
  scenario cannot be shown smaller, and keep it few.

A change that touches pure logic gets small tests. Move up a level only for the
part that needs it.

## Mocks only at real process boundaries

Replace the network, the clock, the operating system and other programs you
start. Do not replace your own modules to make a test pass: a test that mocks
the code under test proves the mock. If a unit is hard to test without mocking
its neighbours, the seam is in the wrong place.

## Secret-shaped fixtures are built at run time

A fixture that looks like a token, a key or a password is assembled when the
test runs, for example `"ghp_" + "x" * 36`, and never written literally into a
test source. GitHub push protection refuses a push that carries a literal fake
token, and a secret scanner cannot tell it from a real one.

## Expensive setup once per run

Build an expensive fixture once and share it, instead of once per test. The
usual case is a database: create it and apply the schema once, keep that as a
template, and give each test a cheap copy.

```text
# once per run
create template database; apply the schema; load the static reference data
# per test
copy the template database (milliseconds); run the test; drop the copy
```

The same applies to a built package, a cloned repository or a started server.
Input validation does not need a database or an API server at all: call the
validator.

## No real sleeps

A test never waits for a wall-clock delay. Inject the clock and advance it, or
wait on the event itself with a bounded timeout. A fixed sleep is either too
short, and the test is flaky, or too long, and the suite is slow.
A test waits for an event with a generous deadline (seconds, enough for a
cold start on a loaded host) and continues as soon as it appears, never a
fixed short sleep.

## A test stops what it starts

A test that starts a process, a server or a stub's pane stops it before it
ends, also when it fails. `scripts/test` stops and names what it can still
find (`LEAK - …`, see [test control](test-control.md)), but it cannot find a
process started with an emptied environment, and a leak line is a bug to fix.

## Keep the suite honest

- Do not delete, skip or weaken a test to make a run pass. If a test is wrong
  or the behaviour is gone, say so in the commit and in a discovery note.
- Do not keep `_v2` or copied test files beside the originals.
- Prefer a few meaningful assertions over many that restate the code.

Nogging runs tests in stages: the files you changed while you work, those plus
lint before a commit, and the affected tests once per task. The full suite is
for CI, releases and the nightly run, not for each task.

## Keep the suite small

A suite grows by repetition, not by need. Each rule below stops one kind of
repeat from coming back.

- **No test file runs another test file.** Prove an isolation or environment
  rule once, at the helper that produces it.
- **One installed or packed end-to-end path.** Build a package once and check
  the installed copy there, not once per feature.
- **One or two representative cases per rule at the command level.** The
  variants (every value, every mode) live in a small in-process test that
  enumerates them.
- **No documentation wording unless the words are the contract.** A launch
  prompt, a command file or a security statement may be pinned; headings,
  sentence counts and explanations may not.
- **A suite that cannot run in CI says why and guards a boundary, or goes.**
  A suite that always skips and repeats checks made elsewhere protects nothing.
- **Set a time budget for pull-request CI and check new tests against it.** The
  project states the number and the last measured duration. A new test file
  names the boundary or feature it protects in its header comment.

## Local runs and CI

Several Leads share one delivery host, so a Lead runs only two stages locally:
`nogg test changed` while it works and `nogg test commit` before each commit.
`nogg test bead`, the affected tests over the whole branch, is left to CI, which
runs on every pull request. A Lead runs it locally only for a reason it records
in the Bead note, for example a change CI cannot exercise. The full suite stays
with CI, releases and the nightly run. The rules above on weakening a test hold
whichever stage finds the failure.

Every stage on the host takes one of a few shared test slots
(`testing.heavy_stages`, `testing.max_parallel_heavy`) and gives its tests an even
share of the cores; a run that finds no free slot prints `waiting for a test slot
(position k)` and waits its turn. [Test control](test-control.md#heavy-slots) has
the detail.

### A comparable full-run timing

`nogg test report` ends with the newest successful full run that compares with
this checkout: same host, same commit, a clean tree and the same full-stage
configuration, within seven days. It shows the run's id, age, duration and
scope, and runs nothing. Anything else (another host, commit or configuration,
a dirty tree, an older or failed run, a record from before this rule or with a
missing fact) is shown as `historical` or `unavailable`, with the reason.

The comparison is advice. It satisfies no required check and starts no run:
the stages above stay due, and CI still runs on every pull request. When an
operator actually needs a full run, the one route stays the recorded exception
`nogg test full --allow-full "<reason>"`.

A record holds only comparison facts: an opaque random host id kept in
`$XDG_STATE_HOME/nogging/host-id` (no host name or address), the commit, whether
the tree was clean, and a digest of the stage's command strings, never the
commands or the environment.

## Parallel runs

`scripts/test` runs the suites side by side, one per CPU by default. Each
suite's output is buffered and printed whole when it ends, so a log still reads
one suite at a time; the names, the `PASS`/`FAIL` lines, the summary and the
exit code are the same as in a serial run. `--jobs <n>` or `NOGG_TEST_JOBS=<n>`
sets the width, and `1` runs the suites one after another with live output.

A suite must therefore not depend on running alone: make its own temporary
directory, pick a free port instead of a fixed one, and touch no shared file
outside it. Each suite gets its own `CODEX_HOME` and `XDG_CACHE_HOME`. A suite
that truly cannot share the machine says so with a `# nogg-test: serial` line
within its first ten lines; it then runs alone after the parallel batch. Keep
that list short: every entry adds its whole run time to the suite's.
