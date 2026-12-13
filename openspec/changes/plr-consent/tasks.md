## 1. Host-enforced owner approval for Pi search

- [ ] TASK-PLC-001 [standard] [security] [~800 loc] An owner can approve or decline a Pi web-search request in the authenticated Console, and the host calls the provider only for the exact approved query.
  Follow design Decisions 1 and 2 and the `host-owned-search-consent` requirements for independent host-side consent. Add a pending-request view that identifies the requesting Pi session and exact normalized, secret-scrubbed query; approve and decline actions use the existing authenticated owner session and CSRF protections. Bind the decision to one query, session, expiry and call, consume it in the host, and refuse Pi-local consent, direct unauthenticated approval, mismatch, cancellation, expiry and replay before provider access. Reuse the bounded adapter and return the result only to the requesting session.
  Docs: update `docs/using-with-pi.md` and `docs/security-model.md` with the owner approval flow, refusal cases and the fact that Pi-local confirmation is not authority.
  Tests: small (request policy): "The owner can approve only the displayed scrubbed query for its requesting session", "Pi-supplied consent and direct approval calls are refused", "Decline, expiry, cancellation, query mismatch, session mismatch and replay make no provider request"; medium (temporary Console server and stub provider): "An authenticated, CSRF-protected owner approval sends exactly one bounded query", "The Pi receives only its own approved result", "An unauthenticated or cross-site request cannot approve".
  Check: new `console/test/planner-web-consent.test.js`; `console/test/planner-web-search.test.js`; `scripts/docs-site.test.sh`. Branch `chore/plr-consent-001-owner-approval`.

## 2. Pi search uses isolated host credentials

- [ ] TASK-PLC-002 [complex] [security] [~750 loc] A trusted Pi planning session requests host-approved web search without receiving or reading an approval capability or provider credential.
  Follow design Decisions 2 through 4 and the `host-owned-search-consent` requirements. Replace the Pi-local consent grant with a request to the host Console and wait for its owner-approved result; preserve the scrubbed query preview, cancellation and clear timeout or unavailable responses. Keep the provider credential in the protected host process, absent from Pi arguments, environment, request state, results and logs, and prove that the Pi session cannot inspect it through `/proc`. If isolation cannot be established, disable search and leave local planning available. Keep restricted, read-only and loop sessions without the tool; preserve bounded citations and nonce-marked untrusted snippets. Do not modify personal Pi settings or repository analysis.
  Docs: update `docs/using-with-pi.md`, `docs/security-model.md` and `CHANGELOG.md` for the final request and credential boundary.
  Tests: small (pure request and result handling): "Pi confirmation does not authorize egress", "Approval is never returned as a Pi-visible capability", "Restricted, read-only and loop sessions do not register search", "Missing host approval or isolation leaves local planning available"; medium (temporary HOME, fake Pi host and local child processes): "The Pi process receives only the result after Console approval", "The provider credential is absent from Pi arguments and environment", "The Pi process cannot read the credential from the host process through `/proc`", "Cancellation and expiry make no provider request", "Oversized or instruction-like snippets remain bounded, cited and untrusted".
  Check: `scripts/pi-web-search.test.sh`; `scripts/planner-web-search.test.sh`; `console/test/planner-web-consent.test.js`; `scripts/docs-site.test.sh`. Branch `chore/plr-consent-002-pi-integration`.

## Dependency contract

Explicit Beads edges (`A <- B` means A depends on B): PLC-002 <- PLC-001; PLC-001 <- SPEC-bukk.
The first task waits for the current Pi search CI repair to complete; before either task is
allocated, verify the related `pi-planner-research` implementation is integrated into `develop`.

## Execution contract

- One Bead per Lead in its own worktree. Follow its task, named Decisions and requirement.
- Run only the listed `Check:` suites with `./scripts/nogg test changed` and
  `./scripts/nogg test commit`.
- Commit in coherent Conventional Commits within the configured range, with the real Bead token;
  close, task-done and record the commit SHAs and evidence on the Bead.
- Never change personal Pi settings, enable an OpenAI API login, expose a provider credential or
  treat Pi-local confirmation as operator approval.
