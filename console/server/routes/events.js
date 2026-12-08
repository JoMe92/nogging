// GET /api/v1/events: the authenticated Server-Sent Events stream (TASK-CON-005).
import { notBuilt } from './not-built.js';

export default {
  name: 'events',
  auth: true,
  methods: ['GET'],
  match: (pathname) => (pathname === '/api/v1/events' ? {} : null),
  handle: notBuilt,
};
