## ADDED Requirements

### Requirement: Find project evidence with verifiable source references

Project research SHALL work offline with selected, revision-bound source references and visibly stale evidence. Changing a source SHALL never silently rewrite an approved citation.

#### Scenario: The referenced source changes after a draft was saved

- **WHEN** the referenced source changes after a draft was saved
- **THEN** the old excerpt remains attributed and the owner can inspect a proposed refresh

### Requirement: Run opt-in public search and cite verified web excerpts

The Planner SHALL support optional public search and bounded page retrieval. It SHALL disclose which query will leave the host, require scoped permission and keep private content local by default.

#### Scenario: A redirect points to a non-public host or a provider has no key

- **WHEN** a redirect points to a non-public host or a provider has no key
- **THEN** the owner sees the refusal and local planning continues with no fabricated evidence

### Requirement: Compare alternatives with bounded research and a source review skill

Research SHALL enforce consent, time, query and spending limits across retries and expose partial results, sources, conflicting evidence and uncertainty. Local-only mode SHALL make no external research requests.

#### Scenario: A comparison exceeds its ceiling mid-run

- **WHEN** a comparison exceeds its ceiling mid-run
- **THEN** new requests stop, partial results retain citations and the owner can continue without another web call
