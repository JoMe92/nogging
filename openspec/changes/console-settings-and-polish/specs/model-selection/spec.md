## RENAMED Requirements

- FROM: `### Requirement: A project can override the tier effort without leaving the tier`
- TO: `### Requirement: A project can override the tier model and effort without leaving the tier`

## MODIFIED Requirements

### Requirement: A project can override the tier model and effort without leaving the tier

A project MAY set `tier_overrides` in `.nogging/config.json`: an object keyed by tier (`routine`, `standard`, `complex`), then by agent (`claude` or `codex`), whose value is an object with `model`, `effort` or both, and at least one of them. The effort SHALL be validated against the same set as `--effort` for that agent (Claude `low`, `medium`, `high`, `xhigh`, `max`; Codex `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`, `ultra`). The model SHALL be a non-empty string of at most 120 characters with no whitespace and no leading `-`. Unknown tiers, unknown agents (including `antigravity`, whose effort lives in its model name, `pi` and `agy`), unknown keys, an empty entry, a non-object block and a non-string value SHALL be rejected, each naming the offending key. An absent or empty block SHALL mean no overrides, and `nogg update` SHALL leave a consumer's block untouched. The override SHALL replace only the model or effort of the tier entry it names, after the installed table is read, and SHALL NOT change the tier, the table or `table_version`. The shipped template SHALL include an empty `tier_overrides` block. `scripts/nogg models check` SHALL validate the block, exit non-zero on error and report the number of overridden tier and agent entries when valid. For a launch with a tier, model precedence SHALL be explicit `--model`, then the project override, then the table model, then the profile model, then the runtime default; effort precedence SHALL be explicit `--effort`, then the project override, then the table effort, then the profile effort, then the runtime default. The session record SHALL carry the source of the tier model and effort (`table` or `project`), and `models` SHALL print an overridden value with `(project; table <value>)`.

#### Scenario: Valid override is accepted

- **WHEN** `tier_overrides` is `{"complex": {"claude": {"effort": "medium"}, "codex": {"model": "gpt-6-luna", "effort": "low"}}}`
- **THEN** `models check` succeeds and reports two overrides

#### Scenario: Invalid overrides are refused

- **WHEN** the block names tier `urgent`, agent `antigravity`, key `profile`, an empty entry, a model with a space, or Codex effort `turbo`
- **THEN** `models check` exits non-zero naming that key

#### Scenario: A model override is used at launch

- **WHEN** `tier_overrides` sets `{"standard": {"claude": {"model": "claude-sonnet-5-5"}}}` and a Lead is launched with `--tier standard` and no `--model`
- **THEN** the launch uses `claude-sonnet-5-5`, the record's tier model source is `project`, and the effort is the table's

#### Scenario: An explicit model wins over the override

- **WHEN** the same override is set and a Lead is launched with `--tier standard --model claude-opus-5-5`
- **THEN** the launch uses `claude-opus-5-5`

#### Scenario: Override never changes the model or the table

- **WHEN** an effort-only override is set and an operator lists `models --agent codex --tier complex`
- **THEN** the model is the table's model and `.nogging/model-selection.json` is byte-for-byte unchanged

#### Scenario: An overridden value shows the table's value

- **WHEN** a model override is set for that tier and agent and the operator lists it
- **THEN** the model is printed with `(project; table <table model>)`

#### Scenario: Update keeps the block

- **WHEN** a consumer has a `tier_overrides` block and runs `nogg update`
- **THEN** `.nogging/config.json` still carries the block unchanged
