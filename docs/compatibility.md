# Compatibility policy and matrix

This page separates the released 3.x installer from the current development workflow. “Supported”
means the project claims the combination and supplies CI or recorded manual
evidence. “Optional” means the core local workflow works without the component.
Versions newer than the validated baseline are expected to work within the same
major release but remain unverified until CI or acceptance records them.

## Runtime and tool baseline

| Component | Supported baseline | Evidence |
| --- | --- | --- |
| Node.js | 22 and newer LTS lines; minimum 22.0.0 | CI on 22 (pull requests and `main`); `package.json` engine |
| Python | 3.9 through 3.13; minimum 3.9 | CI on the runner default (pull requests) and 3.9 (`main`) |
| Git | 2.30 or newer | CI on Ubuntu; acceptance host |
| GNU Bash | 4.4 or newer | CI on Ubuntu; acceptance host |
| OpenSpec CLI | Bootstrap pins 1.11.0. Lite requires at least 1.17.0. | The development lockfile selects 2.4.1 for `npm ci` and CI validation. |
| Beads (`bd`) | 1.2.x; validated with 1.2.2 | real-backend acceptance; mechanically stubbed unit tests |
| Dolt | 2.3.x; validated with 2.3.1 | real-backend acceptance; mechanically stubbed unit tests |
| tmux | 3.2 or newer, optional | supervised-session tests plus acceptance host |
| herdr | 0.9.x (validated with 0.9.5), optional | experimental session backend; spike facts and fake-stub tests, see [using-with-herdr](using-with-herdr.md) |
| systemd user manager | systemd 252 or newer, optional | generated-unit tests plus Linux acceptance host |

The pinned v3.69.0 bootstrap installs Claude Code 2.1.260 and, with `--with-pi`,
Pi 0.85.0. For the `develop` workflow use Claude Code 2.1.277 or later to read
`AGENTS.md` directly, or Pi 1.4.0 or later for supervised Pi work. Check installed
versions before using the [development guides](https://github.com/JoMe92/nogging/tree/develop/docs).

Node 22 is the installer's minimum; 18 and 20 are refused with an upgrade
hint. The optional Pi CLI has its own higher
Node requirement (22.19 or newer), which does not raise Nogging's core minimum.
Run `./scripts/nogg doctor`; it reports missing required tools and points to
this baseline. Exact upstream CLI version formats are deliberately not used as
a hard gate, because they are not stable APIs.

### Updating an installer digest

`scripts/bootstrap` (nvm, dolt, bd) and `scripts/hooks/session-start-cloud-bootstrap` (dolt, bd)
hold the SHA-256 of each downloaded installer beside its pinned version and refuse, without running
it, a download that differs. Bumping `NVM_VERSION`, `DOLT_VERSION` or `BD_VERSION` (and the hook's
`dolt_version` / `bd_version`) therefore bumps the digest in the same commit: download the new
version's installer from the URL the script uses, run `sha256sum` on it, review what it does, and
write the digest into `NVM_INSTALLER_SHA256`, `DOLT_INSTALLER_SHA256`, `BD_INSTALLER_SHA256` (and
the hook's `dolt_installer_sha256` / `bd_installer_sha256`).

## Platforms and architectures

| Environment | Status | Evidence or boundary |
| --- | --- | --- |
| Ubuntu Linux, x86_64 | Supported | GitHub Actions runs functional, install, validation, and acceptance jobs |
| Debian-family Linux, aarch64 | Supported | dated Raspberry Pi acceptance report and maintainer-host full suite |
| Other Linux distributions / architectures | Experimental | run `doctor`, the full suite, and the acceptance runbook before relying on them |
| macOS, Windows, WSL | Unsupported for 3.x | no release gate covers path, shell, service-manager, or sandbox behavior |
| systemd user services | Optional, supported on declared Linux hosts | install may use `--no-systemd`; generated units are tested |
| Other service managers | Unsupported | use manual `./scripts/nogg sync --now`; no persistent-unit claim |

Architecture-neutral shell and Python code does not by itself establish
support. A platform moves to supported only after its automated or dated manual
acceptance evidence is linked here.

## Agent integrations

| Agent path | Status and validated version | Important boundary |
| --- | --- | --- |
| Claude Code | Supported; validated with 2.1.260 and 2.1.357; 2.1.277 is the minimum that reads `AGENTS.md`, and `doctor` warns about an older one | restricted/trusted profiles and hooks are tested; the orchestrator runs on Claude (`FULL-ACCESS`) or on Codex (`HOST-ACCESS`, command floor retained), with native control on either runtime or Happier on Codex |
| OpenAI Codex CLI | Supported; validated with 0.148.0 | repo rules require workspace trust; prompt discovery needs the documented link helper |
| Pi coding agent | Supported on Linux; validated with 1.4.0, the minimum `doctor` notes | requires Node 22.19+ and has no filesystem/network sandbox, by decision |
| Antigravity CLI | Experimental Linux integration; agy 1.3.2 (core) and 1.3.3 (quota) have unsigned live evidence in `docs/acceptance/2026-10-10-antigravity-core.md` | hook guards at both levels; no validated OS sandbox; quota gate reads `/usage` model-group buckets, unknown model mapping is unknown usage |
| Other agents | Unsupported | they may read `AGENTS.md`, but no adapter or release evidence is supplied |

What each integration enforces, and with which mechanism, is compared in
[agent capabilities by runtime](agent-capabilities.md).

The word “supported” covers Nogging's integration, not a guarantee about an
agent vendor's model behavior or service availability. Review the
[security and threat model](security-model.md) before selecting an authority
level.

## T3 Code and sessions

[T3 Code](using-with-t3.md) is a host for chats and linked worktrees on `develop`.
It is separate from the agent runtime and the tmux or herdr session backend.
The integration targets T3 0.1.17. The foundation rerun covered a scratch
workflow. Automatic wake on a child’s question and enforcement in every chat
still need live evidence. The pinned v3.69.0 installation predates T3 support.

## Evidence policy

Pull requests run the minimum supported Node (22) with the runner's default
Python 3. Pushes to `main` also run the oldest pair, Node 22 and Python 3.9, on
an Ubuntu 24.04 runner (the newer default image ships no Python 3.9). Newer
Node majors and the Python versions in between are not run in CI. The main workflow covers Ubuntu x86_64;
the release-candidate acceptance report supplies real-backend,
aarch64, tmux, systemd, and agent-path evidence. If that evidence is missing,
expired, or records a deviation, the corresponding row is not release-ready.
Optional paths may be absent, but a path claimed as supported may not be silently
skipped.

Current evidence entry points:

- [CI workflow](https://github.com/JoMe92/nogging/actions/workflows/nogging-validate.yml)
- [Acceptance runbook](https://github.com/JoMe92/nogging/blob/main/docs/acceptance.md)
- [Latest recorded Raspberry Pi acceptance](https://github.com/JoMe92/nogging/blob/main/docs/acceptance/2026-09-14-raspberrypi.md)
- [Codex integration evidence and limitations](using-with-codex.md)
- [Pi integration evidence and limitations](using-with-pi.md)
- [Agent capabilities by runtime](agent-capabilities.md): what each runtime enforces, and how
- [Antigravity integration evidence and limitations](using-with-antigravity.md)
- [herdr experimental session backend](using-with-herdr.md)
