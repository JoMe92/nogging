# Console chat hub

## Why

The Console currently exposes session state and output, while conversations are
split across runtime interfaces. The Product Owner wants a read-only chat view
for the Orchestration Agent that can later serve other supervised agents. Speech
options also need measured evidence from the target Raspberry Pi before any
voice product decision.

## What Changes

- Add a bounded Pi 5 speech-to-text and text-to-speech benchmark spike with a
  short report of model, load and latency results; it adds no product code.
- Add a text-only, read-only chat view in the Console, backed by supported
  orchestrator transcript formats and built as a reusable per-agent component.
- Show message sender and conversation boundaries, Console-side unread markers,
  and a mobile layout that follows new messages smoothly.

## Capabilities

### New Capabilities

- `console-chat` — read supervised agent conversations from transcripts in the
  Console.

## Impact

Console web and server, the read-only API, transcript fixtures and tests,
`docs/console.md`, and a research report under `docs/research/`. No changes to
dispatch, loops, session wake or the inbox. This change adds no message sending,
microphone capture, speech APIs, device enrolment or Researcher role.
