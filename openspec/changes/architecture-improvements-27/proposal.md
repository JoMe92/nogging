# Console chat adapter isolation

## Why

The Console chat hub needs maintainable runtime transcript readers. The chat API reader still combines three runtime row adapters with file access, paging, redaction and receipt matching, making changes to any one concern harder to review.

## What changes

Extract the existing Claude, Codex and Pi row adapters into a cohesive module without changing observable behavior. Keep the existing reader interface and packaging working. This is a refactor, not a feature or a change to chat security policy.
