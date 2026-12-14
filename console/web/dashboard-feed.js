// One browser read of the shared server refresher while the Dashboard is open. URL changes within
// the Dashboard only repaint these saved facts; the page never starts a second read for a range.
import { readJson } from './ticket-read.js';
import { createAttentionFeed } from './attention-feed.js';

export const DASHBOARD_POLL_MS = 5 * 60_000;
export const createDashboardFeed = (options = {}) => createAttentionFeed({
  read: () => readJson('/api/v1/insights'), intervalMs: DASHBOARD_POLL_MS, ...options,
});
export const dashboardFeed = createDashboardFeed();
