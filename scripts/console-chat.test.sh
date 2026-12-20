#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
node --test "$root/console/test/chat.test.js" "$root/console/test/chat-markdown.test.js" "$root/console/test/chat-send.test.js" "$root/console/test/chat-voice.test.js"
# TASK-CPX-004: 1366x860 checks desktop keeps its transcript height.
# TASK-CIM-001: 360x780 and 390x844 hold the wide-content case. TASK-CPX-001: 390x844:508 also renders the composer with the on-screen keyboard open (390x508).
# TASK-CCC-002: the rendered layout at phone sizes in a headless Chromium (CHROME, else the one
# on PATH or in the Playwright cache), with a screenshot of each in CHAT_SHOTS. Skipped without one.
chrome="${CHROME:-$(command -v chromium || command -v chromium-browser || command -v google-chrome || true)}"
[ -n "$chrome" ] || chrome="$(ls -d "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-*/chrome-headless-shell 2>/dev/null | tail -n 1 || true)"
if [ -n "$chrome" ] && "$chrome" --version >/dev/null 2>&1; then
  shots="${CHAT_SHOTS:-$(mktemp -d)}"
  mkdir -p "$shots"
  node "$root/scripts/lib/console-chat-layout.mjs" "$chrome" "$root/console/web" "$root/console/web/index.html" "$shots" 432x900 360x760 360x780 390x844:508 1366x860
else
  echo "skip - chat layout render: no runnable headless Chromium (set CHROME)"
fi
