# Tasks

## 1. Chat unread reader isolation

- [ ] TASK-AJH-001 [standard] [security] [~100 loc: isolated security-sensitive unread reader boundary] Preserve bounded chat unread results in a separate module. Tests: small selection, identity, scanning, redaction and failures; large installed unread read. Check: scripts/lib/console_api_chat_test.py, scripts/package-manifest.test.sh.
