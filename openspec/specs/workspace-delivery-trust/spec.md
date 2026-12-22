# workspace-delivery-trust Specification

## Purpose
Define which delivery facts a Console owner may rely on while deciding whether to intervene.

## Requirements

### Requirement: Count only unambiguous work on the current change

For a live change the Console SHALL count only uniquely mapped closed Beads as tasks closed. It SHALL preserve the mirrored tick separately, expose unresolved mappings and distinguish task closure from integration, CI and owner acceptance. Completion SHALL require a nonempty, fully resolved set of closed tasks.

#### Scenario: An owner reopens a ticked task

- **WHEN** a checked task has one matching open Bead
- **THEN** the row and totals show open work and explain the inconsistent tick

#### Scenario: Only one of three tasks maps to a closed Bead

- **WHEN** the others have a foreign match and duplicate exact matches respectively
- **THEN** the display shows one of three closed and two unresolved tasks without picking a candidate or reporting completion

#### Scenario: Integration is pending

- **WHEN** all matched tasks are closed but a tick is missing and a pull request remains open
- **THEN** the Console distinguishes complete task counts, pending mirror and pending integration without implying owner acceptance

### Requirement: Explain a changed commit without modifying approval

The Console SHALL distinguish progress-only revisions from substantive changes and unavailable comparisons. The comparison SHALL be informational. All current commit, scope, authority and confirmation checks SHALL still apply.

#### Scenario: A task tick is the only difference

- **WHEN** a user compares a previously released revision with one differing only by a recognised task checkbox
- **THEN** the dialog explains the progress update and identifies the commit being confirmed

#### Scenario: Approval becomes stale while the dialog is open

- **WHEN** even a checkbox-only commit lands after confirmation data was read
- **THEN** submitting the stale commit is refused and neither release nor launch occurs

#### Scenario: Meaning changes or history is incomplete

- **WHEN** a criterion, dependency or other file changes or an input cannot be read
- **THEN** the comparison reports content changed or unavailable respectively and grants no permission

### Requirement: Diagnose the active Console build

The authenticated Console SHALL expose the identities and freshness of the loaded client, serving build and local CLI, with separate known or unavailable release information. It SHALL offer safe recovery guidance without external startup calls or automatic restart.

#### Scenario: A browser tab outlives a deployment

- **WHEN** the loaded assets differ from the current service
- **THEN** the owner can identify the stale tab and see reload guidance without losing drafts automatically

#### Scenario: The service still runs an earlier build

- **WHEN** the CLI has been updated and the service still serves old assets without a known latest release
- **THEN** diagnostics distinguish the installed and running versions, indicate the unknown release and point to operator instructions

### Requirement: Inspect proof for each approved criterion

Reviews SHALL display explicit evidence per criterion for the approved revision. The Console SHALL distinguish current, failed, absent, conflicting and superseded proof from manual judgement and preserve existing decision authority.

#### Scenario: A green suite has no link to one criterion

- **WHEN** a feature has three criteria and only two have current linked results
- **THEN** the third remains visibly unverified even if CI passed and all Beads closed

#### Scenario: A revised requirement still has old evidence

- **WHEN** the owner opens a revised criterion with a passing record for a prior revision
- **THEN** the record remains inspectable as historical evidence and cannot imply acceptance of the new revision
