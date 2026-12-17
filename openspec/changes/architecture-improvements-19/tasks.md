## 1. Chat presentation

- [ ] TASK-AIY-001 [standard] [~150 loc: bounded presentation refactor] Separate chat time presentation while preserving labels, grouping, accessible bylines and installed behavior. Tests: small — missing times, locale and zone boundaries, grouping, exports; large — packed Console loads the asset. Check: `console/test/chat.test.js`, `scripts/cli.test.sh`.
  Preserve public exports, formatter reuse and per-repaint day calculation. Do not change sending, identity, authorization, read state, API, styling or visible text.
