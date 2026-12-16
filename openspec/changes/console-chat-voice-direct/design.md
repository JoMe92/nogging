## Context

`console/server/routes/chat-voice.js` already checks session authentication, CSRF, same origin and enrolled owner identity, but additionally checks and consumes a step-up grant. `console/web/chat-reply.js` interposes the terminal-code prompt before the microphone. Chat send uses the same identity lookup without that grant, and still confirms the exact message in-app. The 2026-12-15 PO decision and the report of 2026-12-16 call for direct phone use. SPEC-kogj7 documents the discrepancy; SPEC-xk5mn documents the local recognizer's existing acceptance gate, which is not changed here.

## Decisions

1. Local dictation requires a valid logged-in Console session plus an unambiguous owner cookie for an enrolled, non-revoked device, the same identity check as chat send. Keep CSRF, exact same-origin, bounded request/audio, single-flight, no-store, cleanup and local recognizer acceptance safeguards. Refuse before recognition if identity or protections fail. Dictation creates draft text only; the existing send confirmation is unchanged.
2. Cloud dictation also drops terminal step-up. A terminal code would make the fallback contradict direct phone use, while its additional privacy risk is addressed by the existing default-off configuration and explicit, provider-specific, one-use in-app consent bound to session, device and origin. Consent must be obtained anew per utterance; denial, missing, replayed, wrong-provider or wrong-identity consent never sends audio. Do not silently fall back to cloud. Retain all other cloud safeguards.
3. Remove the composer's dictation-only step-up path and stale messages/styles only when no other consumer needs them. Preserve any step-up endpoints or shared controls still used elsewhere. Update request schemas and clients together, avoiding a hidden requirement to provide a grant. Maintain draft, cancellation and errors, and no automatic send.
4. Serialize after the `console-chat-ux-2` composer work. TASK-CPY-001 directly edits `console/web/chat-reply.js`; its related UI tasks share composer/view/style/message files. Wire explicit Beads blockers for the affected tasks rather than relying on task order. Start from their integrated results and preserve their confirmation behavior.

## Risks and verification

A weaker check could expose microphone processing or transmit voice externally. Server tests exercise absent/expired login, missing/ambiguous/revoked owner, CSRF and origin failures before either recognizer; cloud tests prove default-off and consent binding/replay. Browser tests reproduce the code prompt before the fix and show direct microphone use, consent and preserved draft/send confirmation after it. A read-only security review is required before merge. No speech output is added.
