# Isolate Console chat unread reads

## Why

The Console chat hub needs a maintainable transcript reader. Its unread-conversation selection and bounded backwards scan currently share a module with transcript identity checks, snapshot paging, redaction and receipt matching.

## What changes

Isolate the existing unread read behind a cohesive internal boundary, keeping every observable result and security restriction unchanged. This is a refactor, not a feature or a change to chat policy.
