# Console chat sending and voice input

- [x] TASK-CVS-001 [complex] [security] [~520 loc] Reach the Console from a phone over tailnet-only HTTPS.
  Keep the application listener on loopback and add an explicit operator-managed Tailscale Serve path with verified tailnet HTTPS, Secure cookies and expected-host checks. Refuse Funnel and public exposure; remove only the Console mapping on disable. Preserve local loopback use. Update `docs/console.md` and `docs/security-model.md` with setup, status, refusal and removal behavior.
  Tests: small (pure address and Serve-state decisions, expected-host and Secure-cookie behavior, refusal of Funnel/public exposure); medium (temporary Console state with stub Tailscale CLI: enable, status, unavailable HTTPS refusal, disable removes only the Console mapping and preserves unrelated Serve state).
  Check: console/test/network.test.js; console/test/service.test.js; scripts/console-service.test.sh.

- [ ] TASK-CVS-002 [complex] [security] [~900 loc] Send a confirmed message to the selected Claude or Codex orchestrator after enrolled-device step-up.
  Keep the phone landing transcript-only; reveal the separate composer only after the owner chooses Reply and completes a fresh one-time step-up bound to the browser session and enrolled device. Require explicit per-message confirmation, same-origin and CSRF checks, bounded text, idempotency and a final recorded-target/readiness check. Attempt delivery once, report acknowledged started/queued or unverified, and audit target, time, outcome, length and digest without storing message text. Keep other session pages read-only, do not change wake/dispatch/loops/inbox, and document the flow and limits in `docs/console.md` and `docs/security-model.md`. Do not implement Pi-specific sending; it remains in TASK-PPR-006.
  Tests: small (step-up grant expiry, one-use/session/device binding, idempotency, message bounds, readiness and audit redaction); medium (authenticated temporary Console: typed draft and confirmation, duplicate request sends once, expired/replayed grant and invalid origin refuse, unverified delivery is not retried, non-orchestrator pages have no composer, sentinel absent from stored records).
  Check: console/test/actions.test.js; console/test/audit.test.js; console/test/csrf-grants.test.js; console/test/chat.test.js; console/test/orchestrator.test.js; scripts/console-chat.test.sh.

- [ ] TASK-CVS-003 [complex] [security] [~850 loc] Dictate a German message into the protected Chat composer using local speech recognition.
  Make the composer available only after Reply and step-up. Use a German-capable local streaming recognizer that passes a documented representative accuracy and interactive-latency gate; the Pi speech benchmark is timing evidence only, and Whisper small int8 must not ship for live dictation unless it meets that gate. Keep capture explicit, local and temporary; discard audio on completion, cancellation or failure. Let the owner edit the draft and require TASK-CVS-002's ordinary confirmation before sending. Cloud speech recognition remains unavailable unless the Product Owner explicitly enables it; any enabled fallback names the provider and requests per-utterance consent before sending only the current utterance. Do not download models on microphone use. Update `docs/console.md` and `docs/security-model.md`.
  Tests: small (capture-state transitions, cancellation, unchanged draft on failure, explicit consent gate and audio cleanup); medium (browser composer with a stub local recognizer and temporary model fixture: success edits a draft, denial/failure/cancel preserve it, no request reaches a cloud provider by default, confirmed send uses the same protected flow).
  Check: console/test/chat.test.js; new console/test/chat-voice.test.js; scripts/console-chat.test.sh.

- [ ] TASK-CVS-004 [complex] [security] [~160 loc: live phone acceptance report, deliberately small] Record an unsigned delivery-host acceptance of phone access, protected sending and local voice dictation.
  Verify HTTPS on the Console's dedicated port 8443 and a Secure cookie, off-tailnet refusal, no Funnel/public endpoint, preservation of a foreign port 443 mapping, login on an enrolled device, short step-up expiry/replay refusal, one confirmed Claude or Codex send with visible reply, and local German dictation that creates an editable draft but sends nothing without confirmation. Record unavailable or failed rows honestly. Keep `Signed-off-by:` blank and do not enable any service beyond this Console's explicit Tailscale Serve mapping.
  Tests: none (manual phone and delivery-host acceptance; automated behavior is covered in TASK-CVS-001 through TASK-CVS-003 and TASK-CVS-005).
  Check: scripts/docs-site.test.sh.

## 5. Dedicated Console phone port

- [x] TASK-CVS-005 [complex] [security] [~450 loc] Serve Console phone access on dedicated Tailscale HTTPS (default 8443; configurable via `nogg console service enable --serve-port <port>`). Keep loopback/tailnet-only, never Funnel, and leave foreign 443 mappings untouched. Treat `{}` as empty; check `AllowFunnel` at the Console host:port; retain Secure cookies and exact Host/Origin checks with port. Refuse conflicts or unparseable status without changing foreign mappings.
  Update `docs/console.md` and `docs/security-model.md`.
  Tests: small (port default and override, empty Serve state, exact host/port and own-port Funnel decisions); medium (stub Tailscale CLI: enable with a foreign mapping on 443, use a custom port, accept `{}`, refuse a requested port owned by another app without fallback or mutation, refuse own-port Funnel and unparseable output, disable removes only the Console mapping).
  Check: console/test/tailscale-serve.test.js; console/test/service.test.js; console/test/login.test.js; scripts/console.test.sh. Branch: feat/task-cvs-005.

## Dependency contract

Explicit Beads edges (`A <- B` means A depends on B):

- TASK-CVS-002 <- TASK-CVS-001, TASK-CMF-007.
- TASK-CVS-003 <- TASK-CVS-002.
- TASK-CVS-004 <- TASK-CVS-001, TASK-CVS-002, TASK-CVS-003, TASK-CVS-005.
- TASK-CVS-005 <- TASK-CVS-001.
- Existing deferred TASK-PPR-006 <- TASK-CVS-001, TASK-CVS-002 (Pi-specific message parsing and delivery remain in `pi-orchestrator`).

The prerequisite relationships are wired explicitly after materialization. A shared change association or task-list order does not create a blocker.
