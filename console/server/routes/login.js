// POST /api/v1/login: redeem a one-time login code for a session cookie (TASK-CON-010).
// The method, JSON and Origin rules are enforced by server.js before this handler runs.
import { notBuilt } from './not-built.js';

export default {
  name: 'login',
  auth: false,
  methods: ['POST'],
  match: (pathname) => (pathname === '/api/v1/login' ? {} : null),
  handle: notBuilt,
};
