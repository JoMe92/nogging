# planner-evidence-hardening Specification

## Purpose
TBD - created by archiving change planner-evidence-hardening. Update Purpose after archive.

## Requirements

### Requirement: Inspect attached PDF evidence without losing safety classifications

The Planner SHALL keep PDF inspection bounded and SHALL classify image objects
as images when their subtype appears within the inspected dictionary window.
It SHALL apply active-content checks to every filter chain, including chains
that it cannot decode.

#### Scenario: An image subtype is near the edge of the bounded dictionary window

- **WHEN** an attached PDF contains an image object whose subtype remains
  within the supported dictionary window
- **THEN** the image bytes are not returned as extracted text

#### Scenario: A non-Flate filter chain contains active content

- **WHEN** an attached PDF uses a filter chain that is not decoded and contains
  an active name
- **THEN** the attachment is refused by the active-content check

### Requirement: Protect project evidence searches and claim presentation

Project evidence search SHALL exclude credential-bearing files, match against
scrubbed text, and accept a query beginning with an option marker as query
content. Claim text SHALL have control characters removed before presentation.

#### Scenario: A search prefix occurs only in a credential

- **WHEN** a project line contains a secret that is removed by scrubbing
- **THEN** searching for its secret prefix does not return that line

#### Scenario: A search query begins with a dash

- **WHEN** an owner searches for text beginning with a dash
- **THEN** the query is treated as search text and the search completes

#### Scenario: A claim contains control characters

- **WHEN** a claim contains control characters
- **THEN** the displayed claim contains no control characters

### Requirement: Bound project evidence freshness work

The Planner SHALL cap simultaneous subprocess checks used to determine source
freshness while eventually checking every selected source.

#### Scenario: Many sources need freshness checks at once

- **WHEN** a project contains more source attachments than the concurrency cap
- **THEN** no more than the cap are checked simultaneously and each source
  receives a freshness result
