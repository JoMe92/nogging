// One reader of /api/v1/discoveries for the page (console-observability Decision 2): the same
// shared feed as the "Needs you" list, with this route and the 60-second pace. A failed read keeps
// the last good answer and marks it stale; a 401 stops the reads until the page resumes them.
import { readJson } from './ticket-read.js';
import { createAttentionFeed } from './attention-feed.js';
import { DISCOVERIES_POLL_MS } from './discoveries-model.js';

export const createDiscoveriesFeed = (options = {}) => createAttentionFeed({
  read: () => readJson('/api/v1/discoveries'),
  intervalMs: DISCOVERIES_POLL_MS,
  ...options,
});

/** The feed the Discoveries page uses. */
export const discoveriesFeed = createDiscoveriesFeed();
