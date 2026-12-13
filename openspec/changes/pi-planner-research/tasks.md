## 1. Consented web search for Pi

- [ ] TASK-PLR-001 [complex] [security] [~950 loc] A trusted Pi planning session searches public web results only after the owner approves the exact query in the Console, with the provider key kept out of Pi and launcher environments.
  Follow design Decisions 1, 2 and 4 and the `pi-planning-research` requirements for host-approved bounded search. Update the existing Pi tool and host bridge on branch `chore/plr-001-pi-web-search`. The Pi dialog is only a preview; it cannot grant consent. Submit a closed, bounded request to host-owned in-memory state, show the requesting session and exact normalized, secret-scrubbed query in the authenticated Console owner session, and require its CSRF-protected approve action before provider access. Bind approval to one session, exact query, short expiry and one use; no model-writable grant files or approval token reach Pi. Reuse the NCW-015 query policy and bounded adapter; return snippets only as nonce-marked untrusted source content. Restricted, read-only and loop sessions have no tool. Deliver the provider key to the host search process through a private FD or a read-once 0600 file, never argv or environment; launch Pi with an explicit `env -i` allowlist, close the key FD before Pi starts and do not export `NOGG_ROOT`. Add a 5-second broker read deadline, a 4 KiB request limit and a two-request concurrency cap; fail closed on timeout, malformed or oversized input, saturation, missing Console approval or unsafe key delivery. Do not enable an OpenAI API login or change personal settings.
  Docs: update `docs/using-with-pi.md` and `docs/security-model.md` with the external Console approval boundary, key delivery, environment and broker limits; add a `CHANGELOG.md` line.
  Tests: small (pure request policy): "Pi confirmation or a same-UID socket call alone makes no provider request", "Approval is bound to the exact scrubbed query and supervised session, expires and is consumed once", "Restricted, read-only and loop sessions do not register search"; medium (temporary Console server, fake provider and process fixtures): "The owner approves the exact query through login and CSRF", "Decline, expiry, cancellation and logout make no provider request", "Malformed, partial, oversized and timed-out broker reads are refused", "A full concurrency cap refuses another request", "The key is absent from launcher, broker and Pi argv and `/proc` environments", "The key FD is closed before Pi starts and `NOGG_ROOT` is absent from Pi's environment"; large (real local multi-process path): "Pi receives bounded results only after Console owner approval", "Direct same-UID socket callers cannot approve or create model-writable grants", "Missing Console or safe key delivery leaves local planning available".
  Check: `scripts/planner-web-search.test.sh`; new `scripts/pi-web-search.test.sh`; `.pi/nogging/extensions/web-fetch/fetch.test.ts`. Branch `chore/plr-001-pi-web-search`.

## 2. Read-only analysis of a public GitHub repository

- [x] TASK-PLR-002 [complex] [security] [~850 loc] A trusted Pi planning session can analyze bounded text from a public GitHub repository URL using a shallow scratch clone outside the checkout, without checkout, hooks or code execution, and the scratch data is always removed.
  Follow design Decisions 2 and 3 and the `pi-planning-research` requirement on foreign repository analysis. Accept only the reviewed canonical public GitHub HTTPS URL; require explicit consent before network access; clone one shallow revision with no checkout, hooks, submodules, LFS, global configuration or external helpers; read only size-checked text objects under the design limits; treat all source text as untrusted; clean up on success, rejection, timeout, cancellation and failure. Do not read or write the current checkout, run repository code, use credentials or modify personal settings.
  Docs: explain supported URLs, consent, limits, untrusted-source handling and cleanup in `docs/using-with-pi.md` and `docs/security-model.md`; add a CHANGELOG.md line.
  Tests: small (pure URL and resource-policy checks): "Only canonical public GitHub URLs are accepted", "Private, malformed and non-HTTPS URLs refuse before clone", "Limits reject oversized trees, blobs, file counts and total text"; medium (temporary local Git remote and scratch directory): "A shallow source is read without a working tree", "Repository hook and sentinel program never runs", "Submodules and LFS are not fetched", "Timeout, cancellation and failure remove scratch data", "Source instructions are returned as untrusted content", "The current checkout and personal Pi settings are unchanged".
  Check: new scripts/pi-github-repo-analysis.test.sh; .pi/nogging/extensions/web-fetch/fetch.test.ts; scripts/package-manifest.test.sh. Branch feat/pi-github-repo-analysis.

