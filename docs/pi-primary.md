# Pi as the primary runtime

Pi can carry Lead and specialist work beside Claude Code and Codex, and either of those stays
selectable without Pi. Setting up Pi itself, its guard and its authority levels is described in
[Using Nogging with Pi](using-with-pi.md).

## Preferring Pi for a role

`session launch` without `--agent` walks the routing file in order and starts the first runtime
that is installed and admitted. Listing `pi` first for the `lead` or `specialist` role makes Pi
the preferred runtime for that role. The routing file is `.nogging/agent-routing.json` unless the
`agent_routing_file` key of `.nogging/config.json` names another.
Removing `pi` from the front of the list is the way back. The shipped default agent stays Claude Code.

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
