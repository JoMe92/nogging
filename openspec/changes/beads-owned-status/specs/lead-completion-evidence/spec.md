## REMOVED Requirements

### Requirement: Bundle the exact mechanical tick without granting plan edit rights

**Reason**: A Lead's commits no longer carry any `openspec/` change. There is no tick to
bundle, and execution agents keep no exception to the write boundary (`consumer-evidence-safety`
requirement "Check planning authority for protected commits").

**Migration**: A Lead on a branch from before this change that has a tick staged unstages it
with `git restore --staged <tasks.md>`; the pre-commit hook's refusal says so. A tick already
committed on an open pull request stays: the CI history check still admits it.
