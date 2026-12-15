#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node --test "$root/console/test/chat.test.js" "$root/console/test/chat-markdown.test.js" "$root/console/test/chat-send.test.js" "$root/console/test/chat-voice.test.js"
python3 "$root/scripts/lib/console_api_chat_test.py"
python3 "$root/scripts/lib/console_chat_send_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$root/scripts/lib/console_chat_cli_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$root/scripts/lib/console_chat_send_cli_test.py"
