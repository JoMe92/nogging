# Tasks

Two confirmed low findings from the assessment of 2026-12-23 (SPEC-j5zm5); read `design.md`
(Decisions 1 to 5) and the `installer` requirement it adds. Bug fixes only, each starting with a test
that fails for the reported reason, and none touches dispatch, loops, session wake or Antigravity
behaviour. Use only temporary directories as link targets in tests.

## 1. Installer writes

- [x] TASK-ILS-001 [standard] [security] [~110 loc: security fix below the range on purpose; one shared check, reviewed on its own] The installer leaves a path alone when a link would send it outside the repository.
  Follow the `installer` requirement and design Decisions 1 to 3. Before any read, create, write, copy, backup, mode change or directory creation, the shared file helpers decide whether the destination resolves inside the repository's real root; an outside link, a linked parent directory outside, a dangling link and a link loop are left alone with a warning that names the path, nothing is recorded in the install manifest for it, and the run continues with the same exit status. A link that stays inside the repository is followed as today, and a first install into an ordinary repository is unchanged. Reproduce first with `t3.json` as a link to a file outside the repository and `nogg init`. The merges, the verbatim copies, the scaffold, the rendered units and the manifest are covered through the shared helpers, not edited one by one; the guarded text merges keep their own stricter rule.
  Tests: small (`init` into temporary repositories: `t3.json`, `.codex/hooks.json`, `.agents/hooks.json`, `.gitignore` and a verbatim file each as a link to an outside file leave it byte-identical and warn; a dangling link creates nothing at its target; a linked `.claude/skills` directory pointing outside receives no files; the `.nogging-new` and `.orig` outputs of a linked managed file are not written either; a refused path has no manifest entry; a dry run reports the same refusal). Medium (an in-repository link to a directory still installs through it with no warning; running `update` twice over a repository that holds an outside link stays idempotent and leaves the outside file untouched). Check: scripts/installer-link-safety.test.sh (new), scripts/manifest-update.test.sh, scripts/claude-md-install.test.sh.

- [ ] TASK-ILS-002 [standard] [security] [~70 loc: security fix below the range on purpose; the remaining writers and the doc, reviewed on its own] `nogg remove` and the legacy-state migration never rewrite through a link that leaves the repository.
  Follow the `installer` requirement and design Decision 4; this task needs the check of TASK-ILS-001. `remove` reads and rewrites `.claude/settings.json`, `.codex/hooks.json`, `.agents/hooks.json` and `t3.json`, and the `.specforge` to `.nogging` migration rewrites its config file; each is refused with a warning when it resolves outside the repository, while an in-repository link works as before. A removal of a link itself still removes only the link. Document the rule in `docs/security-model.md` beside the installer's other checks, including the residual race between the check and the write. Reproduce first with `.claude/settings.json` as a link to an outside file holding a Nogging deny rule and `nogg remove`.
  Tests: medium (temporary repositories: an outside link for each of the four removed files and for the migrated config leaves the outside file byte-identical and warns; an in-repository link is rewritten as before; removing a link entry removes only the link). Check: scripts/installer-link-safety.test.sh, scripts/cli.test.sh.

## 2. Bench lock

- [x] TASK-ILS-003 [standard] [security] [~10 loc: security fix below the range on purpose; one lock entry] The bench lock pins `semver` 3.1.3, the release that fixes the ReDoS advisory.
  Follow design Decision 5. Move only the `semver` entry of `bench/uv.lock` (version, source and wheel files with their hashes, taken from the registry) from 3.1.2 to 3.1.3 and change no other entry; `harbor` sets no bound, so none should move. Do not run the benchmark, which waits for the Product Owner.
  Tests: small (a test of the bench suite reads `bench/uv.lock` and fails when `semver` is below 3.1.3; red on 3.1.2, green after the entry moves). Check: uv run --project bench --extra dev pytest bench/tests/test_lock.py (new).
