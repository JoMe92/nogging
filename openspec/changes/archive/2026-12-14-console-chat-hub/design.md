## Context

The Console already has authenticated read-only session pages and a streaming
planner chat pattern. `usage_source()` in `scripts/nogg` resolves Claude JSONL
transcripts and Codex rollout files. The Orchestration Agent is FULL-ACCESS, so
any chat path must remain a narrowly scoped reader and must never become a
control channel by accident.

## Goals / Non-Goals

**Goals:** measure local German speech recognition and synthesis on the target
Pi 5; provide an authenticated, read-only, text-only transcript view for the
orchestrator; make the conversation component and message contract reusable by
other per-agent chat views.

**Non-Goals:** sending or steering messages, microphone capture, cloud speech
APIs, device enrolment, a Researcher role, changes to dispatch, loops, session
wake, or the inbox. Do not change orchestrator lifecycle or authority.

## Decisions

### Decision 1: Benchmark before choosing local voice components

Run the spike on the Raspberry Pi 5 using real German clips. Measure startup
and per-clip latency, real-time factor, CPU and peak memory/load for the
recognizers, plus synthesis latency and real-time factor for the voices. Record
the board and runtime details, exact model versions and quantization, clip
lengths and source/licence, repeat count, and enough method detail to reproduce
the short report. Do not store test audio in the repository or send audio to a
cloud service.

- Speech recognition: sherpa-onnx with whisper small int8, Moonshine German,
  and Parakeet TDT 0.6B v3 German. Include whisper.cpp base or small as a
  separate low-priority process only if the Pi run has time after those primary
  comparisons.
- Speech synthesis: Piper thorsten and kerstin voices. Verify and record each
  voice licence before redistributing any model or generated sample.
- Report failures, unavailable models and any real-time-factor result above
  1.0; do not turn an unmeasured candidate into a product recommendation.

The spike produces a concise report and no runtime, API, model-download or
product-code change. It does not choose browser speech synthesis, cloud
fallbacks, or a microphone transport.

### Decision 2: Read bounded transcript messages through a generic chat contract

Read only the transcript associated with the selected, recorded session. Start
with the Claude orchestrator and support the Codex orchestrator transcript
format through a separate adapter. Keep runtime parsing behind a common
per-agent message contract so planner and worker conversations can be added as
sources later without making this page orchestrator-specific. Do not scrape a
terminal pane or read another session's transcript.

The view presents messages in order with sender labels, the first and latest
message, and a visible unread marker based on a Console-side cursor. The cursor
is scoped to the Console and agent identity; it does not write into a runtime
transcript. On reconnect the client resumes from its cursor and can fetch a
bounded gap. Transcript events and snapshots are read-only and use the
authenticated Console boundary.

Render message content as text only. Bound message size and history, strip
unsafe control characters, and never interpret transcript text as HTML or
Markdown. A chat update must not jump the reader away from older content;
follow new messages smoothly on phone only when the reader is already at the
latest message, and otherwise preserve position while showing unread count.

### Decision 3: Keep this change outside frozen control paths

The feature freeze leaves dispatch, loops, session wake and the inbox untouched.
The chat slice does not send, steer, wake, stop or launch sessions. Since it
reads the FULL-ACCESS orchestrator's private conversation, the task is tagged
`[security]` and tests must prove session identity scoping, authentication,
bounded output and text-only rendering.

## Open Product Owner Decisions

- HTTPS for phone access, for example through Tailscale Serve, and how the
  Console Host check behaves on that route.
- Whether to offer an opt-in cloud speech-to-text fallback, which provider(s)
  to support, and the per-use consent wording. Any cloud use must remain
  opt-in and send no stored audio.
- Device enrolment and step-up login for any future Console-to-agent sending.
- A Codex Researcher role with network access, its runtime-specific authority,
  and the written brief hand-off to planning.
- Whether and how to add microphone capture after HTTPS and voice benchmark
  evidence are reviewed.

These are deliberately not resolved by the two implementation tasks here.

## Supersession

This change supersedes the **reader** portion of `pi-orchestrator`
TASK-PPR-006: the Console chat reader is generic per agent and starts with the
Claude orchestrator, then Codex. The PPR-006 send action and its Pi-only scope
remain deferred; this change adds no send path. Existing PPR-006 reader work
must not be implemented in parallel with this generic reader.

## Risks / Trade-offs

- Runtime transcript schemas may change. Keep parsing isolated, use recorded
  fixtures for supported schemas, and fail closed with a readable unavailable
  state rather than exposing raw transcript records.
- Transcript data can contain prompt-injection text or markup. It is display
  data only and must never become executable content or control input.
- Pi results vary with model build, thermal state and clip selection. Record
  the test conditions and report per-candidate results rather than claiming a
  universal winner.

## Migration Plan

No persisted runtime or transcript format changes. Add a Console-side cursor
with a versioned, bounded state shape and safe empty-state behavior. No audio,
model weights or generated samples are committed.
