# Getting started

Install Nogging, check that your tools are supported, and follow a first
change from an approved plan to reviewed code. Agents test in stages with
`nogg test`; see the [testing policy](testing-policy.md) and
[Test control](test-control.md).

The [v3.69.0 guides](https://github.com/JoMe92/nogging/tree/v3.69.0/docs) match the installer.
For the development workflow, start with the [illustrated quick start](guide-diagrams.md#quick-start)
and choose [T3 threads](using-with-t3.md) or [supervised sessions](running-work-in-sessions.md).

Pick the route that fits you; all of them follow the same example, a sample
app that shows nothing for an empty search.

- **New to Nogging:** [install it](installation.md), check
  [compatibility](compatibility.md), then follow
  [Your first change](first-change.md).
- **Product owner:** approve a plan and review a result in
  [Your first change](first-change.md#2-plan-a-change); the
  [operating model](operating-model.md) explains each handoff.
- **Operator:** choose an agent in [Guides](guides.md), read the
  [security model](security-model.md) before you raise a session's access, and
  keep [Failure recovery](failure-recovery.md) at hand.
- **Contributor:** read [Contributing](https://github.com/JoMe92/nogging/blob/main/CONTRIBUTING.md) and the
  [testing policy](testing-policy.md).

If something does not work, start with `./scripts/nogg doctor`, then
[Troubleshooting](troubleshooting.md). The [glossary](glossary.md) defines the
terms.
