## ADDED Requirements

### Requirement: Pi public search requires owner approval outside the Pi process

A trusted, writable Pi planning session MAY request public web search. Before egress, the host SHALL
show the normalized, secret-scrubbed query and requesting session in the authenticated Console and
require explicit, CSRF-protected owner approval. The Pi dialog is only a preview.

#### Scenario: Console owner approval sends only the displayed query

- **WHEN** the owner approves the displayed query in the authenticated Console
- **THEN** only that scrubbed query reaches the configured provider and bounded results return
- **AND** the provider credential is absent from the Pi process input and results

#### Scenario: Pi-local consent is refused

- **WHEN** Pi confirms its own preview or a same-UID caller connects without Console approval
- **THEN** the host makes no provider request

### Requirement: Search approval is bound to the exact Pi request

Owner approval SHALL authorize one provider request for the exact query, supervised Pi session and
short expiry. A Pi-local confirmation or same-UID socket call SHALL NOT authorize provider access.

#### Scenario: Approval cannot be changed, replayed or moved to another session

- **WHEN** a caller changes the query or session, repeats an approved request, or uses expired
  approval
- **THEN** the host refuses the request without provider access

#### Scenario: Decline, expiry, cancellation and logout make no provider request

- **WHEN** the owner declines or approval expires, is cancelled or its Console session ends
- **THEN** no request reaches the provider

#### Scenario: Restricted sessions have no search tool

- **WHEN** Pi runs restricted, read-only or in a loop
- **THEN** `web_search` is not available

#### Scenario: Missing provider configuration does not block local planning

- **WHEN** no public search credential is configured on the host
- **THEN** the tool reports that public search is unavailable and local planning continues

### Requirement: Pi search reuses the bounded host adapter and keeps its credential private

The host-side search SHALL reuse the Console planner adapter's public-address checks, redaction,
response limits and timeout. The provider credential SHALL reach the host search process through a
private file descriptor or a read-once 0600 file, not argv or environment, and SHALL never reach Pi.
Pi's environment SHALL be explicitly allowlisted and SHALL omit `NOGG_ROOT`.

#### Scenario: Search results are bounded and carry provenance

- **WHEN** the provider returns more results or text than the configured limits allow
- **THEN** the host adapter returns only its bounded results with source URLs and provenance
- **AND** the provider credential is absent from launcher and Pi argv, `/proc` environments,
  results and logs

#### Scenario: The Pi process does not inherit the key descriptor or repository root

- **WHEN** the host launches Pi for web search
- **THEN** the key descriptor is closed before Pi starts and `NOGG_ROOT` is absent from its
  environment

### Requirement: The host search broker bounds request reads and concurrency

The broker SHALL accept only its closed request shape, time out incomplete reads after 5 seconds,
and allow at most two concurrent requests. Malformed, oversized, partial, expired or over-capacity
input SHALL not reach the provider.

#### Scenario: A partial or oversized request is refused

- **WHEN** a caller sends an incomplete request past 5 seconds or exceeds the 4 KiB request limit
- **THEN** the broker closes the request without provider access

#### Scenario: Broker saturation is bounded

- **WHEN** two requests are already in flight
- **THEN** an additional request receives a busy refusal without being queued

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

A trusted, writable Pi planning session SHALL accept only a canonical HTTPS GitHub URL for a public
repository. It SHALL show the repository identity and require explicit operator consent before
connecting. Non-GitHub, non-HTTPS, private or malformed repository URLs SHALL be refused.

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

#### Scenario: Scratch is outside every current checkout

- **WHEN** the proposed scratch location is under the current Git top-level checkout, working
  directory or `NOGG_SESSION_ROOT`
- **THEN** analysis refuses before clone and creates no scratch data

### Requirement: Repository analysis enforces resource limits and removes scratch data

Analysis SHALL enforce elapsed-time, downloaded-object, tree-entry, file-count and aggregate-text
limits. It SHALL remove scratch data after success, refusal, timeout, cancellation or failure.

#### Scenario: Limits stop oversized or slow repositories

- **WHEN** cloning, tree enumeration or reading exceeds any configured limit
- **THEN** analysis stops, reports the limit reached and removes scratch data

#### Scenario: Cancellation removes the scratch repository

- **WHEN** the operator cancels repository analysis during clone or reading
- **THEN** the operation stops and removes its scratch directory

#### Scenario: Timeout terminates Git and its child processes

- **WHEN** clone or reading times out while Git has a child process
- **THEN** the whole process group is terminated and scratch data is removed

### Requirement: Repository text removes invisible Unicode

Text returned from a public repository SHALL strip invisible formatting and control characters
that can disguise instructions while preserving ordinary readable text.

#### Scenario: Invisible Unicode is removed from repository text

- **WHEN** repository text contains tag characters, U+2028/U+2029, variation selectors or soft
  hyphen
- **THEN** those invisible characters are removed from the returned text
