#!/usr/bin/env bash
# Source-only. A few slow suites repeat other suites under another setup. A pull
# request into develop runs a reduced form; `exhaustive_tests` is true when the
# whole repeat is due:
#   - `scripts/test --exhaustive`, which the `full` stage (release and nightly
#     runs) uses, or TEST_EXHAUSTIVE=1 for one suite run by hand;
#   - GitHub Actions on main: the release pull request, the push and a tag.
exhaustive_tests() {
  [[ ${TEST_EXHAUSTIVE:-} == 1 || ${GITHUB_BASE_REF:-} == main \
    || ${GITHUB_REF:-} == refs/heads/main || ${GITHUB_REF:-} == refs/tags/* ]]
}
