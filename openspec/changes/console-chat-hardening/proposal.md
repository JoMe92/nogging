# Proposal

## Why

Security reviews of SPEC-irubm and SPEC-f15ap identified a residual attribution limit and gaps in coverage of the Console chat sender boundary. The existing contract needs evidence through its real entry points without modifying the still-running console-chat-ux-5 change.

## What Changes

- Document the digest replay limitation of started send receipts.
- Exercise receipt-path wiring through the CLI, runtime sender wrapping including specialist and adversarial text, and unread/cursor invariance.
- Preserve existing behavior; no sender authentication redesign or change to dispatch, loops, or session wake.

## Capabilities

No new or modified requirements: this change documents and tests existing behavior. Specs are deliberately skipped.

## Impact

Console API security documentation and focused Python and JavaScript chat test suites. No new dependency or public interface.
