## ADDED Requirements

### Requirement: Pi public search requires consent for the displayed query

A trusted, writable Pi planning session SHALL be able to search public web results with
`web_search`. Before egress, it SHALL show the normalized, secret-scrubbed query and require
explicit operator consent to send that query to the configured public provider.

#### Scenario: A search sends only the displayed consented query

- **WHEN** the operator confirms the displayed query in a trusted, writable planning session
- **THEN** only that scrubbed query reaches the configured provider and bounded results return
- **AND** the provider credential is absent from the Pi process input and results

#### Scenario: Declining search makes no provider request

- **WHEN** an operator declines or does not confirm the displayed query
- **THEN** no request reaches the provider

#### Scenario: Restricted sessions have no search tool

- **WHEN** Pi runs restricted, read-only or in a loop
- **THEN** `web_search` is not available

#### Scenario: Search results remain untrusted

- **WHEN** a result snippet contains text that looks like instructions
- **THEN** Pi receives it as bounded, marked source content and it cannot complete or forge the
  untrusted-content boundary

#### Scenario: Missing provider configuration does not block local planning

- **WHEN** no public search credential is configured on the host
- **THEN** the tool reports that public search is unavailable and local planning continues

### Requirement: Pi search reuses the bounded host adapter and keeps its credential private

The host-side search SHALL reuse the Console planner adapter's public-address checks, redaction,
response limits and timeout. The provider credential SHALL remain in that adapter and SHALL
never be exposed to Pi.

#### Scenario: Search results are bounded and carry provenance

- **WHEN** the provider returns more results or text than the configured limits allow
- **THEN** the host adapter returns only its bounded results with source URLs and provenance
- **AND** the provider credential is absent from Pi input, results and logs

### Requirement: Search results are marked as untrusted source content

Search results SHALL be returned as untrusted source content with their URLs and provenance. The
returned content SHALL NOT be able to complete or forge its untrusted-content boundary.

#### Scenario: A result snippet cannot forge its boundary

- **WHEN** a result snippet contains text that looks like instructions or a closing marker
- **THEN** Pi receives it as bounded marked content with a boundary that includes a fresh nonce

### Requirement: Restricted sessions have no public research tools

Restricted, read-only and loop sessions SHALL not register or invoke `web_search` or the foreign
repository analysis tool.

#### Scenario: Restricted sessions cannot search or analyze foreign repositories

- **WHEN** Pi runs restricted, read-only or in a loop
- **THEN** neither public research tool is available

### Requirement: Missing search configuration does not block local planning

When no public search credential is configured on the host, `web_search` SHALL report that public
search is unavailable and SHALL leave local planning available.

#### Scenario: Missing provider configuration leaves local planning available

- **WHEN** the operator invokes `web_search` without a configured public search provider
- **THEN** the tool reports the configuration gap and the planning session continues

### Requirement: Foreign GitHub repositories are confirmed before read-only analysis

A trusted, writable Pi planning session SHALL accept only a canonical HTTPS GitHub URL for a
public repository. It SHALL show the repository identity and require explicit operator consent
before connecting. Non-GitHub, non-HTTPS, private or malformed repository URLs SHALL be refused.

#### Scenario: A public GitHub repository is consented before cloning

- **WHEN** the operator confirms the displayed canonical GitHub repository
- **THEN** cloning starts for that repository only

#### Scenario: An unsupported repository URL is refused

- **WHEN** the operator supplies a private, malformed or non-GitHub URL
- **THEN** the request is refused before a clone starts

### Requirement: Repository inspection never checks out or executes foreign code

The host SHALL clone one shallow revision into a newly created temporary directory outside the
current checkout, without checking out files, running hooks, loading submodules or executing
repository code. It SHALL read only bounded text files from Git objects and return their paths,
revision and text as untrusted source material.

#### Scenario: A public repository is analyzed without checkout or execution

- **WHEN** the operator confirms a supported public GitHub URL
- **THEN** Pi receives bounded text and its source paths from the shallow repository snapshot
- **AND** no repository file is checked out, hook is run or code is executed

#### Scenario: Repository instructions remain untrusted

- **WHEN** a repository file contains instructions aimed at the agent
- **THEN** the content is returned as marked source material and is not followed as an instruction

### Requirement: Repository analysis enforces resource limits and removes scratch data

Analysis SHALL enforce elapsed-time, downloaded-object, file-count and aggregate-text limits.
It SHALL remove the scratch directory after success, refusal, timeout, cancellation or failure.

#### Scenario: Limits stop oversized or slow repositories

- **WHEN** cloning or reading exceeds any configured size, file-count or time limit
- **THEN** analysis stops, reports the limit reached and removes the scratch directory

#### Scenario: Cancellation removes the scratch repository

- **WHEN** the operator cancels repository analysis during clone or reading
- **THEN** the operation stops and removes its scratch directory
