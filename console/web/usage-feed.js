// The reader of /api/v1/usage for the Usage page (console-observability Decision 2): the same
// shared-feed behaviour as the "Needs you" list (a failed read keeps the last good answer, a 401
// stops the reads), at the page's own pace of 60 seconds. Nothing here writes.
import { readJson } from './ticket-read.js';
import { createAttentionFeed } from './attention-feed.js';
import { USAGE_POLL_MS } from './usage-model.js';

export const createUsageFeed = (options = {}) =>
  createAttentionFeed({ read: () => readJson('/api/v1/usage'), intervalMs: USAGE_POLL_MS, ...options });

export const usageFeed = createUsageFeed();
