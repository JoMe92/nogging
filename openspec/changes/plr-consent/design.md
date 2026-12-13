## Context

The current Pi extension previews a scrubbed query and asks for confirmation inside Pi. The host
bridge accepts same-user socket callers, so that dialog is not an independent authority boundary:
the agent process can invoke the bridge directly. The provider key must also stay unreadable to the
Pi process, including through process environment inspection. The existing Console planner already
has an owner-authenticated session, CSRF protection for writes, and a host-side search adapter that
owns the provider credential.

## Goals / Non-Goals

**Goals:** make an operator action outside Pi the only way to authorize a Pi search; bind approval to
the exact scrubbed query and requesting session; prevent Pi from receiving an approval token or
provider credential; preserve the bounded search adapter and untrusted-result handling.

**Non-Goals:** changing foreign GitHub repository analysis, adding a new persistent service,
changing personal Pi configuration, enabling an OpenAI login, or changing the Console planner's
existing search consent flow.

## Decisions

### 1. The Console owner session is the approval authority

Pi submits a search request to the host service. The Console presents the requesting session and
the exact normalized, secret-scrubbed query to the authenticated owner. Only an explicit approve
action on that owner session can cause provider access; decline, dismissal, expiry, logout or
cancellation causes no request. The Pi-side confirmation may remain as a convenient preview, but
it is never evidence of consent. The approval action uses the Console's existing authenticated
session and CSRF protections.

### 2. Approval is consumed by the host and never returned as a capability

The host binds a pending request to its Pi session, exact query, short expiry and one use. Approval
changes host-side request state and directly permits that one adapter call. No grant, reusable
token or approval proof is sent to Pi. Calls from a different session, with a changed query, after
expiry, after cancellation or after the one permitted call fail closed without provider access.

### 3. Keep the provider credential outside the Pi process boundary

The existing host Console process remains the only component that reads the provider credential
and calls the search adapter. Pi receives neither the credential nor a child process that carries
it in argv or its environment. The host process is protected from same-user process inspection so
the Pi session cannot read its environment or memory through `/proc`. The tests exercise this
boundary with a real local process; if the host cannot establish it, Pi search is unavailable and
local planning continues. No separate daemon or installed service is introduced.

### 4. Search behavior remains bounded and untrusted

After approval, the host reuses the current adapter's public-address checks, redaction, limits,
timeout and citation fields. Search returns snippets only. Pi treats every snippet as untrusted
source material with a fresh boundary nonce. This change does not alter the repository-analysis
tool.

## Risks / Trade-offs

- The operator must be able to see the Console while a Pi search is waiting; otherwise the request
  expires without egress.
- Process-inspection protection is host-specific. Startup must fail closed when it cannot be
  verified rather than claiming credential isolation from a configuration alone.
- The Console can show a query containing the user's intended search terms. Secret scrubbing still
  happens before display and provider egress.

## Migration Plan

No data migration. The old Pi-local consent signal stops authorizing requests. If the owner Console
or process isolation is unavailable, the host refuses search while the rest of the planning session
continues normally.
