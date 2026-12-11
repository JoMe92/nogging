// One reader of /api/v1/release for the Release page (console-observability Decision 2): the same
// shared feed as the "Needs you" list, with this route and the 120-second pace. A failed read keeps
// the last good answer and marks it stale; a 401 stops the reads until the page resumes them.
import { readJson } from './ticket-read.js';
import { createAttentionFeed } from './attention-feed.js';
import { RELEASE_POLL_MS } from './release-model.js';

export const createReleaseFeed = (options = {}) => createAttentionFeed({
  read: () => readJson('/api/v1/release'),
  intervalMs: RELEASE_POLL_MS,
  ...options,
});

/** The feed the Release page uses; it runs only while the page is shown. */
export const releaseFeed = createReleaseFeed();