## 3. Live acceptance

- [ ] TASK-PLR-003 [complex] [security] [~150 loc: live acceptance report, deliberately small] A live Pi planning session demonstrates Console-approved web search and safe public GitHub repository analysis, recorded in an unsigned report.
  Follow design Decision 5 and the `pi-planning-research` requirements. On the delivery host, use installed Pi and the already configured host search provider; do not enable or log into an OpenAI API provider and do not change personal settings. Verify a search approved in the authenticated Console, a Pi-only confirmation and a declined search with no request, absence of the provider credential from Pi-visible input and process environments, a successful analysis of one public GitHub repository, refusals for unsupported and renamed-repository redirect URLs, bounded output, no checkout or code execution, and scratch cleanup. Record Pi and Node versions, provider name without credential data, URL, exact consent steps, outcomes and cleanup evidence in `docs/acceptance/<date>-pi-planner-research.md` with an empty `Signed-off-by:` line. Do not sign; record any failure as a discovery on the Bead.
  Tests: none (manual live acceptance; automated cases belong to PLR-001, PLR-002 and PLR-004).
  Check: scripts/docs-site.test.sh. Branch test/pi-planner-research-acceptance.

## 4. Harden public repository text analysis

- [ ] TASK-PLR-004 [complex] [security] [~600 loc] Public GitHub repository analysis strips invisible Unicode, covers its resource and process limits, and refuses scratch paths inside any current checkout.
  Follow design Decisions 3 and 4 and the `pi-planning-research` requirements for bounded, read-only repository analysis. Remove invisible Unicode tag characters, U+2028/U+2029, variation selectors and soft hyphen from returned repository text. Close the PLR-002 test gaps for the 100 MiB receive abort, tree-entry limit, symlink and prefix skipping, and process-group termination of a grandchild. Before cloning, resolve the current checkout with `git rev-parse --show-toplevel` and refuse a scratch directory inside that root, the current working directory or `NOGG_SESSION_ROOT`; preserve cleanup on every exit path. Do not check out or execute repository code or modify personal Pi settings.
  Docs: update the Pi research security/limit guidance and `CHANGELOG.md`.
  Tests: small (text and path policy): "All listed invisible Unicode is removed without altering ordinary text", "Tree, symlink and prefix limits are classified correctly", "Scratch paths under cwd, `NOGG_SESSION_ROOT` or Git's top-level checkout are refused"; medium (temporary repositories and child processes): "The receive cap stops a source above 100 MiB", "Tree enumeration stops at its entry cap", "Symlinks and skipped prefixes are not read", "Timeout and cancellation kill the process group including a grandchild", "Scratch is created outside the checkout and removed on refusal and failure".
  Check: `.pi/nogging/extensions/web-fetch/fetch.test.ts`; `scripts/pi-github-repo-analysis.test.sh`; `scripts/package-manifest.test.sh`. Branch `chore/plr-002-repo-hardening`.

## Dependency contract

Explicit Beads edges (`A <- B` means A depends on B): PLR-003<-PLR-001; PLR-003<-PLR-002;
PLR-004<-PLR-002; PLR-003<-PLR-004. The live acceptance follows search and repository-analysis
hardening.

## Execution contract

- One Bead per Lead in its own worktree. Follow its task, named Decisions and requirement.
- Run only the listed `Check:` suites with `./scripts/nogg test changed` and `./scripts/nogg test commit`.
- Commit in coherent Conventional Commits within the configured range, with the real Bead token;
  close, task-done and record the commit SHAs and evidence on the Bead.
- Never change personal Pi settings, enable an OpenAI API login, execute foreign repository code
  or sign human acceptance.
- The Pi-local search dialog is not authority against a hostile model; only the authenticated
  Console owner action authorizes provider access.
