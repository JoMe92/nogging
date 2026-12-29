# Release copy (DRAFT, nothing published)

For the owner's review only. **Audience:** a developer who already uses a coding agent and is
deciding whether to try Nogging; a second pass for an operator who already runs it. **Proof:**
claims C1-C6 in `README.md`, with the release and development guidance kept separate. Replace `<tag>` with
the release the owner actually chooses and re-run the claims check first. Do not post or paste
this anywhere without decision D7.

## Short copy (about 60 words)

> Nogging `<tag>` — plan a change with your coding agent, give each task a clear owner, and review
> the commits and checks behind the result before you accept it. It connects OpenSpec, Beads and
> Git, so work carries across sessions. Works with Claude Code, Codex and Pi on Linux;
> Antigravity is experimental. Install pinned, with background services off:
> https://jome92.github.io/nogging/installation/

Claims used: C1 (install, services off), C2 (plan, assign, evidence), C4 (agents, Linux).

## Long copy (release notes or announcement)

> ### Nogging `<tag>`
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
> **Inspect the work.** Read the task and evidence with `bd show <id>`.
> Find the corresponding commits with `git log --all --fixed-strings --grep="<id>"`.
> Check the release notes for changes specific to this tag.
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
> **Compared with other tools.** Nogging uses OpenSpec to describe changes,
> Beads to track work and Git to review the implementation. It defines which role
> can change a plan and how to hand work to a Lead.
>
> **Limitations.** The example illustrates a workflow. Check the release notes
> and acceptance reports for the environments tested with this version.
>
> **Help.** Ask questions in GitHub Discussions and report bugs in Issues.
> For private security reports follow the repository’s security policy.

Claims used: C1 to C6. The install command text must equal `docs/_data/install.yml` for the
tag (`scripts/release-pins.test.sh` guards the pins; recheck by hand for the new tag).

## Security line

> For suspected vulnerabilities follow the [private reporting instructions](https://github.com/JoMe92/nogging/security/policy).
> Keep details out of public issues and discussions.

Check that policy and its private routes before publication (D6).

## Words to avoid

"production ready", "enterprise", "secure by default", "autonomous", "works with every agent",
"faster than", any performance figure, any feature outside the chosen tag, and any
statement about a third-party tool that is not in `docs/comparison.md` with its source.
