# Tasks

## 1. The newest message stays reachable in a very long conversation

- [ ] TASK-HS5-001 [standard] [~120 loc: PO-sized slice below the range] Paging far up leaves no unmarked hole: one missing range runs to the newest message, and "Zur neuesten Nachricht" re-reads the latest snapshot and shows it, read cursor unchanged; `docs/console.md` says so. Tests: small (red-first: 3000 messages, 20 older pages, one live message; jump; failed read; short transcript). Check: `console/test/chat.test.js`, `scripts/docs-site.test.sh`.
