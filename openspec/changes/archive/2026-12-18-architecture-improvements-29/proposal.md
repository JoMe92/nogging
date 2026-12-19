# Isolate Console chat display sanitization

## Why

The Console chat hub's transcript reader combines bounded source access, pagination, receipt attribution and display redaction. A separate display-sanitization boundary makes the security-sensitive response handling easier to audit without changing the product.

## What changes

Move the existing chat display text and selected-message sanitization into one internal module, keeping observable results, redaction order, limits and packaging unchanged. This is a refactor, not a feature or a change to chat policy.
