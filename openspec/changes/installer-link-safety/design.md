# Design: installer link safety

## Context

`fsops.readTarget`, `writeFile`, `writeIfAbsent`, `copyFile` and `ensureDir` use `existsSync`,
`readFileSync`, `writeFileSync`, `copyFileSync`, `chmodSync` and `mkdirSync`, all of which follow links.
Every merge in `bin/lib/merge.js` except the two that go through `readOwnText`, the manifest write, the
rendered units, the skill copies and the scaffold go through them. `remove.js` and the legacy-state
migration in `install.js` call `fs.writeFileSync` directly after reading with a following call.

## Decision 1: one check in the shared helpers, not one per caller

A single decision function resolves a destination under the repository and answers "inside" or a
reason. Every shared write helper asks it first; `readTarget` asks it too, so a file reached through an
outside link is never read into a merge. Callers are not edited, which also covers a future caller.
`readOwnText` keeps its stricter rule for the text files it guards (a link as the final component is
refused, except the quiet link to `AGENTS.md`); this change does not loosen or move it.

## Decision 2: a link that stays inside the repository is followed (decided by the planner)

Resolve every existing component of the path with the real path of the repository root as the bound. A
link whose result lies inside the root, directly or through a linked parent directory, behaves as it
does today. Reason: a repository may deliberately link `.claude/skills` to a shared directory or
`.agents` to `.claude`, and such an install works today and writes only into the repository, so
refusing it would break installs without removing the risk. The risk is a write that lands outside, and
only that is refused.

Refused, with a warning that names the path and says the file was left unchanged:

- a link (or a linked parent directory) whose real target is outside the repository;
- a dangling link, whatever its text says: the write would create the target, and a lexical check of a
  chain of links is not a proof; this is rare enough to refuse;
- a link loop or any path that cannot be resolved for a reason other than "does not exist yet".

A path whose existing part resolves inside and whose remainder does not exist yet is allowed: the check
uses the deepest existing ancestor, so a normal first install is unchanged.

## Decision 3: refuse the whole destination, including its by-products

The check runs on the destination of a copy and also on its `.nogging-new` and `.orig` outputs and on
every directory `ensureDir` would create. A refused path writes nothing, records no digest in the
install manifest, and is reported as kept, so a later update does not treat it as installed. A refusal
is a warning and not an error: the rest of the install continues and the exit status is unchanged,
matching the existing `readOwnText` refusals. Dry-run reports the same refusal.

## Decision 4: scope stops at the install, update and remove writers

Covered: `fsops`, the manifest write, the legacy `.specforge` migration's config write and `remove.js`'s
JSON rewrites. `rmSync` of a link removes the link itself and is left as it is; the retired-file
inspection in `install.js` and `retire.js` already uses `lstat` and refuses links. A race between the
check and the write by another process of the same user is out of scope and stays a residual risk,
as for the other installer checks.

## Decision 5: the bench lock is an entry update, not a re-resolve

Move only the `semver` entry (version, sdist and wheel URLs and hashes) to 3.1.3, taken from the
registry. `harbor` declares no bound on it, so no other entry moves. A small test fails on a pin below
3.1.3 so the entry cannot slide back. The benchmark run waits for the Product Owner and is not started.
