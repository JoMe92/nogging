// Live updates in the browser (TASK-CON-005 fills it): an EventSource on /api/v1/events that
// applies changes to the overview, shows when data was last confirmed and a banner after 30 s
// of silence. Until then the browser opens no stream.

export const LIVE_ENABLED = false;
