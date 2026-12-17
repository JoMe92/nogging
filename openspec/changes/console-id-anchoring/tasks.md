## 1. Whole-input validation

- [ ] TASK-CIA-001 [standard] [security] [~60 loc: security fix] Console identifiers and affected tokens refuse trailing whitespace; valid inputs and redaction remain unchanged. Follow design's integrity and security review requirements. Tests: small — shared patterns, affected tokens, grant path refusal, redaction. Check: `console_ids_test.py`, `console_ticket_grants_test.py`, `console_ticket_board_test.py`, `console_ticket_review_test.py`, `console_ticket_compare_test.py` (under `scripts/lib/`).
