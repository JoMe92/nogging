# Design: Console chat send privacy and phone verification

## Context

The protected chat send path already checks the enrolled device, step-up grant,
confirmation, request origin, CSRF token, message bounds, idempotency, recorded
target and readiness before making one delivery attempt. It keeps message text
out of the audit and receipt records. The review discovery is narrower: the
text briefly exists in the single-use grant file during delivery. The same
existing path serves the supported Orchestrator, Planner and Lead chat sends.

The approved chat decisions remain in force: phone access is HTTPS through
Tailscale Serve on the tailnet only; local speech recognition is input only;
cloud recognition is off unless the Product Owner enables it; there is no
speech output. This change does not alter those decisions or the existing
transcript-reading behavior.

## Goals / Non-Goals

**Goals:**

- Keep confirmed chat text in process memory while the Console passes it to
  the existing send command.
- Keep text out of files, command arguments, environment variables, receipts,
  audit records, logs and session events.
- Verify the updated path in a real enrolled-phone flow without changing the
  existing authorization or phone-access configuration.

**Non-Goals:**

- No changes to transcript navigation, rendering, unread state or scroll
  behavior.
- No new chat targets, commands, send semantics, authentication settings or
  external services.
- No cloud speech, speech output, automatic sending, dispatch, loops, session
  wake or inbox behavior.

## Decisions

### 1. Carry message text through standard input

The Console keeps the confirmed text in memory and supplies it to the existing
one-shot send command over standard input. The command parses the text as data
and continues to apply the existing size, target and readiness checks. The
grant carries only the authorization and non-text request facts needed by the
existing path. Neither a command argument nor an environment variable carries
the message.

Alternative considered: keep the current private, short-lived grant file. Its
permissions and cleanup limit exposure, but plaintext still reaches disk, so
the path does not meet the privacy goal.

### 2. Preserve the established send boundary

The input transport changes only how the text reaches the existing command.
Step-up, confirmation, origin and CSRF validation, idempotency, role and
session identity checks, readiness checks, delivery result reporting, and
single-attempt behavior remain in place. The command does not log the input,
and the audit and receipt continue to store only non-text delivery facts.

### 3. Verify with the existing phone setup

The live acceptance uses the already configured tailnet-only HTTPS endpoint
and enrolled phone. It sends a deliberately recognizable test message once,
checks that the expected conversation receives it, and checks the Console
state, logs, receipts and audit for retained message text. It makes no service,
device, port or external-provider changes. The report remains unsigned for the
Product Owner.

## Risks / Trade-offs

- A standard-input plumbing error could produce an unverified send → keep the
  existing single-attempt and unverified-result behavior, and test that failure
  cannot trigger a retry.
- A future diagnostic might accidentally record standard input → test every
  persisted output boundary with a unique sentinel message.
- Live acceptance depends on the enrolled phone and delivery host → record
  unavailable rows honestly without changing their setup.

## Migration Plan

No persisted format or configuration changes. The Console state remains
compatible; new transient grants carry authorization and non-text request
facts, while standard input carries the current confirmed message. No
transcript, cursor or voice configuration migration is needed.
