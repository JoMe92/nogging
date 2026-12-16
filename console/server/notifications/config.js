// Whether notifications are on: `console.notifications` in the project's `.nogging/config.json`,
// read once at the start of the Console. Only the literal `true` turns them on; a missing file, a
// broken file or any other value leaves them off.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @param {string} root the canonical project root */
export function notificationsEnabled(root) {
  if (typeof root !== 'string' || !root) return false;
  try {
    const config = JSON.parse(readFileSync(join(root, '.nogging', 'config.json'), 'utf8'));
    return config?.console?.notifications === true;
  } catch {
    return false;
  }
}
