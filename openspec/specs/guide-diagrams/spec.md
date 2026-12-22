# guide-diagrams Specification

## Purpose
Keep the four instructional diagrams accurate and usable across the repository and public site.

## Requirements

### Requirement: Illustrations agree with the verified release

The guide SHALL provide corrected quick-start, daily workflow, communication and tool-map illustrations backed by the reviewed release. They SHALL accurately distinguish installation, roles, test stages, supported tools, durable data and human decisions. Original owner assets SHALL remain unmodified.

#### Scenario: A new user follows the diagrams

- **WHEN** a reader compares the four illustrations with the verified release and operator guides
- **THEN** commands and capabilities agree, no obsolete release is recommended, the user can distinguish authority levels and no durable state is labelled disposable

#### Scenario: A release changes a documented fact

- **WHEN** a release check finds that a diagram contradicts its cited source
- **THEN** the affected diagram and required correction are identified and the package cannot be marked ready while the discrepancy remains

### Requirement: Keep the diagrams accessible and reproducible

Each diagram SHALL have a reviewable source, a local rendered asset, a concise description, equivalent readable guidance and a documented refresh procedure. Public references SHALL point to the corrected versions, with working links in both GitHub and the built Pages site.

#### Scenario: Images are unavailable on a narrow device

- **WHEN** a reader opens the guide with images unavailable or at phone width
- **THEN** installation and review instructions remain understandable in order, and any full-size links work without horizontal page overflow

#### Scenario: A maintainer checks the proposed update

- **WHEN** the maintainer follows the refresh procedure and compares the four rendered images against the release
- **THEN** they can reproduce and inspect the replacements, verify that originals are preserved and record outstanding approval without publishing
