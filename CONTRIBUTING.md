# Contributing to Nogging

Nogging is developed through OpenSpec intent, Beads execution tasks, and Git
evidence. Contributions should preserve that separation.

## Before you start

For bugs and small improvements, open an issue using the appropriate template.
For behavior, architecture, or scope changes, discuss the outcome before
implementation so it can be planned in OpenSpec. Security vulnerabilities must
follow [SECURITY.md](SECURITY.md), not the public issue tracker.

## Development workflow

1. Fork or branch from `develop` using a supported conventional branch name.
2. Associate implementation with a claimed Bead; do not edit `openspec/` from
   an execution session.
3. Commit a Bead in coherent steps within the configured commit range
   (`./scripts/nogg task-sizing` prints it), each a Conventional Commit with
   the Bead ID that holds the tests for the code it changes, for example
   `fix(sync): preserve evidence ordering [SPEC-abc1]`.
4. Test in stages: the tests of the files you change while working, those
   tests plus lint of the changed files before each commit, and the affected
   suite once per Bead before hand-off. The full suite is CI's job. Run a long
   command as one blocking call (`./scripts/nogg run-quiet -- bash
   scripts/nogg.test.sh` prints one line on success) instead of polling it.
5. Open a pull request targeting `develop` and complete the template.

See [the operating model](docs/operating-model.md) and
[worktree workflow](docs/worktree-workflow.md) for the repository's execution
rules. Maintainers cutting a release follow
[docs/releasing.md](docs/releasing.md).

## Community expectations

Participation is governed by our [Code of Conduct](CODE_OF_CONDUCT.md). By
contributing, you agree that your contribution may be distributed under the
repository's [ISC license](LICENSE).

## Tests and CI

```bash
scripts/test   # runs every scripts/**/*.test.sh and *_test.py; also `npm test`
```

In this repository, which its `package.json` names `nogg`, the full run runs
every `scripts/**/*.test.sh` with bash and every `scripts/**/*_test.py` with
`python3 -B`, each once and as its own suite, so a shell suite never runs a
Python test file itself. A repository Nogging is installed into collects only
its `*.test.sh`, as before.

The runner is language-neutral and offline: bash and coreutils only, no Node,
no network, and no running Beads/Dolt server (tests that need `bd` stub it). It
covers the `commit-msg` boundary hook — Beads ID accepted, missing ID rejected,
and the `planning`/`sync` `NOGGING_WRITER` exemptions. In a repository
Nogging was installed into, the same runner skips Nogging's shipped self-tests
unless `NOGG_SELFTEST=1` is set; here, with no installed manifest, every test
runs.

[Nogging validation](.github/workflows/nogging-validate.yml) runs on every pull
request and on every push to `main` and `develop`; a newer run cancels the one
it supersedes. The required checks are `checks` and `invariants`.

| Job | Checks |
| --- | --- |
| `checks` | `npm ci`, the CLI help, `openspec validate --all`, `scripts/test`, the mechanical subset of [docs/acceptance.md](docs/acceptance.md), and the secret, link and package gates |
| `invariants` | Pull requests only: branch name, commit messages and [test integrity](docs/operating-model.md) |
| `compatibility-oldest` | Pushes to `main` only: installer and core command tests on the oldest [supported runtimes](docs/compatibility.md) |

The dependency steps (`npm audit` in `checks`, dependency review in
`invariants`) are advisory: a finding is shown but does not fail the build.

### CI time budget

Pull-request CI finishes in under 5 minutes of wall time, in one required job
(`checks`) without shards. Inside it, the `scripts/test` step takes under 4
minutes of wall time on the CI runner; `scripts/test` already runs its files in
parallel on the runner's CPUs, which is not sharding.

Latest measurement: the `scripts/test` step took 2 min 8 s (128 s) and the
`checks` job 2 min 29 s (149 s) in
[run 48824101932](https://github.com/JoMe92/nogging/actions/runs/48824101932),
the pull-request run of the last suite removal. Update this line when a change
moves it.

Keep the suite small ([testing policy](docs/testing-policy.md)): a new test
file names the boundary or feature it protects in its header comment, and no
test file runs another test file or builds a second package.
`scripts/suite-shape.test.sh` fails on a test that runs another `*.test.sh` or
runs `npm pack` outside `cli.test.sh`; an exception goes in its allow-list with
a reason.

The badge at the top of this file tracks the `main` branch.
