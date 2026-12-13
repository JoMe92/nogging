## Context

The reviews of PRs #679 and #682 found edge cases in existing Planner evidence
flows. The Planner remains a local, owner-authenticated feature and its
existing file, text, and process ceilings remain in force. This change closes
only the seven recorded low-severity gaps; it adds no new evidence source or
authority.

## Decisions

1. Keep PDF inspection bounded while making image classification reliable
   within the inspected dictionary window. Run active-name checks for every
   filter chain, including chains that are not Flate-decoded. Preserve refusal
   of active content and the existing extraction limits.
2. Apply the established secret scrubber before source matching and exclude
   the additional credential-bearing filenames from project reads. Pass search
   queries as one option argument so a leading dash remains query text. Remove
   control characters before claim text is embedded in markup.
3. Limit concurrent source freshness subprocesses while preserving the same
   stale/current result for each source and allowing later checks to proceed.

## Boundaries

No new process runner, provider, permission, storage format, or UI flow is
introduced. The existing Planner test suites own regression coverage.
