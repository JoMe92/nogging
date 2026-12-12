# Configurable agent routing: bounded live acceptance

Date: 2026-12-12. Verdict: routing launch checks below passed; this is not an
agent-work or model-response acceptance. Product Owner sign-off is outstanding.

## Setup

Packed `nogg` 3.10.1 from `origin/develop` commit `4ff05ac6` with `npm pack
--ignore-scripts`, extracted it, and ran its installer in a fresh Git consumer
at `/home/jome/src/nogg-rtg008-scratch-20261212/consumer`. The consumer uses
its own embedded Beads database and scratch Bead `RTG-3fc`, routing file,
configuration and tmux socket `nogg-rtg008-scratch-20261212`. The orchestrator
started the private socket's `rtg008-hold` session; the fleet socket, canonical
planning lock and Orchestration Agent were not used for probes. The scratch
standard Pi tier selects `openai-codex/gpt-6.1-terra`, effort low. No `openai`
API provider was used. No session was kicked off or asked to do work.

| Tool | Version |
| --- | --- |
| Pi | 1.10.0 |
| Codex | 0.177.1 |
| Claude Code | 2.1.346 |
| Node / npm | 22.23.2 / 10.9.8 |
| tmux | 3.5a |

## Results

| Check | Result | Evidence |
| --- | --- | --- |
| First entry | pass | Preview chose `lead#1 pi/tmux`; routed launch `sf-lead-rtg-3fc-20261212t121352-bcb5` printed the same choice with the scratch Pi provider and model. |
| Operator-skip fall-through | pass | With Claude first and Pi second, preview and launch `sf-lead-rtg-3fc-20261212t121419-f6b9` both selected `lead#2 pi/tmux` and reported `#1 claude: operator-skip`. The missing-binary alternative was not run. |
| Low-cap usage fall-through | pass | With scratch `usage_gate.cap_percent` 1, the actual Claude observation exceeded the cap; preview and launch `sf-lead-rtg-3fc-20261212t121525-4425` skipped Claude as `usage-denied` and selected Pi #2. Pi's openai-codex quota was unknown and explicitly admitted under `on_unknown: warn`; it was not treated as known headroom. |
| Pinned allow-list refusal | pass | A scratch Claude allow list excluding its standard model made preview and pinned launch refuse with `model claude-sonnet-5-5 is outside the entry's allow list`. No probe session was created for the refusal. |
| Off-list launch | pass | Pinned Codex, absent from the Claude/Pi list, previewed `off-list` and launched `sf-lead-rtg-3fc-20261212t121502-55e8` reporting `routing=lead off-list codex/tmux`. |
| Session list visibility | pass | The list showed `route=#1` for the first probe and `route=#2 skipped=#1:operator-skip` and `route=#2 skipped=#1:usage-denied` for the corresponding probes. |

## Boundaries and teardown

The first attempt was blocked before launch: a fenced caller could not start a
persistent tmux server. An operator supplied the private server before the live
run. An earlier routed attempt with `--model` was refused because routed model
names are agent-specific; the live routed launches instead used the scratch
standard-tier provider override. Neither user trust settings nor logins were
changed. The Codex probe was launched but not kicked off; its ability to work
in the scratch workspace, including any operator trust prompt, was not tested.

All four named probe sessions were stopped with `nogg session stop`; the final
`session list` showed all four stopped. The private server, including its hold
session, was then stopped with `tmux -L nogg-rtg008-scratch-20261212
kill-server`. Scratch records and logs remain in the consumer for inspection.

Signed-off-by:
