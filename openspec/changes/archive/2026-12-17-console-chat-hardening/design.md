# Design

## Context

The existing bounded receipt lookup uses session, conversation and text digests, and treats started, queued and unverified receipts as matches. Sender wrapping is applied to non-Orchestrator reads; unread and newest-agent cursor logic count agent rows. SPEC-irubm records the missing coverage, while SPEC-f15ap records the hidden-character cases.

## Goals / Non-Goals

**Goals:** Make the limitation explicit and test real boundaries with isolated fixtures.

**Non-Goals:** Change attribution semantics, invent replay-proof identity, modify console-chat-ux-5, or add features to frozen subsystems.

## Decisions

Document rather than mitigate replay: a digest alone cannot establish that a specific transcript occurrence was sent by the owner, and started does not prove delivery. A robust occurrence identity would need a broader protocol change. Preserve private receipts and fail-closed behavior.

Use a temporary state directory and real `nogg api chat` process for the wiring boundary; a directly injected directory cannot detect a wrong CLI path. Exercise runtime variants and malicious inputs in-process through the real wrapper. Compare unread and newest-agent outcomes with and without receipt matches, including agent messages and later user input; avoid mocks of the logic being tested. Each slice is independent; no dependency is inferred from list order.

## Risks / Trade-offs

Digest matches can misattribute replayed short text as owner, including after a send only started; documentation must not imply authentication. Tests are regression evidence, not a mitigation. Concurrent CX5-004 work may touch nearby test code; coordinate integration rather than editing its plan.

## Migration Plan

No migration. Revert the documentation or individual tests if needed; no persisted data format changes.
