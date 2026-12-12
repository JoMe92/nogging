# Pi as the primary runtime

Pi can carry Lead and specialist work beside Claude Code and Codex, and either of those stays
selectable without Pi. Setting up Pi itself, its guard and its authority levels is described in
[Using Nogging with Pi](using-with-pi.md).

## Preferring Pi for a role

Install Pi and configure its provider credentials as described in [Using Nogging with Pi](using-with-pi.md#prerequisites). Claude Code and Codex remain fully supported; install and configure whichever fallback runtimes you want to use.

```sh
./scripts/nogg route preset pi-first
./scripts/nogg route preset pi-first --bead <id> --tier standard
./scripts/nogg route preset pi-first --write
```

The first command prints the preset and a **conditional** preview for every Lead and specialist tier: entry order, table and override model/provider, and missing CLIs. It does not choose a runtime: authority, backend, model and provider readiness, and usage admission still need checking. With a real `--bead`, the preview uses the same read-only checks as `nogg route`; `--tier` narrows it. Neither preview reserves usage or writes a routing file.

The last command installs the preset only if no routing file exists, validates it and refuses an existing file with a diff. The host-local path is `.nogging/agent-routing.json` unless `agent_routing_file` in `.nogging/config.json` names another. `session launch` without `--agent` tries Pi, Codex, then Claude for Lead and specialist roles, skipping an absent Pi with a recorded reason. Planning and the orchestrator are not routed by this preset; the shipped default agent remains Claude Code. The preset does not select a Pi provider; the model table and provider order do.

To return in one step, run `./scripts/nogg route preset remove`. It removes only the unchanged preset, keeping and naming an edited file; alternatively edit the routing file by hand. `init` and `update` do not enable the preset or modify personal `~/.pi`, `~/.codex` or `~/.claude` configuration.

## What differs per runtime

What a Lead of each runtime may do, and which control enforces each answer, is on
[Agent capabilities](agent-capabilities.md). `nogg session capabilities --agent pi` shows it for
this host.

## No OS isolation

Pi, like Claude Code, runs **without OS isolation under every profile**, by decision: no
filesystem or network sandbox is built or planned for it, and `session capabilities` reads
`isolation` as `no`, enforced by `none`. Its limits come from the guard extension (the command
floor, the `openspec/` boundary and the restricted denies on Pi's own tools), the `openspec/`
fence the launch enters, and visibility: every session has a record, a log and a place in the
Console.

Nogging never refuses a launch for missing isolation and has no setting that would. An operator
who needs OS isolation routes the role to Codex's `restricted` level, or runs the whole host
inside a VM or container of their own.
