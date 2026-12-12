## ADDED Requirements

### Requirement: The local site build keeps its dependency caches private

`scripts/docs-site-build` SHALL keep its dependency caches under
`${XDG_CACHE_HOME:-$HOME/.cache}/nogging/docs-site/`, never at a fixed path in
a shared temporary directory, each created mode `0700`. Before any container
starts, it SHALL refuse a cache directory, or its `nogging` or
`nogging/docs-site` parent, that is a symbolic link, is not the current user's
own, or is writable by group or others, and SHALL leave it unchanged.

#### Scenario: A first build creates private caches

- **WHEN** a maintainer runs `scripts/docs-site-build` with no existing cache
- **THEN** the gem cache, and with `--screenshots` the toolchain cache, are created under `${XDG_CACHE_HOME:-$HOME/.cache}/nogging/docs-site/` with mode `0700`
- **AND** no cache directory is created or mounted from a fixed path under `/tmp`

#### Scenario: A cache directory is writable by others

- **WHEN** a cache directory or one of its `nogging/docs-site` parents is writable by group or others
- **THEN** the build exits non-zero before any container starts, naming the path and the mode, and leaves the directory and its contents unchanged

#### Scenario: A cache directory belongs to another user or is a link

- **WHEN** a cache directory is a symbolic link or is owned by a user other than the one running the build
- **THEN** the build exits non-zero before any container starts, naming the path and the reason, and leaves the directory unchanged

### Requirement: The local site build runs only pinned container images

Every container image `scripts/docs-site-build` runs SHALL be pinned by tag
and digest. When GitHub Pages reports a Ruby version other than the pinned
Ruby image's, the build SHALL refuse before pulling any image and name both
versions.

#### Scenario: GitHub Pages moved to another Ruby version

- **WHEN** `pages.github.com/versions.json` reports a Ruby version that differs from the pinned Ruby image
- **THEN** the build exits non-zero before pulling any image, naming the pinned and the reported version
