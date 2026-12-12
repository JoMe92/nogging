# Release copy (DRAFT, nothing published)

For the owner's review only. **Audience:** a developer who already uses a coding agent and is
deciding whether to try Nogging; a second pass for an operator who already runs it. **Proof:**
claims C1-C6 in `README.md`, checked against the tagged v3.10.1 sources. Replace `<tag>` with
the release the owner actually chooses and re-run the claims check first. Do not post or paste
this anywhere without decision D7.

## Short copy (about 60 words)

> Nogging <tag>: plan a change with your coding agent, give each task a clear owner, and review
> the commits and checks behind the result before you accept it. It connects OpenSpec, Beads and
> Git, so work carries across sessions. Works with Claude Code, Codex and Pi on Linux;
> Antigravity is experimental. Install pinned, with background services off:
> https://jome92.github.io/nogging/installation/

Claims used: C1 (install, services off), C2 (plan, assign, evidence), C4 (agents, Linux).

## Long copy (release notes or announcement)

> ### Nogging <tag>
>
> Nogging gives a team of AI coding agents structure: a planning session writes the approved plan
> in OpenSpec, a Lead Agent works it as claimable Beads tasks in its own Git worktree, and the
> commits and checks come back as evidence you can review.
>
> **A first task you can verify.** Ask for a small change, for example that a sample app's empty
> search results show "No results found". Agree the observable criterion, approve the plan,
> launch one Lead on one task, and review the plan, the assigned task and the test evidence
> before you accept the result. This example is illustrative; the guides show each step.
>
> **What you stay in control of.**
> - Only a planning session may change the plan; execution agents cannot.
> - A Lead runs restricted by default. Trusted authority is a choice you make on purpose; read
>   the security model before enabling `--full-access` or background services.
> - Merging, accepting and releasing stay human decisions.
>
> **What is in <tag>** (replace with the release notes' own list; do not add features that
> are not in the tag): the Console for observing sessions and tickets, `nogg` commands for
> sessions, worktrees, tests and sync, and installable guides.
>
> **Compatibility.** Linux (Ubuntu x86_64 and Debian-family aarch64 are tested; other Linux is
> experimental). macOS, Windows and WSL are unsupported for 3.x. Claude Code, Codex and Pi are
> supported; Antigravity is experimental. Pi needs Node 22.19 or newer and has no filesystem or
> network sandbox. Not every role works on every agent; see the compatibility page.
>
> **Install.** One pinned command; services stay off with `--no-systemd`:
> `npx github:JoMe92/nogging#<tag> init --no-systemd`
> Always pin a tag, never `main` or `develop`. Bootstrap (`scripts/bootstrap`) is an alternative
> for a fresh machine; read its wizard first.
>
> **Compared with other tools.** Nogging builds on OpenSpec and Beads rather than replacing
> them; it adds role and write boundaries, durable task ownership and Git evidence. Third-party
> descriptions were last reviewed 2026-10-26 (`docs/comparison.md`); recheck the linked sources
> before making comparison statements in any new channel. Do not claim exclusivity.
>
> **Limitations.** The Console cannot stop or type into a session; its only writes are the
> confirmed ticket actions. The Planner workspace is in development and is **not** part of
> <tag>. Release evidence is that of the tag's tests and the unsigned acceptance reports, not a
> public benchmark.
>
> **Help.** Questions and show and tell: GitHub Discussions. Bugs and requests: Issues.
> Security: see below. Contributing: `CONTRIBUTING.md`.

Claims used: C1 to C6. The install command text must equal `docs/_data/install.yml` for the
tag (`scripts/release-pins.test.sh` guards the pins; recheck by hand for the new tag).

## Security line

> Report suspected vulnerabilities privately: https://github.com/JoMe92/nogging/security/advisories/new

**Do not use this line until decision D6 is done**: private vulnerability reporting was
disabled on 2026-12-12 (`README.md`, gap 1). Until then, do not invite reports through any
channel.

## Words to avoid

"production ready", "enterprise", "secure by default", "autonomous", "works with every agent",
"faster than", any performance figure, any statement about Planner workspace behaviour, and any
statement about a third-party tool that is not in `docs/comparison.md` with its source.
