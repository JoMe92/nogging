// GET /api/v1/routing: the read-only routing view for the Agents page (TASK-CON-007).
import { notBuilt } from './not-built.js';

export default {
  name: 'routing',
  auth: true,
  methods: ['GET', 'HEAD'],
  match: (pathname) => (pathname === '/api/v1/routing' ? {} : null),
  handle: notBuilt,
};
