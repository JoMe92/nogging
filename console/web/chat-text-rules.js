// The chat message limits shared by the sender, dictation and the reply dock
// (architecture-improvements-51, TASK-AKF-001). Imports nothing, so the server and the page
// load it the same way and no cycle arises.

/** The most UTF-8 bytes one chat message may hold. */
export const CHAT_TEXT_MAX_BYTES = 4096;

/** The first non-blank character switches Claude Code into shell (`!`) or slash-command (`/`) mode. */
export const COMMAND_PREFIX = /^\s*[!/]/;

const ENCODER = new TextEncoder();

/** The UTF-8 byte count of `text` (a lone surrogate counts as U+FFFD, three bytes). */
export function textBytes(text) {
  return ENCODER.encode(String(text ?? '')).length;
}
