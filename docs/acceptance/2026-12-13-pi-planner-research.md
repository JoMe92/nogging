# Acceptance: pi-planner-research (TASK-PLR-003, SPEC-khsg)

Date: 2026-12-13. Host: delivery host. Run by the Pi Lead session
`sf-lead-spec-khsg-20261213t192446-6b30` in the worktree
`/home/jome/src/nogging-spec-khsg` (branch `chore/plr-003-live-acceptance`, based on
`origin/develop` at `0babc311`).

**Result: incomplete. The Product Owner decides.** The web-search half could not run.
The repository-analysis half ran, but one check failed.

## Versions

- Pi `1.10.0`
- Node `v22.23.2`
- Search provider: not exercised (see below). No credential data was read or recorded.
  No OpenAI API provider was enabled. No personal setting was changed.

## Web search with Console consent — NOT DEMONSTRATED

TASK-PLR-001 (SPEC-ayap) is closed in Beads, but none of its commits are on
`origin/develop`. They exist only on `origin/chore/plr-001-pi-web-search-v2`. The worktree
therefore has no consented search tool. An approved search also needs the Product Owner to
act in the authenticated Console, and the agent must not give that consent in the owner's
place.

These checks are open:

- a search approved in the Console
- a Pi-only confirmation that sends no request
- a declined search with no request
- the provider credential is absent from Pi-visible input and process environments

A blocking discovery records this on SPEC-khsg.

## Public GitHub repository analysis

What ran: the shipped `readRepository` and `checkRepoUrl` functions
(`.pi/nogging/extensions/web-fetch/repo.ts`, `repo-policy.ts`), called directly by a script
under `/tmp` with `node --experimental-strip-types`. `TMPDIR=/tmp`; cwd was the worktree.

What did not run: an interactive Pi planning session, so the consent dialog of
`github_repo_read` was not shown. That needs the owner at the session.

| Check | Input | Outcome |
|---|---|---|
| Successful analysis | `https://github.com/octocat/Hello-World` | Read revision `7fd1a60b01f91b314f59955a4e4d4e80d8edf11d`, 1 file, 309-character result |
| Bounded output | same | Result within the limits (100 files, 2 MiB in total, 256 KiB per file) |
| Unsupported URL refused | `https://github.com/octocat/Hello-World/tree/master` | Refused: not a canonical repository URL |
| Unsupported URL refused | `http://github.com/octocat/Hello-World` | Refused: only https |
| Unsupported URL refused | `https://gitlab.com/a/b` | Refused: only github.com |
| Unsupported URL refused | `https://user@github.com/octocat/Hello-World` | Refused: the URL carries credentials |
| Renamed-repository refusal | `https://github.com/twitter/bootstrap` (now `twbs/bootstrap`) | **FAILED: the repository was read.** GitHub answers git requests for the old name without an HTTP redirect, so `http.followRedirects=false` never takes effect. Recorded as a discovery on SPEC-khsg. |
| Private or missing repository | `https://github.com/JoMe92/specforge` | Refused at the clone: not public or does not exist |
| Outside the checkout | run from `/tmp` | Refused: could not resolve the current Git checkout |
| No checkout or code execution | all runs | Only a bare, blob-filtered clone and Git object reads; `git status` in the worktree stayed clean |
| Scratch cleanup | all runs | Every `nogg-repo-*` scratch directory was removed (checked with `existsSync`); `ls /tmp \| grep -c nogg-repo-` gave `0` |

## Sign-off

Signed-off-by:
