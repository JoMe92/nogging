# Redacted Pi session files

`2026-12-12T10-00-00-000Z_0b9f6a52-3c1d-4e7a-9f20-6d8e1c2b4a10.jsonl` follows the entry format of
Pi 1.4.0's session manager (session version 3). The counters are shaped like a real Z.ai session's
usage; every text is `[redacted]`. The tree has an abandoned branch (`a0000007` beside
`a0000005`), a `specialist` tool result with `details.nogging_usage`, a `usage` entry of kind
`cache_warm` and one of an unknown kind, a compaction and a branch summary, and entries that carry
no usage. `scripts/lib/token_usage_adapters_test.py` reads it.
