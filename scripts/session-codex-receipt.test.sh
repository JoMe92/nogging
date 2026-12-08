#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
python3 "$root/scripts/lib/session_codex_delivery_test.py"
printf 'session Codex receipt reader: ok\n'
