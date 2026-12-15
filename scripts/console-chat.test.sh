#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node --test "$root/console/test/chat.test.js" "$root/console/test/chat-markdown.test.js" "$root/console/test/chat-send.test.js" "$root/console/test/chat-voice.test.js"
python3 "$root/scripts/lib/console_api_chat_test.py"
python3 "$root/scripts/lib/console_chat_send_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$root/scripts/lib/console_chat_cli_test.py"
PYTHONDONTWRITEBYTECODE=1 python3 "$root/scripts/lib/console_chat_send_cli_test.py"
# TASK-CCC-002: the rendered layout at two phone sizes in a headless Chromium (CHROME, else the one
# on PATH or in the Playwright cache), with a screenshot of each in CHAT_SHOTS. Skipped without one.
chrome="${CHROME:-$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)}"
[ -n "$chrome" ] || chrome="$(ls -d "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-*/chrome-headless-shell 2>/dev/null | tail -n 1 || true)"
if [ -n "$chrome" ] && "$chrome" --version >/dev/null 2>&1; then
  shots="${CHAT_SHOTS:-$(mktemp -d)}"
  mkdir -p "$shots"
  node "$root/scripts/lib/console-chat-layout.mjs" "$chrome" "$root/console/web" "$root/console/web/index.html" "$shots" 432x900 360x760
else
  echo "skip - chat layout render: no runnable headless Chromium (set CHROME)"
fi
