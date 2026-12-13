## 1. Consented web search for Pi

- [ ] TASK-PLR-001 [complex] [security] [~700 loc] A trusted Pi planning session can search public web results with explicit query consent through the existing host adapter, without exposing its credential to Pi.
  Follow design Decisions 1 and 3 and the `pi-planning-research` requirement on bounded public search. Add the Pi tool and one-query host bridge around `scripts/lib/planner_web_search.py`; preview the normalized, secret-scrubbed query and require explicit confirmation before provider access; reuse the adapter's public-address validation, response limits, timeout and citation fields; return bounded snippets as marked untrusted source content. Restricted, read-only and loop sessions have no tool. No OpenAI API login, no change to personal settings, and no credential in Pi input, logs, grants or results.
  Docs: add the Pi planning research instructions to `docs/using-with-pi.md` and the security and consent limits to `docs/security-model.md`; add a CHANGELOG.md line.
  Tests: small (pure query and grant checks): "Only the displayed scrubbed query is authorized", "A declined or expired grant makes no provider request", "A grant cannot be replayed or used by another session", "Restricted, read-only and loop sessions do not register the tool", "Provider credentials do not enter Pi-visible input"; medium (temporary repository, fake Pi extension host, stub provider and temporary HOME): "Consent sends one bounded search through the existing adapter", "Missing provider configuration leaves local planning available", "Provider response and cancellation limits are enforced", "A secret in the query is scrubbed before preview and egress".
  Check: scripts/planner-web-search.test.sh; new scripts/pi-web-search.test.sh; .pi/nogging/extensions/web-fetch/index.test.ts. Branch feat/pi-planner-web-search.

## 2. Read-only analysis of a public GitHub repository

- [x] TASK-PLR-002 [complex] [security] [~850 loc] A trusted Pi planning session can analyze bounded text from a public GitHub repository URL using a shallow scratch clone outside the checkout, without checkout, hooks or code execution, and the scratch data is always removed.
  Follow design Decisions 2 and 3 and the `pi-planning-research` requirement on foreign repository analysis. Accept only the reviewed canonical public GitHub HTTPS URL; require explicit consent before network access; clone one shallow revision with no checkout, hooks, submodules, LFS, global configuration or external helpers; read only size-checked text objects under the design limits; treat all source text as untrusted; clean up on success, rejection, timeout, cancellation and failure. Do not read or write the current checkout, run repository code, use credentials or modify personal settings.
  Docs: explain supported URLs, consent, limits, untrusted-source handling and cleanup in `docs/using-with-pi.md` and `docs/security-model.md`; add a CHANGELOG.md line.
  Tests: small (pure URL and resource-policy checks): "Only canonical public GitHub URLs are accepted", "Private, malformed and non-HTTPS URLs refuse before clone", "Limits reject oversized trees, blobs, file counts and total text"; medium (temporary local Git remote and scratch directory): "A shallow source is read without a working tree", "Repository hook and sentinel program never runs", "Submodules and LFS are not fetched", "Timeout, cancellation and failure remove scratch data", "Source instructions are returned as untrusted content", "The current checkout and personal Pi settings are unchanged".
  Check: new scripts/pi-github-repo-analysis.test.sh; .pi/nogging/extensions/web-fetch/fetch.test.ts; scripts/package-manifest.test.sh. Branch feat/pi-github-repo-analysis.

## 3. Live acceptance

- [ ] TASK-PLR-003 [complex] [security] [~150 loc: live acceptance report, deliberately small] A live Pi planning session demonstrates consented web search and safe public GitHub repository analysis, recorded in an unsigned report.
  Follow design Decision 4 and both `pi-planning-research` requirements. On the delivery host, use installed Pi and the already configured host search provider; do not enable or log into an OpenAI API provider and do not change personal settings. Verify a search with consent, a declined search with no request, absence of the provider credential from Pi-visible input, a successful analysis of one public GitHub repository, refusals for unsupported URLs, bounded output, no checkout or code execution, and scratch cleanup. Record Pi and Node versions, provider name without credential data, URL, exact consent steps, outcomes and cleanup evidence in `docs/acceptance/<date>-pi-planner-research.md` with an empty `Signed-off-by:` line. Do not sign; record any failure as a discovery on the Bead.
  Tests: none (manual live acceptance; automated cases belong to PLR-001 and PLR-002).
  Check: scripts/docs-site.test.sh. Branch test/pi-planner-research-acceptance.

## Dependency contract

Explicit Beads edges (`A <- B` means A depends on B): PLR-003<-PLR-001; PLR-003<-PLR-002.
The two tool capabilities can be implemented independently; the live acceptance follows both.

## Execution contract

- One Bead per Lead in its own worktree. Follow its task, named Decisions and requirement.
- Run only the listed `Check:` suites with `./scripts/nogg test changed` and `./scripts/nogg test commit`.
- Commit in coherent Conventional Commits within the configured range, with the real Bead token;
  close, task-done and record the commit SHAs and evidence on the Bead.
- Never change personal Pi settings, enable an OpenAI API login, execute foreign repository code
  or sign human acceptance.
