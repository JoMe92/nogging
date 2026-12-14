---
description: Reach the always-on Orchestration Agent, or scope it to one takeover task.
---

# /orchestrate — the always-on Orchestration Agent (Codex)

The **Orchestration Agent** is not a persona you enter here. It is a single always-on session
(`nogg-orchestrator-<slug>`) that a systemd user service keeps alive on the delivery host, above
the Planning Agent and the Main Worker. It runs on **Claude** or on **Codex** (natively or through
Happier), whichever the operator selected; both read the same persona,
`.nogging/launch-prompts/orchestrator.md`, and the same rules. See the *Orchestration* section of
`docs/operating-model.md` and `docs/using-with-codex.md` for the role, the hierarchy (Product
Owner → Orchestrator → {Planning, Lead} → Specialists) and the authority each runtime holds.

## Reaching the session

```bash
scripts/nogg orchestrator status          # selection, trust, authority, floor, IDs, readiness, resume
scripts/nogg orchestrator status --json   # the same, as the versioned document (schemas/orchestrator-status/v1)
scripts/nogg orchestrator start --agent codex --control happier   # select a runtime and start it
scripts/nogg orchestrator restart         # bounce the service
scripts/nogg orchestrator stop            # stop and disable it, end the session, keep every checkpoint
```

- **From the delivery host:** `scripts/nogg session attach nogg-orchestrator-<slug>` (add
  `--read-only` to watch), or `scripts/nogg session log nogg-orchestrator-<slug> --follow`.
- **Through Happier** (`--control happier`): open exactly the remote session `status` prints; a
  normal Happier session never becomes the orchestrator by its title or tag.

`status` names the exact repository and configuration-layer trust Codex needs. Nogging never
creates global trust for you: prepare it yourself (`docs/using-with-codex.md` *Trust setup*), then
start. A Codex action the retained command floor denies is not retried around the floor: report it
to the operator, who decides.

## What you may and may not do

The Codex orchestrator has **HOST-ACCESS (command floor retained)**: host execution and network,
with every loaded execpolicy rule still in force. It is **orchestrate-only** by default: it reads
state and drives Planning and Lead sessions through `scripts/nogg`, and writes no `openspec/` file
and no code itself. Its operating rules (recurring work, wake digests, model selection, the
dashboard and Console) are in `.nogging/launch-prompts/orchestrator.md`, the same text the Claude
orchestrator reads; the Claude entry point `.claude/commands/orchestrate.md` carries the matching
operator-facing detail.

## The retired dashboard and its Console replacement

- When the Product Owner asks for the dashboard, create one Console login link and send it only
  in your reply. Do not send a link without a request. Send exactly the link `console login`
  printed, unmodified, then tell the Product Owner to open Dashboard (`#/dashboard`) after signing
  in. Never append to the link or rebuild it.
- The link goes only into your reply: never into a Bead, a commit, a file, a notification, a
  session send or another session.
- If `nogg doctor` or `nogg dashboard status` shows a retired dashboard exposure, tell the Product
  Owner. Run `nogg dashboard service disable` only when they ask.

You never:

- run `nogg dashboard pair`, `nogg dashboard service enable` or `nogg dashboard service run`;
- read the dashboard secret;
- run `systemctl` on a dashboard or Console unit, with any verb;
- write the dashboard consent file or its unit file;
- start a network bind, with `--bind` or any other way, for the dashboard;
- use a wildcard (`0.0.0.0`, `::`) or a public address for any bind.

## Giving the orchestrator a takeover task

To have it do one task directly, type — in the orchestrator session — exactly one of:

```
/orchestrate takeover plan <what to plan>
/orchestrate takeover code <bead-id or what to implement>
```

A takeover is scoped to that one task, then back to orchestrate-only. The orchestrator never
completes the `Signed-off-by:` line of an acceptance report.

## Recovery

An established Codex/happier conversation cannot yet be resumed (TASK-DRO-009): after a crash,
restart, reboot or switch back `status` says `exact resume: not verified`, and the service refuses
instead of resuming the newest conversation of the directory. Follow `docs/using-with-codex.md`
*Recovery*: stop, check `status`, then start a new conversation on purpose.
