## MODIFIED Requirements

### Requirement: A short generic test policy ships with every install

The repository SHALL contain `docs/testing-policy.md`, and `init` and `update` SHALL
install it as `docs/nogging/testing-policy.md` through the reference-docs class. The
policy SHALL state:

- what to always test: spec scenarios, one red-first regression test per bug fix, error paths,
  and contracts at module and API boundaries;
- what not to test: framework or library behaviour, trivia, source text, the same behaviour at
  several levels, and impossible cases;
- which test level fits a change;
- that mocks belong only at real process boundaries;
- that expensive setup happens once per run and not per test;
- that tests use no real sleeps;
- how to keep the suite small: no test file runs another test file; one installed or packed
  end-to-end path rather than one per feature; one or two representative cases per rule at the
  command level, with the variants in a unit test; no documentation wording unless the words are
  the contract; a suite that cannot run in CI either states why and guards a boundary or is
  removed; and a time budget for pull-request CI that the project sets and checks new tests
  against.

It SHALL name no test framework as a requirement and SHALL stay short enough to read in one
sitting.

#### Scenario: Update refreshes the policy

- **WHEN** `update` runs in a repository installed before this change
- **THEN** `docs/nogging/testing-policy.md` is present with the package's content

#### Scenario: The policy stays framework-neutral

- **WHEN** the shipped policy is read
- **THEN** every rule applies without any particular test framework, and a framework
  appears at most as an example

#### Scenario: The policy names the rules that keep the suite small

- **WHEN** the shipped policy is read
- **THEN** it forbids reruns of one suite by another, asks for one installed end-to-end path and representative cases per rule, and asks the project to set a CI time budget

### Requirement: The code reviewer checks test value

The `code-reviewer` specialist definition SHALL carry a test-value checklist:
- duplicated tests;
- tests that mirror the implementation;
- tests at the wrong level;
- assertions on source text;
- per-case API and database setup for input validation;
- `_v2` files beside originals;
- a test file that reruns another suite;
- a second packed or installed end-to-end path;
- documentation wording asserted where the words are not a contract;
- a rule tested with every value at the command level instead of one or two representatives.

Findings SHALL use the existing severity scale.

#### Scenario: A mirror test is reviewed

- **WHEN** a reviewed diff adds a test that restates the implementation's own logic
- **THEN** the reviewer reports it as a test-value finding with a severity and a file
  and line

#### Scenario: A variant matrix is reviewed

- **WHEN** a reviewed diff adds a command-level loop that launches once per effort level for a rule a unit test already enumerates
- **THEN** the reviewer reports it as a test-value finding with a severity and a file and line

## ADDED Requirements

### Requirement: This repository keeps its suite shape

This repository SHALL carry a static, offline suite-shape check in its test runner. It SHALL
fail, naming the file, when a `*.test.sh` other than the runner invokes another `*.test.sh`,
or when a file other than the one packed install suite runs `npm pack` without `--dry-run`.
Exemptions SHALL live only in an allow-list inside the check, each entry with a reason.

#### Scenario: A test file runs another test file

- **WHEN** a script test invokes `bash scripts/agents-boundary.test.sh`
- **THEN** the suite-shape check fails and names the invoking file

#### Scenario: A second packed install

- **WHEN** a script test other than the packed install suite runs `npm pack` without `--dry-run`
- **THEN** the suite-shape check fails and names the file

#### Scenario: A dry-run pack is allowed

- **WHEN** a script test runs `npm pack --dry-run` to list package contents
- **THEN** the suite-shape check passes

### Requirement: This repository states its CI time budget

`CONTRIBUTING.md` SHALL state the pull-request CI time budget: under 5 minutes wall time, and the
`scripts/test` step of the required job under 4 minutes of wall time on the CI runner, in one job
without shards. It SHALL give the
latest measured duration and the run it came from, and SHALL ask that a new test file name its
protected boundary or feature in its header comment.

#### Scenario: The budget is visible

- **WHEN** a contributor reads `CONTRIBUTING.md`
- **THEN** it states the pull-request CI budget and the last measured `scripts/test` duration with its run

#### Scenario: The suite fits the budget

- **WHEN** the required CI job runs `scripts/test` on a pull request after the removals
- **THEN** the `scripts/test` step finishes in under 4 minutes of wall time in one job, without shards
