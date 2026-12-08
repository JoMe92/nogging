// GET /api/v1/sessions: the grouped session list from the single refresher (TASK-CON-003).
import { notBuilt } from './not-built.js';

export default {
  name: 'sessions',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/sessions' ? {} : null),
  handle: notBuilt,
};
