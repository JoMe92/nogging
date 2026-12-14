# Design: Secure Console chat sending and voice input

## Context

The Console has authenticated, bounded, read-only Claude and Codex orchestrator transcripts. It already has one-time login links, enrolled owner devices, pairing and revocation, CSRF and same-origin checks, confirmed actions, idempotency, and an append-only audit. The current network guidance still describes HTTP, and the transcript view deliberately has no composer.

Product Owner decisions recorded on 2026-12-14 authorize: HTTPS for phone access through Tailscale Serve on the tailnet only; a short step-up login on an enrolled device before sending; local Whisper-class speech recognition first; and cloud speech recognition only as an opt-in fallback, off by default unless the Product Owner enables it.

The Pi 5 benchmark in `docs/research/console-chat-hub-speech-benchmark.md` is relevant evidence: Whisper small int8 had RTF 1.273–3.055, while the official German Moonshine small streaming runtime had RTF 0.213–0.681 and Parakeet TDT had RTF 0.195–0.395. The benchmark did not score recognition accuracy, so it does not establish a product winner. The voice implementation must use a German-capable local streaming recognizer and verify recognition quality and latency with representative utterances before choosing its shipped model. It must not infer that Whisper small is suitable for live dictation.

## Goals and non-goals

**Goals:** let the owner reach the Console on a phone over tailnet-only HTTPS; send one deliberate text message to the selected recorded Claude or Codex orchestrator; make the send depend on an enrolled device and recent step-up authentication; support local German dictation into a draft; preserve the transcript's text-only safety and the send audit boundary.

**Non-goals:** public or Funnel access; changing login or owner enrollment privileges for existing read-only features; sending to arbitrary sessions, workers or planner conversations; sending automatically after dictation; cloud audio by default; changing dispatch, loops, session wake or inbox behavior; implementing Pi-specific sending in this change.

speech output is out of scope by PO decision 2026-12-14.

## Decisions

### 1. Tailscale Serve is the only phone exposure

Keep the Console application listener on loopback. The operator explicitly enables a Tailscale Serve HTTPS endpoint that proxies to that listener on port 8443, the Console's dedicated port. The setup checks the local Tailscale installation and tailnet Serve state, uses the device's tailnet HTTPS name, and refuses or reports incomplete setup when HTTPS is unavailable. A verified empty Serve configuration is a valid starting state. A root mapping on port 443 or any other port is unrelated and remains untouched; a mapping that conflicts with the Console's root mapping on 8443 is refused. It never invokes Funnel, opens a public bind, or silently falls back to HTTP for phone use. Disable removes only the Console's own root mapping on port 8443. The generated phone URL, expected Host and HTTPS Origin include port 8443. Existing local HTTP use remains available.

Phone acceptance must confirm the Console login cookie is Secure on HTTPS, host checks accept the intended Serve host, and another tailnet device can reach the Console while an off-tailnet client cannot. Serve setup and removal remain explicit operator actions; no persistent service is installed implicitly.

Tailscale's CLI supports an explicit HTTPS listener port (`--https=<port>`); use its documented `--https=8443` form. Do not select or rewrite another app's port to make the Console endpoint fit.

### 2. Sending uses a short, action-only step-up grant

A send requires both the existing enrolled-device owner identity and a fresh, one-time reauthentication completed for that same browser session and device. Reauthentication uses the Console's existing one-time login-code source through a dedicated step-up flow; it does not replace the ordinary Console session or owner cookie. The resulting grant is short-lived, single-use for authorization, bound to the session, enrolled device and Console origin, and cannot authorize device administration or other actions. The phone landing surface stays transcript-only. The owner chooses Reply and completes step-up before the separate message composer appears. The composer still requires a separate explicit confirmation for each message. An expired, replayed, revoked-device, wrong-session or wrong-origin attempt fails closed.

The server enforces the grant, enrollment, CSRF token, same-origin request, message-size limit, supported recorded orchestrator identity and readiness immediately before delivery. A repeated idempotency key returns the existing result and never causes a second send. The Console reports acknowledged started/queued delivery or `unverified`; it never retries an unverified send. The audit records target identity, time, outcome, length and a digest, but not message text. No Console log, session event or local persisted draft stores the sent text. The existing `session send` mechanism is used only for the selected canonical Claude or Codex orchestrator session; it does not change other session routes.

### 3. Voice creates a draft; the owner sends it

Voice capture is an explicit action in the separate message composer, which appears only after the owner chooses Reply and completes step-up. Audio is processed locally by a German-capable streaming recognizer and discarded when the utterance ends or the owner cancels. Recognition fills the ordinary text draft, which the owner can edit and must confirm through the same step-up and send flow as typed text. A permission refusal, unavailable model, poor-quality result or interrupted capture leaves the draft unchanged and explains how to retry. The Console does not retain audio or send raw audio to the agent.

Use a benchmark-supported local model only after a representative German phrase set establishes a useful recognition quality and interactive latency. Keep the model/runtime choice visible in documentation and allow a clear unavailable state if local dependencies are missing; do not download models on first microphone use.

### 4. Cloud recognition stays off unless the Product Owner enables it

Do not make a cloud provider available by default. A future explicit Product Owner enablement may expose a per-utterance fallback after local recognition is unavailable or fails, with a clear provider name and consent before any audio leaves the host. No stored audio, prior utterance or transcript is sent. If no provider and consent wording have been authorized, the fallback remains unavailable and the local path continues to work.

### 5. Keep Pi sending under its existing deferred task

`TASK-PPR-006` remains the implementation contract for Pi-specific conversation parsing and delivery. It is not duplicated here. Its eventual phone path depends on the tailnet HTTPS and step-up/send foundations in this change; its Pi-specific live acceptance remains responsible for confirming those gates end to end. Claude and Codex remain the only send targets in this change.

## Risks

- A Console send is an agent instruction. The short grant, per-message confirmation, target/readiness checks, audit without plaintext, and no retry on uncertain delivery are all required boundaries.
- A tailnet-only address is not a substitute for application login. Tailscale Serve must remain distinct from Funnel and other public exposure.
- The dedicated port can already be in use or exposed through Funnel. Inspect and verify its ownership before mutation; refuse a conflict and leave all existing Serve and Funnel state unchanged.
- Speech models can be fast but inaccurate. The existing five-clip benchmark measures timing, not word error rate; model selection needs a separate representative accuracy check before shipping.
- Browser microphone permission and audio format support vary. Failure must leave typed chat and transcript reading available and must not weaken authentication.

## Migration

No transcript or persisted audio format changes. Add only short-lived step-up state and the operator-managed Serve mapping. Existing read-only chat works without step-up, and local Console access remains available. Do not retain sent drafts or microphone audio after the page session ends.
