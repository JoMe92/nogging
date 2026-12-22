> **Note 2026-12-22, change `t3-remove-console`:** the Console is removed, and with it the only place that approves a Pi web search, so TASK-T3R-007 removes `web_search` and its host broker. The repository analysis of TASK-PLR-002 and TASK-PLR-004 stays. TASK-PLR-003 (SPEC-khsg) is void as written; a later planning session drops the search requirements from this change's delta and re-plans its acceptance for repository analysis only, before it is archived.

## Why

Pi has a bounded `web_fetch` tool for reading a supplied public URL, but it cannot search the web
or safely analyze an unfamiliar public repository from a GitHub link. Pi should support these
planning research steps with explicit consent and bounded, read-only access.

## What Changes

- Add a Pi `web_search` tool that reuses the Console planner's bounded host adapter and requires
  approval from an authenticated Console owner session outside the Pi process.
- Keep the provider key out of launcher and Pi environments, and bound broker request reads and
  concurrency.
- Add read-only analysis of a public GitHub repository by URL using a shallow clone in a
  temporary directory outside the checkout, without hooks, checkout or code execution, and with
  size and time limits and cleanup.
- Close the reviewed PLR-002 text-sanitization, resource-limit-test and scratch-location gaps.
- Record a live acceptance of both tools with real Pi and a public repository.
- Keep `web_fetch` as the existing bounded page reader. Do not enable an OpenAI API login or
  change personal settings.

## Capabilities

### New Capabilities

- `pi-planning-research`: consented bounded web search and safe read-only analysis of a foreign
  public GitHub repository in a Pi planning session.

### Modified Capabilities

None.

## Impact

Add a Pi extension tool and a narrowly scoped host bridge to the existing
`scripts/lib/planner_web_search.py` adapter, plus a temporary Git repository reader, tests and
operator documentation. Search provider credentials remain host-side. The change does not
modify personal Pi configuration or establish an OpenAI API login.
