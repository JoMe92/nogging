## ADDED Requirements

### Requirement: The build's cache check holds after the directory is created

`scripts/docs-site-build` SHALL check each cache directory and its parents again
after it creates them, and SHALL refuse one that another user could have created
or replaced between the first check and the creation, before any container
starts. It SHALL NOT repair or delete a directory it refuses.

#### Scenario: A directory appears between the check and the creation

- **WHEN** a cache directory is created by another user, or as a link, after the first check
- **THEN** the build exits non-zero before any container starts and names the path

#### Scenario: Both cache mounts stay under the user's cache directory

- **WHEN** the build runs with `--screenshots` and a temporary `XDG_CACHE_HOME`
- **THEN** every cache mount, including the screenshot toolchain's, is under that directory and none is under `/tmp/nogging-docs-site-*`
